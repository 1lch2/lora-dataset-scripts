"""按需下载只访问确认的模型，损坏或断网时保留已有缓存。"""
import hashlib
import os
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import requests

from webui import detection_models as models


class ModelInstallTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.cache = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.proxy = 'http://127.0.0.1:7890'
        self.revision = 'a' * 40
        for key in ('PERSON', 'HEAD', 'POSE'):
            names = ['head', 'config'] if key == 'HEAD' else [key.lower()]
            files = {name: (len(name), hashlib.sha256(name.encode()).hexdigest()) for name in names}
            model = models.Model(key, f'example/{key}', self.revision, files)
            stack.enter_context(patch.object(models, key, model))
        self.send = stack.enter_context(patch.object(requests.Session, 'send', side_effect=self.respond))

    def respond(self, request, **kwargs):
        reply = requests.Response()
        reply.status_code = 200
        reply._content = request.url.rsplit('/', 1)[-1].encode()
        reply._content_consumed = True
        return reply

    def test_detection_reuses_shared_models_and_respects_proxy(self):
        status = models.model_status(self.cache, self.proxy)
        self.assertEqual([m['source'] for m in status['models']], ['example/PERSON', 'example/HEAD', 'example/POSE'])
        self.assertTrue(status['proxyEnabled'])
        self.assertFalse(list(self.cache.iterdir()))
        self.assertFalse(self.send.called)
        models.download_models(self.cache, self.proxy)
        self.assertEqual([call.args[0].url for call in self.send.call_args_list], [
            f'https://huggingface.co/{model.source}/resolve/{self.revision}/{name}'
            for model in (models.PERSON, models.HEAD, models.POSE) for name in model.files])
        for call in self.send.call_args_list:
            self.assertEqual(call.kwargs['proxies']['https'], self.proxy)
        self.send.reset_mock()
        head = self.cache / 'hub/models--example--HEAD/snapshots' / self.revision
        (head / 'config').unlink()
        status = models.model_status(self.cache, None)
        self.assertFalse(status['proxyEnabled'])
        self.assertEqual([m['bytes'] for m in status['models']], [len('config')])
        with patch.dict(os.environ, {'HTTPS_PROXY': 'http://127.0.0.1:9000'}):
            self.assertFalse(models.download_models(self.cache, None)['models'])
            self.assertEqual(self.send.call_count, 1)
            for call in self.send.call_args_list:
                self.assertFalse(call.kwargs['proxies'])
        self.send.side_effect = AssertionError('完整缓存无需联网')
        self.assertFalse(models.download_models(self.cache, None)['models'])

    def test_failed_download_never_bypasses_proxy_or_changes_existing_files(self):
        repo = self.cache / 'hub/models--example--HEAD'
        ref = repo / 'refs/main'
        ref.parent.mkdir(parents=True)
        ref.write_bytes(b'previous')
        old = repo / 'snapshots' / self.revision / 'head'
        old.parent.mkdir(parents=True)
        old.write_bytes(b'xxxx')
        self.send.side_effect = requests.exceptions.ProxyError()
        with self.assertRaises(ValueError):
            models.download_models(self.cache, self.proxy)
        self.assertEqual(self.send.call_count, 1)

        def broken(request, **kwargs):
            reply = self.respond(request)
            if request.url.endswith('/config'):
                reply._content = b'xxxxxx'
            return reply

        self.send.side_effect = broken
        with self.assertRaises(ValueError):
            models.download_models(self.cache, None)
        self.assertEqual(ref.read_bytes(), b'previous')
        self.assertEqual(old.read_bytes(), b'xxxx')
        self.assertFalse(old.with_name('config').exists())
