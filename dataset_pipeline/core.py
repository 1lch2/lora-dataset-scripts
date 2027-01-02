import copy
import csv
import hashlib
import json
import math
import os
import re
import shutil
import stat
import tempfile
import time
import uuid
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageOps

from . import ROOT
from .edit_caption import process_text_files_in_dataset
from .forge import ForgeClient
from .geometry import MIN_AREA, TARGET_AREA, area, default_scale, full_body_conflict, iou, propose, tag_suggestions, validate_box


DANBOORU_DATES = ('2026-01-05', '2026-04-30', '2026-08-23', '2026-12-16')

DEFAULTS = {
    "forge_url": "http://127.0.0.1:7860", "upscaler_1": "4x-UltraSharpV2", "upscaler_2": "ScuNET",
    "blend": 0.3, "tagger_model": "wd-eva02-large-tagger-v3", "tag_threshold": 0.3,
    "target_area": TARGET_AREA, "min_area": MIN_AREA, "duplicate_iou": 0.95,
    "copyright": "arknights", "danbooru_date": DANBOORU_DATES[0], "drop_tags": [],
    "tags_csv": str(ROOT / 'data/tags/wd-eva02-large-tagger-v3/selected_tags.csv'),
    "identity": "",
    "crop_mode": "auto",
    "import_captions": False,
}
EXTENSIONS = {".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".tif", ".tiff", ".gif"}


RATING_TAGS = frozenset(('rating:g', 'rating:s', 'rating:q', 'rating:e'))


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def upscale_cache_key(key, image, scale):
    # 仅透明底图的超分结果需要避开旧缓存。
    return digest([key, "white-background-v1"]) if scale != 1 and image.has_transparency_data else key


def upscale_rgb(image):
    if not image.has_transparency_data:
        return image.convert("RGB")
    rgba = image if image.mode == "RGBA" else image.convert("RGBA")
    background = Image.new("RGB", image.size, "white")
    background.paste(rgba, mask=rgba.getchannel("A"))
    return background


def file_digest(path):
    sha = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        if path.name == 'manifest.json':
            # 运行记录包含全部模型分数。一次编码后写入，避免逐项缩进和大量小写入。
            stream.write(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False))
        else:
            json.dump(data, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.flush()
        os.fsync(stream.fileno())
    # Windows 的普通读取句柄不共享删除权限，页面轮询可能短暂阻止原子替换。
    # 只重试访问/共享冲突；不删除旧文件，持续占用或权限问题仍向调用方报错。
    deadline = time.monotonic() + 2
    delay = 0.025
    while True:
        try:
            temporary.replace(path)
            break
        except OSError as error:
            remaining = deadline - time.monotonic()
            if os.name != 'nt' or getattr(error, 'winerror', None) not in (5, 32, 33) or remaining <= 0:
                raise
            time.sleep(min(delay, remaining))
            delay = min(delay * 2, 0.2)


def inside(path, root):
    try:
        Path(path).resolve().relative_to(Path(root).resolve())
        return True
    except ValueError:
        return False


def asset(run_dir, relative):
    path = (Path(run_dir) / relative).resolve()
    if not path.is_relative_to(Path(run_dir).resolve()):
        raise ValueError("路径超出工作目录")
    return path


def _quality_folders(options):
    tiers, assignments = options.get('tiers'), options.get('assignments')
    if not isinstance(tiers, list) or not isinstance(assignments, dict):
        raise ValueError('请检查质量档位和图片分档')
    folders = {}
    names = set()
    for tier in tiers:
        if not isinstance(tier, dict):
            raise ValueError('质量档位格式错误')
        key, name, repeat = tier.get('id'), tier.get('name'), tier.get('repeat')
        if not isinstance(key, str) or not key or key in folders:
            raise ValueError('质量档位标识为空或重复')
        if (not isinstance(name, str) or not name.strip() or name.strip().endswith('.')
                or re.search(r'[/\\:*?"<>|\x00-\x1f]', name)):
            raise ValueError('质量档名不能为空或包含无效的目录字符')
        name = name.strip()
        if name.casefold() in names:
            raise ValueError(f'质量档名重复：{name}')
        if type(repeat) is not int or not 1 <= repeat <= 2**53 - 1:
            raise ValueError('重复次数必须是正整数')
        names.add(name.casefold())
        folders[key] = f'{repeat}_{name}'
    if any(not isinstance(tier, str) or tier not in folders for tier in assignments.values()):
        raise ValueError('所选质量档位不存在')
    return {sample: folders[tier] for sample, tier in assignments.items()}


KAGGLE_PATH_BYTES = 248
KAGGLE_UNSAFE = re.compile(r"""[\\/:*?"<>|&;'#\[\]{}\x00-\x1f]""")
KAGGLE_SKIPPED = re.compile(r'__MACOSX|\.DS_Store|__pycache__|PaxHeader')


def _export_stem(stem):
    # 保留中文和内部空格。先替换符号，再打断可能由下划线拼出的上传忽略标记。
    stem = KAGGLE_UNSAFE.sub('_', stem)
    stem = re.sub(r'^ +| +$', lambda match: '_' * len(match[0]), stem)
    return KAGGLE_SKIPPED.sub(lambda match: match[0][:2] + '-' + match[0][2:], stem)


def _export_image(folder, filename, caption_suffix, used_stems):
    original = Path(filename)
    stem = _export_stem(original.stem)
    # Kaggle CLI 把根目录中的这些图片当作封面单独处理，会留下无配图的 TXT。
    if not folder and stem.casefold() == 'dataset-cover-image' and original.suffix.lower() in (
            '.png', '.jpg', '.jpeg', '.webp'):
        stem += '_'

    # ZIP 按整条相对路径的 UTF-8 字节数校验。给两种扩展名和重名序号都留出空间。
    prefix = f'{folder}/' if folder else ''
    suffix_bytes = max(len(original.suffix.encode()), len(caption_suffix.encode()))
    limit = KAGGLE_PATH_BYTES - len(prefix.encode()) - suffix_bytes
    encoded = stem.encode()

    def fit(number):
        available = limit - len(number)
        if available < 1:
            raise ValueError(f'分档目录过长，请缩短档名后再导出：{folder}')
        if len(encoded) <= available:
            return stem
        trimmed = encoded[:available].decode('utf-8', 'ignore').rstrip(' .')
        return trimmed if trimmed and not Path(trimmed).is_reserved() else '_'

    # 同目录下不同扩展名的图片也会争用同一个 TXT。每次截短并加序号后重新检查。
    directory = folder.casefold()
    base = fit('')
    key = directory, base.casefold()
    index = used_stems.get(key, 1)
    name = base
    number = ''
    while (directory, name.casefold()) in used_stems:
        index += 1
        number = f'_{index}'
        name = fit(number) + number
    used_stems[key] = index
    used_stems.setdefault((directory, name.casefold()), 1)
    image = Path(folder) / (name + original.suffix)
    return image, stem != original.stem, len(encoded) + len(number) > limit, bool(number)


@dataclass
class _ExportPair:
    source: dict
    candidate: dict
    source_image: Path
    original_name: str
    image: Path
    caption: Path
    replaced: bool
    shortened: bool
    numbered: bool


def _check_export_files(output, previous, pending):
    # 在递归前检查每层目录，避免遍历指向外部文件的目录联接或符号链接。
    def is_directory(path):
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f'导出目录中包含链接：{path}')
        return stat.S_ISDIR(info.st_mode)

    try:
        directory = is_directory(output)
    except FileNotFoundError:
        return
    if not directory:
        raise ValueError(f'输出路径不是目录：{output}')
    registered = {Path(name) for name in previous.keys() | pending.keys()}
    registered.update(Path(name + '.tmp') for name in pending)
    directories = [output]
    while directories:
        for path in directories.pop().iterdir():
            if is_directory(path):
                directories.append(path)
                continue
            relative = path.relative_to(output)
            if relative not in registered:
                raise ValueError(f'输出含非本运行生成的文件: {relative}')


