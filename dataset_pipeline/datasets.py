"""Local dataset discovery and isolated import configurations."""
import copy
import hashlib
import json
import re
import shutil
import tempfile
import time
import uuid
from collections import Counter
from concurrent.futures import CancelledError
from pathlib import Path

from PIL import Image, ImageOps

from . import ROOT
from .core import (DANBOORU_DATES, DEFAULTS, EXTENSIONS, Run, asset, digest, file_digest, inside,
                   parse_caption_tags, prune_references, restore_references, run_lock, upscale_cache_key,
                   upscale_rgb, validate_config)
from .geometry import area, iou, validate_box


def _read_dataset(manifest):
    # 主页管理只读取记录，避免把工作 TXT 的外部改动一并写入。
    data = json.loads(manifest.read_text(encoding='utf-8'))
    if data.get('version') != 1:
        raise ValueError('不支持的运行记录版本')
    return Run(manifest.parent, data)


def _head_crops(run):
    # 按源图和裁片标识固定顺序，保留候选以便首张丢失或损坏时回退。
    images = []
    for _, source in sorted(run.data['sources'].items()):
        if not source.get('active', True) or not source.get('prepare_key'):
            continue
        for candidate in sorted(source.get('candidates', []), key=lambda item: item['id']):
            kind = candidate['kind']
            if candidate['status'] != 'accepted' or not candidate.get('box') or kind == 'full':
                continue
            if kind != 'head' and 'head' not in candidate.get('aliases', []):
                continue
            tag = candidate.get('tag')
            if tag and tag.get('image') and tag.get('key') and run.current_tag(source, candidate):
                images.append((tag['image'], None))
    return images


def _thumbnail_crops(run):
    # 手动裁框删除后编号可复用，连同工作图和坐标一起标识用户选中的裁片。
    for source in run.data['sources'].values():
        if not source.get('active', True) or not source.get('working'):
            continue
        for crop in source['candidates']:
            if crop['kind'] == 'full' or crop['status'] != 'accepted' or not crop.get('box'):
                continue
            key = digest([source['id'], source['working'], crop['id'], crop['box']])
            yield key, source, crop


def dataset_thumbnail_options(requested, current=None):
    if requested not in {item['runDir'] for item in list_datasets(current)['datasets']}:
        raise ValueError('数据集不存在，请刷新列表')
    run = _read_dataset(Path(requested) / 'manifest.json')
    crops = {key: (source['relative'], crop['kind'], source['working'], tuple(crop['box']))
             for key, source, crop in _thumbnail_crops(run)}
    return crops, _head_crops(run)


def _dataset_runs(current, requested=None):
    directories = set((ROOT / 'runs').glob('*/manifest.json'))
    if current is not None:
        directories.add(Path(current) / 'manifest.json')
    for manifest in sorted(directories):
        if requested is not None and str(manifest.parent) != requested:
            continue
        try:
            yield _read_dataset(manifest)
        except (OSError, ValueError, KeyError):
            continue


def list_datasets(current=None, *, thumbnails=None):
    datasets = []
    for run in _dataset_runs(current):
        thumbnail = None
        choice = run.data.get('thumbnail_choice')
        if thumbnails is not None:
            images = _head_crops(run)
            if choice:
                for key, source, crop in _thumbnail_crops(run):
                    if key == choice:
                        images.insert(0, (source['working'], tuple(crop['box'])))
                        break
            if images:
                thumbnail = digest([str(run.directory), images])
                thumbnails[thumbnail] = (run.directory, images)
        reason = incremental_unavailable(run)
        datasets.append({'runDir': str(run.directory), 'inputDir': run.config['input_dir'],
                         'recursive': run.config.get('recursive', True),
                         'canAddIncremental': not reason, 'incrementalUnavailable': reason,
                         **({'incremental': incremental_info(run.data)} if 'incremental_batch' in run.data else {}),
                         **({'lastIncremental': incremental_info(run.data)}
                            if 'last_incremental' in run.data and 'incremental_batch' not in run.data else {}),
                         'thumbnail': thumbnail, 'thumbnailChoice': choice,
                         'name': run.config['identity'] or Path(run.config['input_dir']).name,
                         'cropMode': run.config.get('crop_mode', 'auto'),
                         'copyright': run.config['copyright'],
                         'danbooru_date': run.config['danbooru_date'],
                         'outputDir': run.config['output_dir'],
                         'deletable': deletion_paths(run) is not None})
    return {'datasets': datasets, 'currentRunDir': str(current) if current else None, 'danbooru_dates': DANBOORU_DATES}


def incremental_unavailable(run):
    if 'incremental_batch' in run.data:
        return '请先完成当前增量批次'
    if 'export_pending' in run.data:
        return '上次导出中断，请先重新导出'
    active = [s for s in run.data['sources'].values() if s.get('active', True)]
    if not any(not s.get('error') and s.get('prepare_key') and c['status'] == 'accepted'
               and run.current_tag(s, c) and c['tag']['tags'] for s in active for c in s.get('candidates', [])):
        return '请先完成原数据集打标'
    if not run.config['identity'] and len({s['group'] for s in active}) != 1:
        return '原数据集包含多个角色，无法确定新增图片的角色'
    return ''


