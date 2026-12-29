"""Danbooru 手动下载任务。只保存任务参数和进度，凭据仅传给当次请求。"""

import copy
import hashlib
import io
import json
import math
import os
import re
import secrets
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

from core.dataset_pipeline.core import EXTENSIONS, atomic_json
from tools.dataset import ordinary_path
from .client import DanbooruError, blocked


PAGE_SIZE = 200
FORMATS = {'jpg': 'JPEG', 'png': 'PNG', 'webp': 'WEBP', 'gif': 'GIF'}


class BlockedPost(Exception):
    """等待限速或下载期间黑名单发生变化。"""


def excluded_ids(data):
    if data.get('mode') != 'all':
        return []
    ids = data.get('excludedIds', [])
    if not isinstance(ids, list) or any(type(value) is not int or value <= 0 for value in ids):
        raise ValueError('排除的帖子 ID 无效')
    return list(dict.fromkeys(ids))


def validate_subdirectory(name):
    if (not isinstance(name, str) or not name or name != name.strip() or name.endswith('.')
            or re.search(r'[<>:"/\\|?*\x00-\x1f\ud800-\udfff]', name)):
        raise ValueError('请输入有效的单层子目录名，不能包含路径分隔符或 Windows 非法字符')
    # Windows 以 UTF-16 单元计数，设备名添加扩展名后也仍然保留。
    if len(name.encode('utf-16-le')) > 255 * 2:
        raise ValueError('子目录名过长')
    if re.fullmatch(r'CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]', name.partition('.')[0].rstrip(' '), re.I):
        raise ValueError('子目录不能使用 Windows 保留名称')


def task_options(data):
    query, mode = data.get('query'), data.get('mode')
    count, ids = data.get('count', 0), data.get('ids', [])
    folder = data.get('directory')
    if not isinstance(query, str) or not query.strip():
        raise ValueError('请填写搜索条件')
    if mode not in ('all', 'count', 'selected'):
        raise ValueError('请选择下载范围')
    if mode == 'count' and (type(count) is not int or count <= 0):
        raise ValueError('请输入正整数下载数量')
    if mode == 'selected' and (not isinstance(ids, list) or not ids or
                               any(type(value) is not int or value <= 0 for value in ids)):
        raise ValueError('请勾选要下载的图片')
    if not isinstance(folder, str) or not folder.strip():
        raise ValueError('请选择下载目录')
    directory = Path(folder.strip()).expanduser().absolute()
    if 'subdirectory' in data:
        validate_subdirectory(data['subdirectory'])
        if directory.is_file():
            raise ValueError('下载目录不能是文件')
        directory /= data['subdirectory']
    ordinary_path(directory)
    # 失效的 Windows 目录联接在 exists() 中不可见，resolve() 却会把任务指向联接目标。
    for part in (directory, *directory.parents):
        if part.exists():
            break
        if os.path.lexists(part):
            raise ValueError(f'下载目录不能包含失效的链接或目录联接：{part}')
    if directory.exists() and not directory.is_dir():
        raise ValueError('下载目录不能是文件')
    tags, metadata = data.get('saveTags', False), data.get('saveJson', False)
    if not isinstance(tags, bool) or not isinstance(metadata, bool):
        raise ValueError('标签和元数据保存选项无效')
    return dict(query=query.strip(), mode=mode, count=count if mode == 'count' else 0,
                ids=list(dict.fromkeys(ids)) if mode == 'selected' else [], excludedIds=excluded_ids(data),
                directory=str(directory.resolve()), saveTags=tags, saveJson=metadata)


def download_filename(post):
    parts = ['danbooru', str(post['id'])]
    for field in ('tag_string_character', 'tag_string_artist'):
        tags = post.get(field)
        if not isinstance(tags, str):
            continue
        group = re.sub(r'[<>:"/\\|?*\s\x00-\x1f]+', '-', tags)
        # 分别限制两类标签的长度，避免多人图挤掉画师名，并为扩展名留出空间。
        group = group.encode('utf-8')[:96].decode('utf-8', 'ignore').strip('.-')
        if group:
            parts.append(group)
    return '-'.join(parts) + '.' + post['file_ext']


def existing_downloads(task, stop):
    folder = Path(task['directory'])
    ordinary_path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    post_ids, digests = set(), set()
    for path in folder.iterdir():
        suffix = path.suffix.lower()
        if (suffix not in EXTENSIONS and not (task['saveTags'] and suffix == '.txt')
                and not (task['saveJson'] and suffix == '.json')):
            continue
        if path.is_symlink() or not path.is_file():
            continue
        # 同一帖子可能修改标签，也可能已按旧格式 danbooru_<ID> 保存。
        match = re.match(r'danbooru[-_]([0-9]+)(?:-|$)', path.stem, re.I)
        if match:
            post_ids.add(int(match[1]))
        if suffix not in EXTENSIONS:
            continue
        digest = hashlib.md5()
        with path.open('rb') as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b''):
                if stop.is_set():
                    raise InterruptedError
                digest.update(block)
        digests.add(digest.hexdigest())
    return post_ids, digests