def validate_config(config, *, dataset=True):
    roots = [Path(config[key]).resolve() for key in ("input_dir", "run_dir", "output_dir")] if dataset else []
    for i, root in enumerate(roots):
        for other in roots[i + 1:]:
            if inside(root, other) or inside(other, root):
                raise ValueError("输入、工作和输出目录不能相同或互相包含")
    if not 0 < config["min_area"] <= config["target_area"]:
        raise ValueError("像素下限必须大于零且不超过目标")
    for key in ("blend", "tag_threshold", "duplicate_iou"):
        if not math.isfinite(config[key]) or not 0 <= config[key] <= 1:
            raise ValueError(f"{key} 必须在 0 到 1 之间")
    if config["duplicate_iou"] == 0:
        raise ValueError("duplicate_iou 必须大于零")
    if urlparse(config["forge_url"]).scheme not in ("http", "https"):
        raise ValueError("forge_url 必须是 HTTP 地址")
    if not isinstance(config["drop_tags"], list) or any(not isinstance(t, str) for t in config["drop_tags"]):
        raise ValueError("drop_tags 必须是标签列表")
    identity = config["identity"]
    if config.get("crop_mode", "auto") not in ("auto", "prepared", "manual"):
        raise ValueError("crop_mode 必须是 auto、prepared 或 manual")
    if not isinstance(config.get("import_captions", False), bool):
        raise ValueError("import_captions 必须是布尔值")
    if not isinstance(config.get('recursive', True), bool):
        raise ValueError('recursive 必须是布尔值')
    if identity and (identity in (".", "..") or any(c in identity for c in '/\\:*?"<>|') or identity.endswith((".", " "))):
        raise ValueError("identity 必须是可用的单层目录名")


@contextmanager
def run_lock(directory):
    """运行锁在进程退出后释放，避免多个审核进程同时写入。"""
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".lock").open("a+b") as stream:
        stream.seek(0, 2)
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise ValueError("此运行正由另一个命令或审核操作处理，请稍后重试") from error
        try:
            yield
        finally:
            if os.name == "nt":
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream, fcntl.LOCK_UN)


def _audit_lists(audit):
    yield 'references', audit.get('options', {}).get('incrementalReferences', [])
    for key in ('localOnly', 'findings', 'samples', 'batches'):
        yield key, audit.get(key, [])
    for key in ('featureRuns', 'specialtyRuns'):
        for name, scope in audit.get(key, {}).items():
            yield f'{key}/{name}', scope.get('samples', [])
    yield 'costumeRun', audit.get('costumeRun', {}).get('samples', [])


def prune_references(data, removed_ids, undo=None):
    if not removed_ids:
        return
    # 撤销必须覆盖整个操作批次，不能只在剩下的图片上执行其中一部分。
    if any(row['source'] in removed_ids for row in data.get('tag_edit_undo', {}).get('rows', [])):
        batch = data.pop('tag_edit_undo')
        if undo is not None:
            undo['tag_edit_undo'] = batch
    assignments = data.get('export_settings', {}).get('assignments', {})
    for key in list(assignments):
        if key.partition('/')[0] in removed_ids:
            tier = assignments.pop(key)
            if undo is not None:
                undo.setdefault('assignments', {})[key] = tier
    audit = data.get('tag_audit', {})
    for key, rows in _audit_lists(audit):
        if key == 'batches':
            removed = [(i, row) for i, row in enumerate(rows)
                       if any(item['source'] in removed_ids for item in row.get('changes', []))]
        else:
            removed = [(i, row) for i, row in enumerate(rows) if row['source'] in removed_ids]
        if removed:
            for i, _ in reversed(removed):
                del rows[i]
            if undo is not None:
                undo.setdefault('audit_rows', {})[key] = removed
    if undo and 'audit_rows' in undo:
        undo['audit_version'] = digest(audit)


def restore_references(data, undo):
    if 'tag_edit_undo' in undo and 'tag_edit_undo' not in data:
        data['tag_edit_undo'] = undo['tag_edit_undo']
    settings = data.get('export_settings', {})
    tiers = {tier['id'] for tier in settings.get('tiers', [])}
    for key, tier in undo.get('assignments', {}).items():
        if tier in tiers:
            settings['assignments'][key] = tier
    # 只恢复原轮次的检查记录，避免覆盖删除后重新执行的检查或人工决定。
    audit = data.get('tag_audit', {})
    if 'audit_rows' in undo and digest(audit) == undo['audit_version']:
        for key, rows in _audit_lists(audit):
            for i, row in undo['audit_rows'].get(key, []):
                rows.insert(i, row)


