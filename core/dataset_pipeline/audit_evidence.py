"""标签检查的分批证据准备。每批 SAM 进程退出后才允许 VLM 请求。"""
import json
import subprocess
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import requests
from PIL import Image

from .audit_geometry import geometry_details, needs_detection
from .composition_evidence import evidence_note, targets_for
from .core import asset, atomic_json, digest
from .feature_audit import image_version
from .sam_worker import model_version, worker_python


def _version(run, source, candidate):
    try:
        return image_version(run, source, candidate)
    except OSError:
        # 留给原有逐样本错误处理，避免单图缺失阻断整批。
        return None


def resume_key(run, samples, options, scope=None):
    # 修改标签、图片或模型后不能沿用之前的判断。并发和分页只影响调度。
    settings = {k: v for k, v in options.items()
                if k not in ('concurrency', 'externalConcurrency', 'sam3BatchSize', 'manageLmStudio')}
    inputs = [(s['id'], c['id'], _version(run, s, c), c['tag']['tags'], targets_for(c)) for s, c in samples]
    return digest([scope, settings, model_version(), inputs])


def unfinished(run, samples, options, audit, scope):
    key = resume_key(run, samples, options, scope)
    if key != audit.get('samResume'):
        return samples, key
    done = {(s['source'], s['candidate']) for s in audit.get('samples', [])}
    return [(s, c) for s, c in samples if (s['id'], c['id']) not in done], key


class LMStudio:
    def __init__(self, options):
        endpoint = urlsplit(options['endpoint'])
        self.url = f'{endpoint.scheme}://{endpoint.netloc}/api/v1/models'
        self.model = options['model']
        self.can_disable_reasoning = False

    def request(self, action='', **body):
        with requests.Session() as session:
            session.trust_env = False
            response = session.request('POST' if action else 'GET', self.url + action,
                                       json=body or None, timeout=(5, 180), allow_redirects=False)
            if response.status_code != 200:
                raise ValueError(f'LM Studio 模型管理接口 {action or "models"} 返回 HTTP {response.status_code}')
            return response.json()

    def loaded(self):
        for item in self.request()['models']:
            if item['key'] == self.model:
                reasoning = item.get('capabilities', {}).get('reasoning') or {}
                self.can_disable_reasoning = 'off' in reasoning.get('allowed_options', [])
                return any(instance['id'] == self.model for instance in item['loaded_instances'])
        raise ValueError(f'LM Studio 未找到模型键 {self.model}，请使用模型键或关闭自动管理')

    def unload(self):
        if self.request('/unload', instance_id=self.model)['instance_id'] != self.model:
            raise ValueError('LM Studio 未确认卸载指定实例')

    def load(self):
        if self.request('/load', model=self.model)['instance_id'] != self.model:
            raise ValueError('LM Studio 装载的实例 ID 与指定模型不符，请检查实例配置')


@contextmanager
def detector():
    with subprocess.Popen([str(worker_python()), '-X', 'utf8', '-m', 'core.dataset_pipeline.sam_worker'],
                          cwd=Path(__file__).resolve().parents[2], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, encoding='utf-8') as process:
        try:
            yield process
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def detect_targets(process, path, targets):
    process.stdin.write(json.dumps({'path': str(path), 'targets': targets}) + '\n')
    process.stdin.flush()
    line = process.stdout.readline()
    if not line:
        raise RuntimeError('SAM 3 子进程异常退出，请检查安装、模型权重和显存')
    return json.loads(line)


def auxiliary_options(options, item, sample, path):
    if not item:
        return options
    if sample['imageVersion'] != item['version']:
        raise ValueError('检测后训练图已变化，请重新检查')
    if item.get('error'):
        raise ValueError(item['error'])
    _, detection, crop = item['geometry']
    with Image.open(path) as image:
        size = image.size[::-1] if image.getexif().get(274) in (5, 6, 7, 8) else image.size
    note = evidence_note(item['boxes'], detection, crop, size)
    if 'reasoning_effort' in item:
        sample['reasoning_effort'] = item['reasoning_effort']
        options = {**options, 'reasoning_effort': item['reasoning_effort']}
    return {**options, 'evidenceNote': note}


