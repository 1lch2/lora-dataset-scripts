"""Dataset import and synchronization checks use synthetic images only."""
import base64
import copy
import io
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import requests
from PIL import Image

from webui import launcher
from dataset_pipeline.core import DEFAULTS, Run, file_digest, prepare
from dataset_pipeline.datasets import (add_incremental, discard_incremental_redo, import_config, import_sources,
                                       list_datasets, resume_incremental, upscale_source)
from dataset_pipeline.tagging import DEFAULT_FILTERS, MODELS, restore_captions, tag_run
from webui.server import make_server


class DatasetTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.addCleanup(patch.stopall)
        patch('dataset_pipeline.datasets.ROOT', self.root).start()
        self.folder = self.root / 'input'
        (self.folder / 'first').mkdir(parents=True)
        Image.new('RGB', (1400, 1600), 'red').save(self.folder / 'first' / 'a.png')
        table = self.root / 'selected_tags.csv'
        table.write_text('name,category\nblue_hair,0\n', encoding='utf-8')
        self.config = {**DEFAULTS, 'input_dir': str(self.folder), 'crop_mode': 'prepared',
                       'run_dir': str(self.root / 'runs' / 'initial'),
                       'output_dir': str(self.root / 'output'), 'min_area': 1, 'tags_csv': str(table)}
        self.run, errors = prepare(self.config)
        self.assertEqual(errors, [])

    def server(self):
        server = make_server(self.run.directory, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f'http://127.0.0.1:{server.server_port}'
        self.token = requests.get(self.url + '/api/session', timeout=5).json()['token']

    def post(self, route, data):
        return requests.post(self.url + route, headers={'X-Review-Token': self.token}, json=data, timeout=5)

    def test_upscale_flattens_transparency_on_white_only_for_working_image(self):
        folder = self.root / 'transparent'
        folder.mkdir()
        path = folder / 'a.png'
        image = Image.new('RGBA', (16, 16), (10, 20, 30, 0))
        image.putpixel((1, 0), (255, 0, 0, 128))
        image.putpixel((2, 0), (10, 20, 30, 255))
        image.save(path)
        original = path.read_bytes()
        config = import_config({'directory': str(folder), 'identity': 'hero', 'cropMode': 'manual'}, {})
        run, errors = import_sources(config)
        self.assertFalse(errors)
        source = next(iter(run.data['sources'].values()))
        with patch.object(run.client, 'check'), patch.object(
                run.client, 'upscale', side_effect=lambda im, scale: im.resize((32, 32), Image.Resampling.NEAREST)):
            upscale_source(run, source, 2)
        with Image.open(run.directory / source['working']) as result:
            self.assertEqual(result.mode, 'RGB')
            self.assertEqual([result.getpixel((x, 0)) for x in (0, 2, 4)],
                             [(255, 255, 255), (255, 127, 127), (10, 20, 30)])
        upscale_source(run, source, 1)
        self.assertEqual((run.directory / source['working']).read_bytes(), original)
        self.assertEqual(path.read_bytes(), original)

    def test_training_scan_counts_only_direct_images_and_reads_repeat_prefix(self):
        self.server()
        for name in ('2_character_a', '0_skip', '3', '4_empty'):
            (self.folder / name).mkdir()
        (self.folder / '2_character_a' / 'nested').mkdir()
        for name in ('root.png', '0_skip/a.bmp', '2_character_a/a.JPG', '2_character_a/a.txt',
                     '2_character_a/b.webp', '2_character_a/nested/c.png', '3/d.jpeg'):
            (self.folder / name).touch()
        result = self.post('/api/tools/training-scan', {'input_dir': str(self.folder)})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json(), {'root_count': 1, 'directories': [
            {'name': '0_skip', 'repeat': None, 'count': 1},
            {'name': '2_character_a', 'repeat': 2, 'count': 2},
            {'name': '3', 'repeat': 3, 'count': 1},
            {'name': '4_empty', 'repeat': 4, 'count': 0},
            {'name': 'first', 'repeat': None, 'count': 1},
        ]})

    def finished(self):
        for _ in range(100):
            state = requests.get(self.url + '/api/job', timeout=5).json()
            if state['status'] != 'running':
                self.assertEqual(state['status'], 'complete', state)
                return state
            time.sleep(.02)
        self.fail('Dataset job did not finish')

    def incremental_fixture(self):
        folder = self.root / 'base'
        folder.mkdir()
        Image.new('RGB', (100, 120), 'blue').save(folder / 'a.png')
        (folder / 'a.txt').write_text('blue hair, ribbon, rating:g')
        config = import_config({'directory': str(folder), 'identity': 'hero', 'cropMode': 'prepared'},
                               {'min_area': 1, 'tags_csv': self.config['tags_csv']})
        self.run, errors = import_sources(config)
        self.assertFalse(errors)
        extra = folder / 'extra'
        (extra / 'sub').mkdir(parents=True)
        (extra / 'same.png').write_bytes((folder / 'a.png').read_bytes())
        Image.new('RGB', (100, 120), 'green').save(extra / 'sub' / 'a.png')
        (extra / 'sub' / 'a.txt').write_text('ignore this')
        return extra

    def test_tag_selected_crops_preserves_unselected_caption_and_uses_new_box(self):
        self.incremental_fixture()
        source, = self.run.data['sources'].values()
        sid = source['id']
        full, = source['candidates']
        caption = self.run.tag_file(full['tag'])
        original = caption.read_bytes()
        crop = self.run.change_crop(sid, box=[0, 0, 80, 90], status='accepted')
        first = {'source': sid, 'candidate': crop['id']}
        options = {'mode': 'wd', 'filters': DEFAULT_FILTERS}
        self.server()

        def start(selections, **kwargs):
            return self.post('/api/edit', {'action': 'start_tag', 'tagging': options,
                                           'selections': selections, **kwargs}).status_code

        def current_crop():
            state = requests.get(self.url + '/api/state?compact=1', timeout=5).json()
            return next(c for c in state['sources'][sid]['candidates'] if c['id'] == crop['id'])

        def preview(kind, version):
            params = {**first, 'kind': kind, 'v': version}
            return requests.get(self.url + '/image', params=params, timeout=5)

        with patch('dataset_pipeline.forge.ForgeClient.request', return_value={'models': [MODELS['wd']]}), \
                patch('dataset_pipeline.forge.ForgeClient.interrogate', return_value={'tag': {'green_hair': .9}}):
            for invalid in (None, [], [first, {'source': sid, 'candidate': 'missing'}]):
                self.assertEqual(start(invalid, replaceConfirmed=True), 400)
            self.assertEqual(start([first], tagging=None), 400)
            self.assertEqual(start([first]), 202)
            self.assertEqual(self.finished()['done'], 1)
            self.assertEqual(start([first]), 400)
            before = current_crop()
            edit = {'action': 'crop', 'source': sid, 'status': 'accepted'}
            self.assertTrue(self.post('/api/edit', {**edit, **first, 'box': [0, 0, 50, 60]}).ok)
            changed = current_crop()
            self.assertEqual(preview('thumbnail', before['thumbnailVersion']).status_code, 400)
            for kind, version, size in [('tag_thumbnail', before['tag']['imageVersion'], (80, 90)),
                                        ('thumbnail', changed['thumbnailVersion'], (50, 60)),
                                        ('crop', changed['thumbnailVersion'], (50, 60))]:
                response = preview(kind, version)
                response.raise_for_status()
                with Image.open(io.BytesIO(response.content)) as image:
                    self.assertEqual(image.size, size)
            new = self.post('/api/edit', {**edit, 'box': [50, 60, 100, 120]}).json()['result']
            second = {'source': sid, 'candidate': new['id']}
            self.assertEqual(start([first, second]), 400)
            self.assertEqual(start([first, second, first], replaceConfirmed=True), 202)
            job = self.finished()
            self.assertEqual((job['done'], job['total']), (2, 2))
        saved = Run.load(self.run.directory)
        self.assertEqual(saved.locate(sid, 'full')[1], full)
        self.assertEqual(caption.read_bytes(), original)
        for selection in (first, second):
            source, candidate = saved.locate(sid, selection['candidate'])
            self.assertTrue(saved.current_tag(source, candidate))
            self.assertEqual(saved.tag_file(candidate['tag']).read_text().strip(), 'green hair')
            with Image.open(saved.directory / candidate['tag']['image']) as image:
                self.assertEqual(image.size, (50, 60))

    def test_incremental_scope_survives_switch_and_first_export_merges_only_after_success(self):
        extra = self.incremental_fixture()
        self.server()
        directory = str(self.run.directory)
        original = next(iter(self.run.data['sources'].values()))
        request = {'directory': str(extra), 'runDir': directory, 'recursive': False}
        self.assertEqual(self.post('/api/datasets/incremental', request).status_code, 400)
        request['recursive'] = True
        result = self.post('/api/datasets/incremental', request).json()['incremental']
        self.assertEqual((result['count'], result['skipped']), (1, 1))
        self.assertEqual(self.post('/api/datasets/incremental', request).status_code, 400)
        scope = {'runDir': directory, 'incrementalId': result['id']}
        state = requests.get(self.url + '/api/state', timeout=5).json()
        source, = state['sources'].values()
        self.assertNotIn('tag', source['candidates'][0])
        self.assertEqual(state['incremental']['references'][0]['tags'], ['blue hair', 'ribbon'])
        crop = {'action': 'crop', 'source': source['id'], 'box': [0, 0, 80, 90], 'status': 'accepted'}
        self.assertEqual(self.post('/api/edit', {**scope, **crop, 'source': original['id']}).status_code, 400)
        self.assertEqual(self.post('/api/edit', {**scope, **crop}).status_code, 200)
        self.assertEqual(self.post('/api/datasets/open', {'runDir': directory}).status_code, 202)
        self.finished()
        self.assertEqual(self.post('/api/edit', {**scope, 'action': 'start_tag'}).status_code, 400)
        # 原目录同步不把待处理副本重复导入。
        self.assertEqual(list(Run.load(directory).data['sources']), [original['id']])
        extra.rename(self.root / 'moved-extra')
        self.post('/api/edit', {'action': 'sync_sources'})
        self.finished()
        self.assertEqual(self.post('/api/datasets/incremental/open',
                                   {'runDir': directory, 'id': result['id']}).status_code, 200)
        tagging = {'mode': 'wd', 'filters': DEFAULT_FILTERS}
        with patch('dataset_pipeline.forge.ForgeClient.request', return_value={'models': [MODELS['wd']]}), \
                patch('dataset_pipeline.forge.ForgeClient.interrogate', return_value={'tag': {'green_hair': .9}}):
            self.assertEqual(self.post('/api/edit', {**scope, 'action': 'start_tag', 'tagging': tagging}).status_code, 202)
            self.assertEqual(self.finished()['done'], 2)
        self.assertEqual(Run.load(directory).data['sources'][original['id']], original)
        keys = [original['id'] + '/full', source['id'] + '/full', source['id'] + '/manual_1']
        settings = {'parent': '', 'tiers': [{'id': 'h', 'repeat': 3, 'name': 'high'}],
                    'assignments': dict.fromkeys(keys, 'h')}
        self.assertEqual(self.post('/api/edit', {**scope, 'action': 'export', 'exportSettings': settings}).status_code, 202)
        self.assertEqual(self.finished()['count'], 3)
        self.assertEqual(self.post('/api/edit', {**scope, **crop}).status_code, 400)
        base, errors = import_sources(self.run.config)
        self.assertFalse(errors)
        self.assertEqual(restore_captions(base)['changed'], 1)
        self.assertEqual(base.locate(source['id'], 'full')[1]['tag']['tags'], ['green hair'])
        self.assertEqual(len(base.data['incremental_files']), 4)
        self.assertEqual(len(base.data['exports']), 6)

    def test_incremental_append_and_redo_protect_other_files_and_external_changes(self):
        extra = self.incremental_fixture()
        base = self.run
        tier = {'id': 'h', 'repeat': 3, 'name': 'high'}
        settings = {'parent': str(self.root / 'custom'), 'tiers': [tier],
                    'assignments': {next(iter(base.data['sources'])) + '/full': 'h'}}
        base.export(settings)
        output = Path(base.data['export_dir'])
        original = output / '3_high' / 'a.txt'
        original.write_text('external base edit')
        batch = add_incremental(base, str(extra), True)
        run = Run.load(base.directory, incremental_id=batch['id'])
        sid, = run.data['sources']
        run.client.request = lambda *_: {'models': [MODELS['wd']]}
        run.client.interrogate = lambda *a, **k: {'tag': {'green_hair': .9}, 'rating': {'general': .95}}
        self.assertFalse(tag_run(run, {'mode': 'wd', 'filters': DEFAULT_FILTERS}, lambda *_: None))
        settings['assignments'] = {sid + '/full': 'h'}
        run.export(settings)
        added = output / '3_high' / 'a_2.txt'
        self.assertEqual(added.read_text().strip(), 'hero (arknights), green hair')
        with self.assertRaises(ValueError):
            add_incremental(run, str(extra), True)
        redo = resume_incremental(run, batch['id'])
        run.edit_tags([[sid, 'full']], {'mode': 'add', 'tags': ['test']})
        main = Run.load(base.directory)
        self.assertNotIn('test', main.locate(sid, 'full')[1]['tag']['tags'])
        discard_incremental_redo(main, redo['id'])
        run = Run.load(base.directory)
        resume_incremental(run, batch['id'])
        run.edit_tags([[sid, 'full']], {'mode': 'add', 'tags': ['ribbon']})
        before = added.read_bytes()
        added.write_text('external edit')
        with self.assertRaises(ValueError):
            run.export(settings)
        self.assertEqual(added.read_text(), 'external edit')
        added.write_bytes(before)
        settings['tiers'].append({'id': 'm', 'repeat': 2, 'name': 'medium'})
        settings['assignments'][sid + '/full'] = 'm'
        run.export(settings)
        self.assertFalse(added.exists())
        self.assertIn('ribbon', (output / '2_medium' / 'a.txt').read_text())
        self.assertEqual(original.read_text(), 'external base edit')
        Image.new('RGB', (110, 130), 'red').save(extra / 'new.png')
        next_batch = add_incremental(run, str(extra), True)
        self.assertEqual(next_batch['count'], 1)
        self.assertIn(sid, run.data['sources'])
        self.assertNotIn('last_incremental', run.data)

    def test_manual_thumbnail_uses_accepted_crop_without_tagging_or_switching(self):
        source = next(iter(self.run.data['sources'].values()))
        crop = self.run.change_crop(source['id'], None, [0, 0, 400, 800], 'accepted')
        self.run.change_crop(source['id'], None, [300, 0, 1000, 800])
        self.server()
        endpoint = self.url + '/api/datasets/thumbnail-options'
        params = {'runDir': str(self.run.directory)}
        options = requests.get(endpoint, params=params, timeout=5).json()['options']
        self.assertEqual(len(options), 1)
        choice = options[0]['id']
        settings = {**params, 'copyright': self.run.config['copyright'], 'thumbnailChoice': choice}
        self.assertEqual(self.post('/api/datasets/copyright', settings).status_code, 200)

        def listing():
            return requests.get(self.url + '/api/datasets', timeout=5).json()['datasets'][0]

        selected = listing()
        self.assertEqual(selected['thumbnailChoice'], choice)
        preview = requests.get(self.url + options[0]['url'], timeout=5)
        shown = requests.get(self.url + '/api/datasets/thumbnail', params={'id': selected['thumbnail']}, timeout=5)
        self.assertEqual(preview.content, shown.content)
        with Image.open(io.BytesIO(shown.content)) as image:
            self.assertEqual(image.size, (64, 128))
        self.assertEqual(self.post('/api/datasets/copyright', {**settings, 'thumbnailChoice': ''}).status_code, 200)
        self.assertIsNone(listing()['thumbnail'])
        self.assertEqual(self.post('/api/datasets/copyright', settings).status_code, 200)
        Run.load(self.run.directory).delete_crop(source['id'], crop['id'])
        self.assertIsNone(listing()['thumbnail'])
        self.assertEqual(self.post('/api/datasets/copyright', settings).status_code, 400)
        self.assertEqual(requests.get(endpoint, params={'runDir': str(self.folder)}, timeout=5).status_code, 400)

    def test_relocating_source_preserves_records_and_sync_uses_new_directory(self):
        source = next(iter(self.run.data['sources'].values()))
        self.run.change_crop(source['id'], None, [0, 0, 800, 900], 'accepted')
        before = copy.deepcopy(Run.load(self.run.directory).data)
        moved = self.root / 'moved'
        self.folder.rename(moved)
        self.server()
        settings = {'runDir': str(self.run.directory), 'copyright': self.run.config['copyright'],
                    'input_dir': str(moved)}
        response = self.post('/api/datasets/copyright', settings)
        self.assertEqual(response.status_code, 200, response.text)
        saved = Run.load(self.run.directory)
        self.assertEqual(saved.config['input_dir'], str(moved))
        self.assertEqual(saved.config['output_dir'], before['config']['output_dir'])
        for key, original in before['sources'].items():
            expected = {**original, 'source_path': str(moved / original['relative'])}
            self.assertEqual(saved.data['sources'][key], expected)
        self.assertEqual(self.post('/api/edit', {'action': 'sync_sources'}).status_code, 202)
        self.finished()
        synced = Run.load(self.run.directory)
        self.assertEqual(synced.data['sources'][source['id']]['candidates'], source['candidates'])
        self.assertTrue(Path(synced.data['sources'][source['id']]['source_path']).is_file())

    def test_invalid_source_change_leaves_manifest_untouched(self):
        self.server()
        manifest = self.run.directory / 'manifest.json'
        before = manifest.read_bytes()
        empty = self.root / 'empty'
        empty.mkdir()
        for folder in ('', str(self.root / 'missing'), str(empty), str(self.run.directory)):
            response = self.post('/api/datasets/copyright', {
                'runDir': str(self.run.directory), 'copyright': 'changed', 'input_dir': folder,
            })
            self.assertEqual(response.status_code, 400, response.text)
            self.assertEqual(manifest.read_bytes(), before)
        self.folder.rename(self.root / 'moved')
        response = self.post('/api/datasets/copyright', {
            'runDir': str(self.run.directory), 'copyright': 'changed', 'input_dir': str(self.folder),
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(Run.load(self.run.directory).config['copyright'], 'changed')

    def test_sync_adds_roles_preserves_manual_crops_and_handles_deleted_sources(self):
        source = next(iter(self.run.data['sources'].values()))
        self.run.change_crop(source['id'], None, [0, 0, 800, 900], 'accepted')
        old = copy.deepcopy(source['candidates'])
        (self.folder / 'second').mkdir()
        added = self.folder / 'second' / 'b.png'
        Image.new('RGB', (300, 400)).save(added)
        self.server()
        self.assertEqual(requests.post(self.url + '/api/edit', json={'action': 'sync_sources'}, timeout=5).status_code, 403)
        self.assertEqual(self.post('/api/edit', {'action': 'sync_sources'}).status_code, 202)
        self.finished()
        state = requests.get(self.url + '/api/state', timeout=5).json()
        self.assertEqual({s['group'] for s in state['sources'].values() if s['active']}, {'first', 'second'})
        for candidate in state['sources'][source['id']]['candidates']:
            candidate.pop('tag_current')
            candidate.pop('thumbnailVersion')
        self.assertEqual(state['sources'][source['id']]['candidates'], old)
        self.assertEqual(Run.load(self.run.directory).data['sources'][source['id']]['candidates'], old)
        added.unlink()
        self.assertEqual(self.post('/api/edit', {'action': 'sync_sources'}).status_code, 202)
        self.finished()
        self.assertEqual(len([s for s in Run.load(self.run.directory).data['sources'].values() if s['active']]), 1)

    def test_import_prepared_captions_and_switch_back_without_models(self):
        folder = self.root / 'finished'
        folder.mkdir()
        image = folder / '示例 image.01.JpEg'
        Image.new('RGB', (1500, 1700), 'blue').save(image)
        caption = image.with_suffix('.TXT')
        caption.write_text('custom_trigger, blue_hair\n', encoding='utf-8')
        self.server()
        values = {'directory': str(folder), 'identity': 'character', 'cropMode': 'prepared', 'importCaptions': True}
        with patch('dataset_pipeline.core.ForgeClient.check', side_effect=AssertionError('Unexpected model call')), \
                patch('dataset_pipeline.vision.analyze', side_effect=AssertionError('Unexpected detector')):
            response = self.post('/api/datasets/import', values)
            self.assertEqual(response.status_code, 202, response.text)
            imported = Path(response.json()['runDir'])
            self.finished()
            run = Run.load(imported)
            source = next(iter(run.data['sources'].values()))
            self.assertEqual(source['scale'], 1)
            self.assertEqual(len(source['candidates']), 1)
            full = source['candidates'][0]
            self.assertTrue(run.current_tag(source, full))
            self.assertEqual(full['tag']['tags'], ['custom trigger', 'blue hair'])
            self.assertEqual(Path(source['original']).name, image.name)
            self.assertEqual(run.tag_file(full['tag']).name, caption.name)
            self.assertEqual(file_digest(imported / source['original']), file_digest(image))
            self.assertEqual(run.tag_file(full['tag']).read_bytes(), caption.read_bytes())
            with Image.open(imported / full['tag']['image']) as actual:
                self.assertEqual(actual.size, (1500, 1700))
            run.edit_tags([[source['id'], 'full']], {'mode': 'add', 'tags': ['manual edit']})
            run.export()
            output = Path(run.config['output_dir'])
            self.assertEqual({p.name for p in output.iterdir()}, {image.name, caption.name})
            self.assertEqual(file_digest(output / image.name), file_digest(image))
            self.assertIn('manual edit', (output / caption.name).read_text(encoding='utf-8'))
            self.assertEqual(self.post('/api/datasets/open', {'runDir': str(self.run.directory)}).status_code, 202)
            self.finished()
            self.assertEqual(self.post('/api/datasets/import', values).status_code, 202)
            self.finished()
            reloaded = Run.load(imported)
            self.assertIn('manual edit', next(iter(reloaded.data['sources'].values()))['candidates'][0]['tag']['tags'])
        listing = list_datasets(self.run.directory)
        self.assertEqual(len(listing['datasets']), 2)

    def test_changing_danbooru_date_preserves_working_tags_and_other_datasets(self):
        self.run.config.pop('danbooru_date')
        self.run.save()
        folder = self.root / 'captions'
        folder.mkdir()
        Image.new('RGB', (100, 120)).save(folder / 'sample.png')
        (folder / 'sample.txt').write_text('custom_trigger, china_dress', encoding='utf-8')
        run, errors = import_sources(import_config({'directory': str(folder), 'identity': 'character'}, self.config))
        self.assertEqual(errors, [])
        self.server()
        listing = requests.get(self.url + '/api/datasets', timeout=5).json()
        first, latest = listing['danbooru_dates'][0], listing['danbooru_dates'][-1]
        settings = {'runDir': str(run.directory), 'copyright': 'work', 'danbooru_date': latest}
        source = next(iter(run.data['sources'].values()))
        caption = run.tag_file(source['candidates'][0]['tag'])
        caption.write_bytes(b'custom_trigger, sole_female\r\n')
        manifest = run.directory / 'manifest.json'
        before = json.loads(manifest.read_text(encoding='utf-8'))
        response = self.post('/api/datasets/copyright', settings)
        self.assertEqual(response.status_code, 200, response.text)
        after = json.loads(manifest.read_text(encoding='utf-8'))
        self.assertEqual(after['config']['danbooru_date'], latest)
        self.assertEqual(after['sources'], before['sources'])
        self.assertEqual(caption.read_bytes(), b'custom_trigger, sole_female\r\n')
        current = requests.get(self.url + '/api/state', timeout=5).json()
        self.assertEqual(current['config']['danbooru_date'], first)
        invalid = {**settings, 'copyright': 'other', 'danbooru_date': 'unavailable'}
        self.assertEqual(self.post('/api/datasets/copyright', invalid).status_code, 400)
        self.assertEqual(json.loads(manifest.read_text(encoding='utf-8')), after)

    def test_nested_filenames_and_edited_tags_survive_reimport_and_export(self):
        folder = self.root / 'nested-finished'
        for group, color in [('first', 'red'), ('second', 'blue')]:
            nested = folder / group / 'nested'
            nested.mkdir(parents=True)
            Image.new('RGB', (100, 120), color).save(nested / 'Same Name.JPG')
            (nested / 'Same Name.TXT').write_text('blue_hair', encoding='utf-8')
        for fields in ({}, {'identity': ''}, {'identity': '   '}):
            with self.assertRaises(ValueError):
                import_config({'directory': str(folder), **fields}, self.config)
        config = import_config({'directory': str(folder), 'identity': ' character '}, self.config)
        run, errors = import_sources(config)
        self.assertEqual(errors, [])
        self.assertEqual({s['group'] for s in run.data['sources'].values()}, {'character'})
        first = next(s for s in run.data['sources'].values() if s['relative'].startswith('first/'))
        run.edit_tags([[first['id'], 'full']], {'mode': 'add', 'tags': ['manual edit']})
        run, errors = import_sources(config)
        self.assertEqual(errors, [])
        self.assertEqual(run.export(), 2)
        output = Path(config['output_dir'])
        self.assertEqual({p.name for p in output.iterdir()},
                         {'Same Name.JPG', 'Same Name.TXT', 'Same Name_2.JPG', 'Same Name_2.TXT'})
        for group, name in [('first', 'Same Name'), ('second', 'Same Name_2')]:
            self.assertEqual(file_digest(output / f'{name}.JPG'), file_digest(folder / group / 'nested/Same Name.JPG'))
            self.assertEqual('manual edit' in (output / f'{name}.TXT').read_text(encoding='utf-8'), group == 'first')

    def test_export_preview_keeps_pairs_unique_after_replacement_and_utf8_shortening(self):
        folder = self.root / 'paired'
        folder.mkdir()
        for prefix, color in (('图[1]', 'red'), ('图{1}', 'blue')):
            image = folder / (prefix + '夜' * 80 + '.JPEG')
            Image.new('RGB', (100, 120), color).save(image)
            image.with_suffix('.TXT').write_text(color, encoding='utf-8')
        config = import_config({'directory': str(folder), 'identity': 'hero'}, self.config)
        run, errors = import_sources(config)
        self.assertFalse(errors)
        settings = {'parent': '', 'tiers': [{'id': 'h', 'name': '高清', 'repeat': 3}],
                    'assignments': {sid + '/full': 'h' for sid in run.data['sources']}}
        preview = run.preview_export(settings)
        self.assertEqual(run.export(settings), 2)
        output = Path(preview['output'])
        for index, pair in enumerate(preview['files']):
            source = folder / pair['originalName']
            image, caption = output / pair['image'], output / pair['caption']
            self.assertTrue(pair['image'].startswith('3_高清/图_1_夜'))
            self.assertLessEqual(len(pair['image'].encode('utf-8')), 248)
            self.assertEqual(image.stem.endswith('_2'), index == 1)
            self.assertEqual(caption, image.with_suffix('.TXT'))
            self.assertEqual(file_digest(image), file_digest(source))
            self.assertIn(source.with_suffix('.TXT').read_text(), caption.read_text(encoding='utf-8'))

    def test_image_only_import_keeps_original_format_after_manual_tagging(self):
        folder = self.root / 'pictures-only'
        folder.mkdir()
        image = folder / 'Original Image.JPEG'
        Image.new('RGB', (200, 300), 'green').save(image)
        config = import_config({'directory': str(folder), 'identity': 'character'}, self.config)
        run, errors = import_sources(config)
        self.assertEqual(errors, [])
        with patch('dataset_pipeline.core.ForgeClient.check'), \
                patch('dataset_pipeline.core.ForgeClient.request',
                      return_value={'caption': {'tag': {'blue_hair': .9}}}) as request:
            self.assertEqual(run.tag_all(), [])
        self.assertEqual(base64.b64decode(request.call_args.kwargs['json']['image']), image.read_bytes())
        source = next(iter(run.data['sources'].values()))
        self.assertEqual(Path(source['candidates'][0]['tag']['image']).name, image.name)
        self.assertEqual(run.export(), 1)
        output = Path(config['output_dir'])
        self.assertEqual({p.name for p in output.iterdir()}, {image.name, 'Original Image.txt'})
        self.assertEqual(file_digest(output / image.name), file_digest(image))

    def test_restarting_launcher_opens_empty_ui_without_loading_default_dataset(self):
        (self.folder / 'new-role').mkdir()
        Image.new('RGB', (50, 60)).save(self.folder / 'new-role' / 'new.png')
        with patch.object(launcher, 'listening', return_value=False), \
                patch.object(launcher, 'ensure_forge') as forge, patch.object(launcher, 'serve') as serve:
            launcher.launch(self.root, 8765, 10, False, settings_path=self.root / 'webui.json')
        forge.assert_not_called()
        self.assertIsNone(serve.call_args.args[0])

    def test_import_type_and_recursive_scope_survive_reopening(self):
        Image.new('RGB', (50, 60)).save(self.folder / 'root.png')
        (self.folder / 'root.txt').write_text('root tag', encoding='utf-8')
        (self.folder / 'first' / 'a.txt').write_text('blue_hair', encoding='utf-8')
        self.server()
        directories = {}
        for mode, options, expected in (
            ('prepared', {}, {'root.png', 'first/a.png'}),
            ('prepared', {'recursive': False}, {'root.png'}),
            ('manual', {}, {'root.png'}),
            ('manual', {'recursive': True}, {'root.png', 'first/a.png'}),
        ):
            with self.subTest(mode=mode, options=options):
                response = self.post('/api/datasets/import', {
                    'directory': str(self.folder), 'identity': 'character', 'cropMode': mode, **options,
                })
                self.assertEqual(response.status_code, 202, response.text)
                directories[mode] = response.json()['runDir']
                self.finished()
                self.assertEqual(self.post('/api/datasets/open', {'runDir': directories[mode]}).status_code, 202)
                self.finished()
                run = Run.load(directories[mode])
                sources = [s for s in run.data['sources'].values() if s['active']]
                self.assertEqual({s['relative'] for s in sources}, expected)
                self.assertTrue(all(bool(s['candidates'][0].get('tag')) == (mode == 'prepared') for s in sources))
        self.assertNotEqual(directories['prepared'], directories['manual'])
        values = {'directory': str(self.folder), 'identity': 'character', 'cropMode': 'manual'}
        empty = self.root / 'empty'
        empty.mkdir()
        with self.assertRaises(ValueError):
            import_config({**values, 'directory': str(empty)}, self.config)
        with self.assertRaises(ValueError):
            import_config({**values, 'directory': str(self.root)}, self.config)

    def test_switching_is_blocked_during_sync_and_repeat_refresh_joins_job(self):
        self.server()
        entered, release = threading.Event(), threading.Event()
        def slow_import(config):
            entered.set()
            release.wait(5)
            return import_sources(config)
        with patch('webui.server.import_sources', side_effect=slow_import):
            try:
                self.assertEqual(self.post('/api/edit', {'action': 'sync_sources'}).status_code, 202)
                self.assertTrue(entered.wait(5))
                self.assertEqual(self.post('/api/edit', {'action': 'sync_sources'}).status_code, 202)
                self.assertEqual(self.post('/api/datasets/open', {'runDir': str(self.run.directory)}).status_code, 400)
                self.assertEqual(self.post('/api/edit', {'action': 'drop_tags', 'tags': []}).status_code, 400)
            finally:
                release.set()
            self.finished()


if __name__ == '__main__':
    unittest.main()
