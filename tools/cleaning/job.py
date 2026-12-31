"""按扫描快照预览差分，确认后另存保留项或原地去重。"""
import hashlib
import io
import json
import os
import secrets
import threading
from pathlib import Path

from PIL import Image, ImageOps

from dataset_pipeline.core import EXTENSIONS, file_digest
from tools.dataset import input_directory, ordinary_path, output_directory, scan_files


def _snapshot(records):
    return [(r['path'], r['fingerprint'], r['caption'], r['captionFingerprint']) for r in records]


def _confirmed(values, expected, item_type):
    return (isinstance(values, list) and len(values) == len(expected)
            and all(type(value) is item_type for value in values) and set(values) == expected)


class CleaningJob:
    def __init__(self, model_path: Path):
        self.model_path = model_path
        self.lock = threading.RLock()
        self.cancelled = threading.Event()
        self.state = dict(id='', status='idle', phase='', done=0, total=0, directory='', recursive=True,
                          output='', error='', inPlace=False, deleted=0, deletedCaptions=0)
        self.records = []
        self.report = None

    def busy(self):
        with self.lock:
            return self.state['status'] in ('scanning', 'saving')

    def status(self):
        with self.lock:
            return dict(self.state)

    def _progress(self, phase, done, total):
        with self.lock:
            self.state.update(phase=phase, done=done, total=total)

    def _check_cancel(self):
        if self.cancelled.is_set():
            raise InterruptedError('已取消')

    def cancel(self, data):
        with self.lock:
            if data.get('id') != self.state['id']:
                raise ValueError('清洗任务已变化，请刷新后重试')
            if self.busy():
                self.cancelled.set()
            return self.status()

    def start(self, data):
        with self.lock:
            if self.busy():
                raise ValueError('已有清洗任务正在运行')
            folder = input_directory(data.get('directory'))
            recursive = data.get('recursive', True)
            if not isinstance(recursive, bool):
                raise ValueError('包含子目录选项无效')
            self.recursive = recursive
            self.cancelled.clear()
            self.records = []
            self.report = None
            self.state.update(id=secrets.token_hex(12), status='scanning', phase='扫描目录', done=0,
                              total=0, directory=str(folder), recursive=recursive, output='', error='',
                              inPlace=False, deleted=0, deletedCaptions=0)
            threading.Thread(target=self._scan, args=(folder,), daemon=True).start()
            return self.status()

    def _collect(self, source, phase):
        files = scan_files(dict(directory=str(source), recursive=self.recursive))['files']
        captions = {}
        records = []
        for index, item in enumerate(files):
            self._check_cancel()
            path = source / item['path']
            if path.parent not in captions:
                stems = {}
                for child in path.parent.iterdir():
                    if child.suffix.lower() == '.txt' and child.is_file():
                        stems.setdefault(child.stem.casefold(), []).append(child)
                captions[path.parent] = stems
            matches = captions[path.parent].get(path.stem.casefold(), [])
            if len(matches) > 1:
                raise ValueError(f'图片存在多个同名标签：{path.name}')
            caption = matches[0] if matches else None
            if caption:
                ordinary_path(caption)
            ordinary_path(path)
            records.append(dict(**item, id=index, file=path, fingerprint=file_digest(path),
                                caption=caption.relative_to(source).as_posix() if caption else None,
                                captionFingerprint=file_digest(caption) if caption else None,
                                width=0, height=0, score=0))
            self._progress(phase, index + 1, len(files))
        return records

    def _scan(self, source):
        try:
            from .engine import analyze
            records = self._collect(source, '读取图片和标签')
            if not records:
                raise ValueError('目录中没有可清洗的图片')
            groups = analyze(records, self.model_path, self._progress, self._check_cancel)
            fields = ('id', 'path', 'bytes', 'width', 'height', 'score', 'caption', 'error')
            images = [{k: r[k] for k in fields if k in r} for r in records]
            with self.lock:
                self._check_cancel()
                self.records = records
                self.report = dict(id=self.state['id'], directory=str(source), images=images, groups=groups)
                self.state.update(status='ready', phase='扫描完成', done=len(images), total=len(images))
        except Exception as error:
            with self.lock:
                cancelled = isinstance(error, InterruptedError)
                self.state.update(status='cancelled' if cancelled else 'failed',
                                  phase='扫描已取消' if cancelled else '扫描失败',
                                  error='' if cancelled else str(error))

    def result(self, job_id):
        with self.lock:
            if not self.report or self.report['id'] != job_id:
                raise ValueError('清洗结果不可用，请重新扫描')
            return self.report

    def _record(self, index):
        if type(index) is not int or not 0 <= index < len(self.records) or self.records[index].get('error'):
            raise ValueError('清洗图片不可用')
        return self.records[index]

    @staticmethod
    def _preview_path(record):
        path = record['file']
        ordinary_path(path)
        if file_digest(path) != record['fingerprint']:
            raise ValueError('图片已变化，请重新扫描')
        return path

    def image(self, job_id, index, thumb):
        with self.lock:
            self.result(job_id)
            record = self._record(index)
        path = self._preview_path(record)
        with Image.open(path) as image:
            if not thumb and image.format in ('JPEG', 'PNG', 'WEBP', 'GIF', 'BMP'):
                return Image.MIME[image.format], path.read_bytes()
            if thumb:
                image.thumbnail((160, 160), Image.Resampling.LANCZOS)
            data = io.BytesIO()
            ImageOps.exif_transpose(image).convert('RGBA').save(data, 'PNG')
            return 'image/png', data.getvalue()

    def diff(self, job_id, a, b):
        from .engine import compare
        with self.lock:
            groups = self.result(job_id)['groups']
            left, right = self._record(a), self._record(b)
            if a == b or not any(a in g['ids'] and b in g['ids'] for g in groups):
                raise ValueError('请选择同一组中的两张图片')
        return compare(self._preview_path(left), self._preview_path(right))

    def save(self, data):
        with self.lock:
            report = self.result(data.get('id'))
            if self.busy():
                raise ValueError('已有清洗任务正在运行')
            if self.state['status'] != 'ready':
                raise ValueError('清洗结果已处理，请重新扫描')
            in_place = data.get('inPlace', False)
            if type(in_place) is not bool:
                raise ValueError('原地去重选项无效')
            required = {i for i, group in enumerate(report['groups']) if group['kind'] == 'review'}
            if not _confirmed(data.get('reviewed', []), required, int):
                raise ValueError('请逐组确认所有待复核项')
            ids = data.get('keep')
            if not isinstance(ids, list) or not ids or any(
                    type(i) is not int or not 0 <= i < len(self.records) for i in ids):
                raise ValueError('保留图片列表无效')
            keep = set(ids)
            editable = set()
            for group in report['groups']:
                if keep.isdisjoint(group['ids']):
                    raise ValueError('每个关联组至少保留一张图片')
                editable.update(group['ids'])
            if any(r['id'] not in keep and (r['id'] not in editable or r.get('error')) for r in self.records):
                raise ValueError('请保留所有未分组和未能分析的图片')
            source = Path(report['directory'])
            if in_place:
                if 'output' in data:
                    raise ValueError('原地去重不能指定输出目录')
                removed = [r for r in self.records if r['id'] not in keep]
                if not removed or not _confirmed(data.get('deleteIds'), {r['id'] for r in removed}, int):
                    raise ValueError('请核对并确认要永久删除的图片')
                protected = {self.records[i]['caption'] for i in keep}
                captions = {r['caption']: r['captionFingerprint'] for r in removed
                            if r['caption'] and r['caption'] not in protected}
                if not _confirmed(data.get('deleteCaptions'), set(captions), str):
                    raise ValueError('请核对并确认要永久删除的同名 TXT')
                output = ''
                task, args = self._delete, (source, removed, captions)
            else:
                output = output_directory(data.get('output'), source)
                task, args = self._save, (source, output, keep)
            self.cancelled.clear()
            self.state.update(status='saving', phase='复核来源文件', done=0, total=len(self.records),
                              output=str(output), error='', inPlace=in_place)
            threading.Thread(target=task, args=args, daemon=True).start()
            return self.status()

    def _verify_source(self, source):
        # 重新枚举目录，连同原来没有标签、已排除的图片一起复核。
        if _snapshot(self._collect(source, '复核来源文件')) != _snapshot(self.records):
            raise ValueError('图片或标签已变化')
        self._check_cancel()

    def _delete(self, source, removed, captions):
        try:
            self._verify_source(source)
            self._progress('原地去重', 0, len(removed) + len(captions))
            for record in removed:
                self._delete_file(record['file'], record['fingerprint'])
            # 全部图片处理完才清理标签，避免中途取消或失败时误删仍在用的 TXT。
            for relative, fingerprint in captions.items():
                self._delete_file(source / relative, fingerprint, caption=True)
            outcome = dict(status='complete', phase='原地去重完成')
        except Exception as error:
            count, labels = self.state['deleted'], self.state['deletedCaptions']
            result = f'已删除 {count} 张图片和 {labels} 个 TXT，无法恢复' if count else '未删除文件'
            outcome = dict(status='cancelled' if isinstance(error, InterruptedError) else 'failed',
                           phase='原地去重未完成', error=f'{error}。{result}，请重新扫描。')
        with self.lock:
            self.records = []
            self.report = None
            self.state.update(outcome)

    def _delete_file(self, path, fingerprint, caption=False):
        self._check_cancel()
        ordinary_path(path)
        before = path.stat()
        if file_digest(path) != fingerprint:
            raise ValueError(f'文件已变化：{path}')
        if caption:
            # 复核后可能又有同名图片写入，含不同扩展名、大小写。
            names = {path.stem.casefold() + ext for ext in EXTENSIONS}
            with os.scandir(path.parent) as entries:
                if any(entry.name.casefold() in names for entry in entries):
                    raise ValueError(f'同名图片仍在使用标签：{path}')
        with self.lock:
            self._check_cancel()
            ordinary_path(path)
            # 读取摘要或枚举同名图片期间，文件可能被其他程序写入或替换。
            current = path.stat()
            if (before.st_ino != current.st_ino or before.st_size != current.st_size
                    or before.st_mtime_ns != current.st_mtime_ns):
                raise ValueError(f'文件已变化：{path}')
            path.unlink()
            self.state['deletedCaptions' if caption else 'deleted'] += 1
            self.state['done'] += 1

    def _copy(self, source, destination, fingerprint):
        ordinary_path(source)
        ordinary_path(destination)
        destination.parent.mkdir(parents=True, exist_ok=True)
        # 扫描与逐项复制之间仍可能有外部程序修改输入文件。
        digest = hashlib.sha256()
        with source.open('rb') as src, destination.open('xb') as dest:
            for block in iter(lambda: src.read(1024 * 1024), b''):
                self._check_cancel()
                digest.update(block)
                dest.write(block)
        if digest.hexdigest() != fingerprint:
            raise ValueError('图片或标签已变化，请重新扫描')

    def _save(self, source, output, keep):
        try:
            self._verify_source(source)
            output_directory(str(output), source)
            output.mkdir(parents=True, exist_ok=False)
            captions = set()
            for index, key in enumerate(sorted(keep)):
                self._check_cancel()
                record = self.records[key]
                self._copy(record['file'], output / record['path'], record['fingerprint'])
                caption = record['caption']
                if caption and caption not in captions:
                    self._copy(source / caption, output / caption, record['captionFingerprint'])
                    captions.add(caption)
                self._progress('另存保留项', index + 1, len(keep))
            self._check_cancel()
            manifest = output / 'cleaning-manifest.json'
            ordinary_path(manifest)
            with manifest.open('x', encoding='utf-8') as stream:
                json.dump(dict(self.report, keep=sorted(keep)), stream, ensure_ascii=False, indent=2, allow_nan=False)
            with self.lock:
                self.state.update(status='complete', phase='另存完成')
        except Exception as error:
            with self.lock:
                self.state.update(status='ready', phase='另存未完成',
                                  error=f'{error}。另存未完成，已写出的文件保留，原图未修改。')
