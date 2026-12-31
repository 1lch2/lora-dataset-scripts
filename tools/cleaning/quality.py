"""同一版本内比较线条细节、压缩损伤和像素尺寸。"""
import io
import math

import cv2
import numpy as np
from PIL import Image, JpegImagePlugin


def quality_score(rgb):
    height, width = rgb.shape[:2]
    side = min(128, height // 8 * 8, width // 8 * 8)
    if side < 16:
        return 0.0
    # 在原尺寸取 4×4 块，采样起点与 JPEG 块边界对齐。
    ys = np.linspace(0, height - side, 4, dtype=int) // 8 * 8
    xs = np.linspace(0, width - side, 4, dtype=int) // 8 * 8
    patches = np.vstack([rgb[y:y + side, x:x + side] for y in ys for x in xs])
    gray = cv2.cvtColor(patches, cv2.COLOR_RGB2GRAY).reshape(-1, side, side).astype(np.float32)
    gradients = np.vstack((np.diff(gray, axis=2), np.diff(gray.transpose(0, 2, 1), axis=2)))
    first = np.abs(gradients)
    # 只惩罚边界上过多的小幅跳变，降低真实轮廓的影响。
    jumps = np.minimum(first, 5).mean(axis=(0, 1))
    interior = jumps[:-7].reshape(-1, 8)[:, :7].mean()
    block = float(jumps[7::8].mean()) / (float(interior) + 1e-4)
    second = np.diff(gradients, axis=2)
    texture = float(np.abs(second).mean()) / (float(first.mean()) + 1e-3)
    edge = math.sqrt(float((second ** 2).mean())) / (math.sqrt(float((gradients ** 2).mean())) + 1e-3)
    return (height * width) ** .35 * edge ** 1.35 * (1 + texture) / 2 / max(1., block) ** .7


def _reproduces(source, target):
    if target.format != 'JPEG' or source.size != target.size:
        return False
    sampling = JpegImagePlugin.get_sampling(target)
    if sampling not in (0, 1, 2):
        return False
    encoded = io.BytesIO()
    try:
        source.convert('RGB').save(encoded, format='JPEG', qtables=target.quantization, subsampling=sampling)
    except (ValueError, OSError):
        # 解码器可读取的 JPEG 参数不一定可原样写回。
        return False
    with Image.open(encoded) as decoded:
        return np.array_equal(np.asarray(decoded), np.asarray(target.convert('RGB')))


def recommend(ranked):
    """对排名前两张作双向 JPEG 复核，只有单向逐像素重现时才优先选取上游图。"""
    first, second = ranked[:2]
    if (first['width'], first['height']) == (second['width'], second['height']):
        with Image.open(first['file']) as a, Image.open(second['file']) as b:
            forward, reverse = _reproduces(a, b), _reproduces(b, a)
        if forward != reverse:
            return (first if forward else second), '可通过 JPEG 重编码逐像素重现另一份副本'
    return first, '线条细节、压缩损伤与分辨率综合评分最高'
