import base64
import io
import json
import mimetypes
import os
import secrets
import subprocess
import sys
import threading
from concurrent.futures import CancelledError
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from PIL import Image, ImageOps

from dataset_pipeline.audit_geometry import needs_detection
from dataset_pipeline.audit_evidence import resume_key
from dataset_pipeline.vision import detection_device, model_cache
from dataset_pipeline.core import DANBOORU_DATES, DEFAULTS, Run, asset, caption_tags, digest, run_lock
from dataset_pipeline.costume_audit import prepare_costume_reference, validate_costume_description
from dataset_pipeline.datasets import (
    add_incremental, discard_incremental_redo, incremental_info, resume_incremental,
    dataset_thumbnail_options, delete_dataset, delete_source, detect_source, export_detail, import_config, import_sources,
    list_datasets, list_exports, replace_source_image, undo_delete_source, update_dataset_copyright, upscale_source,
)
from dataset_pipeline.forge import ForgeClient
from dataset_pipeline.geometry import default_scale, validate_box
from dataset_pipeline.incremental_audit import incremental_references, validate_incremental_references
from dataset_pipeline.feature_audit import edit_feature
from dataset_pipeline.tag_audit import (AuditRetry, audit_run, audit_view, check_costume_conflict, clear_audit_results,
                                        clear_previous_audit_failures, confirmed_external_model,
                                        check_external_images, prepare_external_batch, save_local_only,
                                        describe_costume, edit_audit, eligible_samples, image_part, list_audit_models,
                                        migrate_audit, pending_audit, prepare_feature_check, prepare_specialty_check,
                                        retry_result, retry_sample_indices, run_specialty_check,
                                        save_confirmed_costume_reference, save_costume_description_model, save_external_filter,
                                        save_specialty_review, save_specialty_scope,
                                        validate_model_options,
                                        validate_options as validate_audit_options)
from dataset_pipeline.tagging import (accepted_samples, apply_filters, restore_captions, selected_samples, tag_run,
                                      validate_options)
from tools.cleaning.job import CleaningJob
from tools.danbooru.client import DanbooruError
from tools.dataset import DatasetToolsJob, ordinary_path, scan_files, scan_training
from tools.denoise import decode_upload, denoise_image, open_image, png_bytes, validate_options as validate_denoise_options
from tools.lora.prompts import generate_lora_tags
from tools.lora.rename import DIR as LORA_OUTPUT_DIR, plan_renames, rename_files
from tools.scunet import (DEFAULT_MODEL as DEFAULT_SCUNET_MODEL, batch_directories, batch_images,
                          denoise_options as scunet_options, model_names as scunet_model_names,
                          save_batch_image, scunet_image)

from .audit_patch import AuditSnapshot, working_tags
from .danbooru import DanbooruWorkspace
from .review_images import ReviewImages
from .frontend import DIST, start_frontend, stop_frontend
from .training import training_request, training_snapshot
from .detection_models import SSCD_PATH, cleaning_model_status, download_models, model_status
from .settings import ROOT, RUNTIME_KEYS, SYSTEM_DEFAULTS, save_settings, settings_info


DANBOORU_FILES = {f'/api/danbooru/{date}.csv': ROOT / 'data' / 'tags' / 'danbooru' / f'danbooru-{date}.csv'
                  for date in DANBOORU_DATES}
CROP_JOBS = ('start_upscale', 'start_detect')


def select_dataset_directory():
    # Tk 使用独立进程的主线程，避免在多个 HTTP 工作线程间共享图形界面状态。
    result = subprocess.run([sys.executable, '-X', 'utf8', str(Path(__file__).with_name('select_directory.py'))],
                            capture_output=True, encoding='utf-8')
    if result.returncode:
        raise ValueError('无法打开系统目录选择器，请手动输入路径')
    return result.stdout or None


def export_source_summary(source):
    summary = {key: source[key] for key in ('id', 'group', 'relative', 'scale', 'error') if key in source}
    summary.update(active=True, candidates=[])
    for candidate in source['candidates']:
        sample = {key: candidate[key] for key in ('id', 'kind', 'status', 'tag_current', 'thumbnailVersion')
                  if key in candidate}
        if tag := candidate.get('tag'):
            sample['tag'] = {key: tag[key] for key in ('image', 'tags', 'auto_removed') if key in tag}
        summary['candidates'].append(sample)
    return summary


def is_undetected(source):
    # 成功识别但未生成任何裁框时也会写入候选版本，手动改框或调整倍率不改变这段记录。
    return source.get('active', True) and bool(source.get('working')) and not source.get('proposal_version')


def crop_sources(run, group, source_id, undetected_ids):
    if undetected_ids is not None:
        sources = [run.locate(sid) for sid in undetected_ids]
        if any(not is_undetected(s) for s in sources):
            raise ValueError('所选图片缺少工作图或已识别，请刷新后重试')
        return sources
    if source_id is not None:
        return [run.locate(source_id)]
    return [s for s in run.data['sources'].values() if s.get('active', True) and (not group or s['group'] == group)]


def audit_models(options, routing, target_count):
    """按单轮目标图统计分配数量，任务状态不携带请求配置或凭据。"""
    external_count = len(routing.versions) if routing else 0
    local_count = target_count - external_count
    models = []
    if local_count:
        models.append({'provider': 'local', 'model': options['model'], 'count': local_count})
    if external_count:
        models.append({'provider': 'external', 'model': routing.options['model'], 'count': external_count})
    return models


