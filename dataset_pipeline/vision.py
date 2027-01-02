"""waifuc extension; expensive model imports happen only during preparation."""
import ctypes
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path

from . import ROOT
from .geometry import propose


# imgutils 按线程缓存 YOLO 会话。裁切和标签检查共用一条推理线程，避免每次启动任务都占一份显存。
detection_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix='detection')
_providers = {}
_CUDA = 'CUDAExecutionProvider'


def detection_device():
    providers = _providers.copy()
    return {'providers': providers, 'fallback': bool(providers) and 'CPU' in providers.values() and _prepare_runtime()}


@lru_cache(maxsize=1)
def _prepare_runtime():
    """仅在首次检测时加载 DLL，返回本次启动是否尝试使用 CUDA。"""
    import onnxruntime as ort

    if os.environ.get('ONNX_MODE', '').lower() in ('cpu', 'cpuexecutionprovider'):
        return False
    if _CUDA not in ort.get_available_providers():
        return False
    try:
        ort.preload_dlls(directory='')
        # ORT 1.23 的预载清单缺少新版 cuDNN 动态加载的子库，首个卷积才会触发加载。
        if os.name == 'nt':
            for dll in (Path(ort.__file__).resolve().parents[1] / 'nvidia/cudnn/bin').glob('cudnn*.dll'):
                ctypes.CDLL(str(dll))
    except (OSError, RuntimeError) as error:
        logging.warning('CUDA 运行库未能加载，改用 CPU：%s', error)
        os.environ['ONNX_MODE'] = 'cpu'
    return True


def model_cache():
    return Path(os.environ.get("HF_HOME") or ROOT / "runs" / ".models").expanduser().resolve()


def _offline_models():
    # imgutils 首次导入时读取缓存位置，标签检查也可以直接调用 detect。
    os.environ["HF_HOME"] = str(model_cache())
    os.environ["HF_HUB_CACHE"] = str(model_cache() / "hub")
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"


def detect(image):
    _offline_models()
    cuda = _prepare_runtime()
    from onnxruntime.capi import _pybind_state as ort
    try:
        return _detect(image)
    except (ort.Fail, ort.RuntimeException, ort.EPFail, RuntimeError) as error:
        if not cuda or os.environ.get('ONNX_MODE') == 'cpu' or not any(
                name in str(error).lower() for name in ('cuda', 'cudnn', 'cublas')):
            raise
        # 创建会话成功后也可能在首次推理时报错。只对 GPU 错误重试一次，后续图片沿用 CPU。
        from imgutils.generic.yolo import _open_models_for_repo_id
        from imgutils.pose.dwpose import _open_dwpose_model
        logging.warning('CUDA 推理失败，改用 CPU：%s', error)
        os.environ['ONNX_MODE'] = 'cpu'
        _open_models_for_repo_id.cache_clear()
        _open_dwpose_model.cache_clear()
        _providers.clear()
    return _detect(image)


@contextmanager
def _model(kind):
    """取得 imgutils 0.19.0 即将使用的同线程缓存会话，推理后再读取实际设备。"""
    from imgutils.generic.yolo import _open_models_for_repo_id
    from imgutils.pose.dwpose import _open_dwpose_model

    if kind == 'pose':
        session = _open_dwpose_model()
    else:
        detector = _open_models_for_repo_id(f'deepghs/anime_{kind}_detection', hf_token=None)
        model = 'person_detect_v1.1_m' if kind == 'person' else 'head_detect_v2.0_s'
        session = detector._open_model(model)[0]
    # TF32 可能让检测框在取整时偏移一个像素。只调整这三个会话，不改 Forge 或 SAM 的精度。
    if kind not in _providers and _CUDA in session.get_providers():
        session.set_providers([(_CUDA, {'use_tf32': 0}), 'CPUExecutionProvider'])
    yield
    _providers[kind] = 'CUDA' if _CUDA in session.get_providers() else 'CPU'


def _detect(image):
    from imgutils.detect import detect_heads, detect_person
    from imgutils.pose import dwpose_estimate

    with _model('person'):
        persons = detect_person(image, level="m", version="v1.1", conf_threshold=0.3)
    with _model('head'):
        heads = detect_heads(image, model_name="head_detect_v2.0_s", conf_threshold=0.4)
    if persons:
        with _model('pose'):
            poses = dwpose_estimate(image, auto_detect=False, out_bboxes=[p[0] for p in persons])
    else:
        poses = []
    return {
        "persons": [{"box": [int(v) for v in p[0]], "score": float(p[2]),
                     "points": poses[i].all.tolist() if i < len(poses) else []}
                    for i, p in enumerate(persons)],
        "heads": [{"box": [int(v) for v in p[0]], "score": float(p[2])} for p in heads],
    }


def analyze(image, config):
    _offline_models()
    from waifuc.action import ProcessAction
    from waifuc.model import ImageItem
    from waifuc.source.base import BaseDataSource

    class ImageSource(BaseDataSource):
        def _iter(self):
            # Read only our own image and metadata, not downloaded pickle sidecars.
            yield ImageItem(image)

    class CropProposalAction(ProcessAction):
        def process(self, item):
            detection = detection_worker.submit(detect, item.image).result()
            crops, notes = propose(item.image.size, detection, config["target_area"],
                                   config["min_area"], config["duplicate_iou"])
            return ImageItem(item.image, {"detection": detection, "crops": crops, "notes": notes})

    return next(iter(ImageSource().attach(CropProposalAction()))).meta