def incremental_info(data):
    batch = data.get('incremental_batch') or data['last_incremental']
    return {'id': batch['id'], 'directory': batch['directory'],
            'count': len(batch['sources'] if 'sources' in batch else batch['source_ids']),
            'redo': batch.get('redo', False), 'pending': 'export_pending' in batch,
            'skipped': batch['skipped'], 'hasExport': bool(data.get('exports'))}


def _initialize_image(source, fingerprint, original, size):
    full = {'id': 'full', 'kind': 'full', 'box': None, 'aliases': [], 'status': 'accepted'}
    source.pop('proposal_version', None)
    source.update(fingerprint=fingerprint, original=original, working=original, scale=1,
                  original_size=size, working_size=size, prepare_key=digest([fingerprint, 'import-v1']),
                  candidates=[full], detection={'persons': [], 'heads': []}, notes=[])
    return full


def add_incremental(run, directory, recursive):
    """只登记本次扫描的新图片。后续处理以工作副本为源，不依赖新增目录继续存在。"""
    reason = incremental_unavailable(run)
    if reason:
        raise ValueError(reason)
    if not isinstance(directory, str) or not directory.strip() or type(recursive) is not bool:
        raise ValueError('请选择新增素材目录及子目录范围')
    folder = Path(directory.strip()).expanduser().resolve()
    if not folder.is_dir():
        raise ValueError(f'新增素材目录不存在：{folder}')
    validate_config({**run.config, 'input_dir': str(folder)})
    for output in [run.data.get('export_dir', run.config['output_dir']), *run.data.get('export_history', {})]:
        if inside(folder, output) or inside(output, folder):
            raise ValueError('新增素材目录不能与导出目录重叠')
    active = [s for s in run.data['sources'].values() if s.get('active', True)]
    group = run.config['identity'] or active[0]['group']
    known = {s.get('fingerprint') for s in active}
    batch_id = uuid.uuid4().hex
    batch_dir = asset(run.directory, f'original/incremental-{batch_id}')
    sources = {}
    skipped = 0
    entries = folder.rglob('*') if recursive else folder.iterdir()
    files = sorted(p for p in entries if p.is_file() and p.suffix.lower() in EXTENSIONS)
    if not files:
        raise ValueError('目录内没有支持的图片，请检查是否需要包含子目录')
    # 所有副本通过校验后才登记批次，坏图或复制失败不会留下半批待处理数据。
    with tempfile.TemporaryDirectory(dir=run.directory) as temporary:
        staging = Path(temporary) / 'images'
        for path in files:
            relative = path.relative_to(folder).as_posix()
            if not inside(path, folder):
                raise ValueError(f'图片路径越出新增目录：{relative}')
            fingerprint = file_digest(path)
            if fingerprint in known:
                skipped += 1
                continue
            known.add(fingerprint)
            source_id = digest(['incremental', batch_id, relative])[:20]
            copy_path = staging / source_id / path.name
            copy_path.parent.mkdir(parents=True)
            shutil.copyfile(path, copy_path)
            if file_digest(copy_path) != fingerprint:
                raise ValueError(f'复制时源图片发生变化：{relative}')
            try:
                with Image.open(copy_path) as image:
                    size = list(ImageOps.exif_transpose(image).size)
            except (OSError, ValueError) as error:
                raise ValueError(f'无法读取新增图片：{relative}，{error}') from error
            original = batch_dir / source_id / path.name
            source = {'id': source_id, 'relative': relative, 'source_path': str(original), 'group': group,
                      'import_path': str(path),
                      'active': True, 'managed_copy': True, 'manual_processing': True,
                      'preserve_filename': True, 'caption_name': path.with_suffix('.txt').name}
            _initialize_image(source, fingerprint, original.relative_to(run.directory).as_posix(), size)
            sources[source_id] = source
        if not sources:
            raise ValueError(f'所选目录的 {skipped} 张图片均已存在，没有新增素材')
        batch_dir.parent.mkdir(parents=True, exist_ok=True)
        staging.rename(batch_dir)
    batch = {'id': batch_id, 'directory': str(folder), 'recursive': recursive, 'sources': sources,
             'updated_at': time.time(), 'skipped': skipped}
    for key in ('tagging_options', 'drop_tags_override'):
        if key in run.data:
            batch[key] = copy.deepcopy(run.data[key])
    audit = run.data.get('tag_audit', {})
    if audit:
        batch['tag_audit'] = {'findings': [], 'batches': []}
        for key in ('options', 'externalFilter', 'costumeDescriptionModel'):
            if key in audit:
                batch['tag_audit'][key] = copy.deepcopy(audit[key])
    run.data.pop('last_incremental', None)
    run.data.pop('incremental_files', None)
    run.data['incremental_batch'] = batch
    run.save()
    return incremental_info(run.data)


