"""工作台共用的 Danbooru 黑名单、浏览结果与任务入口。凭据由浏览器按需提交。"""
import base64
import json
import secrets
import threading
from collections import OrderedDict

from dataset_pipeline.core import DANBOORU_DATES, atomic_json
from tools.danbooru.client import DanbooruClient, DanbooruError, blocked, validate_blacklist
from tools.danbooru.tasks import DownloadTasks, download_filename, validate_image


PAGE_SIZE = 36
POST_FIELDS = ('id', 'rating', 'tag_string', 'score', 'fav_count', 'image_width', 'image_height',
               'file_ext', 'uploader_id', 'is_pending', 'is_flagged', 'md5')
TAG_FIELDS = ('tag_string_character', 'tag_string_copyright', 'tag_string_artist',
              'tag_string_general', 'tag_string_meta')
OPTIONAL_TEXT_FIELDS = (*TAG_FIELDS, 'created_at', 'source')
SEARCH_FIELDS = ','.join((*POST_FIELDS, *OPTIONAL_TEXT_FIELDS, 'file_size', 'uploader[name]',
                          'is_banned', 'is_deleted', 'file_url', 'preview_file_url', 'media_asset[duration]'))


def _credential(data, *, login=False):
    values = data if login else data.get('credential')
    if values is None:
        return None
    if not isinstance(values, dict) or any(not isinstance(values.get(k), str) or not values[k].strip()
                                           for k in ('login', 'apiKey')):
        raise ValueError('请输入 Danbooru 用户名和 API Key')
    auth = {k: values[k].strip() for k in ('login', 'apiKey')}
    if not login:
        if type(values.get('id')) is not int or values['id'] <= 0:
            raise ValueError('Danbooru 账号信息无效，请重新登录')
        auth['id'] = values['id']
    return auth


class DanbooruWorkspace:
    def __init__(self, root, proxy):
        self.client = DanbooruClient(proxy)
        self.lock = threading.RLock()
        self.account_version = 0
        self.path = root / 'blacklist.json'
        self.blacklist = json.loads(self.path.read_text(encoding='utf-8')) if self.path.exists() else ''
        validate_blacklist(self.blacklist)
        self.recent = OrderedDict()
        self.tasks = DownloadTasks(root / 'tasks.json', self.client, lambda: self.blacklist)

    def state(self, account=None):
        with self.lock:
            return {'account': account, 'blacklist': self.blacklist, 'date': DANBOORU_DATES[-1],
                    'tasks': self.tasks.status()}

    def set_blacklist(self, rules):
        if not isinstance(rules, str):
            raise ValueError('黑名单格式无效')
        validate_blacklist(rules)
        atomic_json(self.path, rules)
        self.blacklist = rules

    def account_check(self):
        version = self.account_version

        def check():
            if version != self.account_version:
                raise ValueError('登录状态已变化，请重新操作')

        return check

    def change_account(self):
        self.account_version += 1
        self.recent.clear()

    def account_action(self, action, data):
        if action == 'logout':
            with self.lock:
                self.check_idle()
                self.change_account()
                return self.state()
        check = self.account_check()
        auth = _credential(data, login=action == 'login')
        if auth is None:
            raise ValueError('请先登录 Danbooru')
        profile = self.client.profile(auth, before_send=check)
        with self.lock:
            check()
            if action == 'login':
                self.check_idle()
            self.set_blacklist(profile['blacklisted_tags'])
            if action == 'sync':
                return self.state()
            self.change_account()
            return self.state({key: profile[key] for key in ('id', 'name', 'level')})

    def check_idle(self):
        if any(item['status'] in ('running', 'stopping') for item in self.tasks.status()):
            raise ValueError('请等待下载任务结束或先停止任务，再切换账号')

    def autocomplete(self, data):
        query = data.get('query')
        if not isinstance(query, str):
            raise ValueError('补全查询格式无效')
        if not query.strip():
            return {'suggestions': []}
        check = self.account_check()
        suggestions = self.client.autocomplete(query.strip(), _credential(data), before_send=check)
        check()
        return {'suggestions': suggestions}

    def search(self, data):
        page, query = data.get('page'), data.get('query')
        if type(page) is not int or page < 1 or not isinstance(query, str) or not query.strip():
            raise ValueError('请填写搜索条件并选择有效页码')
        check = self.account_check()
        results = self.client.posts(query, page, PAGE_SIZE, _credential(data), only=SEARCH_FIELDS, before_send=check)
        posts = []
        search_key = secrets.token_urlsafe(24)
        with self.lock:
            check()
            for post in results:
                if blocked(post, ''):
                    continue
                self.recent[search_key, post['id']] = post
                item = {key: post[key] for key in POST_FIELDS}
                item.update({key: post[key] for key in OPTIONAL_TEXT_FIELDS if isinstance(post.get(key), str)})
                if type(post.get('file_size')) is int and post['file_size'] >= 0:
                    item['file_size'] = post['file_size']
                uploader = post.get('uploader')
                if isinstance(uploader, dict) and isinstance(uploader.get('name'), str):
                    item['uploader_name'] = uploader['name']
                item['filename'] = download_filename(post)
                posts.append(item)
            while len(self.recent) > 512:
                self.recent.popitem(last=False)
        return {'searchKey': search_key, 'posts': posts, 'hasNext': len(results) == PAGE_SIZE,
                'page': page, 'query': query}

    def count_pages(self, data):
        query = data.get('query')
        if not isinstance(query, str) or not query.strip():
            raise ValueError('请填写搜索条件')
        check = self.account_check()
        total = self.client.count_posts(query, _credential(data), before_send=check)
        check()
        return {'pages': (total + PAGE_SIZE - 1) // PAGE_SIZE if total is not None else None}

    def post_action(self, action, data):
        # 帖子 ID 是公开的，读取图片或查询标签统计时必须同时提供该次搜索返回的随机标识。
        key = data.get('searchKey'), data.get('id')
        if not isinstance(key[0], str) or type(key[1]) is not int:
            raise ValueError('该预览已失效，请重新搜索')
        with self.lock:
            post = self.recent.get(key)

        def check():
            with self.lock:
                if not post or self.recent.get(key) is not post or blocked(post, self.blacklist):
                    raise ValueError('该预览已失效或被黑名单过滤')

        check()
        if action == 'tag-counts':
            tags = self.client.tag_counts(post['tag_string'], _credential(data), before_send=check)
            check()
            return {'tags': tags}
        if action == 'original':
            content = self.client.download(post, before_send=check)
            validate_image(post, content)
            check()
            ext = post['file_ext']
            return content, 'image/jpeg' if ext == 'jpg' else f'image/{ext}'
        content = self.client.preview(post, before_send=check)
        check()
        return {'image': base64.b64encode(content).decode('ascii')}

    def handle(self, action, data):
        if action == 'state':
            return self.state()
        if action == 'autocomplete':
            return self.autocomplete(data)
        if action == 'search':
            return self.search(data)
        if action == 'count':
            return self.count_pages(data)
        if action in ('preview', 'original', 'tag-counts'):
            return self.post_action(action, data)
        if action in ('login', 'logout', 'sync'):
            return self.account_action(action, data)
        if action == 'blacklist':
            with self.lock:
                self.set_blacklist(data.get('blacklist'))
        elif action == 'add':
            self.tasks.add(data)
        elif action == 'start':
            with self.lock:
                self.tasks.start(data.get('id'), _credential(data))
        elif action == 'stop':
            self.tasks.stop(data.get('id'))
        else:
            raise DanbooruError('未知的图片爬取操作')
        return self.state()