def make_server(directory=None, port=8765, config=None, model_setup=None, settings_path=None, crop_stop=None):
    directory = Path(directory).resolve() if directory is not None else None
    incremental_id = None
    if directory is not None:
        with run_lock(directory):
            Run.load(directory).ensure_tag_files()
    dataset_tools = DatasetToolsJob()
    token = secrets.token_urlsafe(24)
    mutex = threading.RLock()
    static = DIST.resolve()
    job = {"id": None, "status": "idle", "action": None, "errors": [], "total": 0, "done": 0}

    def on_cleaned(run):
        nonlocal incremental_id
        with mutex:
            if directory == run.directory and incremental_id != run.data.get('incremental_batch', {}).get('id'):
                incremental_id = None

    cleaning = CleaningJob(SSCD_PATH, on_sync=on_cleaned)
    audit_stop = threading.Event()
    crop_stop = crop_stop or threading.Event()
    if directory is None and config is None:
        config = {**DEFAULTS, 'forge_dir': ''}
    template = dict(config if config is not None else Run.load(directory).config)
    # 代理与共享模型属于本机设置，不进入数据集导入模板。
    system = {key: template.pop(key, default) for key, default in SYSTEM_DEFAULTS.items()}
    if config is None:
        system = SYSTEM_DEFAULTS.copy()

    def external_proxy():
        return system['llm_proxy_url'] if system['llm_proxy_enabled'] else None

    crawler = None

    def crawl(action, data):
        nonlocal crawler
        with mutex:
            if crawler is None:
                root = Path(settings_path).parent if settings_path else ROOT / '.local'
                crawler = DanbooruWorkspace(root / 'danbooru', external_proxy)
        return crawler.handle(action, data)

    def detection_models(data, download):
        scope = data.get('scope')
        if scope not in ('detect', 'audit'):
            raise ValueError('未知的检测模型用途')
        cache = model_cache()
        proxy = external_proxy()
        status = model_status(cache, proxy)
        if not status['models']:
            return status
        if scope == 'audit':
            with mutex:
                if not directory or data.get('runDir') != str(directory):
                    raise ValueError('当前数据集已变化，请刷新后重试')
                run = load_run(directory)
                indices = None
                if data.get('retryStatus'):
                    target = data.get('retrySample')
                    retry = AuditRetry(data['retryStatus'], (target['source'], target['candidate']) if target else None)
                    indices = retry_sample_indices(run.data.get('tag_audit', {}), retry)
                if not any(needs_detection(run, s, c) for s, c in eligible_samples(run, indices)):
                    return {**status, 'models': []}
        # 确认前后若代理开关或下载范围变化，前端重新展示本次实际下载信息。
        if download and data.get('confirmed') == status:
            return download_models(cache, proxy)
        return status

    def external_model(run):
        models = system['model_settings']
        if models is None:
            return run.data.get('tag_audit', {}).get('costumeDescriptionModel')
        return models['external']

    def audit_options(options):
        models = system['model_settings']
        if models is None or not isinstance(options, dict):
            return options
        limits = {key: options[key] for key in ('concurrency', 'externalConcurrency', 'sam3Enabled',
                                                'sam3BatchSize', 'manageLmStudio', 'actionAudit',
                                                'incrementalReferences') if key in options}
        return {**models['local'], **limits, 'visual': options.get('visual', True),
                'forbidden': options.get('forbidden', [])}

    denoise = {'status': 'idle', 'stage': '', 'errors': [], 'models': [], 'result': None}
    denoise_images = {}
    scunet = {'status': 'idle', 'stage': '', 'errors': [], 'result': None, 'output': None, 'preserveTexture': False,
              'model': DEFAULT_SCUNET_MODEL, 'chromaModel': None, 'done': 0, 'total': 0, 'saved': 0}
    scunet_images = {}

    def denoise_status():
        return {**denoise, 'defaultModel': template.get('upscaler_1', DEFAULTS['upscaler_1'])}

    def process_denoise(action, selected, options, raw, name):
        try:
            if action == 'denoise':
                with mutex:
                    denoise['stage'] = 'decode'
                rgb, alpha, icc = open_image(raw)
                with mutex:
                    denoise['stage'] = 'connect'
            if model_setup:
                model_setup(selected)
            client = ForgeClient(selected)
            if action == 'denoise_models':
                models = client.upscalers()
                with mutex:
                    denoise['models'] = [{'name': item['name'], 'scale': item.get('scale')}
                                         for item in models if item['name'] != 'None']
            else:
                def progress(stage):
                    with mutex:
                        denoise['stage'] = stage
                output = denoise_image(rgb, alpha, icc, client, options, progress)
                original = png_bytes(rgb, alpha, icc)
                with mutex:
                    denoise_images.update(original=original, output=output)
                    denoise['result'] = {'id': job['id'], 'width': rgb.width, 'height': rgb.height,
                                         'name': name + '_denoised.png'}
            with mutex:
                denoise.update(status='complete', stage='complete')
                job.update(status='complete', done=1)
        except Exception as error:
            with mutex:
                denoise.update(status='failed', errors=[str(error)])
                job.update(status='failed', errors=[str(error)])

    def start_denoise(action, data):
        options, raw, name = None, None, None
        if action == 'denoise':
            options = validate_denoise_options(data)
            raw = decode_upload(data.get('image'))
            name = data.get('name', 'image')
            if not isinstance(name, str) or not name or len(name) > 255:
                raise ValueError('图片名称无效')
            name = Path(name).stem
        with mutex:
            if job['status'] == 'running':
                raise ValueError('已有任务正在运行，请等待完成')
            selected = {**DEFAULTS, **template}
            job.update(id=secrets.token_hex(8), status='running', action=action,
                       errors=[], total=1, done=0, count=None, auditStage='', auditProgress=None)
            denoise.update(id=job['id'], status='running', stage='connect', errors=[])
            if action == 'denoise':
                denoise['result'] = None
                denoise_images.clear()
            threading.Thread(target=process_denoise, args=(action, selected, options, raw, name), daemon=True).start()
            return {**denoise_status(), 'id': job['id']}

    def process_scunet(selected, upload, directories, options):
        try:
            if directories:
                source, output, recursive = directories
                paths = batch_images(source, recursive)
                with mutex:
                    scunet.update(total=len(paths), stage='connect')
                    job['total'] = len(paths)
            if model_setup:
                model_setup(selected)
            client = ForgeClient(selected)
            names = scunet_model_names(client)
            for model in (options['model'], options['chroma_model']):
                if model is not None and model not in names:
                    raise ValueError(f'Forge 中没有可用的本地模型 {model}，请在降噪设置中刷新模型列表')
            fused = options['chroma_model'] is not None
            with mutex:
                scunet['stage'] = 'process'
            if directories:
                for relative in paths:
                    failure = None
                    try:
                        path = source / relative
                        ordinary_path(path)
                        _, _, _, result = scunet_image(path, client, **options)
                        save_batch_image(output, relative, result, fused=fused)
                    except (OSError, ValueError) as error:
                        failure = f'{relative.as_posix()}：{error}'
                    with mutex:
                        if failure:
                            scunet['errors'].append(failure)
                        else:
                            scunet['saved'] += 1
                        scunet['done'] += 1
                        job['done'] = scunet['done']
            else:
                raw, name = upload
                rgb, alpha, icc, result = scunet_image(io.BytesIO(raw), client, **options)
                original = png_bytes(rgb, alpha, icc)
                suffix = '_denoised'
                if fused:
                    suffix += '_fused'
                elif options['preserve_texture']:
                    suffix += '_texture'
                with mutex:
                    scunet_images.update(original=original, output=result)
                    scunet.update(done=1, result={'id': job['id'], 'width': rgb.width, 'height': rgb.height,
                                                  'name': name + suffix + '.png'})
                    job['done'] = 1
        except Exception as error:
            with mutex:
                scunet['errors'].append(str(error))
        finally:
            with mutex:
                status = 'failed' if scunet['errors'] else 'complete'
                scunet.update(status=status, stage='')
                job.update(status=status, errors=scunet['errors'])

    def start_scunet(data):
        options = scunet_options(data)
        upload, directories = None, None
        if data.get('mode') == 'batch':
            directories = batch_directories(data)
        elif data.get('mode') == 'single':
            name = data.get('name')
            if not isinstance(name, str) or not name or len(name) > 255:
                raise ValueError('图片名称无效')
            upload = decode_upload(data.get('image')), Path(name).stem
        else:
            raise ValueError('请选择单图或文件夹批量模式')
        with mutex:
            if job['status'] == 'running':
                raise ValueError('已有任务正在运行，请等待完成')
            selected = {**DEFAULTS, **template}
            total = 0 if directories else 1
            job.update(id=secrets.token_hex(8), status='running', action='scunet',
                       errors=[], total=total, done=0, count=None, auditStage='', auditProgress=None)
            scunet.update(id=job['id'], status='running', stage='scan' if directories else 'connect',
                          errors=[], done=0, total=total, saved=0, result=None,
                          preserveTexture=options['preserve_texture'], model=options['model'],
                          chromaModel=options['chroma_model'],
                          output=str(directories[1]) if directories else None)
            scunet_images.clear()
            threading.Thread(target=process_scunet, args=(selected, upload, directories, options), daemon=True).start()
            return {**scunet, 'errors': []}

    # 列表只需要小图。限制同时解码的大图数量，缓存压缩结果，不保留原始像素。
    thumbnail_slots = threading.BoundedSemaphore(2)
    dataset_thumbnails = {}
    crop_previews = {}
    review_images = None
    audit_snapshot = None
    training_scans = {}

    def get_training_scan(scan_id):
        with mutex:
            scan = training_scans.get(scan_id)
        if scan is None:
            raise ValueError('标签统计已过期，请重新读取标签')
        return scan

    @lru_cache(maxsize=256)
    def thumbnail_bytes(path, modified_ns, size, box=None, edge=128):
        with Image.open(path) as image:
            if box is None:
                image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
            with ImageOps.exif_transpose(image) as oriented:
                if box is not None:
                    oriented = oriented.crop(validate_box(box, oriented.size))
                    oriented.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                data = io.BytesIO()
                oriented.convert('RGBA').save(data, format='PNG')
                return data.getvalue()

    def load_run(folder, *, main=False):
        overrides = {key: template[key] for key in RUNTIME_KEYS} if settings_path else None
        return Run.load(folder, config_overrides=overrides, incremental_id=None if main else incremental_id)

    def index_images(run):
        images = ReviewImages(run.directory, incremental_id)
        for source in run.data['sources'].values():
            images.add_source(source)
        extra_sources = []
        if run.base_data is not None:
            info = incremental_info(run.base_data)
            if info['redo']:
                info['previousFiles'] = run.base_data['incremental_files']
            if not info['hasExport']:
                extra_sources = [s for s in run.base_data['sources'].values() if s.get('active', True)]
                for source in extra_sources:
                    images.add_source(source)
            info['references'] = incremental_references(run)
            for item in info['references']:
                source = run.base_data['sources'][item['source']]
                candidate = next(c for c in source['candidates'] if c['id'] == item['candidate'])
                images.add_reference(item, candidate['tag']['image'])
            run.data['incremental'] = info
        return images, extra_sources

    def check_scope(request):
        requested = request.get('runDir', str(directory))
        if (request.get('incrementalId') != incremental_id or not isinstance(requested, str)
                or Path(requested).resolve() != directory):
            raise ValueError('当前数据集或增量批次已变化，请刷新后重试')

    def editable_run(request):
        check_scope(request)
        run = load_run(directory)
        if run.data.get('incremental_batch', {}).get('export_pending'):
            raise ValueError('增量更新已中断，请先继续本批更新')
        return run

    def process_job(action, group=None, source_id=None, tagging=None, audit=None, audit_features=(), audit_retry=None,
                    costume_reference=None, specialty=None, routing=None, export_options=None, feature_batch=None,
                    tag_selections=None, undetected_ids=None):
        nonlocal incremental_id
        try:
            with run_lock(directory):
                run = load_run(directory)
                if action == "sync_sources":
                    run, errors = import_sources(run.config)
                elif action in CROP_JOBS:
                    errors = []
                    sources = crop_sources(run, group, source_id, undetected_ids)
                    if action == 'start_upscale':
                        run.client.stop = crop_stop
                        sources = [s for s in sources if default_scale(s['original_size']) > s['scale']]
                    with mutex:
                        job.update(total=len(sources), done=0)
                    if sources and action == 'start_upscale' and model_setup and not crop_stop.is_set():
                        model_setup(run.config)
                    for source in sources:
                        if crop_stop.is_set():
                            break
                        try:
                            if action == 'start_upscale':
                                upscale_source(run, source, default_scale(source['original_size']), stop=crop_stop)
                            else:
                                detect_source(run, source, stop=crop_stop)
                            source.pop('error', None)
                        except CancelledError:
                            break
                        except Exception as error:
                            source['error'] = str(error)
                            errors.append(f"{source['relative']}: {error}")
                        run.save()
                        with mutex:
                            job['done'] += 1
                elif action == 'start_audit':
                    features = audit_features or (None,)
                    offset = 0
                    remaining = len(features)

                    def audit_progress(done, total):
                        with mutex:
                            job.update(done=offset + done, total=job['total'] if feature_batch else offset + remaining * total)
                            batch = job['auditProgress']
                            if done and batch and batch['phase'] == 'review':
                                job['auditProgress'] = {**batch, 'reviewed': batch['reviewed'] + 1}

                    def audit_stage(message, batch):
                        with mutex:
                            job.update(auditStage=message, auditProgress=batch)

                    def report_failure():
                        with mutex:
                            job['failedCount'] += 1

                    if specialty:
                        run_specialty_check(run, audit_progress, report_failure, stop=audit_stop,
                                            stage=audit_stage, **specialty)
                    else:
                        for feature in features:
                            with mutex:
                                if audit_stop.is_set():
                                    break
                                job.update(auditFeature=feature, auditStage='', auditProgress=None)
                            audit_run(run, audit, audit_progress, feature['id'] if feature else None, report_failure,
                                      retry=audit_retry, costume_reference=costume_reference, routing=routing,
                                      stop=audit_stop, stage=audit_stage)
                            if feature_batch:
                                saved = run.data['tag_audit']
                                current = saved['featureRuns'][feature['id']]
                                if 'samResume' not in current:
                                    feature_batch['done'].append(feature['id'])
                                    if remaining == 1:
                                        saved.pop('samFeatureBatch', None)
                                    else:
                                        saved['samFeatureBatch'] = feature_batch
                                    run.save()
                            with mutex:
                                offset = job['done']
                            remaining -= 1
                    # 样本失败已写入检查记录，任务错误只用于整轮检查异常中断。
                    errors = []
                elif action == 'start_tag' and tagging is not None:
                    if model_setup:
                        model_setup(run.config)
                    def progress(done, total):
                        with mutex:
                            job.update(done=done, total=total)
                    errors = tag_run(run, tagging, progress, tag_selections)
                else:
                    if action == 'start_tag' and model_setup and any(s.get('active', True) and c['status'] == 'accepted'
                            and (not run.current_tag(s, c) or not asset(directory, c['tag']['image']).is_file())
                            for s in run.data['sources'].values() for c in s['candidates']):
                        model_setup(run.config)
                    errors = run.tag_all() if action == "start_tag" else []
                count = None
                if action == 'export':
                    count = run.export(export_options)
                    with mutex:
                        incremental_id = None
            with mutex:
                status = 'failed' if errors else 'complete'
                if action == 'start_audit' and audit_stop.is_set():
                    status = 'stopped'
                if action in CROP_JOBS and crop_stop.is_set():
                    status = 'stopped'
                    # 启动器也使用此信号等待 Forge，必须在允许下一项任务启动前复位。
                    crop_stop.clear()
                job.update(status=status, errors=errors, count=count)
        except Exception as error:
            with mutex:
                if action in CROP_JOBS:
                    crop_stop.clear()
                job.update(status="failed", errors=[str(error)])

    def start_job(action, group=None, source_id=None, tagging=None, replace_confirmed=False, audit=None,
                  feature_id=None, audit_retry=None, costume_selection=None, costume_description=None, feature_ids=None,
                  specialty_request=None, batch_request=None, request=None):
        costume = action == 'start_costume_audit'
        if costume or specialty_request is not None:
            action = 'start_audit'
        with mutex:
            if directory is None:
                raise ValueError('请先选择并导入数据集')
            if group is not None and not isinstance(group, str):
                raise ValueError('角色范围无效')
            if source_id is not None and (action != 'start_detect' or not isinstance(source_id, str) or not source_id):
                raise ValueError('单图识别参数无效')
            undetected_ids = None
            if request and 'undetectedSources' in request:
                if action not in CROP_JOBS or source_id is not None or group is not None:
                    raise ValueError('未识别图片范围只能单独用于批量超分或识别')
                undetected_ids = request['undetectedSources']
                if (not isinstance(undetected_ids, list) or not undetected_ids
                        or any(not isinstance(sid, str) or not sid for sid in undetected_ids)
                        or len(set(undetected_ids)) != len(undetected_ids)):
                    raise ValueError('请选择有效的未识别图片')
            if job["status"] == "running":
                if action == "sync_sources":
                    return
                raise ValueError("已有任务正在运行")
            with run_lock(directory):
                run = editable_run(request or {})
                if action == 'sync_sources' and incremental_id is not None:
                    raise ValueError('增量数据已保留工作副本，无需同步原始目录')
                audit_features, costume_reference, job_total = [], None, 0
                tag_selections = None
                feature_batch = None
                models = []
                specialty = routing = None
                export_options = None
                if action == 'export':
                    if 'exportSettings' in request:
                        export_options = request['exportSettings']
                        if not isinstance(export_options, dict):
                            raise ValueError('导出设置无效')
                    run.export_target(export_options)
                if specialty_request is not None:
                    requested = specialty_request.get('runDir')
                    if not isinstance(requested, str) or Path(requested).resolve() != directory:
                        raise ValueError('当前数据集已变化，请刷新后重试')
                    specialty_request = {**specialty_request, 'audit': audit_options(specialty_request.get('audit'))}
                    specialty = prepare_specialty_check(run, specialty_request, external_proxy(), external_model(run))
                    if specialty_request.get('previewExternal') is True:
                        return specialty
                    job_total = len(specialty['pairs'])
                    models = audit_models(specialty['options'], specialty['routing'], job_total)
                elif action == 'start_audit':
                    if feature_ids is not None:
                        if (feature_id is not None or not isinstance(feature_ids, list) or not feature_ids
                                or any(not isinstance(key, str) or not key for key in feature_ids)):
                            raise ValueError('请选择有效的特征')
                        selected_ids = list(dict.fromkeys(feature_ids))
                    else:
                        selected_ids = [] if feature_id is None else [feature_id]
                    if (audit_retry and selected_ids) or (costume and (audit_retry or selected_ids)):
                        raise ValueError('检查重试参数无效')
                    if (selected_ids or audit_retry or costume) and isinstance(audit, dict):
                        audit = {**audit, 'visual': True}
                    audit = validate_audit_options(audit_options(audit))
                    validate_incremental_references(run, audit, bool(selected_ids or costume or batch_request
                                                                    or (audit_retry and audit_retry.category != 'anomaly')))
                    indices = None
                    if audit_retry:
                        saved = migrate_audit(run.data.get('tag_audit', {}))
                        result = retry_result(run, saved, audit_retry)
                        indices = retry_sample_indices(result, audit_retry)
                        if audit_retry.category == 'feature':
                            audit_features = [{key: result['feature'][key] for key in ('id', 'name')}]
                    samples = eligible_samples(run, indices)
                    continuing = False
                    job_total = len(samples) * max(1, len(selected_ids))
                    if not job_total:
                        raise ValueError('没有符合条件的重试样本' if audit_retry else '没有可检查的有效标签')
                    for selected_id in selected_ids:
                        feature = prepare_feature_check(run, selected_id, audit)
                        audit_features.append({key: feature[key] for key in ('id', 'name')})
                    if costume:
                        check_costume_conflict(audit)
                        costume_reference = prepare_costume_reference(run, costume_selection)
                        costume_reference['description'] = validate_costume_description(costume_description)
                    reference = result['reference'] if audit_retry and audit_retry.category == 'costume' else costume_reference
                    if not audit_retry and audit['visual'] and audit.get('sam3Enabled'):
                        if len(selected_ids) > 1:
                            saved = run.data['tag_audit']
                            versions = [saved['features'][i]['version'] for i in selected_ids]
                            key = resume_key(run, samples, audit, versions)
                            feature_batch = saved.get('samFeatureBatch', {})
                            if feature_batch.get('key') != key:
                                feature_batch = {'key': key, 'done': []}
                            audit_features = [f for f in audit_features if f['id'] not in feature_batch['done']]
                        pending, _, previous = pending_audit(run, samples, audit,
                                                              audit_features[0]['id'] if audit_features else None, reference)
                        continuing = previous is not None
                        job_total = len(pending) + max(0, len(audit_features) - 1) * len(samples)
                        if len(audit_features) <= 1:
                            samples = pending
                    if batch_request:
                        requested = batch_request.get('runDir')
                        if not isinstance(requested, str) or Path(requested).resolve() != directory:
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        if not audit['visual']:
                            raise ValueError('仅执行规则时不能使用外部模型')
                        routing = prepare_external_batch(run, batch_request, samples, reference,
                                                         external_proxy(), external_model(run), audit_features)
                        if batch_request.get('previewExternal') is True:
                            return routing
                    if audit['visual']:
                        target_count = len(samples)
                        if reference:
                            target_count -= sum(s['id'] == reference['source'] and c['id'] == reference['candidate']
                                                for s, c in samples)
                            job_total = target_count
                        models = audit_models(audit, routing, target_count)
                    if not audit_retry and not continuing:
                        category = 'costume' if costume else 'feature' if audit_features else 'anomaly'
                        # 返回任务已开始前清除上一轮失败，避免后台准备图片时页面读到旧记录。
                        first_feature = audit_features[0]['id'] if audit_features else None
                        clear_previous_audit_failures(run, category, first_feature)
                if action in CROP_JOBS:
                    sources = crop_sources(run, group, source_id, undetected_ids)
                    if run.config.get('crop_mode') == 'prepared' and not (source_id and sources[0].get('manual_processing')):
                        raise ValueError('完整打标数据集保留导入尺寸，无需超分或识别')
                    if not sources:
                        raise ValueError('所选范围没有可用图片')
                if action in ('start_tag', 'export'):
                    sources = [s for s in run.data['sources'].values() if s.get('active', True)]
                    if action == 'start_tag' and (tagging is not None or 'selections' in request):
                        tagging = validate_options(tagging)
                        if 'selections' in request:
                            tag_selections = request['selections']
                            targets = selected_samples(run, tag_selections)
                        else:
                            targets = accepted_samples(run)
                        job_total = len(targets)
                        if any(c.get('tag') for _, c in targets) and replace_confirmed is not True:
                            raise ValueError('请确认替换工作目录中的已有标签，包括已应用的核心特征补标')
                    if not sources or any(s.get("error") for s in sources):
                        raise ValueError("没有可用图片或图片准备失败，请先完成准备")
                    if any(c["status"] == "pending" for s in sources for c in s["candidates"]):
                        raise ValueError("请先接受或删除所有待审裁框")
                    if action == "export" and any(not run.current_tag(s, c)
                                              for s in sources for c in s["candidates"] if c["status"] == "accepted"):
                        raise ValueError("请先完成所有接受样本的打标")
            audit_stop.clear()
            job_id = secrets.token_hex(8)
            job.update(id=job_id, status="running", action=action, errors=[], count=None,
                       singleSource=source_id is not None,
                       incremental=incremental_id is not None,
                       total=job_total, done=0, explicitTagging=tagging is not None,
                       auditFeature=audit_features[0] if audit_features else None, auditModels=models,
                       auditStage='', auditProgress=None,
                       auditCostume=costume or bool(audit_retry and audit_retry.category == 'costume'),
                       auditSpecialty=specialty['scope_id'] if specialty else None, failedCount=0)
        threading.Thread(target=process_job,
                         args=(action, group, source_id, tagging, audit, audit_features, audit_retry, costume_reference,
                               specialty, routing, export_options, feature_batch, tag_selections, undetected_ids),
                         daemon=True).start()
        if action in CROP_JOBS:
            return {'id': job_id}

    class Handler(BaseHTTPRequestHandler):
        def valid_host(self):
            return self.headers.get("Host") in (f"127.0.0.1:{self.server.server_port}",
                                                f"localhost:{self.server.server_port}")

        def reply(self, status, content, content_type="application/json; charset=utf-8", *, cache_image=False):
            body = json.dumps(content, ensure_ascii=False).encode() if isinstance(content, (dict, list)) else content
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "private, max-age=3600" if cache_image else "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            nonlocal review_images, audit_snapshot
            if not self.valid_host():
                self.reply(403, {"error": "仅允许本地审核地址"})
                return
            route = urlparse(self.path)
            try:
                if route.path == '/api/settings':
                    if settings_path is None:
                        raise ValueError('当前入口不支持网页设置，请使用 start-webui.bat')
                    with mutex:
                        self.reply(200, settings_info({**template, **system}))
                elif route.path == '/api/session':
                    self.reply(200, {'token': token,
                                     'application': 'dataset-review', 'runDir': str(directory) if directory else None,
                                     'manualWorkflow': True, 'startupConfig': template, 'settingsEnabled': settings_path is not None,
                                     'settingsPath': str(Path(settings_path).resolve()) if settings_path else None,
                                     'loraOutputDir': str(LORA_OUTPUT_DIR)})
                elif route.path == '/api/denoise/status':
                    with mutex:
                        self.reply(200, denoise_status())
                elif route.path == '/api/scunet/status':
                    with mutex:
                        self.reply(200, scunet)
                elif route.path == '/api/scunet/models':
                    with mutex:
                        config = {**DEFAULTS, **template}
                    try:
                        names = scunet_model_names(ForgeClient(config))
                    except OSError as error:
                        raise ValueError(f'无法读取 Forge 模型，请确认 Forge 已启动并开启 API：{error}') from error
                    self.reply(200, {'models': names})
                elif route.path in ('/api/denoise/image', '/api/scunet/image'):
                    query = parse_qs(route.query)
                    state, images = (scunet, scunet_images) if route.path.startswith('/api/scunet/') else (denoise, denoise_images)
                    with mutex:
                        result = state['result']
                        kind = query.get('kind', ['output'])[0]
                        if (not result or query.get('id', [''])[0] != result['id']
                                or kind not in ('original', 'output')):
                            raise ValueError('降噪结果已过期，请重新处理')
                        content = images[kind]
                    self.reply(200, content, 'image/png')
                elif route.path == '/' or route.path.startswith('/assets/'):
                    path = (static / ('index.html' if route.path == '/' else route.path.lstrip('/'))).resolve()
                    if not path.is_relative_to(static) or not path.is_file():
                        self.reply(404, {'error': '前端资源不存在，请检查 app/dist 是否完整'})
                        return
                    self.reply(200, path.read_bytes(), mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
                elif route.path == '/api/tools/training-image':
                    query = parse_qs(route.query)
                    scan = get_training_scan(query['scan'][0])
                    index = int(query['index'][0])
                    path = scan.image(index)
                    _, modified, size = scan.files[index]
                    with thumbnail_slots:
                        preview = thumbnail_bytes(path, modified, size, edge=1024 if 'preview' in query else 128)
                    self.reply(200, preview, 'image/png')
                elif route.path == '/api/tools/status':
                    self.reply(200, dataset_tools.status())
                elif route.path == '/api/cleaning/status':
                    self.reply(200, cleaning.status())
                elif route.path == '/api/cleaning/result':
                    self.reply(200, cleaning.result(parse_qs(route.query)['id'][0]))
                elif route.path == '/api/cleaning/image':
                    query = parse_qs(route.query)
                    with thumbnail_slots:
                        mime, content = cleaning.image(query['id'][0], int(query['index'][0]), 'thumb' in query)
                    self.reply(200, content, mime)
                elif route.path == '/api/cleaning/diff':
                    query = parse_qs(route.query)
                    with thumbnail_slots:
                        image, stats = cleaning.diff(query['id'][0], int(query['a'][0]), int(query['b'][0]))
                    self.reply(200, {**stats, 'image': 'data:image/png;base64,' + base64.b64encode(image).decode('ascii')})
                elif route.path == '/api/lora/files':
                    requested = parse_qs(route.query).get('directory', [str(LORA_OUTPUT_DIR)])[0]
                    folder = Path(requested).expanduser().resolve()
                    changes = plan_renames(folder)
                    files = sorted(path.name for path in folder.iterdir()
                                   if path.is_file() and path.suffix.lower() == '.safetensors')
                    self.reply(200, {'directory': str(folder), 'files': files,
                                     'changes': changes, 'prompts': generate_lora_tags(folder)})
                elif route.path.startswith('/api/danbooru/'):
                    path = DANBOORU_FILES.get(route.path)
                    if not path or not path.is_file():
                        self.reply(404, {'error': '找不到指定版本的 Danbooru 词表'})
                        return
                    self.reply(200, path.read_bytes(), 'text/csv; charset=utf-8')
                elif route.path == '/api/exports':
                    self.reply(200, list_exports(directory))
                elif route.path == '/api/exports/detail':
                    query = parse_qs(route.query)
                    self.reply(200, export_detail(query['runDir'][0], query['outputDir'][0], directory))
                elif route.path == '/api/datasets':
                    with mutex:
                        thumbnails = {}
                        listing = list_datasets(directory, thumbnails=thumbnails)
                        dataset_thumbnails.clear()
                        dataset_thumbnails.update(thumbnails)
                    self.reply(200, listing)
                elif route.path == '/api/datasets/thumbnail-options':
                    requested = parse_qs(route.query).get('runDir', [''])[0]
                    group = digest(requested)
                    names = {'head': '头部', 'upper': '腰上', 'knees': '膝盖以上',
                             'eyes_calf': '眼睛到小腿', 'lower': '下半身', 'manual': '手动'}
                    with mutex:
                        crops, automatic = dataset_thumbnail_options(requested, directory)
                        crop_previews[group] = {
                            key: (Path(requested), [(working, box)])
                            for key, (_, _, working, box) in crops.items()
                        }
                        if automatic:
                            crop_previews[group]['auto'] = (Path(requested), automatic)
                    auto_url = f'/api/datasets/thumbnail?group={group}&id=auto' if automatic else None
                    self.reply(200, {'autoUrl': auto_url, 'options': [
                        {'id': key, 'name': f'{name} · {names.get(kind, kind)}',
                         'url': f'/api/datasets/thumbnail?group={group}&id={key}'}
                        for key, (name, kind, _, _) in crops.items()
                    ]})
                elif route.path == '/api/datasets/thumbnail':
                    # 设置弹窗与主页列表独立登记，刷新列表不会中断裁片预览。
                    query = parse_qs(route.query)
                    key = query.get('id', [''])[0]
                    group = query.get('group', [''])[0]
                    with mutex:
                        entry = (crop_previews.get(group, {}) if group else dataset_thumbnails).get(key)
                    if entry:
                        folder, images = entry
                        with thumbnail_slots:
                            for relative, box in images:
                                try:
                                    path = asset(folder, relative)
                                    stat = path.stat()
                                    thumbnail = thumbnail_bytes(path, stat.st_mtime_ns, stat.st_size, box)
                                except (OSError, ValueError, Image.DecompressionBombError):
                                    continue
                                self.reply(200, thumbnail, 'image/png')
                                return
                    self.reply(404, {'error': '没有可用的裁片'})
                elif directory is None and route.path == '/api/state':
                    self.reply(200, {'version': 1, 'config': {**DEFAULTS, **template}, 'sources': {},
                                     'updated_at': 0, 'datasetLoaded': False})
                elif route.path == "/api/state":
                    with mutex:
                        run = load_run(directory)
                        compact = parse_qs(route.query).get('compact') == ['1']
                        images, extra_sources = index_images(run)
                        snapshot = AuditSnapshot(run) if compact and 'tag_audit' in run.data else None
                        data = run.data
                        if snapshot:
                            data['auditVersion'] = snapshot.version
                        data.pop('incremental_batch', None)
                        data.pop('last_incremental', None)
                        data.pop('incremental_files', None)
                        data.pop('deleted_sources', None)
                        data.pop('deleted_thumbnail', None)
                        if undo := data.get('source_delete_undo'):
                            data['source_delete_undo'] = {key: undo[key] for key in ('id', 'source', 'relative')}
                        if run.base_data is not None:
                            for key in ('id', 'directory', 'recursive', 'skipped', 'redo', 'redo_baseline'):
                                data.pop(key, None)
                        if 'tag_audit' in data or system['model_settings'] is not None:
                            audit = audit_view(run, compact=compact)
                            if system['model_settings'] is not None:
                                audit.setdefault('findings', [])
                                audit.setdefault('batches', [])
                                options = audit.get('options', {})
                                if 'externalConcurrency' not in options:
                                    options.pop('concurrency', None)
                                audit['options'] = audit_options(options)
                                audit['costumeDescriptionModel'] = external_model(run)
                            data['tag_audit'] = audit
                        data['datasetLoaded'] = True
                        # 只向页面提供各位置的覆盖提示，不重复传输历史文件清单。
                        history = data.pop('export_history', {})
                        data.pop('export_snapshot', None)
                        history[data.setdefault('export_dir', run.config['output_dir'])] = data
                        data['export_locations'] = {
                            path: {'count': len(record.get('exports', {})), 'pending': bool(record.get('export_pending'))}
                            for path, record in history.items()
                        }
                        if batch := data.get('tag_edit_undo'):
                            data['tag_edit_undo'] = {'id': batch['id'], 'mode': batch['mode'],
                                                     'count': len(batch['rows'])}
                        for source in [*data["sources"].values(), *extra_sources]:
                            source['undetected'] = is_undetected(source)
                            source['candidates'] = [c for c in source.get('candidates', []) if c['status'] != 'rejected']
                            if compact:
                                source.pop('history', None)
                            for candidate in source.get("candidates", []):
                                if compact:
                                    candidate.pop('tag_history', None)
                                    candidate.pop('box_history', None)
                                candidate["tag_current"] = run.current_tag(source, candidate) if source.get("prepare_key") else False
                                candidate.pop('contentRating', None)
                                if tag := candidate.get('tag'):
                                    tag.update(working_tags(tag))
                        if extra_sources:
                            # 首次分档只需样本和状态，不把主数据集的模型分数、编辑历史再次发给页面。
                            data['incremental']['baseSources'] = [export_source_summary(s) for s in extra_sources]
                        review_images, audit_snapshot = images, snapshot
                    self.reply(200, data)
                elif route.path == "/api/job":
                    with mutex:
                        data = dict(job)
                        data['detectionDevice'] = detection_device()
                        if data.get('action') == 'start_audit' and data['status'] == 'running':
                            data['stopping'] = audit_stop.is_set()
                        else:
                            data.pop('auditModels', None)
                        if data['action'] in CROP_JOBS and data['status'] == 'running':
                            data['stopping'] = crop_stop.is_set()
                    if directory is not None and data.get('action') == 'start_tag' and not data.get('explicitTagging'):
                        run = load_run(directory)
                        samples = [(s, c) for s in run.data["sources"].values() if s.get("active", True)
                                   for c in s["candidates"] if c["status"] == "accepted"]
                        data.update(total=len(samples), done=sum(run.current_tag(s, c)
                                    and asset(directory, c["tag"]["image"]).is_file() for s, c in samples))
                    self.reply(200, data)
                elif directory is not None and route.path == "/image":
                    with mutex:
                        if review_images is None or review_images.scope != (directory, incremental_id):
                            # 直接打开图片链接时也可使用，首次请求后与其他图片共用索引。
                            review_images, _ = index_images(load_run(directory))
                            audit_snapshot = None
                        images = review_images
                    kind, path, stat, box, cacheable = images.lookup(route.query)
                    if kind in ('thumbnail', 'tag_thumbnail'):
                        with thumbnail_slots:
                            edge = 192 if kind == 'tag_thumbnail' else 128
                            thumbnail = thumbnail_bytes(path, stat.st_mtime_ns, stat.st_size, box, edge)
                        self.reply(200, thumbnail, "image/png", cache_image=cacheable)
                    elif kind == 'crop':
                        with Image.open(path) as image:
                            with ImageOps.exif_transpose(image) as oriented:
                                with oriented.crop(validate_box(box, oriented.size)) as crop:
                                    self.reply(200, png_bytes(crop.convert('RGBA')), "image/png", cache_image=cacheable)
                    else:
                        self.reply(200, path.read_bytes(), mimetypes.guess_type(path.name)[0] or "image/png",
                                   cache_image=cacheable)
                else:
                    self.reply(404, {"error": "未找到页面"})
            except (ValueError, KeyError, OSError) as error:
                self.reply(400, {"error": str(error)})

        def do_POST(self):
            nonlocal directory, incremental_id, review_images, audit_snapshot
            # A local website cannot trigger edits, model calls or arbitrary file writes.
            if not self.valid_host() or self.headers.get("X-Review-Token") != token:
                self.reply(403, {"error": "审核会话无效，请刷新页面"})
                return
            if not self.path.startswith('/api/danbooru/') and self.path not in ("/api/settings", "/api/edit", '/api/lora/rename',
                                 '/api/datasets/select-directory', '/api/datasets/import', '/api/datasets/open',
                                 '/api/datasets/delete', '/api/datasets/copyright',
                                 '/api/datasets/incremental', '/api/datasets/incremental/open',
                                 '/api/datasets/incremental/discard',
                                 '/api/cleaning/model', '/api/cleaning/download', '/api/cleaning/start',
                                 '/api/cleaning/save', '/api/cleaning/cancel',
                                 '/api/denoise/start', '/api/denoise/models', '/api/tag-audit/feature',
                                 '/api/scunet/start', '/api/audit/models',
                                 '/api/detection-models/status', '/api/detection-models/download',
                                 '/api/forge/unload-checkpoint',
                                 '/api/tools/training-tags', '/api/tools/training-description', '/api/tools/training-triggers',
                                 '/api/tools/scan', '/api/tools/training-scan', '/api/tools/preview',
                                 '/api/tools/execute', '/api/tools/cancel'):
                self.reply(404, {"error": "接口不存在"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                limit = 28 * 1024 * 1024 if self.path in ('/api/denoise/start', '/api/scunet/start') else 1024 * 1024
                if not 0 < length <= limit:
                    raise ValueError("请求大小无效")
                data = json.loads(self.rfile.read(length))
                if not isinstance(data,dict):
                    raise ValueError('请求必须为对象')
                if self.path.startswith('/api/danbooru/'):
                    action = self.path.removeprefix('/api/danbooru/')
                    result = crawl(action, data)
                    if action == 'original':
                        self.reply(200, *result)
                    else:
                        self.reply(200, result)
                    return
                if self.path.startswith('/api/detection-models/'):
                    self.reply(200, detection_models(data, self.path.endswith('/download')))
                    return
                if self.path in ('/api/cleaning/model', '/api/cleaning/download'):
                    self.reply(200, cleaning_model_status(external_proxy(), self.path.endswith('/download')))
                    return
                if self.path.startswith('/api/cleaning/'):
                    if self.path.endswith('/start') and not cleaning_model_status(external_proxy())['ready']:
                        raise ValueError('SSCD 模型缺失或校验失败，请重新下载')
                    with mutex:
                        if self.path.endswith('/start'):
                            status = cleaning.start(data, current=directory)
                        elif self.path.endswith('/save'):
                            if data.get('inPlace') and job['status'] == 'running':
                                raise ValueError('请等待数据集任务完成后再原地去重')
                            status = cleaning.save(data)
                        else:
                            status = cleaning.cancel(data)
                    self.reply(202, status)
                    return
                if self.path == '/api/audit/models':
                    self.reply(200, {'models': list_audit_models(data, external_proxy())})
                    return
                if self.path in ('/api/denoise/start', '/api/denoise/models'):
                    action = 'denoise' if self.path.endswith('/start') else 'denoise_models'
                    self.reply(202, start_denoise(action, data))
                    return
                if self.path == '/api/scunet/start':
                    self.reply(202, start_scunet(data))
                    return
                if self.path == '/api/forge/unload-checkpoint':
                    with mutex:
                        if job['status'] == 'running':
                            raise ValueError('已有任务正在运行，请等待完成后再卸载 Forge 模型')
                        ForgeClient({**DEFAULTS, **template}).unload_checkpoint()
                    self.reply(200, {'ok': True})
                    return
                if self.path == '/api/tag-audit/feature':
                    action = data.get('action')
                    if action not in ('save_feature', 'delete_feature'):
                        raise ValueError('未知特征操作')
                    with mutex:
                        requested = data.get('runDir')
                        if directory is None or not isinstance(requested, str) or Path(requested).resolve() != directory:
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可编辑特征')
                        with run_lock(directory):
                            result = edit_feature(editable_run(data), data)
                    self.reply(200, {'ok': True, 'result': result})
                    return
                if self.path == '/api/settings':
                    if settings_path is None:
                        raise ValueError('当前入口不支持网页设置')
                    with mutex:
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可保存设置')
                        updated = save_settings(data, {**template, **system}, settings_path)
                        system.update({key: updated.pop(key) for key in SYSTEM_DEFAULTS})
                        template.update(updated)
                        self.reply(200, settings_info({**template, **system}))
                    return
                if self.path == '/api/tools/training-scan':
                    self.reply(200, scan_training(data))
                    return
                if self.path == '/api/tools/training-tags':
                    result, scan = training_snapshot(data.get('input_dir'), data.get('runDir'), directory,
                                                     model_settings=system['model_settings'])
                    for image in result['images']:
                        image['tags'] = caption_tags(image['tags'])
                    scan_id = secrets.token_urlsafe(24)
                    with mutex:
                        if len(training_scans) >= 4:
                            training_scans.pop(next(iter(training_scans)))
                        training_scans[scan_id] = scan
                    self.reply(200, {**result, 'id': scan_id})
                    return
                if self.path in ('/api/tools/training-description', '/api/tools/training-triggers'):
                    scan = get_training_scan(data.get('scan'))
                    self.reply(200, training_request(scan, data, directory, external_proxy(),
                                                     describe=self.path.endswith('training-description'),
                                                     model_settings=system['model_settings']))
                    return
                if self.path.startswith('/api/tools/'):

                    actions = {'scan': scan_files, 'preview': dataset_tools.preview,
                               'execute': dataset_tools.execute, 'cancel': lambda _: dataset_tools.cancel()}
                    with mutex:
                        self.reply(200, actions[self.path.rsplit('/', 1)[1]](data))
                    return
                if self.path == '/api/lora/rename':
                    requested = data.get('directory')
                    expected = data.get('changes')
                    if not isinstance(requested, str) or not requested.strip():
                        raise ValueError('请选择 LoRA 目录')
                    if not isinstance(expected, list):
                        raise ValueError('请先刷新重命名预览')
                    with mutex:
                        changed = rename_files(requested, expected)
                    self.reply(200, {'ok': True, 'renamed': len(changed)})
                    return
                if self.path == '/api/datasets/select-directory':
                    self.reply(200, {'directory': select_dataset_directory()})
                    return
                if self.path == '/api/datasets/copyright':
                    with mutex:
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可修改数据集设置')
                        update_dataset_copyright(data.get('runDir'), data.get('copyright'), directory,
                                                 danbooru_date=data.get('danbooru_date'),
                                                 input_dir=data.get('input_dir'),
                                                 thumbnail_choice=data.get('thumbnailChoice'))
                    self.reply(200, {'ok': True})
                    return
                if self.path == '/api/datasets/delete':
                    with mutex:
                        if cleaning.busy() or dataset_tools.status()['status'] in ('preparing', 'running'):
                            raise ValueError('数据集工具任务正在运行，完成后可删除数据集')
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可删除数据集')
                        requested = data.get('runDir')
                        delete_dataset(requested, directory)
                        cleared = directory is not None and directory.resolve() == Path(requested).resolve()
                        if cleared:
                            directory = None
                            incremental_id = None
                            job.update(id=None, status='idle', action=None, errors=[], count=None, auditStage='', auditProgress=None)
                    self.reply(200, {'ok': True, 'currentDeleted': cleared})
                    return
                if self.path.startswith('/api/datasets/incremental'):
                    with mutex:
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可处理增量数据')
                        requested = data.get('runDir')
                        if not isinstance(requested, str) or requested not in {d['runDir'] for d in list_datasets(directory)['datasets']}:
                            raise ValueError('数据集不存在，请刷新列表')
                        selected = Path(requested)
                        with run_lock(selected):
                            run = load_run(selected, main=True)
                            if self.path.endswith('/discard'):
                                discard_incremental_redo(run, data.get('id'))
                                changed = selected == directory and incremental_id == data.get('id')
                                if changed:
                                    incremental_id = None
                                    job.update(id=None, status='idle', action=None, errors=[])
                                self.reply(200, {'ok': True, 'currentChanged': changed})
                                return
                            if self.path.endswith('/open'):
                                info = resume_incremental(run, data.get('id'))
                            else:
                                info = add_incremental(run, data.get('directory'), data.get('recursive', False))
                        directory, incremental_id = selected, info['id']
                        job.update(id=None, status='idle', action=None, errors=[], count=None, auditStage='', auditProgress=None)
                    self.reply(200, {'ok': True, 'runDir': requested, 'incremental': info})
                    return
                if self.path in ('/api/datasets/import', '/api/datasets/open'):
                    with mutex:
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可切换数据集')
                        if self.path == '/api/datasets/import':
                            config = import_config(data, template)
                            selected = Path(config['run_dir'])
                            with run_lock(selected):
                                if not (selected / 'manifest.json').is_file():
                                    Run(selected, {'version': 1, 'config': config, 'sources': {}}).save()
                                imported = load_run(selected, main=True)
                                if imported.data.get('incremental_batch', {}).get('export_pending'):
                                    raise ValueError('增量更新已中断，请先继续本批更新')
                                imported.config.update(crop_mode=config['crop_mode'], import_captions=config['import_captions'],
                                                       recursive=config['recursive'])
                                if 'copyright' in data:
                                    imported.config['copyright'] = config['copyright']
                                imported.ensure_tag_files()
                                imported.save()
                        else:
                            requested = data.get('runDir')
                            known = {item['runDir'] for item in list_datasets(directory)['datasets']}
                            if requested not in known:
                                raise ValueError('数据集不存在，请刷新列表')
                            selected = Path(requested)
                            with run_lock(selected):
                                imported = load_run(selected, main=True)
                                imported.ensure_tag_files()
                        directory = selected
                        incremental_id = None
                        job.update(id=None, status='idle', action=None, errors=[], count=None, auditStage='', auditProgress=None)
                        if not imported.data.get('incremental_batch', {}).get('export_pending'):
                            start_job('sync_sources')
                    self.reply(202, {'ok': True, 'runDir': str(directory)})
                    return
                if directory is None:
                    raise ValueError('请先打开数据集')
                if data.get("action") == "open_workdir":
                    os.startfile(directory)
                    self.reply(200, {"ok": True, "result": {}})
                    return
                action = data.get('action')
                if action == 'stop_crop':
                    with mutex:
                        check_scope(data)
                        if job['action'] not in CROP_JOBS or job['singleSource'] or job['id'] != data.get('jobId'):
                            raise ValueError('批量裁切任务已变化，请刷新后重试')
                        if job['status'] == 'running':
                            crop_stop.set()
                    self.reply(200, {'ok': True, 'result': {}})
                    return
                if action == 'stop_audit':
                    with mutex:
                        if job['action'] != 'start_audit' or job['id'] != data.get('jobId'):
                            raise ValueError('检查任务已变化，请刷新后重试')
                        if job['status'] == 'running':
                            audit_stop.set()
                    self.reply(200, {'ok': True, 'result': {}})
                    return
                if action == 'preview_export':
                    with mutex:
                        if data.get('runDir') != str(directory):
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可预览导出清单')
                        options = data.get('exportSettings')
                        if not isinstance(options, dict):
                            raise ValueError('导出设置无效')
                        result = editable_run(data).preview_export(options)
                    self.reply(200, {'ok': True, 'result': result})
                    return
                if action == 'describe_costume':
                    with mutex:
                        requested = data.get('runDir')
                        if directory is None or not isinstance(requested, str) or Path(requested).resolve() != directory:
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        if job['status'] == 'running':
                            raise ValueError('任务正在运行，完成后可生成服装描述')
                        run = editable_run(data)
                        external = data.get('externalConsent')
                        credential = data.get('credential')
                        if external is not None:
                            options, api_key = confirmed_external_model(external_model(run), external, credential)
                        else:
                            if credential is not None:
                                raise ValueError('请确认外部模型发送范围')
                            options, api_key = validate_model_options(audit_options(data.get('audit'))), None
                        reference = prepare_costume_reference(run, data.get('costumeReference'))
                        reference_source, candidate = run.locate(reference['source'], reference['candidate'])
                        if external is not None:
                            check_external_images(run, (reference_source, candidate))
                        proxy = external_proxy() if external is not None else None
                        reference_image = image_part(asset(run.directory, candidate['tag']['image']))
                    description = describe_costume(reference_image, options, use_generation_defaults=external is None,
                                                   api_key=api_key, proxy=proxy)
                    self.reply(200, {'ok': True, 'result': {'description': description}})
                    return
                preview = action == 'preview_external_audit'
                if preview:
                    action = data.get('auditAction')
                    if action not in ('start_audit', 'start_costume_audit', 'start_specialty_audit', 'retry_audit_samples'):
                        raise ValueError('外部检查预览类型无效')
                    data['action'] = action
                if action in ('start_audit', 'start_costume_audit', 'start_specialty_audit',
                              'retry_audit_samples', 'retry_audit_failed'):
                    data['previewExternal'] = preview
                if action == 'start_specialty_audit':
                    result = start_job(action, specialty_request=data, request=data)
                    self.reply(200 if preview else 202, {'ok': True, 'result': result or {}})
                    return
                if action in ('start_tag', 'export', 'sync_sources', 'start_upscale', 'start_detect',
                              'start_audit', 'retry_audit_failed', 'retry_audit_samples', 'start_costume_audit'):
                    retry = None
                    feature_id = data.get('featureId')
                    if action == 'retry_audit_samples':
                        retry_status = data.get('retryStatus')
                        retry_category = data.get('retryCategory', 'anomaly')
                        if (retry_category not in ('anomaly', 'feature', 'costume')
                                or retry_status not in ('failed', 'uncertain')
                                or (retry_category != 'anomaly' and retry_status != 'failed')):
                            raise ValueError('检查重试状态无效')
                        target = data.get('retrySample')
                        if target is not None:
                            if not isinstance(target, dict) or any(
                                    not isinstance(target.get(key), str) or not target[key]
                                    for key in ('source', 'candidate')):
                                raise ValueError('要重试的样本无效')
                            target = (target['source'], target['candidate'])
                        round_id = data.get('auditRunId')
                        if retry_category != 'anomaly' and (not isinstance(round_id, str) or not round_id):
                            raise ValueError('请提供要重试的检查轮次')
                        if retry_category == 'feature':
                            if not isinstance(feature_id, str) or not feature_id:
                                raise ValueError('请选择要重试的特征')
                            retry = AuditRetry(retry_status, target, retry_category, feature_id, round_id)
                            feature_id = None
                        else:
                            retry = AuditRetry(retry_status, target, retry_category, round_id=round_id)
                    elif action == 'retry_audit_failed':
                        retry = AuditRetry('failed')
                    elif action in ('start_audit', 'start_costume_audit'):
                        retry_failed = data.get('retryFailed', False)
                        if type(retry_failed) is not bool:
                            raise ValueError('失败重试参数无效')
                        if retry_failed:
                            retry = AuditRetry('failed')
                    if action in ('retry_audit_failed', 'retry_audit_samples'):
                        action = 'start_audit'
                    batch = (preview or data.get('externalBatch') is True or data.get('externalConsent') is not None
                             or data.get('credential') is not None)
                    result = start_job(
                        action, data.get('group'), data.get('source'), data.get('tagging'),
                        data.get('replaceConfirmed', False), data.get('audit'), feature_id, audit_retry=retry,
                        costume_selection=data.get('costumeReference'), costume_description=data.get('costumeDescription'),
                        feature_ids=data.get('featureIds'), batch_request=data if batch else None,
                        request=data)
                    self.reply(200 if preview else 202, {"ok": True, "result": result or {}})
                    return
                with mutex, run_lock(directory):
                    if job["status"] == "running":
                        raise ValueError("任务正在运行，完成后可继续编辑")
                    run = editable_run(data)
                    action = data["action"]
                    if action in ('apply_audit', 'ignore_audit', 'undo_audit'):
                        can_patch = (audit_snapshot and review_images.scope == (directory, incremental_id)
                                     and audit_snapshot.matches(run, data) and review_images.unchanged())
                        result = edit_audit(run, data)
                        if can_patch:
                            patch = audit_snapshot.patch(run, data)
                            if patch:
                                result['auditPatch'] = patch
                    elif action in ('save_local_only', 'save_external_filter', 'save_costume_description_model', 'save_costume_reference',
                                    'save_specialty_scope', 'save_specialty_review'):
                        requested = data.get('runDir')
                        if not isinstance(requested, str) or Path(requested).resolve() != run.directory:
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        if action == 'save_local_only':
                            result = save_local_only(run, data)
                        elif action == 'save_external_filter':
                            result = save_external_filter(run, data['externalFilter'])
                        elif action == 'save_costume_description_model':
                            if system['model_settings'] is not None:
                                raise ValueError('模型已由通用设置管理，请刷新页面')
                            result = save_costume_description_model(run, data['modelOptions'], data.get('externalFilter'))
                        elif action == 'save_costume_reference':
                            result = save_confirmed_costume_reference(run, data.get('costumeReference'),
                                                                      data.get('costumeDescription'))
                        elif action == 'save_specialty_scope':
                            result = save_specialty_scope(run, data)
                        else:
                            result = save_specialty_review(run, data)
                    elif action == 'clear_audit_results':
                        requested = data.get('runDir')
                        if not isinstance(requested, str) or Path(requested).resolve() != run.directory:
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        result = clear_audit_results(run, data.get('status'), data.get('category'),
                                                     data.get('auditRunId'))
                    elif action == 'filter_tagging':
                        result = apply_filters(run, data)
                    elif action == 'restore_captions':
                        if data.get('replaceConfirmed') is not True:
                            raise ValueError('请确认重新导入源 TXT 并替换工作标签')
                        result = restore_captions(run)
                    elif action == "crop":
                        result = run.change_crop(data["source"], data.get("candidate"), data.get("box"), data.get("status"))
                    elif action == 'delete_crop':
                        run.delete_crop(data['source'], data.get('candidate'))
                        result = {}
                    elif action in ('delete_source', 'undo_delete_source'):
                        if data.get('runDir') != str(run.directory):
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        if action == 'delete_source':
                            if run.data['updated_at'] != data.get('updatedAt'):
                                raise ValueError('数据集已变化，请刷新后重新确认删除')
                            delete_source(run, data.get('source'))
                        else:
                            undo_delete_source(run, data.get('batchId'))
                        review_images = audit_snapshot = None
                        result = {}
                    elif action in ('crop_subject', 'restore_original'):
                        replace_source_image(run, run.locate(data['source']), data.get('box'), action == 'restore_original')
                        result = {}
                    elif action == "scale":
                        source = run.locate(data['source'])
                        if run.config.get('crop_mode') == 'prepared' and not source.get('manual_processing'):
                            raise ValueError('成品数据集保留导入尺寸')
                        if data['scale'] != 1 and model_setup:
                            model_setup(run.config)
                        upscale_source(run, source, data['scale'])
                        source['scale_override'] = data['scale']
                        run.save()
                        result = {}
                    elif action == "person":
                        run.select_person(data["source"], data["index"])
                        result = {}
                    elif action == "accept_source":
                        source = run.locate(data["source"])
                        for candidate in source["candidates"]:
                            if candidate["status"] == "pending":
                                run.change_crop(source["id"], candidate["id"], status="accepted")
                        result = {}
                    elif action == 'undo_tag_edit':
                        if data.get('runDir') != str(run.directory):
                            raise ValueError('当前数据集已变化，请刷新后重试')
                        result = run.undo_tag_edit(data.get('batchId'))
                    elif action in ("tags", "preview_tags"):
                        result = run.edit_tags(data["selections"], data["operation"], preview=action == "preview_tags")
                    elif action == "drop_tags":
                        tags = data["tags"]
                        if not isinstance(tags, list) or any(not isinstance(t, str) for t in tags):
                            raise ValueError("清理标签必须是列表")
                        run.data["drop_tags_override"] = tags
                        run.save()
                        result = {}
                    else:
                        raise ValueError("未知操作")
                self.reply(200, {"ok": True, "result": result})
            except DanbooruError as error:
                self.reply(400, {"error": str(error), "code": error.code})
            except Exception as error:
                self.reply(400, {"error": str(error)})

    class ReviewServer(ThreadingHTTPServer):
        def server_close(self):
            if crawler is not None:
                crawler.tasks.close()
            super().server_close()
    return ReviewServer(("127.0.0.1", port), Handler)


def serve(directory, port=8765, open_browser=True, frontend_port=None, config=None, model_setup=None, settings_path=None,
          crop_stop=None):
    server = make_server(directory, port, config, model_setup, settings_path, crop_stop)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    frontend = None
    try:
        frontend = start_frontend(server.server_port, frontend_port, open_browser)
        while thread.is_alive():
            if frontend is not None and frontend.poll() is not None:
                raise ValueError(f'前端开发服务已退出，退出码：{frontend.returncode}')
            thread.join(timeout=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        stop_frontend(frontend)
        server.shutdown()
        server.server_close()
        thread.join()
