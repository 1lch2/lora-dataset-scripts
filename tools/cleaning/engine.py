"""离线 SSCD 召回同源作品，版本内逐对核对局部差异。"""
import hashlib
from collections import defaultdict
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from .quality import quality_score, recommend


SIMILARITY = .75


class _MultiFrame(ValueError):
    pass


def _read(path):
    with Image.open(path) as image:
        if getattr(image, 'n_frames', 1) > 1:
            raise _MultiFrame('多帧图片，跳过比较')
        # Pillow 可将高位深 RGB 解码为 8 位，不能据此断定源像素相同。
        unsafe = image.mode not in ('RGB', 'RGBA', 'L', 'LA', 'P')
        if image.format == 'PNG':
            with path.open('rb') as stream:
                stream.seek(24)
                unsafe |= stream.read(1) == b'\x10'
        elif image.format == 'TIFF':
            unsafe |= max(image.tag_v2.get(258, (8,))) > 8
        ImageOps.exif_transpose(image, in_place=True)
        if 'A' in image.getbands() or 'transparency' in image.info:
            rgba = image.convert('RGBA')
            if rgba.getchannel('A').getextrema()[0] != 255:
                bg = Image.new('RGB', image.size, (127, 127, 127))
                bg.paste(rgba, mask=rgba.getchannel('A'))
                return bg, '含透明区域'
        return image.convert('RGB'), '色彩模式或位深有损转换' if unsafe else ''


def _preview(path):
    image, _ = _read(path)
    w, h = image.size
    ratio = min(1, 1024 / max(w, h))
    size = (max(1, round(w * ratio)), max(1, round(h * ratio)))
    return cv2.resize(np.asarray(image), size, interpolation=cv2.INTER_AREA)


def _difference(a, b):
    h, w = min(a.shape[:2], b.shape[:2], key=lambda shape: shape[0] * shape[1])

    def smooth(rgb):
        if rgb.shape[:2] != (h, w):
            rgb = cv2.resize(rgb, (w, h), interpolation=cv2.INTER_AREA)
        return cv2.GaussianBlur(rgb, (0, 0), 1.5)

    # 保留颜色差异，取变化最明显的局部窗口，避免眼神或配饰被全图均值淹没。
    diff = cv2.absdiff(smooth(a), smooth(b))
    delta = cv2.max(cv2.max(diff[:, :, 0], diff[:, :, 1]), diff[:, :, 2])
    windows = cv2.boxFilter(delta, cv2.CV_32F, (16, 16), borderType=cv2.BORDER_REFLECT)
    _, peak, _, (x, y) = cv2.minMaxLoc(windows)
    return delta, dict(mean=float(delta.mean()), peak=peak, x=x / w, y=y / h)


def compare(file_a: Path, file_b: Path):
    delta, stats = _difference(_preview(file_a), _preview(file_b))
    ok, encoded = cv2.imencode('.png', cv2.applyColorMap(delta, cv2.COLORMAP_INFERNO))
    if not ok:
        raise ValueError('无法生成差异图')
    return encoded.tobytes(), stats


def _tensor(image):
    rgb = np.asarray(image.resize((320, 320), Image.Resampling.BILINEAR), dtype=np.float32) / 255
    rgb -= np.array([.485, .456, .406], dtype=np.float32)
    rgb /= np.array([.229, .224, .225], dtype=np.float32)
    return rgb.transpose(2, 0, 1)


def _extract(records, model_path, progress, check_cancel):
    check_cancel()
    progress('加载 SSCD 模型', 0, 1)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 8
    options.inter_op_num_threads = 1
    options.add_session_config_entry('session.intra_op.allow_spinning', '0')
    model = ort.InferenceSession(str(model_path), options, providers=['CPUExecutionProvider'])
    files, pixels = {}, {}
    copies, warnings, vectors, batch = [], {}, [], []

    def flush():
        check_cancel()
        features, = model.run(['embedding'], {'image': np.stack(batch)})
        if not np.isfinite(features).all():
            raise ValueError('SSCD 模型返回了无效特征')
        vectors.extend(features)
        batch.clear()

    for i, record in enumerate(records):
        check_cancel()
        progress('提取图片特征', i, len(records))
        idx = files.get(record['fingerprint'])
        if idx is None:
            try:
                image, warning = _read(record['file'])
            except (OSError, ValueError, Image.DecompressionBombError, SyntaxError) as error:
                message = str(error) if isinstance(error, _MultiFrame) else '图片无法解码，跳过比较'
                record.update(width=0, height=0, score=0., error=message)
                continue
            rgb = np.asarray(image)
            if not warning:
                color = hashlib.sha256(image.info.get('icc_profile') or b'').digest()
                key = (image.size, color, hashlib.sha256(rgb).digest())
                idx = pixels.setdefault(key, len(copies))
            else:
                idx = len(copies)
                warnings[idx] = warning
            files[record['fingerprint']] = idx
            if idx == len(copies):
                record.update(width=image.width, height=image.height, score=quality_score(rgb))
                copies.append([record])
                batch.append(_tensor(image))
                if len(batch) == 8:
                    flush()
                continue
        representative = copies[idx][0]
        for field in ('width', 'height', 'score'):
            record[field] = representative[field]
        copies[idx].append(record)
    if batch:
        flush()
    progress('提取图片特征', len(records), len(records))
    return copies, warnings, np.asarray(vectors)


