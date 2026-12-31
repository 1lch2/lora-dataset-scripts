"""按需准备人物、头部、姿势检测和数据集清洗的离线权重。"""
import hashlib
import re
import tempfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from threading import Lock

import requests


@dataclass(frozen=True)
class Model:
    name: str
    source: str
    revision: str
    files: dict[str, tuple[int, str]]


PERSON = Model('动漫人物检测', 'deepghs/anime_person_detection', 'e39c744c22432ad01f91dd254fe2b02c8d878b8c', {
    'person_detect_v1.1_m/model.onnx': (103459671, 'c80365a98ca8388fd2f01fd5abea0439e92265bceceb048bef38b0849303467c'),
})
HEAD = Model('动漫头部检测', 'deepghs/anime_head_detection', '06604feee81983792a57c21081e539c0ae229833', {
    'head_detect_v2.0_s/model.onnx': (44585386, '6679f9b71192298bbf174d82e9e5581c3237b0c3dc67deace7cdbf686b070a00'),
    'head_detect_v2.0_s/model_type.json': (28, '90ee659505b714173f3bece4b47c31fc8d26c8c2f1db95eb5ef96677c106fcd4'),
})
POSE = Model('DWPose 全身姿势估计', 'yzd-v/DWPose', '1a7144101628d69ee7a3768d1ee3a094070dc388', {
    'dw-ll_ucoco_384.onnx': (134399116, '724f4ff2439ed61afb86fb8a1951ec39c6220682803b4a8bd4f598cd913b1843'),
})
SSCD = Model('SSCD 图片副本检测', 'chadloder/sscd-onnx', '9dbf06ea45677a87eec0222520fefa6c146872df', {
    'sscd_disc_mixup_fp32.onnx': (98152742, 'c3c0732a3113bf29858902431e3fdbf054687e3c6ad621954775797dfc9d656a'),
})
SSCD_PATH = Path(__file__).resolve().parents[1] / '.local' / 'sscd' / next(iter(SSCD.files))
_DOWNLOAD_LOCK = Lock()


@lru_cache(maxsize=64)
def _checksum(path, inode, mtime_ns, size):
    # 同一版本的文件只读一遍，重复检查不再扫描数百 MB。
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _matches(path, size, checksum):
    try:
        stat = path.stat()
    except FileNotFoundError:
        return False
    return stat.st_size == size and _checksum(path, stat.st_ino, stat.st_mtime_ns, stat.st_size) == checksum


def _missing(cache):
    for model in (PERSON, HEAD, POSE):
        base = cache / 'hub' / ('models--' + model.source.replace('/', '--'))
        ref = base / 'refs/main'
        current = ref.read_bytes() if ref.is_file() else b''
        # 共享缓存中的 main 可能已经更新。权重和配置完全相同时沿用它，不改写别的程序的索引。
        if re.fullmatch(b'[0-9a-f]{40}', current) and current != model.revision.encode():
            existing = base / 'snapshots' / current.decode()
            if all(_matches(existing / name, *meta) for name, meta in model.files.items()):
                continue
        snapshot = base / 'snapshots' / model.revision
        missing = [name for name, meta in model.files.items() if not _matches(snapshot / name, *meta)]
        if missing or current != model.revision.encode():
            yield model, snapshot, missing, ref


def model_status(cache: Path, proxy: str | None):
    models = [{'name': model.name, 'source': model.source, 'url': f'https://huggingface.co/{model.source}',
               'bytes': sum(model.files[name][0] for name in missing)}
              for model, _, missing, _ in _missing(cache)]
    return {'models': models, 'proxyEnabled': bool(proxy)}


def _download(session, model, name, target):
    size, checksum = model.files[name]
    url = f'https://huggingface.co/{model.source}/resolve/{model.revision}/{name}'
    try:
        with session.get(url, stream=True, timeout=(10, 90)) as response:
            response.raise_for_status()
            with target.open('wb') as stream:
                for chunk in response.iter_content(1024 * 1024):
                    if stream.tell() + len(chunk) > size:
                        raise ValueError(f'{model.name} 文件大小异常，请重新下载')
                    stream.write(chunk)
    except requests.RequestException as error:
        raise ValueError(f'{model.name} 下载失败，请检查网络和通用设置中的代理后重试') from error
    if not _matches(target, size, checksum):
        raise ValueError(f'{model.name} 校验失败，请重新下载')


def cleaning_model_status(proxy: str | None, download=False):
    size, checksum = SSCD.files[SSCD_PATH.name]
    with _DOWNLOAD_LOCK:
        ready = _matches(SSCD_PATH, size, checksum)
        if download and not ready:
            SSCD_PATH.parent.mkdir(parents=True, exist_ok=True)
            with requests.Session() as session, tempfile.TemporaryDirectory(dir=SSCD_PATH.parent) as directory:
                session.trust_env = False
                if proxy:
                    session.proxies.update(http=proxy, https=proxy)
                target = Path(directory) / SSCD_PATH.name
                _download(session, SSCD, SSCD_PATH.name, target)
                target.replace(SSCD_PATH)
                ready = True
    return {'ready': ready, 'bytes': size, 'source': SSCD.source, 'proxyEnabled': bool(proxy)}


def download_models(cache: Path, proxy: str | None):
    # 多个页面同时确认时，后到的请求重新检查缓存，避免重复消耗流量。
    with _DOWNLOAD_LOCK, requests.Session() as session:
        session.trust_env = False
        if proxy:
            session.proxies.update(http=proxy, https=proxy)
        for model, snapshot, missing, ref in _missing(cache):
            (cache / 'hub').mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=cache / 'hub') as directory:
                staging = Path(directory)
                for index, name in enumerate(missing):
                    _download(session, model, name, staging / str(index))
                # 同一模型的所有文件都通过校验后才替换目标，最后切换离线索引。
                for index, name in enumerate(missing):
                    target = snapshot / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    (staging / str(index)).replace(target)
                ref.parent.mkdir(parents=True, exist_ok=True)
                (staging / 'main').write_bytes(model.revision.encode())
                (staging / 'main').replace(ref)
        return model_status(cache, proxy)
