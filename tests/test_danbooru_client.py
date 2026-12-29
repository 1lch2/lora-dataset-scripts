"""模拟 API 和 CDN 边界，验证限速、认证和黑名单不会因请求类型而失效。"""
import hashlib
import io
import json
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests
from PIL import Image

from tools.danbooru import client
from tools.danbooru.client import DanbooruClient, DanbooruError, blocked, validate_blacklist
from webui.danbooru import DanbooruWorkspace


def post(**values):
    return dict(id=12, tag_string='solo cat :d honkai:_star_rail', rating='g', score=-3,
                file_ext='png', md5='a' * 32, image_width=64, image_height=72, fav_count=0,
                is_pending=True, is_flagged=False, uploader_id=42, media_asset={'duration': None},
                file_url='https://cdn.donmai.us/original/cat.png',
                preview_file_url='https://cdn.donmai.us/180x180/cat.jpg') | values


def response(content, status=200):
    reply = requests.Response()
    reply.status_code = status
    reply._content = content if isinstance(content, bytes) else json.dumps(content).encode()
    reply._content_consumed = True
    return reply


class BlacklistTests(unittest.TestCase):
    def test_mixed_lines_optional_and_negative_terms(self):
        rules = 'dog\nsolo ~cat ~bird -rating:s,q -status:flagged\nuploaderid:42 score:<-5'
        self.assertTrue(blocked(post(), rules))
        self.assertFalse(blocked(post(rating='s'), rules))
        self.assertFalse(blocked(post(is_flagged=True), rules))
        self.assertFalse(blocked(post(tag_string='solo sky', score=-5), rules))
        self.assertTrue(blocked(post(tag_string='solo sky', score=-6), rules))
        self.assertFalse(blocked(post(tag_string='solo sky', score=-6, uploader_id=2), rules))
        self.assertTrue(blocked(post(), ':d honkai:_star_rail rating:general,sensitive status:pending'))
        self.assertFalse(blocked(post(), 'is:sfw score:-5...-3\ntagcount:>4'))
        for invalid in ('rating:q,bad', 'status:x', 'score:<', 'uploaderid:abc', 'cat*'):
            with self.subTest(invalid=invalid), self.assertRaises(DanbooruError):
                validate_blacklist(invalid)

    def test_missing_metadata_animation_and_unavailable_media_never_pass(self):
        for changes in ({'file_ext': 'webm'}, {'media_asset': {'duration': 0.25}}, {'tag_string': 'cat animated'},
                        {'file_url': None}, {'preview_file_url': 'https://example.com/img.jpg'}, {'is_banned': True},
                        {'is_deleted': True}, {'uploader_id': None}, {'score': None}, {'tag_string': ''}):
            with self.subTest(changes=changes):
                self.assertTrue(blocked(post(**changes), ''))