def validate_image(post, content) -> None:
    if hashlib.md5(content).hexdigest() != post.get('md5'):
        raise ValueError('原图 MD5 校验失败')
    ext = post.get('file_ext')
    if ext not in FORMATS:
        raise ValueError('不支持的原图格式')
    try:
        with Image.open(io.BytesIO(content), formats=[FORMATS[ext]]) as image:
            if getattr(image, 'n_frames', 1) != 1:
                raise ValueError('原图含有多帧')
            image.load()
    except (OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValueError(f'无法读取 {ext.upper()} 原图，请检查文件格式和尺寸') from error


def write_post(task, post, content, check):
    validate_image(post, content)
    folder = Path(task['directory'])
    ordinary_path(folder)
    image = folder / download_filename(post)
    files = {}
    if task['saveTags']:
        files[image.with_suffix('.txt')] = ', '.join(post['tag_string'].split()).encode('utf-8')
    if task['saveJson']:
        files[image.with_suffix('.json')] = json.dumps(post, ensure_ascii=False, indent=2).encode('utf-8')
    files[image] = content
    check()
    # 同名文件可能在下载期间被创建。仅清理本次已独占创建的文件，保留外部文件。
    created = []
    try:
        for path, payload in files.items():
            with path.open('xb') as stream:
                created.append(path)
                stream.write(payload)
    except OSError:
        for path in created:
            path.unlink(missing_ok=True)
        raise


def progress():
    return dict(stage='idle', done=0, total=0, downloaded=0, skipped=0, failed=0,
                elapsed=0, eta=None, errors=[], errorCode=None)


class DownloadTasks:
    def __init__(self, path, client, blacklist):
        self.path = path
        self.client = client
        self.blacklist = blacklist
        self.lock = threading.RLock()
        self.stop_event = threading.Event()
        self.thread = None
        self.tasks = None

    def _history(self):
        if self.tasks is None:
            tasks = json.loads(self.path.read_text(encoding='utf-8')) if self.path.exists() else []
            if not isinstance(tasks, list) or not all(isinstance(t, dict) and 'status' in t for t in tasks):
                raise ValueError('下载任务记录格式无效')
            for task in tasks:
                task['excludedIds'] = excluded_ids(task)
                if task['status'] in ('running', 'stopping'):
                    task.update(status='stopped', stage='idle', eta=None)
            self.tasks = tasks
        return self.tasks

    def add(self, data):
        task = dict(id=secrets.token_hex(12), status='pending', **task_options(data), **progress())
        with self.lock:
            history = [task, *self._history()]
            atomic_json(self.path, history)
            self.tasks = history
            return copy.deepcopy(task)

    def status(self):
        with self.lock:
            snapshot = copy.deepcopy(self._history())
            for task in snapshot:
                if task['status'] in ('running', 'stopping'):
                    task['elapsed'] = round(time.monotonic() - self.started, 1)
            return snapshot

    def _find(self, task_id):
        for task in self._history():
            if task['id'] == task_id:
                return task
        raise ValueError('找不到下载任务')

    def start(self, task_id, auth):
        with self.lock:
            if self.thread and self.thread.is_alive():
                raise ValueError('已有下载任务正在执行')
            task = self._find(task_id)
            if task['status'] not in ('pending', 'stopped', 'failed'):
                raise ValueError('该任务已完成')
            previous = task.copy()
            task.update(progress(), status='running', stage='search', total=len(task['ids']))
            self.stop_event.clear()
            self.started = time.monotonic()
            self.thread = threading.Thread(target=self._run, args=(task, auth), daemon=True)
            try:
                atomic_json(self.path, self.tasks)
                self.thread.start()
            except (OSError, RuntimeError):
                task.update(previous)
                raise
            return copy.deepcopy(task)

    def stop(self, task_id):
        with self.lock:
            task = self._find(task_id)
            if task['status'] == 'running':
                task['status'] = 'stopping'
                self.stop_event.set()
            return copy.deepcopy(task)

    def close(self):
        self.stop_event.set()
        if self.thread and self.thread.is_alive():
            self.thread.join()

    def _search(self, task, auth):
        if task['mode'] == 'selected':
            return task['ids'], {}
        query = task['query']
        excluded = set(task['excludedIds'])
        ordered = re.search(r'\b(?:order|ordfav|ordpool|ordvote|ordfavgroup|random):', query, re.I)
        sample = re.search(r'(?:^|\s)random:\d+', query, re.I)
        page, ids = 1, {}
        while not self.stop_event.is_set():
            posts = self.client.posts(query, page, PAGE_SIZE, auth, self.stop_event)
            # 大任务只常驻帖子 ID。单页结果可直接复用，多页下载时按批次复查最新帖子。
            current = {}
            rules = self.blacklist()
            for post in posts:
                if post['id'] in excluded or blocked(post, rules):
                    continue
                current[post['id']] = post
                ids[post['id']] = None
                if len(ids) == task['count']:
                    break
            with self.lock:
                task['total'] = len(ids)
            if len(posts) < PAGE_SIZE or (task['count'] and len(ids) == task['count']) or sample:
                return list(ids), current
            # 每次请求 order:random 都会重新洗牌。保留首批结果，后续从固定乱序的第一页开始补齐。
            if page == 1:
                query, changed = re.subn(r'(?<!\S)order:random(?=\s|$)', 'order:md5', query, flags=re.I)
                if changed:
                    continue
            next_page = page + 1 if ordered else f"b{posts[-1]['id']}"
            if page == next_page:
                raise ValueError('Danbooru 返回重复的分页位置，已停止查询')
            page = next_page
        raise InterruptedError

    def _record(self, task, outcome, error=None):
        with self.lock:
            task[outcome] += 1
            task['done'] += 1
            if error:
                task['errors'].append(error)
            # 本地查重会立即跳过一批文件，不能据此估算网络下载速度。
            transfers = task['downloaded'] + task['failed']
            if transfers:
                remaining = task['total'] - task['done']
                seconds_per_image = (time.monotonic() - self.downloading) / transfers
                task['eta'] = math.ceil(max(0.5, seconds_per_image) * remaining)

    def _worker(self, task, queue):
        while not self.stop_event.is_set():
            try:
                post = queue.popleft()
            except IndexError:
                return

            def check():
                if blocked(post, self.blacklist()):
                    raise BlockedPost

            try:
                content = self.client.download(post, self.stop_event, before_send=check)
                write_post(task, post, content, check)
            except InterruptedError:
                self.stop_event.set()
                return
            except (BlockedPost, FileExistsError):
                self._record(task, 'skipped')
            except Exception as error:
                self._record(task, 'failed', f"帖子 {post['id']}：{error}")
                if isinstance(error, DanbooruError) and error.code in ('timeout', 'rate_limit', 'auth'):
                    with self.lock:
                        task['errorCode'] = error.code
                        self.stop_event.set()
            else:
                self._record(task, 'downloaded')

    def _download(self, task, ids, current, auth):
        existing_ids, digests = existing_downloads(task, self.stop_event)
        with self.lock:
            self.downloading = time.monotonic()
            task.update(total=len(ids), stage='download')
        with ThreadPoolExecutor(max_workers=2) as pool:
            for start in range(0, len(ids), PAGE_SIZE):
                if self.stop_event.is_set():
                    return
                batch = ids[start:start + PAGE_SIZE]
                posts = current
                if not set(batch).issubset(current):
                    query = 'id:' + ','.join(map(str, batch))
                    posts = {p['id']: p for p in self.client.posts(query, 1, PAGE_SIZE, auth, self.stop_event)}
                queue = deque()
                rules = self.blacklist()
                for post_id in batch:
                    post = posts.get(post_id)
                    if not post or blocked(post, rules) or post_id in existing_ids or post.get('md5') in digests:
                        self._record(task, 'skipped')
                        continue
                    queue.append(post)
                    if post.get('md5'):
                        digests.add(post['md5'])
                workers = [pool.submit(self._worker, task, queue) for _ in range(2)]
                for worker in workers:
                    worker.result()

    def _run(self, task, auth):
        try:
            ids, current = self._search(task, auth)
            if ids and not self.stop_event.is_set():
                self._download(task, ids, current, auth)
        except InterruptedError:
            self.stop_event.set()
        except Exception as error:
            with self.lock:
                task['errors'].append(str(error))
                if isinstance(error, DanbooruError):
                    task['errorCode'] = error.code
        with self.lock:
            status = 'stopped' if self.stop_event.is_set() else 'completed'
            if task['errors']:
                status = 'failed'
            task.update(status=status, stage='idle', elapsed=round(time.monotonic() - self.started, 1), eta=None)
            try:
                atomic_json(self.path, self.tasks)
            except OSError as error:
                task['status'] = 'failed'
                task['errors'].append(f'任务记录保存失败：{error}')
