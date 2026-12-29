"""One SAM 3 process per audit batch. Keep the parent free of torch imports."""

import hashlib
import json
import sys
from contextlib import redirect_stdout
from pathlib import Path

from . import ROOT


LOCAL = ROOT / '.local'
MODEL = LOCAL / 'sam3'
SOURCE = LOCAL / 'KohakuGBC' / 'src'
THRESHOLD = 0.3


def worker_python() -> Path:
    return LOCAL / 'sam3-runtime' / 'Scripts' / 'python.exe'


def worker_command() -> list[str]:
    # uv on Windows can pass the WebUI's Python 3.10 PYTHONHOME to the 3.12 worker.
    return [str(worker_python()), '-E', '-X', 'utf8', '-m', 'dataset_pipeline.sam_worker']


def model_version() -> str:
    # Avoid reading the multi-GB checkpoint on each cache lookup.
    digest = hashlib.sha256()
    for path in sorted(MODEL.glob('*')):
        if path.suffix in {'.safetensors', '.json', '.txt'}:
            stat = path.stat()
            digest.update(f'{path.name}:{stat.st_size}:{stat.st_mtime_ns}'.encode())
    return f'sam3-3202d9b9-bf16-pred-pairs4-{THRESHOLD}-{digest.hexdigest()}'


def load_detector():
    if not (MODEL / 'model.safetensors').is_file() or not SOURCE.is_dir():
        raise RuntimeError('请先运行 install-sam3.bat 安装 SAM 3 和模型权重')
    sys.path.insert(0, str(SOURCE))
    import torch
    from kohakugbc_models.detect.sam3.model import Sam3Detector

    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported(including_emulation=False):
        raise RuntimeError('SAM 3 需要支持 BF16 的 NVIDIA 显卡和 CUDA 版 PyTorch')
    detector = Sam3Detector(
        model=str(MODEL), box_source='pred', max_crops=1, max_pairs=4,
        vision_graph=False, text_graph=False, fusion_graph=False, fp8=None,
    )
    detector.load('cuda', torch.bfloat16)
    return detector


def detect(detector, path: str, targets: list[str]) -> dict:
    import numpy as np
    import torch
    from PIL import Image, ImageOps

    with Image.open(path) as image:
        patch = np.asarray(ImageOps.exif_transpose(image).convert('RGB'))
    with torch.inference_mode():
        raw, = detector.run([{'patch': patch, 'request': {'texts': targets}}], threshold=THRESHOLD)
    boxes = {target: [] for target in targets}
    for label, box, score in zip(raw['labels'], raw['boxes'], raw['scores'], strict=True):
        if box[2] > box[0] and box[3] > box[1]:
            boxes[targets[label]].append([*box, score])
    for rows in boxes.values():
        rows.sort(key=lambda row: row[-1], reverse=True)
    return boxes


def main() -> None:
    # Reserve stdout for one UTF-8 JSON response per request, including failures.
    output = sys.stdout
    with redirect_stdout(sys.stderr):
        detector = None
        for line in sys.stdin.buffer:
            try:
                request = json.loads(line)
                if detector is None:
                    detector = load_detector()
                result = {'boxes': detect(detector, request['path'], request['targets'])}
            except Exception as exc:
                result = {'boxes': {}, 'error': f'{type(exc).__name__}: {exc}', 'fatal': detector is None}
            print(json.dumps(result, allow_nan=False), file=output, flush=True)
            if detector is None:
                break


if __name__ == '__main__':
    main()