class Run:
    base_data: dict | None = None

    def __init__(self, directory, data, client=None, analyzer=None):
        self.directory = Path(directory).resolve()
        self.data = data
        self.config = data["config"]
        if not self.config.get("copyright"):
            self.config["copyright"] = DEFAULTS["copyright"]
        self.config.setdefault('danbooru_date', DEFAULTS['danbooru_date'])
        validate_config(self.config)
        if Path(self.config["run_dir"]).resolve() != self.directory:
            raise ValueError("运行目录与记录不一致")
        self.client = client or ForgeClient(self.config)
        self.analyzer = analyzer

    @classmethod
    def load(cls, directory, config_overrides=None, *, incremental_id=None, **kwargs):
        data = json.loads((Path(directory) / "manifest.json").read_text(encoding="utf-8"))
        if data.get("version") != 1:
            raise ValueError("不支持的运行记录版本")
        if config_overrides:
            data['config'].update(config_overrides)
        run = cls(directory, data, **kwargs)
        run.read_tag_files()
        if incremental_id is not None:
            run.open_incremental(incremental_id)
        return run

    def open_incremental(self, batch_id):
        """复用审核和打标流程，只有更新导出时才能把本批样本并入主记录。"""
        batch = self.data.get('incremental_batch')
        if not batch or batch['id'] != batch_id:
            raise ValueError('增量批次已变化，请刷新后重试')
        self.base_data = self.data
        self.config = {**self.config, 'crop_mode': 'manual', 'import_captions': False}
        self.data = {'version': 1, 'config': self.config, **batch}
        for key in ('export_dir', 'export_settings', 'exports', 'export_history'):
            if key in self.base_data and key not in batch:
                self.data[key] = copy.deepcopy(self.base_data[key])
        self.read_tag_files()

    def finish_incremental(self):
        """导出落盘后一次性提交新样本、导出登记和仅限本地的图片选择。"""
        base = self.base_data
        removed = self.data.get('deleted_sources', {})
        if removed:
            base.setdefault('deleted_sources', {}).update(removed)
        if self.data.get('redo') and removed:
            for sid in removed:
                del base['sources'][sid]
            prune_references(base, removed)
            if 'deleted_thumbnail' in self.data and base.get('thumbnail_choice') == self.data['deleted_thumbnail']:
                base.pop('thumbnail_choice')
        base['sources'].update(self.data['sources'])
        for key in ('exports', 'export_dir', 'export_history', 'export_settings', 'export_snapshot', 'incremental_files'):
            base[key] = self.data[key]
        base['last_incremental'] = {key: self.data[key] for key in
                                    ('id', 'directory', 'recursive', 'skipped', 'tag_audit', 'tagging_options',
                                     'drop_tags_override') if key in self.data}
        base['last_incremental']['source_ids'] = list(self.data['sources'])
        local_only = self.data.get('tag_audit', {}).get('localOnly')
        if local_only or (self.data.get('redo') and 'tag_audit' in base):
            audit = base.setdefault('tag_audit', {'findings': [], 'batches': []})
            audit['localOnly'] = [item for item in audit.get('localOnly', [])
                                  if item['source'] not in self.data['sources']] + (local_only or [])
        del base['incremental_batch']
        self.data = base
        self.config = base['config']
        self.base_data = None
        self.save()

    def save(self):
        self.data["updated_at"] = time.time()
        if self.base_data is None:
            atomic_json(self.directory / "manifest.json", self.data)
            return
        # 主记录仍能单独打开和导出，每次续做应读取最新的主导出位置和分档。
        inherited = {'config', 'version', 'export_history', 'exports', 'export_snapshot'}
        if 'export_pending' not in self.data and not self.data.get('redo'):
            inherited.update(('export_settings', 'export_dir'))
        self.base_data['incremental_batch'] = {k: v for k, v in self.data.items() if k not in inherited}
        atomic_json(self.directory / "manifest.json", self.base_data)

    def read_tag_files(self):
        """Sidecar captions are the editable source of truth; retain model history."""
        for source in self.data["sources"].values():
            for candidate in source.get("candidates", []):
                tag = candidate.get("tag")
                if not tag or not tag.get("image"):
                    continue
                path = self.tag_file(tag)
                if not path.is_file():
                    continue
                tags = parse_caption_tags(path.read_text(encoding="utf-8-sig"))
                if tags != tag["tags"]:
                    tag["operations"].append({"mode": "set", "tags": tags, "origin": "txt"})
                    tag["tags"] = tags

    def tag_file(self, tag):
        return asset(self.directory, tag.get('caption', Path(tag['image']).with_suffix('.txt').as_posix()))

    def preserve_filename(self, source):
        return source.get('preserve_filename', self.config.get('crop_mode') in ('manual', 'prepared'))

    def write_tag_file(self, tag):
        # 原图和派生图片由内容键定位、只读复用。重做中所有可写 TXT（含重新打标）独立保存。
        if self.base_data is not None and self.data.get('redo'):
            relative = Path(tag['image']).with_suffix('.txt')
            tag['caption'] = (Path('captions') / self.data['id'] / relative).as_posix()
        path = self.tag_file(tag)
        content = ", ".join(tag["tags"]) + "\n"
        if path.is_file() and path.read_text(encoding="utf-8-sig") == content:
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".txt.tmp")
        try:
            temporary.write_text(content, encoding="utf-8")
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)

    def ensure_tag_files(self):
        """Backfill legacy captions, including history, without overwriting files."""
        written = 0
        def visit(value):
            nonlocal written
            if isinstance(value, dict):
                if "image" in value and "tags" in value and "raw" in value:
                    image = asset(self.directory, value["image"])
                    if image.is_file() and not self.tag_file(value).exists():
                        self.write_tag_file(value)
                        written += 1
                for item in value.values():
                    visit(item)
            elif isinstance(value, list):
                for item in value:
                    visit(item)
        visit(self.data["sources"])
        return written

    def _prepare_key(self, fingerprint, scale):
        keys = ("forge_url", "upscaler_1", "upscaler_2", "blend", "target_area", "min_area", "duplicate_iou")
        if self.config.get("crop_mode", "auto") == "prepared":
            return digest([fingerprint, scale, "prepared-v1"])
        return digest([fingerprint, scale, {k: self.config[k] for k in keys}, "crop-v1-imgutils-0.19.0"])

    def prepare_source(self, record, scale=None):
        started = time.monotonic()
        source = Path(record["source_path"])
        if not inside(source, self.config["input_dir"]):
            raise ValueError("源文件超出输入目录")
        fingerprint = file_digest(source)
        with Image.open(source) as image:
            original = ImageOps.exif_transpose(image).copy()
        if original.mode not in ("RGB", "RGBA"):
            original = original.convert("RGBA" if original.has_transparency_data else "RGB")
        prepared = self.config.get("crop_mode", "auto") == "prepared"
        selected_scale = scale if scale is not None else record.get("scale_override", 1 if prepared else default_scale(original.size))
        if selected_scale not in (1, 1.5, 2):
            raise ValueError("倍率只能为 1、1.5 或 2")
        key = upscale_cache_key(self._prepare_key(fingerprint, selected_scale), original, selected_scale)
        cached = (record.get("prepare_key") == key and not record.get("error")
                and asset(self.directory, record["original"]).is_file()
                and asset(self.directory, record["working"]).is_file())
        if cached and record.get("proposal_version") == 3:
            return False
        if cached and record.get("proposal_version") == 2:
            crops, notes = propose(record["working_size"], record["detection"],
                                   self.config["target_area"], self.config["min_area"],
                                   self.config["duplicate_iou"], record.get("person_index"))
            lower_allowed = any(c["kind"] == "lower" or "lower" in c["aliases"] for c in crops)
            record.setdefault("history", []).append({"at": time.time(), "working": record["working"],
                                                       "candidates": copy.deepcopy(record["candidates"])})
            if not lower_allowed:
                record["candidates"] = [c for c in record["candidates"]
                                        if not (c["kind"] == "lower" and c["status"] == "pending"
                                                and not c.get("box_history") and not c.get("tag"))]
                for candidate in record["candidates"]:
                    candidate["aliases"] = [k for k in candidate.get("aliases", []) if k != "lower"]
            record.update(proposal_version=3, notes=notes)
            self.save()
            return True
        original_path = f"original/{record['id']}-{fingerprint[:16]}.png"
        original_file = asset(self.directory, original_path)
        original_file.parent.mkdir(parents=True, exist_ok=True)
        if not original_file.exists():
            original.save(original_file)
        working_path = f"working/{record['id']}-{key[:16]}.png"
        working_file = asset(self.directory, working_path)
        working_file.parent.mkdir(parents=True, exist_ok=True)
        if working_file.exists():
            with Image.open(working_file) as image:
                working = image.copy()
        else:
            if selected_scale != 1:
                self.client.check()
                working = self.client.upscale(upscale_rgb(original), selected_scale)
            else:
                working = original.copy()
            working.save(working_file)
        if prepared:
            analysis = {"detection": {"persons": [], "heads": []}, "crops": [],
                        "notes": ["按已裁切素材接入，保留现有尺寸；需要补裁时可手动新建裁框。"]}
        elif cached:
            crops, notes = propose(working.size, record["detection"], self.config["target_area"],
                                   self.config["min_area"], self.config["duplicate_iou"])
            analysis = {"detection": record["detection"], "crops": crops, "notes": notes}
        elif self.analyzer is None:
            from .vision import analyze
            analysis = analyze(working, self.config)
        else:
            analysis = self.analyzer(working, self.config)
        old_candidates = {c["id"]: c for c in record.get("candidates", [])}
        if old_candidates:
            record.setdefault("history", []).append({
                "at": time.time(), "working": record.get("working"),
                "candidates": copy.deepcopy(record["candidates"]),
            })
        candidates = [{"id": "full", "kind": "full", "box": None, "aliases": [], "status": "accepted"},
                      *analysis["crops"]]
        for candidate in candidates:
            previous = old_candidates.get(candidate["id"], {})
            if previous.get("tag"):
                candidate["tag"] = copy.deepcopy(previous["tag"])
                if candidate["id"] != "full" or fingerprint != record.get("fingerprint"):
                    candidate["tag"]["stale"] = True
        record.update(fingerprint=fingerprint, original=original_path, working=working_path,
                      original_size=list(original.size), working_size=list(working.size),
                      scale=selected_scale, prepare_key=key, candidates=candidates,
                      detection=analysis["detection"], notes=analysis["notes"],
                      proposal_version=3,
                      prepare_seconds=round(time.monotonic() - started, 3))
        record.pop("error", None)
        record.pop("person_index", None)
        if scale is not None:
            record["scale_override"] = scale
        self.save()
        return True

    def locate(self, source_id, candidate_id=None):
        source = self.data["sources"].get(source_id)
        if not source or not source.get("active", True):
            raise ValueError("图片不存在或已移出输入目录")
        if candidate_id is None:
            return source
        candidate = next((c for c in source.get("candidates", []) if c["id"] == candidate_id), None)
        if candidate is None:
            raise ValueError("裁切候选不存在")
        return source, candidate

    def change_crop(self, source_id, candidate_id=None, box=None, status=None):
        source = self.locate(source_id)
        if source.get("error"):
            raise ValueError("请先重新 prepare 修复图片处理错误")
        if candidate_id is None:
            box = validate_box(box, source["working_size"])
            number = 1 + max([int(c["id"].split("_")[-1]) for c in source["candidates"]
                              if c["id"].startswith("manual_")] or [0])
            candidate = {"id": f"manual_{number}", "kind": "manual", "box": box,
                         "aliases": [], "status": "pending"}
            source["candidates"].append(candidate)
        else:
            _, candidate = self.locate(source_id, candidate_id)
        if candidate["kind"] == "full":
            raise ValueError("完整原图固定保留，不可修改裁框")
        if box is not None:
            box = validate_box(box, source["working_size"])
            if box != candidate["box"]:
                candidate.setdefault("box_history", []).append(candidate["box"])
                candidate["box"] = box
                candidate["status"] = "pending"
                if candidate.get("tag"):
                    candidate["tag"]["stale"] = True
        if status is not None:
            if status not in ("pending", "accepted", "rejected"):
                raise ValueError("无效审核状态")
            if status == "accepted":
                if area(candidate["box"]) < self.config["min_area"]:
                    raise ValueError("裁片不足像素下限，请扩大范围")
                if iou(candidate["box"], [0, 0, *source["working_size"]]) >= self.config["duplicate_iou"]:
                    raise ValueError("与完整构图重复")
                for other in source["candidates"]:
                    if other is not candidate and other["box"] and other["status"] == "accepted":
                        if iou(candidate["box"], other["box"]) >= self.config["duplicate_iou"]:
                            raise ValueError("与已接受裁片重复，请只保留一张")
            candidate["status"] = status
        self.save()
        return candidate

    def delete_crop(self, source_id, candidate_id):
        if not isinstance(candidate_id, str):
            raise ValueError('请选择要删除的裁切')
        source, candidate = self.locate(source_id, candidate_id)
        if candidate['kind'] == 'full':
            raise ValueError('完整图固定保留，不可删除')
        source.setdefault('history', []).append({'at': time.time(), 'action': 'delete_crop',
                                                'candidate': copy.deepcopy(candidate)})
        source['candidates'].remove(candidate)
        self.data.get('export_settings', {}).get('assignments', {}).pop(f'{source_id}/{candidate_id}', None)
        self.save()

    def select_person(self, source_id, index):
        source = self.locate(source_id)
        crops, notes = propose(source["working_size"], source["detection"], self.config["target_area"],
                               self.config["min_area"], self.config["duplicate_iou"], index)
        source.setdefault("history", []).append({"at": time.time(), "working": source["working"],
                                                  "candidates": copy.deepcopy(source["candidates"])})
        previous = {c["id"]: c for c in source["candidates"]}
        for crop in crops:
            if previous.get(crop["id"], {}).get("tag"):
                crop["tag"] = copy.deepcopy(previous[crop["id"]]["tag"])
                crop["tag"]["stale"] = True
        source["candidates"] = [previous["full"], *crops]
        source.update(notes=notes, person_index=index)
        self.save()

    def tag_key(self, source, candidate):
        image_key = source["fingerprint"] if candidate["kind"] == "full" else source["prepare_key"]
        if candidate['kind'] == 'full' and source.get('original_backup'):
            image_key = digest([image_key, source['original']])
        return digest([image_key, candidate["box"], 1280, self.config["tagger_model"],
                       self.config["tag_threshold"],
                       source.get("detection") if candidate["box"] else None, "tag-v2-before-resize"])

    def current_tag(self, source, candidate):
        tag = candidate.get("tag")
        return bool(tag and not tag.get("stale") and tag["key"] == self.tag_key(source, candidate))

    def _materialize(self, source, candidate, key):
        if candidate['kind'] == 'full' and self.preserve_filename(source):
            return source['original']
        relative = f"images/{source['id']}_{candidate['id']}-{key[:16]}.png"
        destination = asset(self.directory, relative)
        if destination.exists():
            return relative
        with Image.open(asset(self.directory, source["original"] if candidate["kind"] == "full" else source["working"])) as image:
            oriented = ImageOps.exif_transpose(image)
            output = oriented.copy() if candidate["box"] is None else oriented.crop(candidate["box"])
        if candidate["box"] and output.width * output.height < self.config["min_area"]:
            raise ValueError("裁片低于像素下限")
        # 保持历史裁片的短边缩放与取整规则，避免额外的 PNG 编解码。
        shortest = min(output.size)
        if shortest >= 1280 and self.config.get("crop_mode", "auto") == "auto":
            ratio = 1280 / shortest
            output = output.resize((int(output.width * ratio), int(output.height * ratio)), Image.LANCZOS)
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(".tmp")
        try:
            output.save(temporary, format="PNG", compress_level=1)
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)
        return relative

    def tag_all(self):
        self.read_tag_files()
        self.ensure_tag_files()
        failures = []
        if not any(s.get('active', True) and c['status'] == 'accepted'
                   and (not self.current_tag(s, c) or not asset(self.directory, c['tag']['image']).is_file())
                   for s in self.data['sources'].values() for c in s['candidates']):
            return failures
        self.client.check(tagging=True)
        for source in self.data["sources"].values():
            if not source.get("active", True):
                continue
            if source.get("error"):
                failures.append(f"{source['relative']}: 图片准备失败")
                continue
            if not Path(source["source_path"]).is_file() or file_digest(source["source_path"]) != source["fingerprint"]:
                failures.append(f"{source['relative']}: 源文件已变化，请在网页刷新数据集后重新处理")
                continue
            for candidate in source["candidates"]:
                if candidate["status"] != "accepted":
                    continue
                if self.current_tag(source, candidate) and asset(self.directory, candidate["tag"]["image"]).is_file():
                    continue
                started = time.monotonic()
                try:
                    key = self.tag_key(source, candidate)
                    if candidate["box"] is None:
                        image = asset(self.directory, source['original']) if source.get('original_backup') else Path(source['source_path'])
                        scores = self.client.tag(image)
                    else:
                        with Image.open(asset(self.directory, source["working"])) as image:
                            with ImageOps.exif_transpose(image).crop(candidate["box"]) as crop:
                                scores = self.client.tag(crop)
                    # Training-size images are generated only after interrogation.
                    relative = self._materialize(source, candidate, key)
                    raw = list(dict.fromkeys(normalize(t) for t in scores))
                    removed = ["full body"] if "full body" in raw and full_body_conflict(
                        candidate["box"], source["detection"], source["working_size"]) else []
                    old = candidate.get("tag", {})
                    if old:
                        candidate.setdefault("tag_history", []).append(copy.deepcopy(old))
                    tag = {"key": key, "image": relative, "raw": raw, "scores": scores,
                           "auto_removed": removed, "operations": old.get("operations", []),
                           "suggestions": tag_suggestions(raw, removed, candidate["box"], source["detection"]),
                           "restore_raw": old.get("restore_raw", False), "stale": False,
                           "seconds": round(time.monotonic() - started, 3)}
                    if candidate['kind'] == 'full' and self.preserve_filename(source):
                        caption_name = source.get('caption_name', Path(source['relative']).with_suffix('.txt').name)
                        tag['caption'] = Path(relative).with_name(caption_name).as_posix()
                    tag["tags"] = edited_tags(tag)
                    self.write_tag_file(tag)
                    candidate["tag"] = tag
                    candidate.pop("error", None)
                    self.save()
                except Exception as error:
                    candidate["error"] = str(error)
                    failures.append(f"{source['relative']}/{candidate['id']}: {error}")
                    self.save()
        return failures

    def import_caption(self, source):
        candidate = source['candidates'][0]
        caption = Path(source['source_path']).with_suffix('.txt')
        if candidate.get('tag') or not caption.is_file():
            return
        tags = parse_caption_tags(caption.read_text(encoding='utf-8-sig'))
        key = self.tag_key(source, candidate)
        tag = {'key': key, 'image': self._materialize(source, candidate, key), 'raw': tags,
               'tags': tags, 'scores': {}, 'auto_removed': [], 'operations': [],
               'suggestions': [], 'stale': False, 'origin': 'imported_caption'}
        self.write_tag_file(tag)
        candidate['tag'] = tag

    def edit_tags(self, selections, operation, preview=False):
        self.read_tag_files()
        # Validate the whole batch before changing any image.
        targets = [self.locate(s[0], s[1]) for s in selections]
        if not targets:
            raise ValueError("请先选择图片")
        mode = operation.get("mode")
        if mode not in ("add", "remove", "replace", "match", "sort", "dedupe", "set", "restore"):
            raise ValueError("未知标签操作")
        if mode in ("add", "remove", "set") and (not isinstance(operation.get("tags"), list)
                or any(not isinstance(t, str) for t in operation["tags"])):
            raise ValueError("需要标签列表")
        if mode == "replace" and (not operation.get("old") or not operation.get("new")):
            raise ValueError("替换需要原标签和新标签")
        for source, candidate in targets:
            if not self.current_tag(source, candidate) or candidate["status"] != "accepted":
                raise ValueError("选中图片的标签过期或尚未打标，请先运行 tag")
        operation = copy.deepcopy(operation)
        if mode == "sort":
            counts = {}
            for _, candidate in targets:
                for text in set(caption_tags(candidate["tag"]["tags"])):
                    counts[text] = counts.get(text, 0) + 1
            operation["counts"] = counts
        # Calculate every result before writing, including regex/replacement validation.
        changes = []
        for source, candidate in targets:
            tag = copy.deepcopy(candidate["tag"])
            if mode == "restore":
                tag.update(operations=[], restore_raw=True)
            else:
                tag["operations"].append(operation)
            after = edited_tags(tag)
            before = candidate["tag"]["tags"]
            if mode == "dedupe":
                path = asset(self.directory, tag["image"]).with_suffix(".txt")
                if path.is_file():
                    before = [normalize(t) for t in re.split(r"[,\r\n]+", path.read_text(encoding="utf-8-sig")) if normalize(t)]
            changes.append({"source": source["id"], "candidate": candidate["id"],
                            "name": f"{source['relative']} / {candidate['kind']}",
                            "before": before, "after": after})
        result = {"total": len(targets), "changed": sum(c["before"] != c["after"] for c in changes),
                  "examples": [{**c, 'before': caption_tags(c['before']), 'after': caption_tags(c['after'])}
                               for c in changes if c['before'] != c['after']][:20]}
        if preview:
            return result
        undo_rows = []
        for (_, candidate), change in zip(targets, changes):
            tag = candidate["tag"]
            if mode == "restore":
                tag.setdefault("edit_history", []).append(copy.deepcopy(tag["operations"]))
                tag.update(operations=[], restore_raw=True)
            else:
                if mode in ("add", "match", "replace", "remove", "sort", "dedupe") and change["before"] == change["after"]:
                    if mode == "dedupe":
                        self.write_tag_file(tag)
                    continue
                tag["operations"].append(copy.deepcopy(operation))
            tag["tags"] = edited_tags(tag)
            self.write_tag_file(tag)
            if mode in ("add", "remove", "match", "replace"):
                index = len(tag["operations"]) - 1
                undo_rows.append({"source": change["source"], "candidate": change["candidate"],
                                  "index": index, "signature": tag_edit_signature(tag, index)})
        if undo_rows:
            undo_mode = mode
            if mode == "match":
                undo_mode = "replace" if operation.get("new") else "remove"
            self.data["tag_edit_undo"] = {"id": uuid.uuid4().hex, "mode": undo_mode, "rows": undo_rows}
        self.save()
        return result

    def undo_tag_edit(self, batch_id):
        """只撤销最近一次实际修改标签的添加、删除或替换。"""
        batch = self.data.get("tag_edit_undo")
        if not batch or batch["id"] != batch_id:
            raise ValueError("可撤销的批次已变化，请刷新后重试")
        updates = []
        for row in batch["rows"]:
            source, candidate = self.locate(row["source"], row["candidate"])
            if candidate["status"] != "accepted" or not self.current_tag(source, candidate):
                raise ValueError("批次中的图片或标签已失效，未执行撤销")
            tag = candidate["tag"]
            index = row["index"]
            operations = tag["operations"]
            if (len(operations) <= index or tag_edit_signature(tag, index) != row["signature"]
                    or any(op["mode"] not in ("add", "dedupe") for op in operations[index + 1:])):
                raise ValueError(f"{source['relative']} 的标签已有后续修改，未执行撤销")
            path = self.tag_file(tag)
            if (not path.is_file() or path.read_text(encoding="utf-8-sig") != ", ".join(tag["tags"]) + "\n"
                    or edited_tags(tag) != tag["tags"]):
                raise ValueError(f"{source['relative']} 的工作标签已变化，未执行撤销")
            restored = {**tag, "operations": operations[:index] + operations[index + 1:]}
            restored["tags"] = edited_tags(restored)
            updates.append((candidate, tag, restored))

        # 所有样本验证通过后才写入，写入中断时复原本次已写的工作标签。
        written = []
        try:
            for candidate, original, restored in updates:
                self.write_tag_file(restored)
                candidate["tag"] = restored
                written.append((candidate, original))
            del self.data["tag_edit_undo"]
            self.save()
        except Exception:
            self.data["tag_edit_undo"] = batch
            for candidate, original in reversed(written):
                candidate["tag"] = original
                self.write_tag_file(original)
            raise
        return {"changed": len(updates)}

    def _export_sources(self):
        # 还未导出过的增量批次需要连同原样本一起生成第一份完整训练集。
        sources = self.data['sources'].values()
        if self.base_data is not None and not self.base_data.get('exports'):
            sources = [*self.base_data['sources'].values(), *sources]
        return [source for source in sources if source.get('active', True)]

    def export_target(self, options=None):
        default = Path(self.config['output_dir'])
        if options is not None and (not isinstance(options, dict) or not isinstance(options.get('parent'), str)):
            raise ValueError('请检查导出设置和目标目录')
        parent = options['parent'].strip() if options is not None else ''
        if parent and not Path(parent).is_absolute():
            raise ValueError('请输入导出位置的绝对路径')
        output = (Path(parent) if parent else default.parent).resolve() / default.name
        validate_config({**self.config, 'output_dir': str(output)})
        batch = self.data.get('incremental_batch', {})
        if batch.get('export_pending') or batch.get('redo'):
            raise ValueError('增量数据尚未更新完成，请先进入增量批次继续更新')
        if self.base_data is not None:
            if self.data.get('redo') and self.data['redo_baseline'] != digest(
                    {sid: self.base_data['sources'].get(sid) for sid in self.base_data['last_incremental']['source_ids']}):
                raise ValueError('重做期间原批次已被编辑，请检查原数据后放弃重做并重新进入')
            if self.base_data.get('export_pending'):
                raise ValueError('原数据集的导出尚未完成，请先恢复导出')
            if options is None:
                raise ValueError('请先为增量数据设置质量分档')
            if self.base_data.get('exports') and output != Path(self.base_data.get('export_dir', default)):
                raise ValueError('增量数据只能追加到最近一次成功导出的目录')
            if self.data.get('export_pending') and output != Path(self.data['export_dir']):
                raise ValueError('上次更新尚未完成，请在原导出位置继续更新')
            validate_config({**self.config, 'input_dir': self.data['directory'], 'output_dir': str(output)})
        for path in (default, self.data.get('export_dir', default), *self.data.get('export_history', {})):
            if Path(path) in output.parents or output in Path(path).parents:
                raise ValueError('不同导出目录不能互相包含，请选择数据集目录的上级目录')
        if options is None:
            return output, {}
        folders = _quality_folders(options)
        samples = {f"{s['id']}/{c['id']}" for s in self._export_sources()
                   for c in s['candidates'] if c['status'] == 'accepted'}
        if not folders.keys() <= samples:
            raise ValueError('部分分档图片已失效，请重新选择')
        if self.base_data is not None:
            if samples != folders.keys():
                raise ValueError('更新数据集前请完成所有图片的质量分档')
            if self.base_data.get('exports'):
                saved = self.base_data.get('export_settings', {})
                tiers = {t['id']: (t['name'].strip(), t['repeat']) for t in options['tiers']}
                if any(tiers.get(t['id']) != (t['name'], t['repeat']) for t in saved.get('tiers', [])):
                    raise ValueError('增量更新时请保留原有质量分档的名称和重复次数')
        return output, folders

    def _incremental_outputs(self):
        """将保留文件和允许本批次重做的文件分开，预览命名和写入共用同一范围。"""
        registered = self.base_data.get('exports', {})
        if not self.data.get('redo'):
            return registered, {}
        if set(self.base_data['last_incremental']['source_ids']) != (
                self.data['sources'].keys() | self.data.get('deleted_sources', {}).keys()):
            raise ValueError('最近增量批次已变化，请重新打开')
        names = set(self.base_data['incremental_files'])
        if not names <= registered.keys():
            raise ValueError('上批导出文件登记不完整，请先核对原数据集')
        retained = {name: value for name, value in registered.items() if name not in names}
        return retained, {name: registered[name] for name in names}

    def _export_pairs(self, folders, *, verify_sources):
        """预览和写入使用相同的命名顺序，只有正式导出需要逐张核对源文件指纹。"""
        sources = self._export_sources()
        selected = []
        for source in sources:
            if source.get("error") or (verify_sources and (
                    not Path(source["source_path"]).is_file()
                    or file_digest(source["source_path"]) != source["fingerprint"])):
                raise ValueError("输入已变化或 图片准备失败，请先重新处理")
            if any(c["status"] == "pending" for c in source["candidates"]):
                raise ValueError("仍有待审核裁框，请接受或删除后再导出")
            for candidate in source["candidates"]:
                if candidate["status"] == "accepted":
                    if not self.current_tag(source, candidate):
                        raise ValueError("仍有未打标或过期标签，请先完成打标")
                    selected.append((source, candidate))
        if not selected:
            raise ValueError("没有可导出的图片")
        used_stems = {}
        if self.base_data is not None:
            retained, _ = self._incremental_outputs()
            for name in retained:
                used_stems[name.rpartition('/')[0].casefold(), Path(name).stem.casefold()] = 1
        pairs = []
        for source, candidate in sorted(selected, key=lambda pair: (pair[0]['relative'], pair[1]['id'])):
            image_path = asset(self.directory, candidate['tag']['image'])
            if candidate['kind'] == 'full' and self.preserve_filename(source):
                image_path = asset(self.directory, source['original']) if source.get('original_backup') else Path(source['source_path'])
                filename = Path(source['relative']).name
                caption_suffix = Path(source.get('caption_name', 'caption.txt')).suffix
            else:
                filename = f"{source['id']}_{candidate['id']}{image_path.suffix}"
                caption_suffix = '.txt'
            folder = folders.get(f"{source['id']}/{candidate['id']}", '')
            image, replaced, shortened, numbered = _export_image(folder, filename, caption_suffix, used_stems)
            pairs.append(_ExportPair(source, candidate, image_path, filename, image, image.with_suffix(caption_suffix),
                                     replaced, shortened, numbered))
        return pairs

    def preview_export(self, options):
        output, folders = self.export_target(options)
        pairs = self._export_pairs(folders, verify_sources=False)
        # 分档目录由用户命名，增量更新时还可能锁定。只提示风险，不移动已登记的文件。
        unsafe_folders = sorted(name for name in set(folders.values()) if name != _export_stem(name))
        return {'output': str(output), 'unsafeFolders': unsafe_folders, 'files': [
            {'key': f"{pair.source['id']}/{pair.candidate['id']}", 'originalName': pair.original_name,
             'image': pair.image.as_posix(), 'caption': pair.caption.as_posix(),
             'replaced': pair.replaced, 'shortened': pair.shortened, 'numbered': pair.numbered}
            for pair in pairs
        ]}

    def _prepare_incremental_export(self, output, pending, tag_counts):
        # 统计时读取实际 TXT，保留用户在其他批次导出目录中的修订。
        retained, replaced = self._incremental_outputs()
        for relative in retained:
            path = asset(output, relative)
            if not path.is_file():
                raise ValueError(f'原导出文件缺失，请先恢复文件再更新：{relative}')
            if path.suffix.lower() == '.txt':
                tag_counts.update(parse_caption_tags(path.read_text(encoding='utf-8-sig')))

        # 重做中断时，同一文件可能仍是原版，或已被替换为本轮版本。两次登记之外的内容拒绝改写。
        for relative in replaced.keys() | pending.keys():
            path = asset(output, relative)
            if not path.exists():
                if not pending:
                    raise ValueError(f'上批导出文件缺失，请先恢复：{relative}')
                continue
            if file_digest(path) not in (replaced.get(relative), pending.get(relative)):
                raise ValueError(f'增量导出文件已被外部修改，请先备份并恢复：{relative}')
        # 重试允许调整分档。撤回中断时已写入的新文件，避免后续清理遗漏上次的目标。
        for relative in pending:
            path = asset(output, relative)
            if path.exists() and (relative not in replaced or file_digest(path) != replaced[relative]):
                path.unlink()
            asset(output, relative + '.tmp').unlink(missing_ok=True)
        return retained, replaced

    def export(self, options=None):
        output, folders = self.export_target(options)
        self.read_tag_files()
        pairs = self._export_pairs(folders, verify_sources=True)
        csv_path = Path(self.config["tags_csv"])
        if not self.config["tags_csv"] or not csv_path.is_file():
            raise ValueError(f"未找到 EVA02-Large 标签词表：{csv_path}，请检查项目 data/tags 资源是否完整")
        with csv_path.open(encoding="utf-8-sig", newline="") as stream:
            character_tags = {normalize(row["name"]) for row in csv.DictReader(stream) if row["category"] == "4"}
        # 旧版清单只对应默认位置。切换目录后各自保留最后成功和中断时的文件登记。
        history = dict(self.data.get('export_history', {}))
        active = self.data.get('export_dir', self.config['output_dir'])
        if 'exports' in self.data or 'export_pending' in self.data:
            fields = ('exports', 'export_pending', 'export_snapshot')
            previous_record = {k: self.data[k] for k in fields if k in self.data}
            previous_record['export_dir'] = active
            if 'export_snapshot' not in previous_record and 'export_settings' in self.data:
                previous_record['export_settings'] = {'tiers': self.data['export_settings']['tiers']}
            history[os.path.normcase(active)] = previous_record
        record = history.pop(os.path.normcase(output), {})
        incremental = self.base_data is not None
        previous = self.base_data.get('exports', {}) if incremental else record.get('exports', {})
        pending = self.data.get('export_pending', {}) if incremental else record.get('export_pending', {})
        _check_export_files(output, previous, pending)
        with tempfile.TemporaryDirectory(dir=self.directory) as temporary:
            staging = Path(temporary) / 'output'
            # 标签清理仍按角色分组，导出文件仅按用户指定的质量分档分目录。
            captions = Path(temporary) / 'captions'
            caption_outputs = []
            extra_drop = self.data.get("drop_tags_override", self.config["drop_tags"])
            drop = character_tags | {normalize(t) for t in extra_drop}
            for pair in pairs:
                source, candidate = pair.source, pair.candidate
                tag = candidate["tag"]
                name = f"{source['id']}_{candidate['id']}"
                destination = asset(staging, pair.image)
                if destination.exists():
                    raise ValueError(f'导出文件名冲突：{pair.image}')
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(pair.source_image, destination)
                protected = manual_additions(tag)
                tags = [t for t in caption_tags(tag["tags"]) if t not in drop or t in protected]
                # Existing caption routine skips an empty file; seed its identity in that case.
                caption = ", ".join(tags) or f"{source['group']} ({self.config['copyright']})"
                caption_file = asset(captions, Path(source['group']) / f'{name}.txt')
                caption_file.parent.mkdir(parents=True, exist_ok=True)
                caption_file.write_text(caption, encoding='utf-8')
                caption_outputs.append((caption_file, pair.caption))
            process_text_files_in_dataset(str(captions), self.config["copyright"])
            tag_counts = Counter()
            for caption_file, relative in caption_outputs:
                destination = asset(staging, relative)
                content = caption_file.read_bytes()
                if destination.exists() and destination.read_bytes() != content:
                    raise ValueError(f'导出标签文件名冲突：{relative}')
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(content)
                # 以已整理角色前缀的最终 TXT 为准，每张图的同一标签只计一次。
                tag_counts.update(parse_caption_tags(content.decode('utf-8-sig')))
            new_files = {p.relative_to(staging).as_posix(): file_digest(p)
                         for p in staging.rglob("*") if p.is_file()}
            if incremental:
                retained, previous = self._prepare_incremental_export(output, pending, tag_counts)
                self.data['export_settings'] = options
                pending = {}
            # 上轮中断后可能更改了档名或分档，清理已登记的临时文件并保留旧输出的归属。
            for relative in pending:
                asset(output, relative + '.tmp').unlink(missing_ok=True)
            previous = {**pending, **previous}
            self.data['export_dir'] = str(output)
            self.data['export_history'] = history
            self.data.pop('export_snapshot', None)
            if not incremental:
                self.data['exports'] = previous
            self.data["export_pending"] = new_files
            self.save()
            # Windows 创建同名目录时沿用旧拼写，单独处理只改大小写的档名。
            if os.name == 'nt' and not incremental:
                old_folders = {Path(p).parent: Path(p).parent.name for p in previous}
                for folder in set(folders.values()):
                    old = old_folders.get(Path(folder))
                    if old and old != folder and (output / old).is_dir():
                        (output / old).rename(output / folder)
            for relative in new_files:
                destination = output / relative
                if not inside(destination, output):
                    raise ValueError("导出路径越界")
                destination.parent.mkdir(parents=True, exist_ok=True)
                temporary_file = destination.with_suffix(destination.suffix + ".tmp")
                shutil.copyfile(staging / relative, temporary_file)
                if (incremental and relative in previous and destination.exists()
                        and file_digest(destination) != previous[relative]):
                    raise ValueError(f'更新期间文件被外部修改，已停止替换：{relative}')
                if not incremental or relative in previous:
                    temporary_file.replace(destination)
                elif os.name == 'nt':
                    # Windows rename 在目标已存在时失败，避免覆盖预检之后出现的文件。
                    temporary_file.rename(destination)
                else:
                    os.link(temporary_file, destination)
                    temporary_file.unlink()
            new_destinations = {Path(relative) for relative in new_files}
            obsolete_dirs = set()
            for relative in set(previous) - set(new_files):
                if Path(relative) in new_destinations:
                    continue
                old_file = output / relative
                if not inside(old_file, output):
                    raise ValueError("导出路径越界")
                if old_file.is_file():
                    if incremental and file_digest(old_file) != previous[relative]:
                        raise ValueError(f'更新期间文件被外部修改，已停止移除：{relative}')
                    old_file.unlink()
                obsolete_dirs.update(parent for parent in old_file.parents if output in parent.parents)
            for folder in sorted(obsolete_dirs, key=lambda p: len(p.parts), reverse=True):
                if folder.is_dir() and not any(folder.iterdir()):
                    folder.rmdir()
            self.data["exports"] = {**retained, **new_files} if incremental else new_files
            if incremental or 'last_incremental' in self.data:
                ids = self.data['sources'].keys() if incremental else set(self.data['last_incremental']['source_ids'])
                self.data['incremental_files'] = [path.as_posix() for pair in pairs if pair.source['id'] in ids
                                                  for path in (pair.image, pair.caption)]
            self.data.pop("export_pending", None)
            if options is not None:
                self.data['export_settings'] = {
                    'parent': options['parent'].strip(),
                    'tiers': [{'id': tier['id'], 'name': tier['name'].strip(), 'repeat': tier['repeat']}
                              for tier in options['tiers']],
                    'assignments': options['assignments'].copy(),
                }
            else:
                self.data.pop('export_settings', None)
            source_count = len(self._export_sources())
            if incremental and self.base_data.get('exports'):
                old_settings = self.base_data.get('export_settings', {})
                self.data['export_settings']['assignments'].update(
                    {key: tier for key, tier in old_settings.get('assignments', {}).items()
                     if key.partition('/')[0] not in self.data['sources']
                     and key.partition('/')[0] not in self.data.get('deleted_sources', {})})
                old_count = self.base_data.get('export_snapshot', {}).get('source_count')
                if old_count is None:
                    old_count = sum(1 for s in self.base_data['sources'].values() if s.get('active', True))
                source_count += old_count
                if self.data.get('redo'):
                    source_count -= len(self.base_data['last_incremental']['source_ids'])
            self.data['export_snapshot'] = {
                'exported_at': time.time(),
                'input_dir': self.base_data['config']['input_dir'] if incremental else self.config['input_dir'],
                'source_count': source_count,
                'copyright': self.config['copyright'],
                'drop_tags': list(extra_drop),
                'tiers': copy.deepcopy(self.data.get('export_settings', {}).get('tiers', [])),
                'tags': tag_counts,
            }
            if incremental:
                self.finish_incremental()
            else:
                self.save()
        return len(pairs)


