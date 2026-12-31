"""Danbooru 只读 API、共享限速和下载前的黑名单检查。"""

import io
import re
import time
from contextlib import contextmanager
from email.utils import parsedate_to_datetime
from functools import lru_cache
from threading import Condition, Event
from typing import Callable
from urllib.parse import quote_plus

import requests
from PIL import Image


_API = 'https://danbooru.donmai.us'
_CDN = 'https://cdn.donmai.us/'
_RATINGS = {'general': 'g', 'sensitive': 's', 'questionable': 'q', 'explicit': 'e'}
_ALIASES = {**_RATINGS, 'safe': 's', 'sfw': 'gs', 'nsfw': 'qe'}
_STATES = ('pending', 'flagged', 'deleted', 'banned')
_ANIMATION = {'animated', 'animated_gif', 'animated_png', 'animated_webp', 'ugoira', 'video'}


class DanbooruError(ValueError):
    def __init__(self, message: str, code='api'):
        super().__init__(message)
        self.code = code


def _check_stop(stop):
    if stop is not None and stop.is_set():
        raise InterruptedError


class _RequestSlots:
    """所有客户端共享两个槽。每槽从发起请求起计时，响应读完前保持占用。"""

    def __init__(self):
        self.condition = Condition()
        self.ready = [0., 0.]
        self.retry_at = 0.

    @contextmanager
    def take(self, stop, before_send):
        with self.condition:
            while True:
                _check_stop(stop)
                now = time.monotonic()
                if self.retry_at - now > 30:
                    raise DanbooruError('Danbooru 已限流，请稍后再试', 'rate_limit')
                index = self.ready.index(min(self.ready))
                delay = max(self.ready[index], self.retry_at) - now
                if delay <= 0:
                    self.ready[index] = float('inf')
                    break
                self.condition.wait(min(delay, 0.2))
        ready = 0.
        try:
            # 等待期间用户可能修改黑名单。每次请求（包括重试）都在此复核。
            if before_send:
                before_send()
            _check_stop(stop)
            ready = time.monotonic() + 1
            yield
        finally:
            with self.condition:
                self.ready[index] = ready
                self.condition.notify_all()

    def throttle(self, retry_after):
        try:
            if retry_after.isdigit():
                delay = float(retry_after)
            else:
                delay = parsedate_to_datetime(retry_after).timestamp() - time.time()
        except (TypeError, ValueError, OverflowError):
            delay = 3
        with self.condition:
            self.retry_at = max(self.retry_at, time.monotonic() + max(1, delay))


_SLOTS = _RequestSlots()


def _read(response, stop, media):
    status = response.status_code
    data = None
    if not media:
        try:
            data = response.json()
        except ValueError:
            if status == 200:
                raise DanbooruError('Danbooru 未返回有效 JSON，请检查网络或站点访问限制') from None
    # 仅识别站点的错误类别，不把响应正文、请求地址或认证信息写入任务记录。
    error = data.get('error') if isinstance(data, dict) else None
    if error == 'PostQuery::TagLimitError':
        raise DanbooruError('搜索条件超过当前 Danbooru 账号的标签上限，请减少标签数量')
    if error == 'ActiveRecord::QueryCanceled':
        raise DanbooruError('Danbooru 搜索超时，请缩小搜索范围后重试', 'timeout')
    if status in (408, 504, 524) or error == 'Rack::Timeout::RequestTimeoutException':
        raise DanbooruError('Danbooru 请求超时，请稍后重试', 'timeout')
    if status == 401:
        raise DanbooruError('Danbooru 认证失败，请检查用户名和 API Key', 'auth')
    if status == 403:
        raise DanbooruError('Danbooru 拒绝访问，请检查网络及账号权限', 'auth')
    if status == 410:
        raise DanbooruError('已达到 Danbooru 翻页上限，请缩小搜索范围')
    if status == 422:
        raise DanbooruError('Danbooru 不接受当前请求，请检查搜索语法和账号允许的标签数量')
    if status != 200:
        raise DanbooruError(f'Danbooru 请求失败（HTTP {status}）')
    if not media:
        return data

    if response.headers.get('Content-Type', '').lower().startswith('text/'):
        raise DanbooruError('Danbooru 未返回图片，请检查站点访问限制')
    content = io.BytesIO()
    for chunk in response.iter_content(128 * 1024):
        _check_stop(stop)
        content.write(chunk)
    return content.getvalue()