def resume_incremental(run, batch_id):
    """打开未完成批次，或基于最近合并的当前样本新建一次可放弃的重做。"""
    if not isinstance(batch_id, str) or not batch_id:
        raise ValueError('请选择增量批次')
    if 'incremental_batch' in run.data:
        run.open_incremental(batch_id)
        return incremental_info(run.base_data)
    if run.data.get('last_incremental', {}).get('id') != batch_id:
        raise ValueError('最近增量批次已变化，请刷新列表')
    reason = incremental_unavailable(run)
    if reason:
        raise ValueError(reason)
    batch = copy.deepcopy(run.data['last_incremental'])
    sources = {sid: run.data['sources'][sid] for sid in batch.pop('source_ids')}
    batch.update(id=uuid.uuid4().hex, sources=copy.deepcopy(sources), redo=True, redo_baseline=digest(sources))
    # 在完整数据集页调整过的仅限本地标记也必须继续生效。
    local_only = [item for item in run.data.get('tag_audit', {}).get('localOnly', []) if item['source'] in sources]
    if local_only or 'tag_audit' in batch:
        batch.setdefault('tag_audit', {'findings': [], 'batches': []})['localOnly'] = local_only
    run.data['incremental_batch'] = batch
    run.open_incremental(batch['id'])
    for source in batch['sources'].values():
        for candidate in source['candidates']:
            if candidate.get('tag'):
                run.write_tag_file(candidate['tag'])
    run.save()
    return incremental_info(run.base_data)


def discard_incremental_redo(run, batch_id):
    batch = run.data.get('incremental_batch', {})
    if not batch or batch['id'] != batch_id or (not batch.get('redo') and batch['sources']):
        raise ValueError('增量批次已变化，请刷新列表')
    if 'export_pending' in batch:
        raise ValueError('更新已开始写入，请先完成中断的更新')
    del run.data['incremental_batch']
    run.save()
    # 放弃已经生效。仅移除本次登记过的隔离 TXT，不触碰用户放入工作目录的其他文件。
    captions = run.directory / 'captions' / batch_id
    if re.fullmatch('[0-9a-f]{32}', batch_id) and captions.resolve() == captions:
        for source in batch['sources'].values():
            for candidate in source['candidates']:
                if tag := candidate.get('tag'):
                    path = run.tag_file(tag)
                    if path.is_relative_to(captions) and path.suffix == '.txt':
                        try:
                            path.unlink(missing_ok=True)
                        except OSError:
                            # 编辑器仍占用文件时保留副本，避免界面继续引用已放弃的批次。
                            pass


def _completed_exports(current, requested=None):
    for run in _dataset_runs(current, requested):
        records = dict(run.data.get('export_history', {}))
        records[run.data.get('export_dir', run.config['output_dir'])] = run.data
        for path, record in records.items():
            batch = record.get('incremental_batch', {})
            if batch.get('redo') and 'export_pending' in batch:
                continue
            if record.get('exports') and 'export_pending' not in record:
                yield run, record.get('export_dir', path), record


def list_exports(current=None):
    items = [
        {'runDir': str(run.directory), 'outputDir': path,
         'name': run.config['identity'] or Path(run.config['input_dir']).name,
         'count': sum(1 for name in record['exports'] if not name.lower().endswith('.txt')),
         'exportedAt': record.get('export_snapshot', {}).get('exported_at')}
        for run, path, record in _completed_exports(current)
    ]
    return {'exports': sorted(items, key=lambda item: item['exportedAt'] or 0, reverse=True)}


def _legacy_export_tags(output, registered, files):
    # 旧记录没有频次快照，只读取登记过且内容仍与导出时一致的 TXT。
    counts = Counter()
    unavailable = 0
    for pair in files:
        relative = pair['caption']
        path = Path(output) / relative
        try:
            if not path.is_relative_to(output) or path.resolve() != path or not path.is_file():
                unavailable += 1
                continue
            content = path.read_bytes()
            if hashlib.sha256(content).hexdigest() != registered[relative]:
                unavailable += 1
                continue
            counts.update(parse_caption_tags(content.decode('utf-8-sig')))
        except (OSError, ValueError, RuntimeError):
            unavailable += 1
    return counts, unavailable


def export_detail(requested, output, current=None):
    for _, path, record in _completed_exports(current, requested):
        if path == output:
            break
    else:
        raise ValueError('找不到已导出的数据集，请刷新列表')

    # 以成功登记的相对路径还原配对和分档，保留 TXT 后缀大小写及用户设置的空档位。
    registered = record['exports']
    captions = {Path(name).with_suffix(''): name for name in registered if name.lower().endswith('.txt')}
    files = [{'image': name, 'caption': captions[Path(name).with_suffix('')]}
             for name in sorted(registered, key=str.casefold) if not name.lower().endswith('.txt')]
    snapshot = record.get('export_snapshot')
    settings = snapshot or record.get('export_settings', {})
    folders = Counter({f"{tier['repeat']}_{tier['name']}": 0 for tier in settings.get('tiers', [])})
    folders.update(pair['image'].rpartition('/')[0] for pair in files)
    unassigned = 0
    tiers = []
    for folder, count in folders.items():
        # 引入质量分档之前的导出可能保留角色目录或多层原始目录。
        tier = re.fullmatch(r'([1-9][0-9]*)_([^/]+)', folder)
        if tier:
            tiers.append({'name': tier[2], 'repeat': int(tier[1]), 'count': count})
        else:
            unassigned += count
    tiers.append({'name': '未分档', 'repeat': None, 'count': unassigned})

    detail = {'tiers': tiers, 'files': files, 'snapshot': bool(snapshot)}
    if snapshot:
        counts, unavailable = snapshot['tags'], 0
        detail.update(inputDir=snapshot['input_dir'], sourceCount=snapshot['source_count'],
                      copyright=snapshot['copyright'], dropTags=snapshot['drop_tags'])
    else:
        counts, unavailable = _legacy_export_tags(output, registered, files)
    detail['tags'] = [{'tag': tag, 'count': count} for tag, count in sorted(counts.items(), key=lambda p: (-p[1], p[0]))]
    detail['unavailable'] = unavailable
    return detail


