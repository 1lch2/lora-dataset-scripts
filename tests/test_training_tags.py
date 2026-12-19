"""验证训练估算页读取同名标签、工作标签和参考图范围。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from core.dataset_pipeline.core import DEFAULTS
from core.dataset_pipeline.datasets import import_sources
from tools.training_tags import collect_tags
from webui.training import training_request, training_snapshot


class TrainingTagTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.folder = self.root / 'input'
        self.folder.mkdir()

    def sample(self, filename, text):
        path = self.folder / filename
        path.parent.mkdir(exist_ok=True)
        Image.new('RGB', (32, 32)).save(path)
        if text is not None:
            path.with_suffix('.TXT').write_text(text, encoding='utf-8-sig')
        return path

    def test_count_once_per_image_in_training_folders(self):
        first = self.sample('9_outfit/a.png', 'blue_eyes, blue eyes, rating:g\nred bow')
        self.sample('2_other/b.jpg', 'blue eyes, rating:s')
        self.sample('2_other/no_tags.jpg', None)
        self.sample('ignored/a.png', 'other')
        self.sample('flat.png', 'flat')
        result = collect_tags(str(self.folder))
        self.assertEqual(result['total'], 3)
        self.assertEqual(result['frequencies'], [{'tag': 'blue eyes', 'count': 2}, {'tag': 'red bow', 'count': 1}])
        self.assertEqual([i['path'] for i in result['images']], ['2_other/b.jpg', '9_outfit/a.png'])
        self.assertEqual(result['images'][1]['file'], first)
        self.assertIn('rating:g', result['images'][1]['tags'])
        self.assertEqual(collect_tags(str(first.parent))['images'][0]['path'], 'a.png')

    def test_only_current_accepted_working_tags_and_local_only(self):
        source_path = self.sample('ref.png', 'old')
        self.sample('other.png', 'stale')
        config = {**DEFAULTS, 'input_dir': str(self.folder), 'run_dir': str(self.root / 'run'),
                  'output_dir': str(self.root / 'export'), 'import_captions': True, 'crop_mode': 'prepared'}
        run, errors = import_sources(config)
        self.assertFalse(errors)
        sources = {s['relative']: s for s in run.data['sources'].values()}
        ref = sources['ref.png']
        run.tag_file(ref['candidates'][0]['tag']).write_text('new, rating:g', encoding='utf-8')
        sources['other.png']['candidates'][0]['tag']['stale'] = True
        run.data['tag_audit'] = {'localOnly': [{'source': ref['id'], 'candidate': 'full'}],
                                 'externalFilter': {'ratings': ['rating:g']}}
        run.save()
        manifest = (run.directory / 'manifest.json').read_bytes()
        result = collect_tags(str(self.folder), str(run.directory))
        self.assertEqual(result['source'], 'working')
        self.assertEqual(result['frequencies'], [{'tag': 'new', 'count': 1}])
        self.assertTrue(result['images'][0]['localOnly'])
        self.assertEqual(result['images'][0]['file'], run.directory / ref['original'])
        self.assertEqual(result['audit']['externalFilter'], {'ratings': ['rating:g']})
        self.assertEqual((run.directory / 'manifest.json').read_bytes(), manifest)
        self.assertEqual(source_path.with_suffix('.TXT').read_text(encoding='utf-8-sig'), 'old')
        ref['candidates'][0]['status'] = 'rejected'
        run.save()
        self.assertEqual(collect_tags(str(self.folder), str(run.directory))['images'], [])

    def test_recheck_reference_before_upload(self):
        self.sample('ref.png', 'blue hair, rating:g')
        config = {**DEFAULTS, 'input_dir': str(self.folder), 'run_dir': str(self.root / 'runs' / 'sample'),
                  'output_dir': str(self.root / 'export'), 'import_captions': True, 'crop_mode': 'prepared'}
        run, errors = import_sources(config)
        self.assertFalse(errors)
        source = next(iter(run.data['sources'].values()))
        options = {'endpoint': 'https://example.invalid/v1', 'model': 'test'}
        request = {'provider': 'external', 'index': 0, 'options': options,
                   'externalConsent': {**options, 'sfwConfirmed': True}}
        with patch('core.dataset_pipeline.datasets.ROOT', self.root), patch('requests.Session.post') as post:
            _, initial = training_snapshot(str(self.folder), str(run.directory), None)
            run.data['tag_audit'] = {'localOnly': [{'source': source['id'], 'candidate': 'full'}]}
            run.save()
            with self.assertRaisesRegex(ValueError, '已变化'):
                training_request(initial, request, None, None, describe=True)
            # 直接输入相同路径也不能绕过该图的仅本地设置。
            _, current = training_snapshot(str(self.folder), None, None)
            with self.assertRaisesRegex(ValueError, '仅本地'):
                training_request(current, request, None, None, describe=True)
            post.assert_not_called()
