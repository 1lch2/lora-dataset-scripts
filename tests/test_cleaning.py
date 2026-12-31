"""清洗保存只操作临时目录，用固定分组验证实际文件和删除边界。"""
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from dataset_pipeline.core import Run
from dataset_pipeline.datasets import add_incremental, import_config, import_sources
from tools.cleaning.job import CleaningJob


class CleaningSaveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / 'input'
        self.folder = self.source / 'images'
        self.folder.mkdir(parents=True)
        for name in ('a.jpg', 'a.png', 'b.jpg', 'b.png', 'c.png', 'single.png'):
            Image.new('RGB', (16, 16), 'red').save(self.folder / name)
        for name in ('a.TXT', 'b.txt', 'c.txt'):
            (self.folder / name).write_bytes(name.encode())
        self.originals = self.files()
        self.job = CleaningJob(self.root / 'unused.onnx')
        groups = [dict(kind='exact', ids=[0, 1]), dict(kind='review', ids=[2, 3, 4])]
        with patch('tools.cleaning.engine.analyze', return_value=groups):
            task = self.job.start(dict(directory=str(self.source)))
            self.wait('ready')
        self.choice = dict(id=task['id'], keep=[0, 4, 5], reviewed=[1])
        self.delete = dict(self.choice, inPlace=True, deleteIds=[1, 2, 3], deleteCaptions=['images/b.txt'])

    def files(self):
        return {path.name: path.read_bytes() for path in self.folder.iterdir()}

    def wait(self, expected):
        deadline = time.monotonic() + 5
        while self.job.busy() and time.monotonic() < deadline:
            time.sleep(.01)
        status = self.job.status()
        self.assertEqual(status['status'], expected, status)
        return status

    def test_review_and_exact_deletion_list_required_before_removing_orphan_caption(self):
        for override in (dict(reviewed=[]), dict(deleteIds=[1, 2]), dict(deleteCaptions=[]),
                         dict(deleteCaptions=['images/a.TXT', 'images/b.txt']),
                         dict(keep=[0, 4], deleteIds=[1, 2, 3, 5])):
            with self.subTest(override=override), self.assertRaises(ValueError):
                self.job.save({**self.delete, **override})
        self.assertEqual(self.files(), self.originals)
        self.job.save(self.delete)
        state = self.wait('complete')
        self.assertEqual((state['deleted'], state['deletedCaptions']), (3, 1))
        retained = ('a.jpg', 'a.TXT', 'c.png', 'c.txt', 'single.png')
        self.assertEqual(self.files(), {name: self.originals[name] for name in retained})
        with self.assertRaises(ValueError):
            self.job.save(self.delete)

    def test_source_change_aborts_before_first_deletion(self):
        (self.folder / 'b.txt').write_bytes(b'new caption')
        changed = self.files()
        self.job.save(self.delete)
        self.wait('failed')
        self.assertEqual(self.files(), changed)

    def test_new_image_during_deletion_protects_its_caption_and_reports_partial_progress(self):
        unlink = Path.unlink

        def create_image(path):
            unlink(path)
            if path == self.folder / 'b.png':
                Image.new('RGB', (16, 16), 'blue').save(self.folder / 'b.GIF')

        with patch.object(Path, 'unlink', create_image):
            self.job.save(self.delete)
            state = self.wait('failed')
        self.assertEqual((state['deleted'], state['deletedCaptions']), (3, 0))
        self.assertEqual((self.folder / 'b.txt').read_bytes(), self.originals['b.txt'])
        self.assertTrue((self.folder / 'b.GIF').is_file())

    def test_save_as_requires_review_and_preserves_originals(self):
        output = self.root / 'output'
        with self.assertRaises(ValueError):
            self.job.save(dict(self.choice, reviewed=[], output=str(output)))
        self.job.save(dict(self.choice, output=str(output)))
        self.wait('complete')
        retained = ('a.jpg', 'a.TXT', 'c.png', 'c.txt', 'single.png')
        self.assertEqual({p.name: p.read_bytes() for p in (output / 'images').iterdir()},
                         {name: self.originals[name] for name in retained})
        self.assertEqual(self.files(), self.originals)

    def test_registered_cleanup_requires_working_txt_and_nested_incremental_copy_confirmation(self):
        folder = self.root / 'registered'
        folder.mkdir()
        for name in ('keep', 'remove'):
            Image.new('RGB', (120, 180), 'red').save(folder / f'{name}.png')
            (folder / f'{name}.txt').write_text('red')
        with patch('dataset_pipeline.datasets.ROOT', self.root.resolve()):
            config = import_config(dict(directory=str(folder), identity='test', cropMode='prepared'), {'min_area': 1})
        run, _ = import_sources(config)
        first, second = run.data['sources'].values()
        for source in (first, second):
            run.change_crop(source['id'], None, [0, 0, 100, 120], 'accepted')
        run.client.check = lambda **kwargs: None
        run.client.tag = lambda image: {'red': .9}
        self.assertFalse(run.tag_all())
        captions = [run.tag_file(c['tag']) for c in second['candidates']]
        extra = folder / 'extra'
        extra.mkdir()
        Image.new('RGB', (120, 180), 'red').save(extra / 'new.png', compress_level=0)
        add_incremental(run, str(extra), True)
        copy, = run.data['incremental_batch']['sources'].values()
        work_image = Path(copy['source_path'])
        groups = [dict(kind='review', ids=[0, 1, 2])]
        with patch('tools.cleaning.engine.analyze', return_value=groups):
            job = self.job.start(dict(directory=str(folder), runDir=str(run.directory)), current=run.directory)
            self.wait('ready')
        images = {i['path']: i for i in self.job.result(job['id'])['images']}
        self.assertEqual(set(images), {'extra/new.png', 'keep.png', 'remove.png'})
        removed = images['remove.png']
        increment = images['extra/new.png']
        payload = dict(id=job['id'], keep=[images['keep.png']['id']], reviewed=[0], inPlace=True,
                       deleteIds=[increment['id'], removed['id']], deleteCaptions=['remove.txt'])
        with self.assertRaises(ValueError):
            self.job.save(payload)
        payload['deleteWorkImages'] = [increment['workImage']]
        with self.assertRaises(ValueError):
            self.job.save(payload)
        payload['deleteCaptions'].extend(removed['workCaptions'])
        self.job.save(payload)
        self.wait('complete')
        self.assertFalse(any(p.exists() for p in [work_image, extra / 'new.png', folder / 'remove.png',
                                                  folder / 'remove.txt', *captions]))
        reopened = Run.load(run.directory)
        reopened.ensure_tag_files()
        self.assertNotIn('incremental_batch', reopened.data)
        self.assertEqual(list(reopened.data['sources']), [first['id']])
        self.assertEqual(reopened.locate(first['id'])['candidates'], first['candidates'])
        self.assertTrue(all(reopened.tag_file(c['tag']).is_file() for c in first['candidates']))