def deletion_paths(run):
    directory = run.directory.resolve()
    output = Path(run.config['output_dir']).resolve()
    if (directory.parent != (ROOT / 'runs').resolve()
            or output.parent != (ROOT / 'dataset-ready').resolve()
            or directory.name != output.name or directory.name.startswith('.')
            or Path(run.config['run_dir']).resolve() != directory
            or not directory.is_relative_to(ROOT.resolve())
            or not output.is_relative_to(ROOT.resolve())):
        return None
    return directory, output


def delete_dataset(requested, current=None):
    """只清理项目内独立运行及其导出目录，保留输入素材与共享模型。"""
    known = {item['runDir'] for item in list_datasets(current)['datasets']}
    if not isinstance(requested, str) or requested not in known:
        raise ValueError('数据集不存在，请刷新列表')
    selected = Path(requested)
    for path in (selected, ROOT / 'runs', ROOT / 'dataset-ready', Path(Run.load(selected).config['output_dir'])):
        if path.is_symlink() or (path.exists() and getattr(path.lstat(), 'st_file_attributes', 0) & 0x400):
            raise ValueError('清理目录包含符号链接或目录联接，请先移除链接')
    with run_lock(selected):
        run = Run.load(selected)
        targets = deletion_paths(run)
        if targets is None:
            raise ValueError('只能删除当前项目内具有独立工作目录和导出目录的数据集')
        # 在任何删除之前检查全部路径，避免链接或其他数据集的输入被一并清理。
        for target in targets:
            for path in [target, *target.rglob('*')]:
                if path.is_symlink() or (path.exists() and getattr(path.lstat(), 'st_file_attributes', 0) & 0x400):
                    raise ValueError('清理目录包含符号链接或目录联接，请先移除链接')
        for item in list_datasets(current)['datasets']:
            other = Run.load(item['runDir'])
            protected = [Path(other.config['input_dir']).resolve()]
            if other.directory.resolve() != selected.resolve():
                protected.extend([other.directory.resolve(), Path(other.config['output_dir']).resolve()])
            if any(a == b or a.is_relative_to(b) or b.is_relative_to(a)
                   for a in targets for b in protected):
                raise ValueError('清理目录与素材或其他数据集目录重叠，无法删除')
        directory, output = targets
        if output.exists():
            shutil.rmtree(output)
        for child in directory.iterdir():
            if child.name in ('manifest.json', '.lock'):
                continue
            if child.is_dir():
                shutil.rmtree(child)
            else:
                child.unlink()
        (directory / 'manifest.json').unlink()
    (selected / '.lock').unlink(missing_ok=True)
    selected.rmdir()


def validate_copyright(value):
    if not isinstance(value, str) or not value.strip() or any(c in value for c in ',，\r\n'):
        raise ValueError('请输入非空的作品名，不可包含逗号或换行')
    return value.strip()


def update_dataset_copyright(requested, value, current=None, *, danbooru_date=None, input_dir=None,
                             thumbnail_choice=None):
    copyright_name = validate_copyright(value)
    if danbooru_date is not None and danbooru_date not in DANBOORU_DATES:
        raise ValueError('请选择支持的 Danbooru 词表版本')
    known = {item['runDir'] for item in list_datasets(current)['datasets']}
    if not isinstance(requested, str) or requested not in known:
        raise ValueError('数据集不存在，请刷新列表')
    directory = Path(requested)
    with run_lock(directory):
        run = _read_dataset(directory / 'manifest.json')
        if thumbnail_choice == '':
            run.data.pop('thumbnail_choice', None)
        elif thumbnail_choice is not None:
            if not any(key == thumbnail_choice for key, _, _ in _thumbnail_crops(run)):
                raise ValueError('所选裁片已失效，请重新选择缩略图')
            run.data['thumbnail_choice'] = thumbnail_choice
        if input_dir is not None:
            if not isinstance(input_dir, str) or not input_dir.strip():
                raise ValueError('请输入原始导入来源目录')
            folder = Path(input_dir.strip()).expanduser().resolve()
            if folder != Path(run.config['input_dir']).resolve():
                if not folder.is_dir():
                    raise ValueError(f'数据集目录不存在：{folder}')
                validate_config({**run.config, 'input_dir': str(folder)})
                entries = folder.rglob('*') if run.config.get('recursive', True) else folder.iterdir()
                if not any(p.is_file() and p.suffix.lower() in EXTENSIONS for p in entries):
                    raise ValueError('目录内没有支持的图片，请检查目录及子目录范围')
                run.config['input_dir'] = str(folder)
                for source in run.data['sources'].values():
                    if not source.get('managed_copy'):
                        source['source_path'] = str(folder / source['relative'])
        run.config['copyright'] = copyright_name
        if danbooru_date is not None:
            run.config['danbooru_date'] = danbooru_date
        run.save()