class DanbooruClientTests(unittest.TestCase):
    def setUp(self):
        self.proxy = 'http://127.0.0.1:7890'
        self.client = DanbooruClient(lambda: self.proxy)
        self.auth = {'login': 'reader', 'apiKey': 'secret-key', 'id': 86753}
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(client, '_SLOTS', client._RequestSlots()))
        self.send = stack.enter_context(patch.object(requests.Session, 'send'))

    def test_login_does_not_persist_or_share_credentials_and_rules_only_sync_explicitly(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workspace = DanbooruWorkspace(root, lambda: None)
            account = {'id': self.auth['id'], 'name': 'reader', 'level': 20}
            profile = dict(account, blacklisted_tags='dog')
            self.send.side_effect = [response(profile), response([post()]), response(profile)]
            logged_in = workspace.handle('login', self.auth)
            authorization = self.send.call_args.args[0].headers['Authorization']
            self.assertEqual(logged_in['account'], account)
            self.assertEqual(logged_in['blacklist'], 'dog')
            self.assertNotIn(self.auth['apiKey'], json.dumps(logged_in))
            self.assertIsNone(workspace.state()['account'])
            self.assertEqual(list(root.iterdir()), [root / 'blacklist.json'])
            workspace.handle('search', {'query': 'cat', 'page': 1})
            self.assertNotIn('Authorization', self.send.call_args.args[0].headers)
            workspace.handle('blacklist', {'blacklist': 'cat'})
            restarted = DanbooruWorkspace(root, lambda: None)
            self.assertEqual(restarted.state()['blacklist'], 'cat')
            self.assertIsNone(restarted.state()['account'])
            with self.assertRaises(ValueError):
                restarted.handle('sync', {})
            self.assertEqual(self.send.call_count, 2)
            synced = restarted.handle('sync', {'credential': self.auth})
            self.assertEqual(synced['blacklist'], 'dog')
            self.assertIsNone(synced['account'])
            self.assertEqual(self.send.call_args.args[0].headers['Authorization'], authorization)
            self.assertIsNone(restarted.handle('logout', {})['account'])
            self.assertEqual(DanbooruWorkspace(root, lambda: None).state()['blacklist'], 'dog')

    def test_preview_and_original_require_the_matching_search_and_current_blacklist(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = DanbooruWorkspace(Path(directory), lambda: None)
            self.send.side_effect = [response([post()]), response([post(id=13)])]
            query = {'query': 'cat', 'page': 1}
            results = workspace.handle('search', dict(query, credential=self.auth))
            self.assertIn('Authorization', self.send.call_args.args[0].headers)
            self.assertNotIn('file_url', results['posts'][0])
            anonymous = workspace.handle('search', query)
            self.assertNotIn('Authorization', self.send.call_args.args[0].headers)
            self.assertNotEqual(anonymous['searchKey'], results['searchKey'])
            for action in ('preview', 'original'):
                with self.assertRaises(ValueError):
                    workspace.handle(action, {'id': 12, 'searchKey': anonymous['searchKey']})
                with self.assertRaises(ValueError):
                    workspace.handle(action, {'id': 12})
            media = {'id': 12, 'searchKey': results['searchKey']}
            workspace.handle('blacklist', {'blacklist': 'cat'})
            for action in ('preview', 'original'):
                with self.assertRaises(ValueError):
                    workspace.handle(action, media)
            workspace.handle('blacklist', {'blacklist': ''})
            workspace.handle('logout', {})
            with self.assertRaises(ValueError):
                workspace.handle('preview', media)
            self.assertEqual(self.send.call_count, 2)

    def test_failed_login_and_outdated_sync_preserve_local_rules(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            workspace = DanbooruWorkspace(root, lambda: None)
            workspace.handle('blacklist', {'blacklist': 'cat'})
            self.send.return_value = response({}, 401)
            with self.assertRaises(DanbooruError):
                workspace.handle('login', {'login': 'other', 'apiKey': 'invalid'})

            def logout_during_sync(*args, **kwargs):
                workspace.handle('logout', {})
                return response(dict(id=self.auth['id'], name='reader', level=20, blacklisted_tags='dog'))

            self.send.side_effect = logout_during_sync
            with self.assertRaises(ValueError):
                workspace.handle('sync', {'credential': self.auth})
            self.assertEqual(DanbooruWorkspace(root, lambda: None).state()['blacklist'], 'cat')

    def test_autocomplete_preserves_order_and_returns_only_usable_tag_query_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = DanbooruWorkspace(Path(directory), lambda: self.proxy)
            self.send.return_value = response([
                {'type': 'tag-alias', 'label': 'cat ears', 'value': 'cat_ears', 'antecedent': 'nekomimi',
                 'category': 0, 'post_count': 431942, 'tag': {'id': 42}},
                {'type': 'tag', 'label': 'black cat', 'value': 'black_cat'},
                {'type': 'tag-abbreviation', 'label': 'blue cat', 'value': 'blue_cat'},
                {'type': 'static', 'label': 'general', 'value': 'rating:general'},
                {'type': 'user', 'value': 'user:reader', 'category': 2, 'post_count': False, 'antecedent': ''},
                {'value': None},
                *[{'type': 'tag-word', 'value': f'tag_{i}', 'post_count': i} for i in range(5)],
            ])
            result = workspace.handle('autocomplete', {'query': 'nekomimi', 'credential': self.auth})
            self.assertEqual(result, {'suggestions': [
                {'tag': 'cat_ears', 'text': 'cat ears', 'category': 0, 'count': 431942, 'alias': 'nekomimi'},
                {'tag': 'black_cat', 'text': 'black cat'},
                {'tag': 'blue_cat', 'text': 'blue cat'},
                {'tag': 'rating:general', 'text': 'rating:general'},
                {'tag': 'user:reader', 'text': 'user:reader'},
                *[{'tag': f'tag_{i}', 'text': f'tag_{i}', 'count': i} for i in range(2)],
            ]})
            call = self.send.call_args
            url = urlsplit(call.args[0].url)
            self.assertEqual(url.path, '/autocomplete.json')
            self.assertEqual(parse_qs(url.query), {'search[query]': ['nekomimi'], 'search[type]': ['tag_query'],
                                                 'limit': ['7']})
            self.assertIn('Authorization', call.args[0].headers)
            self.assertEqual(call.kwargs['proxies']['https'], self.proxy)

    def test_autocomplete_discards_results_after_account_change_and_rejects_invalid_response(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = DanbooruWorkspace(Path(directory), lambda: None)

            def logout_during_request(*args, **kwargs):
                workspace.handle('logout', {})
                return response([{'type': 'user', 'value': 'user:reader'}])

            self.send.side_effect = logout_during_request
            with self.assertRaises(ValueError):
                workspace.handle('autocomplete', {'query': 'user:re', 'credential': self.auth})
            self.send.side_effect = [response({'error': 'invalid response'})]
            with self.assertRaises(DanbooruError):
                workspace.handle('autocomplete', {'query': 'cat'})
            self.assertNotIn('Authorization', self.send.call_args.args[0].headers)

    def test_original_uses_search_result_and_rechecks_rules_after_transfer(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = DanbooruWorkspace(Path(directory), lambda: None)
            stream = io.BytesIO()
            Image.new('RGB', (4, 4)).save(stream, 'PNG')
            image = stream.getvalue()
            item = post(md5=hashlib.md5(image).hexdigest())
            self.send.side_effect = [response([item]), response(image)]
            results = workspace.handle('search', {'query': 'cat', 'page': 1})
            data = {'id': 12, 'searchKey': results['searchKey'], 'file_url': 'https://example.com/other.png'}
            self.assertEqual(workspace.handle('original', data), (image, 'image/png'))
            self.assertEqual(self.send.call_args.args[0].url, item['file_url'])

            def block_during_transfer(*args, **kwargs):
                workspace.handle('blacklist', {'blacklist': 'cat'})
                return response(image)

            self.send.side_effect = block_during_transfer
            with self.assertRaisesRegex(ValueError, '黑名单'):
                workspace.handle('original', data)

    def test_full_page_query_and_only_api_receives_credentials(self):
        stream = io.BytesIO()
        Image.new('RGB', (2, 2)).save(stream, 'JPEG')
        items = [post(), post(id=11, file_url=None)]
        self.send.side_effect = [response(items), response(stream.getvalue())]
        query = 'cat rating:g filetype:jpg,png'
        self.assertEqual(self.client.posts(query, 'b13', 2, self.auth), items)
        self.assertEqual(self.client.preview(items[0]), stream.getvalue())
        api, cdn = self.send.call_args_list
        request = api.args[0]
        self.assertEqual(parse_qs(urlsplit(request.url).query),
                         {'tags': [query + ' duration:none'], 'page': ['b13'], 'limit': ['2']})
        self.assertTrue(request.headers['Authorization'].startswith('Basic '))
        self.assertIn('86753', request.headers['User-Agent'])
        self.assertNotIn('Authorization', cdn.args[0].headers)
        self.assertNotIn('86753', cdn.args[0].headers['User-Agent'])
        for call in (api, cdn):
            self.assertEqual(call.kwargs['proxies']['https'], self.proxy)
            self.assertFalse(call.kwargs['allow_redirects'])

    def test_count_uses_the_same_search_filters_and_account_as_the_page(self):
        query = 'cat rating:g order:random'
        self.send.side_effect = [response([post()]), response({'counts': {'posts': 73}})]
        self.client.posts(query, 3, 36, self.auth)
        self.assertEqual(self.client.count_posts(query, self.auth), 73)
        page, count = self.send.call_args_list
        url = urlsplit(count.args[0].url)
        self.assertEqual(url.path, '/counts/posts.json')
        self.assertEqual(parse_qs(url.query), {'tags': parse_qs(urlsplit(page.args[0].url).query)['tags']})
        self.assertEqual(count.args[0].headers['Authorization'], page.args[0].headers['Authorization'])
        self.assertEqual(count.kwargs['proxies']['https'], self.proxy)

    def test_unknown_count_and_random_sample_do_not_report_an_empty_search(self):
        self.assertIsNone(self.client.count_posts('cat random:10', None))
        self.send.assert_not_called()
        self.send.side_effect = [response({'counts': {'posts': None}}), response({'counts': {'posts': 0}})]
        self.assertIsNone(self.client.count_posts('cat', None))
        self.assertEqual(self.client.count_posts('cat', None), 0)

    def test_forbidden_hosts_redirects_and_auth_failures_do_not_leak_keys(self):
        with self.assertRaises(DanbooruError):
            self.client.download(post(file_url='https://cdn.donmai.us@example.org/cat.jpg'), None)
        self.send.assert_not_called()
        redirect = response({}, 302)
        redirect.headers['Location'] = 'https://example.org/'
        self.send.side_effect = [redirect, response({'message': 'secret-key'}, 401)]
        for code in ('api', 'auth'):
            with self.assertRaises(DanbooruError) as error:
                self.client.profile(self.auth)
            self.assertEqual(error.exception.code, code)
            self.assertNotIn(self.auth['apiKey'], str(error.exception))

    def test_search_errors_use_site_error_codes_without_echoing_server_details(self):
        self.send.side_effect = [response({'error': 'PostQuery::TagLimitError', 'message': 'secret-key'}, 400),
                                 response({'error': 'ActiveRecord::QueryCanceled'}, 500)]
        with self.assertRaisesRegex(DanbooruError, '标签上限') as error:
            self.client.posts('cat sky cloud', 1, 2, None)
        self.assertNotIn('secret-key', str(error.exception))
        with self.assertRaises(DanbooruError) as error:
            self.client.posts('cat order:score', 1, 2, None)
        self.assertEqual(error.exception.code, 'timeout')

    def test_two_slots_shared_by_search_download_and_waiting_preview(self):
        started = threading.Barrier(3)
        release = threading.Event()
        starts = []

        def send(request, **kwargs):
            starts.append(time.monotonic())
            if '/180x180/' in request.url:
                self.fail('等待时加入黑名单的缩略图不能发送')
            if len(starts) <= 2:
                started.wait(timeout=3)
                release.wait(timeout=3)
            return response([] if '/posts.json' in request.url else b'original')

        def check():
            if release.is_set():
                raise ValueError('blocked')

        self.send.side_effect = send
        with ThreadPoolExecutor(max_workers=4) as pool:
            first = pool.submit(self.client.posts, 'cat', 1, 2, None)
            second = pool.submit(self.client.download, post(), None)
            started.wait(timeout=3)
            other = DanbooruClient(lambda: None)
            preview = pool.submit(other.preview, post(), before_send=check)
            third = pool.submit(other.posts, 'sky', 1, 2, None)
            try:
                time.sleep(0.05)
                self.assertEqual(len(starts), 2)
            finally:
                release.set()
            first.result()
            second.result()
            with self.assertRaisesRegex(ValueError, 'blocked'):
                preview.result()
            third.result()
        self.assertGreaterEqual(starts[-1] - min(starts), .95)

    def test_throttled_requests_retry_once_with_delay_and_timeouts_are_distinct(self):
        limited = response({}, 429)
        limited.headers['Retry-After'] = '1'
        self.send.side_effect = [requests.ReadTimeout('secret-key'), limited, limited]
        with self.assertRaises(DanbooruError) as error:
            self.client.posts('cat', 1, 2, self.auth)
        self.assertEqual(error.exception.code, 'timeout')
        self.assertNotIn('secret-key', str(error.exception))
        start = time.monotonic()
        with self.assertRaises(DanbooruError) as error:
            self.client.download(post(), None)
        self.assertEqual(error.exception.code, 'rate_limit')
        self.assertGreaterEqual(time.monotonic() - start, .95)
        self.assertEqual(self.send.call_count, 3)