def evidence_batches(run, samples, options, routing, stop, stage, *, extra=(), actions=False):
    size = options.get('sam3BatchSize', 50)
    total = (len(samples) + size - 1) // size
    lm = LMStudio(options) if options.get('manageLmStudio', True) else None
    version = digest([model_version(), 'bf16-box-v1'])
    for start in range(0, len(samples), size):
        if stop and stop.is_set():
            return
        page = samples[start:start + size]
        evidence, missing = {}, []
        detected = 0

        def report(phase, message):
            stage(message, {'batch': start // size + 1, 'batches': total, 'phase': phase,
                            'batchSize': len(page), 'detected': detected, 'detectTotal': len(missing), 'reviewed': 0})

        report('cache', '读取检测缓存')
        need_geometry = local = False
        for source, candidate in page:
            if stop and stop.is_set():
                return
            pair = source['id'], candidate['id']
            local |= not routing or pair not in routing.versions
            image = _version(run, source, candidate)
            if image is None:
                continue
            need_geometry |= needs_detection(run, source, candidate)
            cache = asset(run.directory, f'audit_sam/{version}/{image}.json')
            try:
                records = json.loads(cache.read_text(encoding='utf-8'))
            except (OSError, ValueError):
                records = {}
            targets = list(dict.fromkeys([*targets_for(candidate, actions=actions), *extra]))
            if not isinstance(records, dict):
                records = {}
            boxes = {t: records[t]['boxes'] for t in targets if isinstance(records.get(t), dict)
                     and records[t].get('status') == 'ok' and isinstance(records[t].get('boxes'), list)}
            evidence[pair] = {'boxes': boxes, 'version': image}
            if len(boxes) < len(targets):
                missing.append((candidate, evidence[pair], cache, records, [t for t in targets if t not in boxes]))

        if missing or need_geometry:
            report('detect', '准备检测')
        if missing and not worker_python().is_file():
            raise RuntimeError('请先运行 install-sam3.bat 安装 SAM 3')
        unloaded = False
        if lm and (missing or need_geometry) and lm.loaded():
            report('detect', '卸载本地视觉模型')
            lm.unload()
            unloaded = True
        try:
            if need_geometry:
                report('detect', '进行人体检测与 DWPose 姿势估计')
            for source, candidate in page:
                if stop and stop.is_set():
                    return
                item = evidence.get((source['id'], candidate['id']))
                if item:
                    item['geometry'] = geometry_details(run, source, candidate, stop)
            if missing and not (stop and stop.is_set()):
                report('detect', '进行 SAM 3 检测')
                with detector() as process:
                    for candidate, item, cache, records, targets in missing:
                        if stop and stop.is_set():
                            return
                        result = detect_targets(process, asset(run.directory, candidate['tag']['image']), targets)
                        for target in targets:
                            if target in result.get('boxes', {}):
                                boxes = result['boxes'][target]
                                records[target] = {'status': 'ok', 'boxes': boxes}
                                item['boxes'][target] = boxes
                            else:
                                item['error'] = result.get('error') or f'SAM 3 未返回 {target} 的检测状态'
                                records[target] = {'status': 'failed', 'error': item['error']}
                        atomic_json(cache, records)
                        if result.get('fatal'):
                            raise RuntimeError(result['error'])
                        detected += 1
                        report('detect', '进行 SAM 3 检测')
        finally:
            if unloaded:
                report('review', '恢复本地视觉模型')
                lm.load()
        if stop and stop.is_set():
            return
        if lm and local and not unloaded and not lm.loaded():
            report('review', '装载本地视觉模型')
            lm.load()
        if lm and local and lm.can_disable_reasoning:
            for pair, item in evidence.items():
                if not routing or pair not in routing.versions:
                    item['reasoning_effort'] = 'none'
        report('review', '进行 VLM 视觉复核')
        yield page, evidence
