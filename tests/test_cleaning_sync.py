"""用临时图片验证原地清洗、重新打开及增量续做。"""
import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from dataset_pipeline.core import Run
from dataset_pipeline.datasets import (add_incremental, import_config, import_sources, resume_incremental,
                                       sync_cleaned_dataset)


class CleaningSyncTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / 'input'
        self.source.mkdir()
        self.a, self.b = self.source / 'a.png', self.source / 'b.png'
        Image.new('RGB', (100, 120), 'red').save(self.a)
        Image.new('RGB', (100, 120), 'blue').save(self.b)
        table = self.root / 'tags.csv'
        table.write_text('name,category\nblue_hair,0\n')
        with patch('dataset_pipeline.datasets.ROOT', self.root):
            self.config = import_config({'directory': str(self.source), 'identity': 'hero',
                                         'cropMode': 'manual', 'recursive': True},
                                        {'min_area': 1, 'tags_csv': str(table)})

    def load(self):
        run, errors = import_sources(self.config)
        self.assertFalse(errors)
        return run

    def test_untagged_cleanup_rebuilds_survivors_and_imports_new_images(self):
        run = self.load()
        a, b = run.data['sources']
        run.change_crop(a, None, [0, 0, 80, 90], 'accepted')
        new = self.source / 'new.png'
        Image.new('RGB', (100, 120), 'green').save(new)
        self.b.unlink()
        _, errors = sync_cleaned_dataset(run, {self.b})
        self.assertFalse(errors)
        reopened = self.load()
        self.assertNotIn(b, reopened.data['sources'])
        self.assertEqual({s['relative'] for s in reopened.data['sources'].values()}, {'a.png', 'new.png'})
        self.assertEqual([c['id'] for c in reopened.locate(a)['candidates']], ['full'])

    def test_reopening_after_earlier_cleanup_keeps_partially_tagged_dataset(self):
        run = self.load()
        a, b = run.data['sources']
        self.a.with_suffix('.txt').write_text('blue_hair')
        run.import_caption(run.locate(a))
        run.edit_tags([[a, 'full']], {'mode': 'add', 'tags': ['ribbon']})
        Image.new('RGB', (100, 120), 'green').save(self.source / 'new.png')
        run = self.load()
        new = next(s for s in run.data['sources'].values() if s['relative'] == 'new.png')
        run.change_crop(new['id'], None, [0, 0, 80, 90], 'accepted')
        self.b.unlink()
        reopened = self.load()
        self.assertNotIn(b, reopened.data['sources'])
        self.assertEqual(reopened.locate(new['id'])['candidates'], new['candidates'])
        self.assertEqual(reopened.locate(a, 'full')[1]['tag']['tags'], ['blue hair', 'ribbon'])

    def test_pending_incremental_survivors_and_merged_redo_follow_actual_removals(self):
        run = self.load()
        a, b = run.data['sources']
        self.a.with_suffix('.txt').write_text('blue_hair')
        run.import_caption(run.locate(a))
        run.change_crop(b, None, [0, 0, 80, 90], 'accepted')
        original = copy.deepcopy(run.locate(b))
        extra = self.root / 'extra'
        extra.mkdir()
        for color in ('green', 'yellow', 'black'):
            Image.new('RGB', (100, 120), color).save(extra / f'{color}.png')
        batch = add_incremental(run, str(extra), False)
        first, second, third = run.data['incremental_batch']['sources'].values()
        extra.rename(self.root / 'moved')
        removed = Path(first['source_path'])
        removed.unlink()
        self.a.unlink()
        _, errors = sync_cleaned_dataset(run, {removed, self.a})
        self.assertFalse(errors)
        run = self.load()
        self.assertEqual(run.locate(b), original)
        run.client.check = lambda **kwargs: None
        run.client.tag = lambda image: {'ribbon': .9}
        self.assertFalse(run.tag_all())
        resume_incremental(run, batch['id'])
        self.assertEqual(set(run.data['sources']), {second['id'], third['id']})
        self.assertFalse(run.tag_all())
        keys = [b + '/full', b + '/manual_1', second['id'] + '/full', third['id'] + '/full']
        run.export({'parent': '', 'tiers': [{'id': 'h', 'repeat': 2, 'name': 'high'}],
                    'assignments': dict.fromkeys(keys, 'h')})
        registered = run.data['exports'].copy()
        resume_incremental(run, batch['id'])
        redo_id = run.data['id']
        removed = Path(second['source_path'])
        removed.unlink()
        run, errors = sync_cleaned_dataset(Run.load(run.directory), {removed})
        self.assertFalse(errors)
        self.assertEqual(run.data['exports'], registered)
        self.assertEqual(run.data['last_incremental']['source_ids'], [third['id']])
        resume_incremental(run, redo_id)
        self.assertEqual(set(run.data['sources']), {third['id']})
        removed = Path(third['source_path'])
        removed.unlink()
        run, errors = sync_cleaned_dataset(Run.load(run.directory), {removed})
        self.assertFalse(errors)
        self.assertNotIn('incremental_batch', run.data)
        self.assertNotIn('last_incremental', run.data)
        self.assertEqual(run.data['exports'], registered)