def _families(vectors, progress, check_cancel):
    """分块检索，不长期保存整张相似度矩阵。连通分量只决定哪些图片一起展示。"""
    n = len(vectors)
    parents = list(range(n))

    def root(i):
        while i != parents[i]:
            parents[i] = parents[parents[i]]
            i = parents[i]
        return i

    for start in range(0, n, 128):
        check_cancel()
        progress('检索同源图片', start, n)
        stop = min(n, start + 128)
        scores = vectors[start:stop] @ vectors[:stop].T
        for i, row in enumerate(scores, start):
            for j in np.flatnonzero(row[:i] >= SIMILARITY).tolist():
                parents[root(j)] = i
    families = defaultdict(list)
    for i in range(n):
        families[root(i)].append(i)
    progress('检索同源图片', n, n)
    return families.values()


def _conflict(members):
    if len({r['captionFingerprint'] for r in members}) > 1:
        return '同名 TXT 缺失或内容不同'
    if len({tuple(sorted(fp for _, fp in r.get('workTags', {}).values())) for r in members}) > 1:
        return '工作标签缺失或内容不同'
    folders = set()
    for record in members:
        path = Path(record['path'])
        folder = path.parts[0] if len(path.parts) > 1 else ''
        prefix = folder.split('_', 1)[0]
        folders.add(folder if prefix.isdecimal() and int(prefix) > 0 else '')
    return '位于不同训练重复次数目录' if len(folders) > 1 else ''


def analyze(records, model_path, progress, check_cancel):
    copies, warnings, vectors = _extract(records, model_path, progress, check_cancel)
    families = _families(vectors, progress, check_cancel)
    representatives = [items[0] for items in copies]
    # 仅按需载入关联图，限制原图很多时的常驻内存。
    preview = lru_cache(maxsize=24)(_preview)

    def same_version(i, j):
        check_cancel()
        if vectors[i] @ vectors[j] < SIMILARITY:
            return False
        a, b = representatives[i], representatives[j]
        if abs(a['width'] * b['height'] / (a['height'] * b['width']) - 1) > .01:
            return False
        _, stats = _difference(preview(a['file']), preview(b['file']))
        mean, peak = stats['mean'], stats['peak']
        return peak <= .5 or (mean <= 3 and peak <= 12 and peak <= 20 * mean)

    groups = []
    done = 0
    for family in families:
        reasons = set()
        clusters = []
        for i in sorted(family, key=lambda k: -representatives[k]['score']):
            check_cancel()
            done += 1
            progress('复核局部差异与画质', done, len(copies))
            r = representatives[i]
            if len(family) > 1 and max(r['width'], r['height']) < 512:
                warnings[i] = '长边不足 512 像素，局部细节可能丢失'
            if i in warnings:
                reasons.add(warnings[i])
                clusters.append([i])
                continue
            # 同一版本内每一对都必须直接通过复核，防止低清转载串联多个差分。
            for cluster in clusters:
                if cluster[0] not in warnings and all(same_version(i, j) for j in cluster):
                    cluster.append(i)
                    break
            else:
                clusters.append([i])
        if len(family) == 1 and len(copies[family[0]]) == 1:
            continue
        versions = []
        for cluster in clusters:
            members = [r for i in cluster for r in copies[i]]
            best = members[0]
            exact = len(cluster) == 1 and len(members) > 1
            if len(cluster) > 1:
                check_cancel()
                best, reason = recommend([representatives[i] for i in cluster])
            elif exact:
                reason = '文件或解码像素完全相同'
            else:
                reason = '独立版本，建议保留'
            versions.append(dict(ids=[r['id'] for r in members], best=best['id'], reason=reason, exact=exact))
            conflict = _conflict(members)
            if conflict:
                reasons.add(conflict)
        ids = [idx for version in versions for idx in version['ids']]
        kind = 'exact' if versions[0]['exact'] else 'copy'
        if len(versions) > 1:
            kind = 'variant'
        if reasons:
            kind = 'review'
        groups.append(dict(ids=ids, kind=kind, versions=versions, conflict='；'.join(sorted(reasons))))
    return groups
