"""在临时目录验证下载任务的手动执行、文件保护、过滤与中断恢复。"""

import hashlib
import io
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from tools.danbooru.tasks import DanbooruError, DownloadTasks


def image_bytes(number):
    stream = io.BytesIO()
    Image.new('RGB', (4, 4), (number, 50, 30)).save(stream, 'PNG')
    return stream.getvalue()


def post(number, tags='cat sky'):
    md5 = hashlib.md5(image_bytes(number)).hexdigest()
    return dict(id=number, md5=md5, file_ext='png', tag_string=tags, rating='g',
                media_asset={'duration': None}, image_width=4, image_height=4, score=3,
                fav_count=5, uploader_id=4, is_pending=False, is_flagged=False,
                is_deleted=False, is_banned=False,
                file_url=f'https://cdn.donmai.us/original/ab/cd/{md5}.png',
                preview_file_url=f'https://cdn.donmai.us/180x180/ab/cd/{md5}.jpg')


class DownloadTaskTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.history = Path(root.name) / 'tasks.json'
        self.folder = Path(root.name) / 'images'
        self.options = dict(query='cat rating:g', mode='all', directory=str(self.folder),
                            saveTags=True, saveJson=True)
        self.rules = 'blocked'
        self.tasks = DownloadTasks(self.history, self, lambda: self.rules)
        self.addCleanup(self.tasks.close)
        self.records = []
        self.downloaded = []

    def posts(self, query, page, limit, auth, stop):
        if query.startswith('id:'):
            ids = query[3:].split(',')
            return [p for p in self.records if str(p['id']) in ids]
        return self.records

    def download(self, item, stop, *, before_send):
        before_send()
        self.downloaded.append(item['id'])
        return image_bytes(item['id'])

    def execute(self, task):
        self.tasks.start(task['id'], {'apiKey': 'secret-credential'})
        self.tasks.thread.join(4)
        self.assertFalse(self.tasks.thread.is_alive())
        return next(row for row in self.tasks.status() if row['id'] == task['id'])

    def test_manual_execution_after_restart_and_deduplication(self):
        self.folder.mkdir()
        (self.folder / 'renamed.png').write_bytes(image_bytes(4))
        (self.folder / 'danbooru_3.png').write_bytes(b'original')
        (self.folder / 'danbooru_2.txt').write_text('existing')
        tagged = dict(post(5), tag_string_character='hatsune_miku', tag_string_artist='artist.name')
        self.records = [post(6, 'blocked'), tagged, post(4), post(3), post(2), post(1)]
        item = self.tasks.add(dict(self.options, mode='count', count=4, apiKey='secret-credential'))
        self.tasks = DownloadTasks(self.history, self, lambda: self.rules)
        self.addCleanup(self.tasks.close)
        self.assertEqual(self.tasks.status()[0]['status'], 'pending')
        self.assertFalse(self.downloaded)
        result = self.execute(item)
        self.assertEqual((result['status'], result['done'], result['skipped']), ('completed', 4, 3))
        self.assertEqual(self.downloaded, [5])
        image = self.folder / 'danbooru-5-hatsune_miku-artist.name.png'
        self.assertEqual(image.read_bytes(), image_bytes(5))
        self.assertEqual(image.with_suffix('.txt').read_text(), 'cat, sky')
        self.assertEqual(json.loads(image.with_suffix('.json').read_text())['id'], 5)
        self.assertNotIn('secret-credential', self.history.read_text(encoding='utf-8'))
        self.assertEqual((self.folder / 'danbooru_3.png').read_bytes(), b'original')
        self.assertEqual((self.folder / 'danbooru_2.txt').read_text(), 'existing')

    def test_tag_subdirectory_survives_restart_and_deduplicates_only_inside_it(self):
        options = dict(self.options, subdirectory='黑猫 black_cat')
        child = self.folder / '黑猫 black_cat'
        task = self.tasks.add(options)
        self.assertFalse(self.folder.exists())
        self.tasks = DownloadTasks(self.history, self, lambda: self.rules)
        self.addCleanup(self.tasks.close)
        restored = self.tasks.status()[0]
        self.assertEqual(Path(restored['directory']), child.resolve())
        self.assertNotIn('subdirectory', restored)
        self.folder.mkdir()
        parent_image = self.folder / 'danbooru-1.png'
        parent_image.write_bytes(b'parent')
        self.records = [post(1)]
        self.assertEqual(self.execute(task)['downloaded'], 1)
        self.assertEqual((child / 'danbooru-1.png').read_bytes(), image_bytes(1))
        self.assertEqual(parent_image.read_bytes(), b'parent')
        (child / 'danbooru-1.txt').write_text('edited')
        result = self.execute(self.tasks.add(options))
        self.assertEqual(result['skipped'], 1)
        self.assertEqual(self.downloaded, [1])
        self.assertEqual((child / 'danbooru-1.txt').read_text(), 'edited')

    def test_subdirectory_rejects_path_escape_windows_devices_and_existing_file(self):
        self.folder.mkdir()
        existing = self.folder / 'existing'
        existing.write_bytes(b'protected')
        for name in (None, '', ' ', '.', '..', '../other', r'..\other', 'C:other', 'a/b', 'a*b',
                     'name.', 'name ', 'x\x00y', 'NUL.txt', 'con', 'lpt9', 'COM¹', 'a' * 256, 'existing'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.tasks.add(dict(self.options, subdirectory=name))
        with self.assertRaises(ValueError):
            self.tasks.add(dict(self.options, directory=str(existing), subdirectory='cat'))
        self.assertEqual(existing.read_bytes(), b'protected')
        self.assertFalse(self.history.exists())

    @unittest.skipUnless(os.name == 'nt', 'Windows 目录联接')
    def test_dangling_junction_does_not_redirect_saved_directory(self):
        import _winapi

        self.folder.mkdir()
        target = self.folder.parent / 'outside'
        target.mkdir()
        link = self.folder / 'cat'
        _winapi.CreateJunction(str(target), str(link))
        target.rmdir()
        with self.assertRaises(ValueError):
            self.tasks.add(dict(self.options, subdirectory='cat'))
        with self.assertRaises(ValueError):
            self.tasks.add(dict(self.options, directory=str(link), subdirectory='sky'))
        self.assertFalse(self.history.exists())

    def test_fully_blocked_page_does_not_hide_later_matches(self):
        for query, next_page in [('cat', 'b3'), ('cat order:score', 2)]:
            with self.subTest(query=query):
                last = 2 if next_page == 2 else 1

                def pages(tags, page, limit, auth, stop):
                    if page == 1:
                        return [post(4, 'blocked'), post(3, 'blocked')]
                    if page != next_page:
                        raise AssertionError(f'错误的分页参数 {page}')
                    return [post(last)]

                with patch('tools.danbooru.tasks.PAGE_SIZE', 2), patch.object(self, 'posts', pages):
                    result = self.execute(self.tasks.add(dict(self.options, query=query)))
                self.assertEqual(result['downloaded'], 1, result)
        self.assertEqual(self.downloaded, [1, 2])

    def test_all_pages_preserve_exclusions_after_restart(self):
        item = self.tasks.add(dict(self.options, excludedIds=[4, 1]))
        self.tasks = DownloadTasks(self.history, self, lambda: self.rules)
        self.addCleanup(self.tasks.close)

        def pages(tags, page, limit, auth, stop):
            if tags.startswith('id:'):
                return [post(int(value)) for value in tags[3:].split(',')]
            return {1: [post(5), post(4)], 'b4': [post(3, 'blocked'), post(2)], 'b2': [post(1)]}[page]

        with patch('tools.danbooru.tasks.PAGE_SIZE', 2), patch.object(self, 'posts', pages):
            result = self.execute(item)
        self.assertEqual((result['status'], result['total'], result['done'], result['skipped']),
                         ('completed', 2, 2, 0), result)
        self.assertCountEqual(self.downloaded, [5, 2])

    def test_random_search_continues_after_first_page_and_preserves_first_matches(self):
        def pages(tags, page, limit, auth, stop):
            if tags.startswith('id:'):
                return [post(int(value)) for value in tags[3:].split(',')]
            if tags == 'cat order:random':
                return [post(1), post(3)]
            return [post(1), post(2)] if page == 1 else [post(3)]

        with patch('tools.danbooru.tasks.PAGE_SIZE', 2), patch.object(self, 'posts', pages):
            result = self.execute(self.tasks.add(dict(self.options, query='cat order:random')))
        self.assertEqual(result['downloaded'], 3, result)
        self.assertCountEqual(self.downloaded, [1, 2, 3])

    def test_selected_posts_rechecked_before_send_and_before_writing(self):
        self.records = [post(3, 'blocked'), post(2, 'cat tree'), post(1, 'cat tree')]
        task = self.tasks.add(dict(self.options, mode='selected', ids=[3, 2, 8]))

        send = self.download

        def waiting(item, stop, *, before_send):
            self.rules = 'tree'
            return send(item, stop, before_send=before_send)

        with patch.object(self, 'download', waiting):
            result = self.execute(task)
        self.assertEqual(result['skipped'], 3)
        self.assertFalse(self.downloaded)

        def inflight(item, stop, *, before_send):
            payload = send(item, stop, before_send=before_send)
            self.rules = 'tree'
            return payload

        self.rules = ''
        with patch.object(self, 'download', inflight):
            self.execute(self.tasks.add(dict(self.options, mode='selected', ids=[2])))
        self.assertEqual(self.downloaded, [2])
        self.assertFalse(list(self.folder.iterdir()))

    def test_timeout_then_retry_and_protect_against_mid_download_conflict(self):
        self.records = [post(1)]
        task = self.tasks.add(self.options)
        with patch.object(self, 'download', side_effect=DanbooruError('下载超时', 'timeout')):
            result = self.execute(task)
        self.assertEqual((result['status'], result['errorCode']), ('failed', 'timeout'))
        with patch.object(self, 'download', return_value=image_bytes(9)):
            result = self.execute(task)
        self.assertEqual(result['status'], 'failed')
        self.assertFalse(list(self.folder.iterdir()))
        original = self.folder / 'danbooru-1.png'

        def conflict(*args, **kwargs):
            original.write_bytes(b'original')
            return image_bytes(1)

        with patch.object(self, 'download', conflict):
            result = self.execute(task)
        self.assertEqual((result['status'], result['skipped']), ('completed', 1))
        self.assertEqual(original.read_bytes(), b'original')
        self.assertEqual(list(self.folder.iterdir()), [original])

    def test_stop_does_not_dispatch_queued_requests_or_start_next_task(self):
        self.records = [post(i) for i in range(1, 7)]
        first, second = self.tasks.add(self.options), self.tasks.add(self.options)
        sent = threading.Event()

        send = self.download

        def transfer(item, stop, *, before_send):
            payload = send(item, stop, before_send=before_send)
            sent.set()
            stop.wait(3)
            return payload

        with patch.object(self, 'download', transfer):
            self.tasks.start(first['id'], None)
            self.assertTrue(sent.wait(3))
            with self.assertRaises(ValueError):
                self.tasks.start(second['id'], None)
            self.tasks.stop(first['id'])
            self.tasks.thread.join(4)
        self.assertIn(len(self.downloaded), (1, 2))
        self.assertEqual(len(list(self.folder.glob('*.png'))), len(self.downloaded))
        restored = DownloadTasks(self.history, self, lambda: self.rules)
        self.assertEqual([t['status'] for t in restored.status()], ['pending', 'stopped'])