def import_config(values, template):
    requested = values.get('directory')
    identity = values.get('identity', '')
    if not isinstance(requested, str) or not requested.strip():
        raise ValueError('请输入数据集目录')
    if not isinstance(identity, str) or not identity.strip():
        raise ValueError('请输入角色名称')
    copyright_name = validate_copyright(values.get('copyright', DEFAULTS['copyright']))
    mode = values.get('cropMode', 'auto')
    if mode not in ('prepared', 'manual', 'auto'):
        raise ValueError('请选择完整打标数据集或待处理数据集')
    recursive = values.get('recursive', mode != 'manual')
    if not isinstance(recursive, bool):
        raise ValueError('递归遍历子目录选项必须是布尔值')
    folder = Path(requested).expanduser().resolve()
    if not folder.is_dir():
        raise ValueError(f'数据集目录不存在：{folder}')
    entries = folder.rglob('*') if recursive else folder.iterdir()
    files = [p for p in entries if p.is_file()]
    images = [p for p in files if p.suffix.lower() in EXTENSIONS]
    if not images:
        raise ValueError('目录内没有支持的图片')
    if mode == 'auto':
        mode = 'prepared' if any(p.suffix.lower() == '.txt' for p in files) else 'manual'
    identity = identity.strip()
    name = re.sub(r'[^\w-]+', '-', folder.name).strip('-')[:40] or 'dataset'
    key = digest([str(folder), identity, mode])[:12]
    config = {**DEFAULTS, **template, 'input_dir': str(folder), 'identity': identity,
              'copyright': copyright_name, 'crop_mode': mode, 'import_captions': mode == 'prepared',
              'recursive': recursive, 'danbooru_date': DEFAULTS['danbooru_date'],
              'run_dir': str(ROOT / 'runs' / f'{name}-{key}'),
              'output_dir': str(ROOT / 'dataset-ready' / f'{name}-{key}')}
    validate_config(config)
    return config


def import_sources(config):
    """仅登记文件并复制原始素材，不调用超分、检测或打标模型。"""
    directory = Path(config['run_dir'])
    folder = Path(config['input_dir'])
    if not folder.is_dir():
        raise ValueError(f'数据集目录不存在：{folder}')
    if (directory / 'manifest.json').is_file():
        run = Run.load(directory)
        if any(run.config[key] != config[key] for key in ('input_dir', 'output_dir')):
            raise ValueError('现有运行不能更改输入或输出目录')
        run.data['config'] = run.config = config
    else:
        run = Run(directory, {'version': 1, 'config': config, 'sources': {}})
    return _sync_sources(run)


def delete_source(run, source_id):
    """只移除当前工作记录。原图、共享工作文件和已导出的文件均不改写。"""
    source = run.locate(source_id)
    data = run.data
    last = data.get('last_incremental')
    batch = data.get('incremental_batch')
    if batch and batch.get('redo') and source_id in last['source_ids']:
        raise ValueError('此图正在重做增量，请进入重做批次删除，或先放弃重做')
    undo = {'id': uuid.uuid4().hex, 'source': source_id, 'relative': source['relative'],
            'record': source, 'index': list(data['sources']).index(source_id)}
    choice = (run.base_data if data.get('redo') else data).get('thumbnail_choice')
    if choice and any(key == choice and s['id'] == source_id for key, s, _ in _thumbnail_crops(run)):
        if data.get('redo'):
            data['deleted_thumbnail'] = choice
        else:
            data.pop('thumbnail_choice')
        undo['thumbnail_choice'] = choice
    if last and source_id in last['source_ids']:
        if len(last['source_ids']) == 1:
            undo['last_incremental'] = data.pop('last_incremental')
            undo['incremental_files'] = data.pop('incremental_files')
        else:
            undo['last'] = {'id': last['id'], 'index': last['source_ids'].index(source_id)}
            last['source_ids'].remove(source_id)
            prune_references(last, {source_id}, undo['last'])
    if batch:
        undo['batch'] = {'id': batch['id']}
        prune_references(batch, {source_id}, undo['batch'])
    del data['sources'][source_id]
    data.setdefault('deleted_sources', {})[source_id] = {
        'fingerprint': source.get('fingerprint'), 'managed_copy': source.get('managed_copy', False)}
    prune_references(data, {source_id}, undo)
    data['source_delete_undo'] = undo
    run.save()


def undo_delete_source(run, undo_id):
    data = run.data
    undo = data.get('source_delete_undo')
    if not undo or undo['id'] != undo_id:
        raise ValueError('可撤销的删除已变化，请刷新后重试')
    source = undo['record']
    sid = source['id']
    if sid in data['sources']:
        raise ValueError('图片已重新导入，无法覆盖当前记录')
    last = data.get('last_incremental')
    batch = data.get('incremental_batch')
    if batch and batch.get('redo') and 'last' in undo:
        raise ValueError('请先完成或放弃当前重做，再撤销删除')
    if not source.get('managed_copy'):
        source['source_path'] = str(Path(run.config['input_dir']) / source['relative'])
    if source.get('fingerprint') and not source.get('error'):
        check_source(run, source)
    sources = list(data['sources'].items())
    sources.insert(undo['index'], (sid, source))
    data['sources'] = dict(sources)
    del data['deleted_sources'][sid]
    if 'thumbnail_choice' in undo:
        if data.get('redo'):
            data.pop('deleted_thumbnail', None)
        else:
            data.setdefault('thumbnail_choice', undo['thumbnail_choice'])
    if 'last_incremental' in undo and not last and not batch:
        data['last_incremental'] = undo['last_incremental']
        data['incremental_files'] = undo['incremental_files']
    elif last and last['id'] == undo.get('last', {}).get('id'):
        last['source_ids'].insert(undo['last']['index'], sid)
        restore_references(last, undo['last'])
    if batch and batch['id'] == undo.get('batch', {}).get('id'):
        restore_references(batch, undo['batch'])
    restore_references(data, undo)
    del data['source_delete_undo']
    run.save()