def _image_query(query: str) -> str:
    # 统计与列表使用相同的静态图条件。批量 ID 查询保留原意，返回后仍逐条核对。
    if re.fullmatch(r'id:[0-9,]+', query):
        return query
    if not re.search(r'(?:^|\s)filetype:', query, re.I):
        query += ' filetype:jpg,png,webp,gif'
    if not re.search(r'(?:^|\s)duration:', query, re.I):
        query += ' duration:none'
    return query


def _tag_batches(tag_string: str):
    # 站点一次最多匹配 500 个名称。按编码后长度分批，为查询参数和路径预留空间。
    batch = []
    size = 0
    for name in dict.fromkeys(tag_string.split()):
        length = len(quote_plus(name)) + 1
        if length > 7000:
            continue
        if batch and (len(batch) == 500 or size + length > 7000):
            yield batch
            batch = []
            size = 0
        batch.append(name)
        size += length
    if batch:
        yield batch


class DanbooruClient:
    def __init__(self, proxy: Callable[[], str | None]):
        self.proxy = proxy

    def _get(self, url, *, params=None, auth=None, stop=None, before_send=None):
        media = params is None
        if media and (not isinstance(url, str) or not url.startswith(_CDN)):
            raise DanbooruError('无效的 Danbooru 图片地址')
        with requests.Session() as session:
            session.trust_env = False
            session.headers['User-Agent'] = 'LoRA-Dataset-Scripts/1.0'
            if not media and auth is not None:
                login = auth['login'].replace(' ', '_')
                session.auth = (login.encode('utf-8'), auth['apiKey'].encode('utf-8'))
                if type(auth.get('id')) is int:
                    session.headers['User-Agent'] += f" (Danbooru user {auth['id']})"
            for attempt in range(2):
                with _SLOTS.take(stop, before_send):
                    proxy = self.proxy()
                    session.proxies = {'https': proxy} if proxy else {}
                    try:
                        with session.get(url, params=params, stream=media, timeout=(10, 45),
                                         allow_redirects=False) as response:
                            _check_stop(stop)
                            if response.status_code != 429:
                                return _read(response, stop, media)
                            _SLOTS.throttle(response.headers.get('Retry-After', ''))
                            if attempt:
                                raise DanbooruError('Danbooru 已限流，请稍后再试', 'rate_limit')
                    except requests.RequestException as error:
                        _check_stop(stop)
                        # requests 在读取响应体时会将底层读取超时包装为 ConnectionError。
                        if isinstance(error, requests.Timeout) or 'timed out' in str(error).lower():
                            raise DanbooruError('Danbooru 请求超时，请稍后重试', 'timeout') from None
                        raise DanbooruError('Danbooru 请求失败，请检查网络和通用设置中的代理') from None

    def profile(self, auth: dict, *, before_send=None) -> dict:
        data = self._get(f'{_API}/profile.json', auth=auth, before_send=before_send,
                         params={'only': 'id,name,level,blacklisted_tags'})
        if (not isinstance(data, dict) or type(data.get('id')) is not int or data['id'] <= 0
                or type(data.get('level')) is not int or not isinstance(data.get('name'), str)
                or not data['name'].strip() or 'blacklisted_tags' not in data
                or (data['blacklisted_tags'] is not None and not isinstance(data['blacklisted_tags'], str))):
            raise DanbooruError('未能获取 Danbooru 账号和黑名单，请检查 API Key 权限', 'auth')
        data['blacklisted_tags'] = data['blacklisted_tags'] or ''
        return data

    def autocomplete(self, query: str, auth: dict | None, *, before_send=None) -> list[dict]:
        data = self._get(f'{_API}/autocomplete.json', auth=auth, before_send=before_send,
                         params={'search[query]': query, 'search[type]': 'tag_query', 'limit': 7})
        if not isinstance(data, list):
            raise DanbooruError('Danbooru 返回的补全列表无效')
        suggestions = []
        for item in data:
            if not isinstance(item, dict) or not isinstance(item.get('value'), str) or not item['value'].strip():
                continue
            tag = item['value'].strip()
            label = item.get('label')
            # 元标签的 label 可能只有 general，展示时保留 rating: 等查询前缀。
            kind = item.get('type')
            ordinary = isinstance(kind, str) and (kind == 'tag' or kind.startswith('tag-'))
            text = label.strip() if ordinary and isinstance(label, str) else ''
            suggestion = {'tag': tag, 'text': text or tag}
            category, count, alias = item.get('category'), item.get('post_count'), item.get('antecedent')
            if type(category) is int and category in (0, 1, 3, 4, 5):
                suggestion['category'] = category
            if type(count) is int and count >= 0:
                suggestion['count'] = count
            if isinstance(alias, str) and alias.strip() and alias.strip() != tag:
                suggestion['alias'] = alias.strip()
            suggestions.append(suggestion)
            if len(suggestions) == 7:
                break
        if data and not suggestions:
            raise DanbooruError('Danbooru 返回的补全项无效')
        return suggestions

    def posts(self, query: str, page: int | str, limit: int, auth: dict | None, stop: Event | None = None,
              *, only: str | None = None, before_send=None) -> list[dict]:
        params = {'tags': _image_query(query), 'page': page, 'limit': limit}
        if only is not None:
            params['only'] = only
        data = self._get(f'{_API}/posts.json', auth=auth, stop=stop, before_send=before_send, params=params)
        if not isinstance(data, list) or not all(isinstance(p, dict) and type(p.get('id')) is int for p in data):
            raise DanbooruError('Danbooru 返回的帖子列表无效')
        # 保留完整页及最后一个帖子 ID，调用方在分页之后筛选。
        return data

    def count_posts(self, query: str, auth: dict | None, *, before_send=None) -> int | None:
        """站点计数可能来自缓存或估算，尚未扣除本地黑名单。"""
        # random:N 是单次抽样，另一次请求无法统计这一批结果。
        if re.search(r'(?:^|\s)random:', query, re.I):
            return None
        data = self._get(f'{_API}/counts/posts.json', auth=auth, before_send=before_send,
                         params={'tags': _image_query(query)})
        counts = data.get('counts') if isinstance(data, dict) else None
        total = counts.get('posts') if isinstance(counts, dict) else None
        return total if type(total) is int and total >= 0 else None

    def tag_counts(self, tag_string: str, auth: dict | None, *, before_send=None) -> list[dict]:
        tags = []
        for names in _tag_batches(tag_string):
            data = self._get(f'{_API}/tags.json', auth=auth, before_send=before_send,
                             params={'search[name_space]': ' '.join(names), 'limit': len(names),
                                     'only': 'name,post_count,category'})
            if not isinstance(data, list):
                raise DanbooruError('Danbooru 返回的标签列表无效')
            requested = set(names)
            for item in data:
                if not isinstance(item, dict):
                    continue
                name, count, category = item.get('name'), item.get('post_count'), item.get('category')
                if not isinstance(name, str) or name not in requested or type(count) is not int or count < 0:
                    continue
                requested.remove(name)
                tag = {'name': name, 'count': count}
                if type(category) is int and category in (0, 1, 3, 4, 5):
                    tag['category'] = category
                tags.append(tag)
        return tags

    def download(self, post: dict, stop: Event | None = None, *, before_send=None) -> bytes:
        return self._get(post.get('file_url'), stop=stop, before_send=before_send)

    def preview(self, post: dict, stop: Event | None = None, *, before_send=None) -> bytes:
        content = self._get(post.get('preview_file_url'), stop=stop, before_send=before_send)
        try:
            with Image.open(io.BytesIO(content), formats=['JPEG', 'PNG', 'WEBP']) as image:
                if getattr(image, 'is_animated', False):
                    raise ValueError
                image.verify()
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            raise DanbooruError('Danbooru 缩略图格式无效') from None
        return content