def normalize(tag):
    return tag.replace("_", " ").strip()


def parse_caption_tags(text):
    tags = (normalize(part) for part in re.split(r"[,\r\n]+", text))
    return list(dict.fromkeys(tag for tag in tags if tag))


def is_rating_tag(tag):
    return normalize(tag).lower() in RATING_TAGS


def caption_tags(tags):
    return [tag for tag in tags if not is_rating_tag(tag)]


def tag_edit_signature(tag, index):
    """绑定工作图、原始标签及批次之前和当次的操作，不复制完整历史。"""
    return digest([tag.get("key"), tag["image"], tag.get("caption"), tag["raw"], tag["auto_removed"],
                   tag.get("restore_raw"), tag["operations"][:index + 1]])


def edited_tags(tag):
    ratings = [t for t in tag.get('tags', tag['raw']) if is_rating_tag(t)]
    tags = [t for t in caption_tags(tag['raw']) if tag.get('restore_raw') or t not in tag['auto_removed']]
    for operation in tag["operations"]:
        tags = caption_tags(apply_tag_operation(tags, operation))
    return list(dict.fromkeys(t for t in tags + ratings if t))


def apply_tag_operation(tags, operation):
    mode = operation["mode"]
    if mode == "add":
        extra = [normalize(t) for t in operation["tags"]]
        tags = extra + tags if operation.get("prepend") else tags + extra
    elif mode == "remove":
        remove = {normalize(t) for t in operation["tags"]}
        tags = [t for t in tags if t not in remove]
    elif mode == "replace":
        tags = [normalize(operation["new"]) if t == normalize(operation["old"]) else t for t in tags]
    elif mode == "set":
        tags = [normalize(t) for t in operation["tags"]]
    elif mode == "match":
        search, replacement = operation.get("search"), operation.get("new", "")
        match = operation.get("match", "exact")
        if not isinstance(search, str) or not search or not isinstance(replacement, str):
            raise ValueError("请输入匹配内容；替换内容留空表示删除")
        if match not in ("exact", "contains", "prefix", "suffix", "regex"):
            raise ValueError("未知匹配方式")
        expression = search if match == "regex" else re.escape(normalize(search))
        if match in ("exact", "prefix"):
            expression = "^" + expression
        if match in ("exact", "suffix"):
            expression += "$"
        try:
            pattern = re.compile(expression, 0 if operation.get("case_sensitive", True) else re.I)
            # Validate backreferences even when no tag matches.
            if match == "regex":
                pattern.sub(replacement, "")
            tags = [pattern.sub(replacement if match == "regex" else lambda _: replacement, t)
                    if replacement else ("" if pattern.search(t) else t) for t in tags]
            tags = [normalize(part) for t in tags for part in t.split(",")]
        except re.error as error:
            raise ValueError(f"匹配表达式或替换内容无效：{error}") from error
    elif mode == "sort":
        by = operation.get("by", "alpha")
        if by not in ("alpha", "frequency") or operation.get("order", "asc") not in ("asc", "desc"):
            raise ValueError("未知排序方式")
        descending = operation.get("order") == "desc"
        if by == "frequency":
            counts = operation.get("counts", {})
            tags = sorted(tags, key=lambda t: ((-1 if descending else 1) * counts.get(t, 0), t.casefold(), t))
        else:
            tags = sorted(tags, key=lambda t: (t.casefold(), t), reverse=descending)
    return list(dict.fromkeys(t for t in tags if t))