def _reconcile_sources(run, removed, scanned):
    data = run.data
    batch = data.get('incremental_batch')
    # 即使唯一已经打标的图被移除，其余图片上的裁切也应保留。缺少源 TXT 的空占位不算打标。
    tagged = any((tag := c.get('tag')) and (not tag.get('missing_caption') or tag.get('tags'))
                 for scope in (data, batch) if scope for s in scope['sources'].values()
                 for c in s['candidates'])
    discarded = set()
    for scope in (data, batch):
        if not scope:
            continue
        for sid, source in list(scope['sources'].items()):
            path = Path(source['source_path'])
            if path in removed or (not tagged and path in scanned):
                del scope['sources'][sid]
            elif not tagged and source.get('managed_copy'):
                # 增量图片的原始来源可能已经迁走，直接复用原始工作副本。
                original = source.pop('original_backup', source)
                _initialize_image(source, source['fingerprint'], original['original'], original['original_size'])
                for key in ('history', 'person_index', 'scale_override', 'error'):
                    source.pop(key, None)
            else:
                continue
            discarded.add(sid)
        if scope is batch:
            if not batch['sources'] and not batch.get('source_delete_undo'):
                del data['incremental_batch']
            elif batch.get('redo') and discarded.intersection(data['last_incremental']['source_ids']):
                batch['redo_baseline'] = digest({sid: data['sources'][sid] for sid in data['last_incremental']['source_ids']
                                                 if sid in data['sources']})
    last = data.get('last_incremental')
    if last:
        last['source_ids'] = [sid for sid in last['source_ids'] if sid in data['sources']]
        if not last['source_ids']:
            del data['last_incremental']
            data.pop('incremental_files', None)
    for scope in (data, batch, last):
        if scope:
            prune_references(scope, discarded)
    if 'thumbnail_choice' in data and not any(key == data['thumbnail_choice'] for key, *_ in _thumbnail_crops(run)):
        del data['thumbnail_choice']


def sync_cleaned_dataset(run, removed: set[Path]):
    """原地清洗持有运行锁，按实际删除的图片同步主记录与独立增量工作副本。"""
    return _sync_sources(run, removed)