def _number_range(value):
    number = r'[+-]?[0-9]+'
    if match := re.fullmatch(rf'([<>]=?)?({number})', value):
        op, n = match[1], int(match[2])
        return {None: (n, n), '>': (n + 1, None), '>=': (n, None),
                '<': (None, n - 1), '<=': (None, n)}[op]
    if match := re.fullmatch(rf'({number})(\.\.\.?)({number})', value):
        lo, hi = sorted((int(match[1]), int(match[3])))
        return lo, hi - (match[2] == '...')
    if match := re.fullmatch(rf'({number})\.\.|\.\.({number})', value):
        return (int(match[1]), None) if match[1] else (None, int(match[2]))
    raise ValueError


def _term(term):
    key, sep, value = term.partition(':')
    if not term or '*' in term or term.startswith(('-', '~')):
        raise ValueError
    if sep and key == 'rating':
        values = [_RATINGS.get(s, s) for s in value.split(',')]
        if not all(s in _RATINGS.values() for s in values):
            raise ValueError
        return 'rating', values
    if key == 'is' and value in _ALIASES:
        return 'rating', _ALIASES[value]
    if sep and key in ('is', 'status'):
        if value not in _STATES:
            raise ValueError
        return 'is_' + value, (True,)
    if sep and key == 'uploaderid':
        if not re.fullmatch('[1-9][0-9]*', value):
            raise ValueError
        return 'uploader_id', (int(value),)
    if sep and key in ('score', 'tagcount'):
        return key, [_number_range(s) for s in value.split(',')]
    if ',' in term:
        raise ValueError
    # 作品名、颜文字也可含冒号，按站方黑名单逻辑精确匹配其余普通标签。
    return 'tag', term


