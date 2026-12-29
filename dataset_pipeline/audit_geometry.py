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
    if (source.get('detection') or {}).get('persons'):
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


def _waist_edge(points, bounds):
    """直立人物的肩髋间距作为尺度。这里只提示下沿靠近髋部，不推断腿部是否存在。"""
    x0, y0, x1, y1 = bounds
    if len(points) < 14:
        return False
    shoulders = [points[2], points[5]]
    hips = [points[8], points[11]]
    if any(score < 0.5 or not (x0 <= x < x1 and y0 <= y < y1) for x, y, score in shoulders + hips):
        return False
    if any(score >= 0.3 and x0 <= x < x1 and y0 <= y < y1
           for x, y, score in (points[9], points[12], points[10], points[13])):
        return False
    for (sx, sy, _), (hx, hy, _) in zip(shoulders, hips):
        height = hy - sy
        if height <= abs(hx - sx) or y1 - hy > 0.25 * height:
            return False
    return True


def _evidence(detection, size, crop):
    people = detection['persons']
    if len(people) != 1:
        return 'neutral', ''
    person = people[0]
    if crop and not iou(crop, person['box']):
        return 'neutral', ''
    bounds = crop or (0, 0, *size)
    points = person.get('points', [])[:24]
    x0, y0, x1, y1 = bounds
    margin = 0.02 * max(x1 - x0, y1 - y0)
    knees_inside = len(points) >= 13 and all(
        points[i][2] >= 0.5 and x0 + margin <= points[i][0] < x1 - margin
        and y0 + margin <= points[i][1] < y1 - margin for i in (9, 12))
    # 四个独立关节一致时可拦截可疑的大腿构图，仍保留原有的高置信度删标门槛。
    waist_edge = person['score'] >= 0.7 and _waist_edge(points, bounds)
    if person['score'] < 0.8 and not waist_edge:
        if person['score'] >= 0.7 and knees_inside:
            return 'knees_inside', '双膝关键点均在画内，请核对膝下小腿与裁切边缘'
        return 'neutral', ''
    # 画面中可能有其他角色的头部特写，只比较人物框内唯一可归属的头部。
    left, top, right, bottom = person['box']
    heads = [h for h in detection['heads'] if left <= (h['box'][0] + h['box'][2]) / 2 <= right
             and top <= (h['box'][1] + h['box'][3]) / 2 <= bottom]
    # DWPose 的 18、19 和 21、22 是脚趾。审核允许鞋尖略出框，仍检查脚跟、脚踝和其余身体关键点。
    body = {**person, 'points': [point for i, point in enumerate(points) if i not in (18, 19, 21, 22)]}
    if full_body_conflict(crop, {'persons': [body], 'heads': heads if len(heads) == 1 else []}, size):
        return 'conflict', '裁切前检测到的高置信度人体关键点或头部位于裁框外'
    if waist_edge:
        return 'waist_edge', '双侧肩髋关键点显示画面下沿接近髋部，请核对是否露出明显的大腿段'

    # 未检出脚踝也可能是裙摆或家具遮挡；只在人物贴边时提出复核。
    near_edge = min(left - x0, top - y0, x1 - right, y1 - bottom) <= margin
    visible = {i: score for i, (x, y, score) in enumerate(points)
               if score >= 0.3 and x0 <= x < x1 and y0 <= y < y1}
    head = any(h['score'] >= 0.4 and (not crop or iou(h['box'], crop)) for h in heads)
    if near_edge and not head and not {0, 14, 15, 16, 17}.intersection(visible):
        return 'review', '人物框贴近画面边缘，未确认头部在画内，请核对 full body'
    if all(visible.get(i, 0) >= 0.5 for i in (10, 13, 18, 19, 20, 21, 22, 23)):
        return 'feet_inside', '检测到双踝及两脚的脚趾、脚跟均在画内'
    if (near_edge and {2, 5}.issubset(visible)
            and not any(visible.get(i, 0) >= 0.4 for i in (8, 9, 10, 11, 12, 13))):
        return 'legs_uncertain', '人物贴边，检测到双肩但未可靠定位髋、膝或踝，需核对大腿是否入镜'
    if near_edge and not {10, 13}.issubset(visible):
        if knees_inside:
            return 'knees_only', '双膝在画内，但人物贴边且未能确认双踝，请区分出框和遮挡'
        return 'review', '人物框贴近画面边缘，未能同时确认双踝在画内，请区分出框和遮挡'
    if knees_inside:
        return 'knees_inside', '检测到双膝均在画内，且位于画面下沿上方'
    if not near_edge:
        return 'neutral', ''
    return 'neutral', '检测到头部及双踝在画内'


def geometry_details(run, source, candidate, stop=None):
    """同时返回判定、原始检测与坐标范围，供辅助标记图复用。"""
    if stop and stop.is_set():
        return ('neutral', ''), None, None
    detection = source.get('detection')
    try:
        if detection and detection['persons']:
            bounds = candidate['box'] or (0, 0, *source['working_size'])
            return _evidence(detection, source['working_size'], candidate['box']), detection, bounds
        result = _DETECTOR.submit(_training_detection, run, source, candidate, stop).result()
        if result is None:
            return ('neutral', ''), None, None
        return _evidence(result['detection'], result['size'], None), result['detection'], None
    except Exception as error:
        logging.warning('本地构图检测失败：%s', error)
        return ('neutral', '本地几何检测不可用，已沿用视觉判断'), None, None


def framing_evidence(run, source, candidate, stop=None):
    return geometry_details(run, source, candidate, stop)[0]