def _sync_sources(run, removed=None):
    directory, config = run.directory, run.config
    folder = Path(config['input_dir'])
    recursive = config.get('recursive', True)
    entries = folder.rglob('*') if recursive else folder.iterdir()
    files = sorted(p for p in entries if p.is_file() and p.suffix.lower() in EXTENSIONS)
    scanned = set(files)
    # 同步之前清洗遗漏的记录。普通打开时要求原目录仍有匹配项，避免空目录或整体迁移误清空。
    known = {Path(s['source_path']) for s in run.data['sources'].values() if not s.get('managed_copy')}
    removed = set(removed or ())
    if removed or known & scanned:
        removed.update(path for path in known - scanned
                       if (recursive or path.parent == folder) and not path.exists())
    if removed:
        _reconcile_sources(run, removed, scanned)
    # 新增目录可以是原始目录的一部分。已登记的副本不随原目录失活，也不重复接入。
    batch = run.data.get('incremental_batch', {})
    retained = {s['fingerprint'] for s in batch.get('sources', {}).values()}
    for scope in (run.data, batch):
        retained.update(s['fingerprint'] for s in scope.get('deleted_sources', {}).values() if s['managed_copy'])
    for source in run.data['sources'].values():
        if source.get('managed_copy'):
            retained.add(source['fingerprint'])
        else:
            source['active'] = False
    failures = []
    captions_by_directory = {}
    deleted = run.data.get('deleted_sources', {})
    if retained:
        retained.update(s['fingerprint'] for s in run.data['sources'].values()
                        if not s.get('managed_copy') and s.get('fingerprint') and Path(s['source_path']) in scanned)
    for path in files:
        relative = path.relative_to(folder)
        source_id = digest(relative.as_posix())[:20]
        source = run.data['sources'].get(source_id, {
            'id': source_id, 'relative': relative.as_posix(), 'source_path': str(path), 'candidates': [],
        })
        source.update(active=True, source_path=str(path),
                      group=config['identity'] or (relative.parts[0] if len(relative.parts) > 1 else folder.name))
        try:
            fingerprint = file_digest(path)
            if source_id in deleted:
                if deleted[source_id]['fingerprint'] in (None, fingerprint):
                    continue
                # 同名文件已被替换，允许作为新图导入，旧记录不能再覆盖它。
                del deleted[source_id]
                if run.data.get('source_delete_undo', {}).get('source') == source_id:
                    del run.data['source_delete_undo']
            if source_id not in run.data['sources'] and fingerprint in retained:
                continue
            if path.parent not in captions_by_directory:
                captions_by_directory[path.parent] = {p.stem.casefold(): p for p in path.parent.iterdir()
                                                      if p.suffix.lower() == '.txt' and p.is_file()}
            caption = captions_by_directory[path.parent].get(path.stem.casefold())
            source['preserve_filename'] = True
            source['caption_name'] = caption.name if caption else source.get('caption_name', path.with_suffix('.txt').name)
            original = f'original/{source_id}-{fingerprint[:16]}/{relative.as_posix()}'
            destination = asset(directory, original)
            unchanged = (fingerprint == source.get('fingerprint')
                         and source.get('original') and asset(directory, source['original']).is_file()
                         and source.get('working') and asset(directory, source['working']).is_file())
            if not unchanged:
                with Image.open(path) as image:
                    size = list(ImageOps.exif_transpose(image).size)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists():
                    shutil.copy2(path, destination)
                previous = next((c for c in source['candidates'] if c['kind'] == 'full'), {})
                if source['candidates']:
                    source.setdefault('history', []).append({'at': time.time(), 'working': source.get('working'),
                                                            'candidates': copy.deepcopy(source['candidates'])})
                full = _initialize_image(source, fingerprint, original, size)
                source.pop('scale_override', None)
                source.pop('person_index', None)
                source.pop('original_backup', None)
                source.pop('manual_processing', None)
                if previous.get('tag'):
                    full['tag'] = copy.deepcopy(previous['tag'])
                    full['tag']['stale'] = True
            if unchanged:
                previous_original = source['original']
                if not destination.exists():
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(path, destination)
                current_original = previous_original if source.get('original_backup') else original
                source['original'] = current_original
                if source['working'] == previous_original:
                    source['working'] = current_original
                full = source['candidates'][0]
                if full.get('tag'):
                    old_caption = run.tag_file(full['tag'])
                    full['tag'].update(image=current_original, caption=Path(current_original).with_name(source['caption_name']).as_posix())
                    new_caption = run.tag_file(full['tag'])
                    if old_caption != new_caption:
                        if old_caption.is_file():
                            shutil.copy2(old_caption, new_caption)
                        else:
                            run.write_tag_file(full['tag'])
            if config.get('import_captions') and not source.get('manual_processing'):
                full = source['candidates'][0]
                if not unchanged and full.get('tag'):
                    full['tag'].update(key=run.tag_key(source, full), image=source['original'], stale=False,
                                       caption=Path(original).with_name(source['caption_name']).as_posix())
                    run.write_tag_file(full['tag'])
                if not full.get('tag'):
                    text = caption.read_text(encoding='utf-8-sig') if caption else ''
                    tags = parse_caption_tags(text)
                    full['tag'] = {'key': run.tag_key(source, full), 'image': source['original'], 'raw': tags,
                                   'tags': tags, 'scores': {}, 'auto_removed': [], 'operations': [],
                                   'suggestions': [], 'stale': False, 'origin': 'imported_caption',
                                   'caption': Path(original).with_name(source['caption_name']).as_posix()}
                    if caption:
                        shutil.copy2(caption, run.tag_file(full['tag']))
                    else:
                        source['notes'].append('成品目录中此图没有同名 TXT，已保留图片，可手动补充标签。')
                # 缺少源 TXT 时也会创建可编辑的空标签。同步旧数据集时保留已有的导入结果。
                tag = full['tag']
                if tag.get('origin') == 'imported_caption':
                    tag.setdefault('missing_caption', caption is None and not tag.get('raw'))
            source.pop('error', None)
        except Exception as error:
            if source_id in deleted:
                continue
            source['error'] = str(error)
            failures.append(f'{relative}: {error}')
        run.data['sources'][source_id] = source
        if not removed:
            run.save()
    run.save()
    return run, failures


def check_source(run, source):
    path = Path(source['source_path'])
    root = run.directory if source.get('managed_copy') else run.config['input_dir']
    if not inside(path, root) or not path.is_file() or file_digest(path) != source['fingerprint']:
        raise ValueError('源文件已变化，请先刷新数据集')