@lru_cache(maxsize=8)
def _rules(blacklist):
    rules = []
    for line, text in enumerate(blacklist.lower().splitlines(), 1):
        if not text.strip():
            continue
        required, optional, excluded = [], [], []
        for word in text.split():
            target = {'-': excluded, '~': optional}.get(word[0], required)
            try:
                key, value = _term(word if target is required else word[1:])
            except ValueError:
                raise DanbooruError(f'黑名单第 {line} 行含有无效或暂不支持的条件「{word}」') from None
            target.append((key, value))
        rules.append((required, optional, excluded))
    return rules


def validate_blacklist(blacklist: str) -> None:
    if not isinstance(blacklist, str):
        raise DanbooruError('黑名单格式无效')
    _rules(blacklist)


def blocked(post: dict, blacklist: str) -> bool:
    tags = post.get('tag_string')
    asset = post.get('media_asset', {})
    if (not isinstance(tags, str) or not tags.strip() or not isinstance(post.get('md5'), str) or not post['md5']
            or any(type(post.get(k)) is not int or post[k] <= 0 for k in ('id', 'image_width', 'image_height', 'uploader_id'))
            or any(type(post.get(k)) is not int for k in ('score', 'fav_count'))
            or any(type(post.get(k)) is not bool for k in ('is_pending', 'is_flagged'))
            or post.get('rating') not in _RATINGS.values()
            or post.get('file_ext') not in ('jpg', 'png', 'gif', 'webp')
            or post.get('is_deleted') or post.get('is_banned')
            or not isinstance(asset, dict) or asset.get('duration') is not None
            or any(not isinstance(url, str) or not url.startswith(_CDN)
                   for url in (post.get('file_url'), post.get('preview_file_url')))):
        return True
    tags = set(tags.lower().split())
    if tags & _ANIMATION:
        return True

    def matches(condition):
        key, value = condition
        if key == 'tag':
            return value in tags
        if key in ('score', 'tagcount'):
            n = len(tags) if key == 'tagcount' else post[key]
            return any((lo is None or n >= lo) and (hi is None or n <= hi) for lo, hi in value)
        return post.get(key) in value

    return any(all(map(matches, required)) and (not optional or any(map(matches, optional)))
               and not any(map(matches, excluded)) for required, optional, excluded in _rules(blacklist))