def manual_additions(tag):
    additions = set()
    current = [t for t in tag["raw"] if tag.get("restore_raw") or t not in tag["auto_removed"]]
    for operation in tag["operations"]:
        if operation["mode"] == "add":
            additions.update(normalize(t) for t in operation["tags"])
        elif operation["mode"] == "replace":
            additions.add(normalize(operation["new"]))
        elif operation["mode"] == "set":
            additions.update(normalize(t) for t in operation["tags"])
        elif operation["mode"] == "match":
            for text in current:
                result = apply_tag_operation([text], operation)
                if result != [text]:
                    additions.update(result)
        current = apply_tag_operation(current, operation)
    return additions & set(tag["tags"])


def prepare(config, client=None, analyzer=None):
    directory = Path(config["run_dir"])
    input_dir = Path(config["input_dir"])
    if not input_dir.is_dir():
        raise ValueError(f"输入目录不存在: {input_dir}")
    if (directory / "manifest.json").exists():
        run = Run.load(directory, client=client, analyzer=analyzer)
        for key in ("input_dir", "output_dir"):
            if run.config[key] != config[key]:
                raise ValueError(f"现有运行不能更改 {key}，请创建新的 run_dir")
        run.data["config"] = run.config = config
        if client is None:
            run.client = ForgeClient(config)
    else:
        run = Run(directory, {"version": 1, "config": config, "sources": {}}, client, analyzer)
    for record in run.data["sources"].values():
        record["active"] = False
    failures = []
    files = sorted(p for p in input_dir.rglob("*") if p.is_file() and p.suffix.lower() in EXTENSIONS)
    for file in files:
        relative = file.relative_to(input_dir)
        if len(relative.parts) < 2 and not config["identity"]:
            failures.append(f"{relative}: 图片必须放在身份子目录内")
            continue
        source_id = digest(relative.as_posix())[:20]
        record = run.data["sources"].setdefault(source_id, {
            "id": source_id, "relative": relative.as_posix(), "source_path": str(file),
            "group": config["identity"] or relative.parts[0], "candidates": [],
        })
        record["active"] = True
        record["group"] = config["identity"] or relative.parts[0]
        try:
            changed = run.prepare_source(record)
            if config.get('crop_mode', 'auto') == 'prepared' and config.get('import_captions', False):
                run.import_caption(record)
            print(f"{'Prepared' if changed else 'Skipped'}: {relative}")
        except Exception as error:
            record["error"] = str(error)
            failures.append(f"{relative}: {error}")
        run.save()
    run.save()
    return run, failures