def replace_source_image(run, source, box=None, restore=False):
    """替换处理底图并重置衍生结果，输入目录中的原文件始终保留。"""
    check_source(run, source)
    backup = source.get('original_backup')
    if restore:
        if not backup:
            raise ValueError('当前图片没有可恢复的主体裁切')
        original = backup['original']
        with Image.open(asset(run.directory, original)) as image:
            size = list(ImageOps.exif_transpose(image).size)
    else:
        if not isinstance(box, (list, tuple)):
            raise ValueError('请先手动画出主体范围')
        with Image.open(asset(run.directory, source['original'])) as image:
            oriented = ImageOps.exif_transpose(image)
            box = validate_box(box, oriented.size)
            key = digest([source['fingerprint'], source['original'], box, 'subject-original-v1'])
            original = f"subject/{source['id']}-{key[:16]}/{source['relative']}"
            destination = asset(run.directory, original)
            if not destination.exists():
                destination.parent.mkdir(parents=True, exist_ok=True)
                cropped = oriented.crop(box)
                image_format = Image.registered_extensions()[Path(source['relative']).suffix.lower()]
                if image_format == 'JPEG' and cropped.mode not in ('RGB', 'L'):
                    cropped = cropped.convert('RGB')
                options = {'quality': 95} if image_format == 'JPEG' else {'lossless': True} if image_format == 'WEBP' else {}
                temporary = destination.with_suffix(destination.suffix + '.tmp')
                try:
                    cropped.save(temporary, format=image_format, **options)
                    temporary.replace(destination)
                finally:
                    temporary.unlink(missing_ok=True)
            size = [box[2] - box[0], box[3] - box[1]]
    source.setdefault('history', []).append({
        'at': time.time(), 'action': 'restore_original' if restore else 'crop_subject',
        'original': source['original'], 'original_size': source['original_size'][:],
        'working': source['working'], 'candidates': copy.deepcopy(source['candidates']),
    })
    if restore:
        source.pop('original_backup')
    elif not backup:
        source['original_backup'] = {'original': source['original'], 'original_size': source['original_size'][:]}
    source.update(original=original, original_size=size, working=original, working_size=size[:], scale=1,
                  preserve_filename=True, manual_processing=True,
                  prepare_key=digest([source['fingerprint'], original, 'subject-base-v1']),
                  candidates=[{'id': 'full', 'kind': 'full', 'box': None, 'aliases': [], 'status': 'accepted'}],
                  detection={'persons': [], 'heads': []}, notes=['处理底图已重置，请重新识别、裁切和打标。'])
    for key in ('person_index', 'scale_override', 'proposal_version', 'error'):
        source.pop(key, None)
    run.save()


def upscale_source(run, source, scale, *, stop=None):
    """只变更工作图倍率，已有裁框跟随实际尺寸映射，不触发检测。"""
    check_source(run, source)
    if scale not in (1, 1.5, 2):
        raise ValueError('倍率只能为 1、1.5 或 2')
    if source['scale'] == scale:
        return False
    image_key = [source['fingerprint'], source['original']] if source.get('original_backup') else source['fingerprint']
    key = digest([image_key, scale,
                  {k: run.config[k] for k in ('forge_url', 'upscaler_1', 'upscaler_2', 'blend')}, 'upscale-only-v1'])
    if stop and stop.is_set():
        raise CancelledError()
    with Image.open(asset(run.directory, source['original'])) as image:
        key = upscale_cache_key(key, image, scale)
        working = source['original'] if scale == 1 else f"working/{source['id']}-{key[:16]}.png"
        destination = asset(run.directory, working)
        if not destination.exists():
            destination.parent.mkdir(parents=True, exist_ok=True)
            original = upscale_rgb(ImageOps.exif_transpose(image))
            run.client.check()
            if stop and stop.is_set():
                raise CancelledError()
            result = run.client.upscale(original, scale)
            temporary = destination.with_suffix('.tmp')
            try:
                result.save(temporary, format='PNG')
                temporary.replace(destination)
            finally:
                temporary.unlink(missing_ok=True)
    with Image.open(destination) as image:
        size = list(ImageOps.exif_transpose(image).size)
    previous_size = source['working_size']
    source.setdefault('history', []).append({'at': time.time(), 'working': source['working'],
                                            'candidates': copy.deepcopy(source['candidates'])})
    for candidate in source['candidates']:
        if candidate['box'] is None:
            continue
        candidate.setdefault('box_history', []).append(candidate['box'][:])
        candidate['box'] = validate_box([v * size[i % 2] / previous_size[i % 2]
                                         for i, v in enumerate(candidate['box'])], size)
        if candidate['status'] == 'accepted' and area(candidate['box']) < run.config['min_area']:
            candidate['status'] = 'pending'
        if candidate.get('tag'):
            candidate['tag']['stale'] = True
    source.update(working=working, working_size=size, scale=scale, prepare_key=key,
                  detection={'persons': [], 'heads': []}, notes=['工作图倍率已更新，需要识别时请手动生成裁切候选。'])
    source.pop('person_index', None)
    run.save()
    return True


def detect_source(run, source, *, stop=None):
    """在当前工作图上识别并生成候选，不放大，也不覆盖已有审核与手动裁框。"""
    check_source(run, source)
    analyzer = run.analyzer
    if analyzer is None:
        from .vision import analyze
        analyzer = analyze
    with Image.open(asset(run.directory, source['working'])) as image:
        working = ImageOps.exif_transpose(image).convert('RGB')
        if stop and stop.is_set():
            raise CancelledError()
        analysis = analyzer(working, run.config)
    preserved = [c for c in source['candidates'] if c['kind'] == 'full' or c['status'] != 'pending'
                 or c['id'].startswith('manual_') or c.get('box_history') or c.get('tag')]
    ids = {c['id'] for c in preserved}
    crops = [c for c in analysis['crops'] if c['id'] not in ids and not any(
        old['box'] and iou(old['box'], c['box']) >= run.config['duplicate_iou'] for old in preserved)]
    source.setdefault('history', []).append({'at': time.time(), 'working': source['working'],
                                            'candidates': copy.deepcopy(source['candidates'])})
    source.update(candidates=[*preserved, *crops], detection=analysis['detection'],
                  notes=analysis['notes'], proposal_version=3)
    source.pop('person_index', None)
    run.save()
