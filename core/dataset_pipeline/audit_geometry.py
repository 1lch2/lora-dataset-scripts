"""只读复用裁切检测，缺少记录时在最终训练图上补做本地检测。"""
import json
import logging
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageOps

from . import vision
from .core import asset, atomic_json
from .feature_audit import image_version
from .geometry import full_body_conflict, iou


# imgutils 按线程缓存人物和头部模型，固定使用同一线程，避免按 LLM 并发数重复加载。
_DETECTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix='audit-geometry')


def _cached_detection(run, source, candidate):
    version = image_version(run, source, candidate)
    cache = asset(run.directory, f'audit_geometry/v1/{version}.json')
    if cache.is_file():
        try:
            return cache, json.loads(cache.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            logging.warning('无法读取构图检测缓存，将重新检测：%s', cache)
    return cache, None


def needs_detection(run, source, candidate):
    if 'full body' not in candidate['tag']['tags'] or (source.get('detection') or {}).get('persons'):
        return False
    return _cached_detection(run, source, candidate)[1] is None


def _training_detection(run, source, candidate, stop):
    if stop and stop.is_set():
        return None
    cache, cached = _cached_detection(run, source, candidate)
    if cached is not None:
        return cached
    with Image.open(asset(run.directory, candidate['tag']['image'])) as image:
        oriented = ImageOps.exif_transpose(image).convert('RGB')
        if stop and stop.is_set():
            return None
        # 训练图的坐标与工作图不同，独立保存，不回写裁切阶段的 detection。
        result = {'size': oriented.size, 'detection': vision.detect(oriented)}
    try:
        atomic_json(cache, result)
    except (OSError, ValueError):
        logging.warning('构图检测结果未能写入缓存：%s', cache)
    return result


def _evidence(detection, size, crop):
    people = detection['persons']
    if len(people) != 1 or people[0]['score'] < 0.8:
        return 'neutral', ''
    person = people[0]
    if crop and not iou(crop, person['box']):
        return 'neutral', ''
    # 画面中可能有其他角色的头部特写，只比较人物框内唯一可归属的头部。
    left, top, right, bottom = person['box']
    heads = [h for h in detection['heads'] if left <= (h['box'][0] + h['box'][2]) / 2 <= right
             and top <= (h['box'][1] + h['box'][3]) / 2 <= bottom]
    if full_body_conflict(crop, {'persons': people, 'heads': heads if len(heads) == 1 else []}, size):
        return 'conflict', '裁切前检测到的高置信度人体关键点或头部位于裁框外'

    # 未检出脚踝也可能是裙摆或家具遮挡；只在人物贴边时提出复核。
    x0, y0, x1, y1 = crop or (0, 0, *size)
    margin = 0.02 * max(x1 - x0, y1 - y0)
    if min(left - x0, top - y0, x1 - right, y1 - bottom) > margin:
        return 'neutral', ''
    visible = {i for i, (x, y, score) in enumerate(person.get('points', [])[:18])
               if score >= 0.3 and x0 <= x < x1 and y0 <= y < y1}
    head = any(h['score'] >= 0.4 and (not crop or iou(h['box'], crop)) for h in heads)
    if not head and not visible.intersection((0, 14, 15, 16, 17)):
        return 'review', '人物框贴近画面边缘，未确认头部在画内，请核对 full body'
    if not {10, 13}.issubset(visible):
        return 'review', '人物框贴近画面边缘，未能同时确认双踝在画内，请区分出框和遮挡'
    return 'neutral', '检测到头部及双踝在画内'


def framing_evidence(run, source, candidate, stop=None):
    """只为 full body 提供辅助证据；本地模型故障不应阻断视觉检查。"""
    if stop and stop.is_set():
        return 'neutral', ''
    detection = source.get('detection')
    try:
        if detection and detection['persons']:
            return _evidence(detection, source['working_size'], candidate['box'])
        result = _DETECTOR.submit(_training_detection, run, source, candidate, stop).result()
        if result is None:
            return 'neutral', ''
        return _evidence(result['detection'], result['size'], None)
    except Exception as error:
        logging.warning('本地构图检测失败：%s', error)
        return 'neutral', '本地几何检测不可用，已沿用视觉判断'
