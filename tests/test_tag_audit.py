"""标签检查的合成图片、模拟视觉接口与真实审核 HTTP 路由回归。"""
import base64
import io
import json
import sys
import tempfile
import threading
import time
import unittest
from contextlib import nullcontext
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import requests
from PIL import Image

from dataset_pipeline.action_audit import ACTION_TAGS, action_suggestions, validate_actions
from dataset_pipeline.audit_evidence import detector
from dataset_pipeline.audit_geometry import framing_evidence
from dataset_pipeline.composition_audit import assess_composition
from dataset_pipeline.core import DEFAULTS, Run, asset
from dataset_pipeline.costume_audit import prepare_costume_reference
from dataset_pipeline.datasets import add_incremental, import_sources
from dataset_pipeline.incremental_audit import incremental_references
from dataset_pipeline.feature_audit import edit_feature
from webui.server import make_server
from webui.settings import load_settings
from dataset_pipeline.tag_audit import (ExternalBatch, audit_run, audit_view, edit_audit, image_part,
                                        image_version, suggestions, validate_observation)


VISIBLE = dict.fromkeys(('head', 'shoulders', 'torso', 'hips', 'left_knee', 'right_knee', 'left_foot', 'right_foot'),
                        'visible')
OBSERVATION = {'people': 2, 'girls': 2, 'boys': 0, 'count_certain': True,
               'body_parts': {**VISIBLE, 'head': 'out_of_frame', 'shoulders': 'out_of_frame', 'torso': 'partial'},
               'framing': 'lower body', 'framing_certain': True,
               'thigh_visible': 'yes', 'torso_surface': 'front', 'shoulder_view': 'front_pair',
               'face_visible': 'no', 'head_out_of_frame': 'no', 'close_up': 'no',
               'vertical': 'level', 'pitch_basis': 'eye_level', 'from_side': 'no', 'from_behind': 'no', 'angle_reason': '正面平视',
               'count_reason': '两个人物', 'framing_reason': '只有下半身'}
FEATURE = {'action': 'save_feature', 'name': '白色衬衫', 'description': '白色衣身与清楚可见的衬衫领口',
           'tag': 'white_shirt'}
PRESENT = {'state': 'present', 'reason': '白色衣身和领口可见'}


class TagAuditTests(unittest.TestCase):
    def setUp(self):
        geometry = patch('dataset_pipeline.tag_audit.framing_evidence', return_value=('neutral', ''))
        self.geometry = geometry.start()
        self.addCleanup(geometry.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        folder = self.root / 'input' / 'character'
        folder.mkdir(parents=True)
        Image.new('RGB', (100, 100), 'white').save(folder / 'a.png')
        self.caption = folder / 'a.txt'
        self.caption.write_text('1girl, solo, full body, virtual youtuber, blue hair\n', encoding='utf-8')
        table = self.root / 'tags.csv'
        table.write_text('name,category\nblue_hair,0\n', encoding='utf-8')
        config = {**DEFAULTS, 'input_dir': str(folder.parent), 'run_dir': str(self.root / 'run'),
                  'output_dir': str(self.root / 'output'), 'crop_mode': 'prepared', 'import_captions': True,
                  'min_area': 1, 'tags_csv': str(table)}
        self.run, errors = import_sources(config)
        self.assertEqual(errors, [])
        self.source = next(iter(self.run.data['sources'].values()))
        self.candidate = self.source['candidates'][0]
        self.options = {'visual': True, 'endpoint': 'http://127.0.0.1:1234/v1', 'model': 'test', 'forbidden': ['virtual youtuber']}

    def check(self):
        with patch('dataset_pipeline.tag_audit.observe', return_value=OBSERVATION):
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])
        return self.run.data['tag_audit']['findings']

    def test_incremental_references_limit_suggestions_and_keep_working_captions_separate(self):
        second = self.caption.with_name('second.png')
        Image.new('RGB', (100, 100), 'green').save(second)
        second.with_suffix('.txt').write_text('ribbon, rating:g')
        base, _ = import_sources(self.run.config)
        extra = self.root / 'extra'
        extra.mkdir()
        Image.new('RGB', (100, 100), 'red').save(extra / 'target.png')
        batch = add_incremental(base, str(extra), False)
        run = Run.load(base.directory, incremental_id=batch['id'])
        with patch.object(run.client, 'check'), patch.object(run.client, 'tag', return_value={'red_hair': .9}):
            self.assertFalse(run.tag_all())
        refs = incremental_references(run)
        self.assertEqual(len(refs), 2)
        options = {**self.options, 'incrementalReferences': [
            {key: ref[key] for key in ('source', 'candidate', 'version')} for ref in refs]}

        def compare(_options, content, validate, **_kwargs):
            self.assertEqual(sum(part['type'] == 'image_url' for part in content), 3)
            return validate({'add': [{'tag': 'ribbon', 'reference': 2, 'reason': '头上有丝带'},
                                     {'tag': 'blue hair', 'reference': 2, 'reason': '引用了错误参考图'},
                                     {'tag': 'rating:g', 'reference': 2, 'reason': '无效分级'}],
                             'remove': [{'tag': 'red hair', 'reason': '可见发色和红色冲突'}]})

        with patch('dataset_pipeline.tag_audit.observe', return_value=OBSERVATION), \
                patch('dataset_pipeline.tag_audit.request_observation', side_effect=compare):
            self.assertFalse(audit_run(run, options, lambda *_: None))
        findings = [f for f in audit_view(run)['findings'] if f['category'] == 'reference']
        self.assertEqual({(f['action'], f['tag']) for f in findings}, {('add', 'ribbon'), ('remove', 'red hair')})
        target, = run.data['sources'].values()
        caption = run.tag_file(target['candidates'][0]['tag'])
        self.assertEqual(caption.read_text().strip(), 'red hair')
        apply = {'action': 'apply_audit', 'ids': [f['id'] for f in findings]}
        edit_audit(run, apply)
        self.assertEqual(caption.read_text().strip(), 'ribbon')
        edit_audit(run, {'action': 'undo_audit', 'batch': run.data['tag_audit']['batches'][-1]['id']})
        self.assertEqual(caption.read_text().strip(), 'red hair')
        reference = base.tag_file(base.locate(refs[1]['source'], 'full')[1]['tag'])
        self.assertEqual(reference.read_text().strip(), 'ribbon, rating:g')
        reference.write_text('red bow')
        with self.assertRaises(ValueError):
            edit_audit(Run.load(base.directory, incremental_id=batch['id']), apply)

    def test_sam_worker_ignores_parent_pythonhome(self):
        # 只启动真实子进程，输入为空时无需安装 SAM 3 或加载权重。
        with patch.dict('os.environ', {'PYTHONHOME': str(self.root)}), \
                patch('dataset_pipeline.sam_worker.worker_python', return_value=Path(sys.executable)), \
                detector() as process:
            process.communicate(timeout=10)
        self.assertEqual(process.returncode, 0)

    def test_sam_empty_boxes_survive_tag_edits_and_failed_targets_are_retried(self):
        options = {**self.options, 'sam3Enabled': True, 'manageLmStudio': False}
        tag = self.candidate['tag']
        before = self.caption.read_bytes()
        requests_seen = []

        def detect(process, path, targets):
            requests_seen.append(targets)
            if len(requests_seen) == 2:
                return {'boxes': {}, 'error': 'detector unavailable'}
            return {'boxes': {t: [] for t in targets}}

        with patch('dataset_pipeline.audit_evidence.worker_python', return_value=Path(sys.executable)), \
                patch('dataset_pipeline.audit_evidence.detector', side_effect=lambda: nullcontext()), \
                patch('dataset_pipeline.audit_evidence.detect_targets', side_effect=detect), \
                patch('dataset_pipeline.audit_evidence.geometry_details', return_value=(('neutral', ''), None, None)), \
                patch('dataset_pipeline.tag_audit.request_observation', return_value=OBSERVATION):
            self.assertFalse(audit_run(self.run, options, lambda *_: None))
            tag['tags'].append('boots')
            self.assertTrue(audit_run(self.run, options, lambda *_: None))
            self.assertFalse(audit_run(self.run, options, lambda *_: None))
            self.assertFalse(audit_run(self.run, options, lambda *_: None))
        self.assertEqual(requests_seen[1:], [['boot'], ['boot']])
        self.assertEqual(self.caption.read_bytes(), before)

    def test_cropped_feet_and_hidden_arms_do_not_justify_action_removals(self):
        actions = {tag: {'state': 'no', 'reason': '未见该动作'} for tag in ACTION_TAGS}
        actions['standing'] = {'state': 'yes', 'reason': '躯干直立'}
        for tag in ('crossed arms', 'hand on own hip', 'hands on own hips'):
            actions[tag] = {'state': 'unobservable', 'reason': '双手被衣服遮住'}
        observed = validate_actions({'people': 1, 'count_certain': True, 'actions': actions,
                                     'body_parts': {**VISIBLE, 'left_foot': 'uncertain', 'right_foot': 'out_of_frame'}})
        self.assertEqual(action_suggestions(['sitting', 'holding'], observed), [])

    def test_undo_refuses_later_manual_edit(self):
        finding = self.check()[0]
        edit_audit(self.run, {'action': 'apply_audit', 'ids': [finding['id']]})
        batch = self.run.data['tag_audit']['batches'][-1]
        self.candidate['tag']['tags'].append('manual tag')
        with self.assertRaises(ValueError):
            edit_audit(self.run, {'action': 'undo_audit', 'batch': batch['id']})
        self.assertIn('manual tag', self.candidate['tag']['tags'])

    def test_individual_decisions_do_not_invalidate_other_count_findings(self):
        count_findings = [f for f in self.check() if f['category'] == 'count']
        for finding in count_findings:
            finding.pop('action')
            edit_audit(self.run, {'action': 'apply_audit', 'ids': [finding['id']]})
        self.assertNotIn('solo', self.candidate['tag']['tags'])
        self.assertNotIn('1girl', self.candidate['tag']['tags'])
        for batch in reversed(self.run.data['tag_audit']['batches']):
            edit_audit(self.run, {'action': 'undo_audit', 'batch': batch['id']})
        self.assertTrue(all(f['status'] == 'pending' for f in audit_view(self.run)['findings']))

    def test_related_caption_edit_invalidates_only_related_results(self):
        findings = self.check()
        self.candidate['tag']['tags'].append('2girls')
        view = audit_view(self.run)
        self.assertTrue(all(f['status'] == 'stale' for f in view['findings'] if f['category'] == 'count'))
        self.assertTrue(all(f['status'] == 'pending' for f in view['findings'] if f['category'] != 'count'))
        with self.assertRaises(ValueError):
            edit_audit(self.run, {'action': 'apply_audit', 'ids': [f['id'] for f in findings]})
        self.assertEqual(self.run.data['tag_audit']['batches'], [])

    def test_visual_failure_keeps_rule_results_and_reports_failure(self):
        with patch('dataset_pipeline.tag_audit.observe', side_effect=ValueError('invalid JSON')):
            errors = audit_run(self.run, self.options, lambda *_: None)
        self.assertEqual(len(errors), 1)
        self.assertEqual(self.run.data['tag_audit']['samples'][0]['status'], 'failed')
        self.assertEqual([f['tag'] for f in self.run.data['tag_audit']['findings']], ['virtual youtuber'])

    def test_anomaly_rerun_reconciles_only_confirmed_pending_suggestions(self):
        first = self.check()
        solo, = [finding for finding in first if finding['tag'] == 'solo']
        framing = [finding for finding in first if finding['category'] == 'framing']
        self.assertEqual({(f['action'], f['tag']) for f in framing}, {('add', 'lower body'), ('remove', 'full body')})
        rule, = [finding for finding in first if finding['category'] == 'rule']
        caption = self.run.tag_file(self.candidate['tag'])
        original = caption.read_bytes()
        edit_audit(self.run, {'action': 'apply_audit', 'ids': [rule['id']]})
        applied = caption.read_bytes()

        with patch('dataset_pipeline.tag_audit.observe', side_effect=OSError('vision unavailable')):
            self.assertTrue(audit_run(self.run, self.options, lambda *_: None))
        self.assertIn(solo['id'], {finding['id'] for finding in audit_view(self.run)['findings']})

        still_two = {**OBSERVATION, 'count_reason': '两名人物都清楚可见'}
        with patch('dataset_pipeline.tag_audit.observe', return_value=still_two):
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])
        checked = audit_view(self.run)
        renewed, = [finding for finding in checked['findings'] if finding['id'] == solo['id']]
        self.assertEqual(renewed['reason'], still_two['count_reason'])
        self.assertEqual(renewed['executionId'], checked['samples'][0]['executionId'])

        single_person = {**OBSERVATION, 'people': 1, 'girls': 1, 'framing_certain': False}
        with patch('dataset_pipeline.tag_audit.observe', return_value=single_person):
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])

        saved = Run.load(self.run.directory)
        audit = audit_view(saved)
        self.assertEqual(audit['samples'][0]['observation']['people'], 1)
        self.assertEqual({finding['id']: finding['status'] for finding in audit['findings']},
                         {**{f['id']: 'pending' for f in framing}, rule['id']: 'applied'})
        with self.assertRaises(ValueError):
            edit_audit(saved, {'action': 'apply_audit', 'ids': [solo['id']]})
        self.assertEqual(caption.read_bytes(), applied)
        edit_audit(saved, {'action': 'undo_audit', 'batch': audit['batches'][-1]['id']})
        self.assertEqual(caption.read_bytes(), original)

    def test_concurrent_checks_preserve_captions_and_keep_other_results_after_failure(self):
        folder = self.caption.parent
        for index in range(3):
            Image.new('RGB', (100, 100), 'white').save(folder / f'extra{index}.png')
            (folder / f'extra{index}.txt').write_bytes(self.caption.read_bytes())
        self.run, errors = import_sources(self.run.config)
        self.assertEqual(errors, [])
        captions = {self.run.tag_file(c['tag']): self.run.tag_file(c['tag']).read_bytes()
                    for s in self.run.data['sources'].values() for c in s['candidates']}
        lock = threading.Lock()
        barrier = threading.Barrier(2)
        active = peak = calls = 0

        def observe_concurrently(path, options, **transport):
            nonlocal active, peak, calls
            with lock:
                active += 1
                peak = max(peak, active)
                calls += 1
                number = calls
            try:
                barrier.wait(timeout=5)
                if number == 1:
                    raise ValueError('simulated visual failure')
                return OBSERVATION
            finally:
                with lock:
                    active -= 1

        progress = []
        with patch('dataset_pipeline.tag_audit.observe', side_effect=observe_concurrently):
            errors = audit_run(self.run, {**self.options, 'concurrency': 2},
                               lambda done, total: progress.append((done, total)))
        audit = Run.load(self.run.directory).data['tag_audit']
        self.assertEqual(peak, 2)
        self.assertEqual(len(errors), 1)
        self.assertEqual(progress[-1], (4, 4))
        self.assertEqual({s['source'] for s in audit['samples']}, set(self.run.data['sources']))
        self.assertEqual(sum(s['status'] == 'failed' for s in audit['samples']), 1)
        self.assertEqual(sum(f['category'] == 'rule' for f in audit['findings']), 4)
        self.assertEqual(sum(f['category'] == 'framing' and f['action'] == 'remove' for f in audit['findings']), 3)
        self.assertEqual({path: path.read_bytes() for path in captions}, captions)

    def test_uncertain_observation_never_deletes_and_unknown_gender_is_not_guessed(self):
        observation = {**OBSERVATION, 'count_certain': False, 'framing_certain': False}
        self.assertEqual(suggestions(['solo', '1girl', 'full body'], assess_composition(observation)), [])
        observation = {**OBSERVATION, 'girls': None, 'boys': None, 'framing_certain': False}
        self.assertEqual([f[1] for f in suggestions(['solo', '1girl'], assess_composition(observation))], ['solo'])
        single = assess_composition({**observation, 'people': 1, 'girls': 0, 'boys': 1, 'count_reason': '只见一人'})
        self.assertEqual(suggestions(['solo', '1girl'], single), [])
        self.assertEqual([f[1] for f in suggestions(['2girls', 'multiple boys'], single)], ['2girls', 'multiple boys'])

    def test_old_gender_only_removal_cannot_be_applied_or_revived_by_failed_retry(self):
        finding, = [f for f in self.check() if f['tag'] == '1girl']
        sample = self.run.data['tag_audit']['samples'][0]
        sample['observation'].update(people=1, girls=0, boys=1, count_reason='只见一人')
        caption = self.run.tag_file(self.candidate['tag'])
        original = caption.read_bytes()
        with self.assertRaises(ValueError):
            edit_audit(self.run, {'action': 'apply_audit', 'ids': [finding['id']]})
        with patch('dataset_pipeline.tag_audit.observe', side_effect=OSError('vision unavailable')):
            self.assertTrue(audit_run(self.run, self.options, lambda *_: None))
        saved = audit_view(Run.load(self.run.directory))
        self.assertEqual(next(f['status'] for f in saved['findings'] if f['id'] == finding['id']), 'stale')
        self.assertEqual(caption.read_bytes(), original)

    def test_full_body_distinguishes_cropping_from_occlusion_and_uses_local_evidence(self):
        options = {**self.options, 'forbidden': []}

        def check(framing, **parts):
            response = validate_observation({**OBSERVATION, 'people': 1, 'girls': 1, 'framing': framing,
                                             'body_parts': {**VISIBLE, **parts}})
            with patch('dataset_pipeline.tag_audit.observe', return_value=response):
                self.assertEqual(audit_run(self.run, options, lambda *_: None), [])
            audit = audit_view(Run.load(self.run.directory))
            return audit['samples'][0]['status'], sorted(f['tag'] for f in audit['findings'])

        self.assertEqual(check(None, left_foot='occluded'), ('uncertain', []))
        self.assertEqual(check(None, left_foot='partial'), ('uncertain', []))
        self.assertEqual(check('foot out of frame', left_foot='partial', right_knee='occluded'), ('uncertain', []))
        self.assertEqual(check('foot out of frame', left_foot='tip_cut', right_knee='occluded'), ('complete', []))
        self.assertEqual(check('feet out of frame', left_foot='out_of_frame', right_foot='out_of_frame'),
                         ('complete', ['feet out of frame', 'full body']))
        self.geometry.return_value = ('feet_inside', '双脚关键点都在画内')
        self.assertEqual(check('full body'), ('complete', []))
        self.assertEqual(check('feet out of frame', left_foot='out_of_frame', right_foot='out_of_frame'), ('uncertain', []))
        self.assertEqual(check('full body'), ('complete', []))
        self.geometry.return_value = ('review', '人物贴边，未确认双踝。')
        self.assertEqual(check('full body'), ('uncertain', []))
        self.geometry.return_value = ('conflict', '裁框截掉脚踝。')
        self.assertEqual(check('full body'), ('uncertain', ['full body']))
        self.assertIn('full body', self.candidate['tag']['tags'])

    def test_shot_boundaries_and_coexisting_head_crop(self):
        def decisions(frame, parts, **fields):
            result = validate_observation({**OBSERVATION, 'framing': frame, 'face_visible': 'yes',
                                           'body_parts': {**VISIBLE, **parts}, **fields})
            return assess_composition(result)['composition']

        feet_out = {'left_foot': 'out_of_frame', 'right_foot': 'out_of_frame'}
        knee_cut = {**feet_out, 'left_knee': 'partial', 'right_knee': 'partial'}
        above_knee = {**feet_out, 'left_knee': 'out_of_frame', 'right_knee': 'out_of_frame'}
        with self.assertRaises(ValueError):
            decisions('unlisted', above_knee)
        for parts in (above_knee, knee_cut):
            self.assertTrue(decisions('cowboy shot', parts)['cowboy shot'])
            self.assertFalse(decisions('cowboy shot', parts, face_visible='no')['cowboy shot'])
            self.assertNotIn('cowboy shot', decisions('cowboy shot', parts, face_visible='uncertain'))
        self.assertNotIn('cowboy shot', decisions('cowboy shot', feet_out))
        self.assertTrue(decisions('foot out of frame', {'left_foot': 'out_of_frame'})['foot out of frame'])
        self.assertNotIn('feet out of frame', decisions('feet out of frame', {**feet_out, 'left_foot': 'occluded'}))
        upper = decisions('upper body', {**above_knee, 'head': 'partial', 'hips': 'partial'},
                          thigh_visible='no', face_visible='no', head_out_of_frame='yes')
        self.assertEqual({tag for tag, present in upper.items() if present}, {'upper body', 'head out of frame'})
        self.assertFalse(decisions('lower body', OBSERVATION['body_parts'])['head out of frame'])
        portrait = decisions('portrait', {**above_knee, 'torso': 'partial', 'hips': 'out_of_frame'}, close_up='yes')
        self.assertEqual({tag for tag, present in portrait.items() if present}, {'portrait', 'close-up'})
        self.assertFalse(decisions('wide shot', {})['full body'])

    def test_waist_crop_and_turned_head_require_independent_evidence(self):
        response = {**OBSERVATION, 'framing': 'cowboy shot', 'face_visible': 'yes', 'from_side': 'uncertain',
                    'from_behind': 'yes', 'shoulder_view': 'rear_pair',
                    'torso_surface': 'back', 'thigh_visible': 'no',
                    'body_parts': {**VISIBLE, 'left_knee': 'out_of_frame', 'right_knee': 'out_of_frame',
                                   'left_foot': 'out_of_frame', 'right_foot': 'out_of_frame'}}
        observed = assess_composition(validate_observation(response))
        self.assertEqual(suggestions(['upper body', 'from behind'], observed), [])
        self.assertEqual({tag for _, tag, _ in suggestions([], observed)}, {'upper body', 'from behind'})
        # 即使模型坚持说看到了大腿，肩髋位置或双膝与构图矛盾时也不能建议互换标签。
        for pose in ('waist_edge', 'legs_uncertain', 'knees_inside', 'knees_only'):
            uncertain = assess_composition({**response, 'thigh_visible': 'yes'}, (pose, '构图与关键点冲突'))
            self.assertNotIn('upper body', uncertain['composition'])
            self.assertNotIn('cowboy shot', uncertain['composition'])
        profile = assess_composition({**response, 'torso_surface': 'flank', 'shoulder_view': 'profile',
                                      'from_side': 'yes', 'from_behind': 'no'})
        self.assertEqual(suggestions(['upper body', 'from behind'], profile), [])
        rear = assess_composition(validate_observation({**response, 'from_side': 'no', 'waist_view': 'back',
                                                        'body_parts': {**response['body_parts'], 'hips': 'partial'}}))
        self.assertEqual(suggestions(['upper body', 'from side'], rear), [])
        profile['waist_view'] = 'flank'
        self.assertEqual({tag for _, tag, _ in suggestions(['upper body', 'from behind'], profile)},
                         {'from behind', 'from side'})

    def test_knees_inside_protect_seated_foot_crop_without_forcing_a_new_shot(self):
        points = [[0, 0, 0]] * 14
        points[9], points[12] = [27, 76, .68], [39, 82, .51]
        source = {'working_size': [100, 100], 'detection': {'persons': [
            {'score': .799989, 'box': [9, 2, 98, 100], 'points': points}], 'heads': []}}
        geometry = framing_evidence(None, source, {'box': None})
        response = {**OBSERVATION, 'framing': 'cowboy shot', 'face_visible': 'yes',
                    'body_parts': {**VISIBLE, 'left_knee': 'partial', 'right_knee': 'partial',
                                   'left_foot': 'out_of_frame', 'right_foot': 'out_of_frame'}}
        self.assertEqual(suggestions(['feet out of frame'], assess_composition(response, geometry)), [])

    def test_oblique_shoulders_and_portrait_with_visible_torso_do_not_swap_tags(self):
        response = {**OBSERVATION, 'framing': 'portrait', 'face_visible': 'yes', 'close_up': 'yes',
                    'vertical': 'from above', 'pitch_basis': 'uncertain',
                    'torso_surface': 'back', 'shoulder_view': 'profile', 'from_behind': 'yes',
                    'body_parts': {**VISIBLE, 'hips': 'out_of_frame', 'left_knee': 'out_of_frame',
                                   'right_knee': 'out_of_frame', 'left_foot': 'out_of_frame', 'right_foot': 'out_of_frame'}}
        self.assertEqual(suggestions(['from side', 'upper body'], assess_composition(response)), [])
        turned = {**response, 'torso_surface': 'flank', 'shoulder_view': 'rear_oblique',
                  'from_side': 'yes', 'from_behind': 'no'}
        self.assertEqual(suggestions(['from behind', 'upper body'], assess_composition(turned)), [])

    def test_recheck_retires_old_unsubstantiated_shot_swap_but_preserves_failed_review(self):
        self.run.edit_tags([[self.source['id'], self.candidate['id']]], {'mode': 'set', 'tags': ['upper body']})
        response = {**OBSERVATION, 'people': 1, 'girls': 1, 'framing': 'cowboy shot', 'face_visible': 'yes',
                    'body_parts': {**VISIBLE, 'left_knee': 'out_of_frame', 'right_knee': 'out_of_frame',
                                   'left_foot': 'out_of_frame', 'right_foot': 'out_of_frame'}}
        with patch('dataset_pipeline.tag_audit.observe', return_value=response):
            audit_run(self.run, self.options, lambda *_: None)
        audit = self.run.data['tag_audit']
        audit['executions'][audit['anomalyRunId']]['protocolVersion'] = 'count_framing_angle_v4'
        with patch('dataset_pipeline.tag_audit.observe', side_effect=ValueError('timeout')):
            audit_run(self.run, self.options, lambda *_: None)
        self.assertEqual({f['tag'] for f in audit_view(self.run)['findings']}, {'upper body', 'cowboy shot'})
        self.geometry.return_value = ('waist_edge', '下沿在髋部')
        with patch('dataset_pipeline.tag_audit.observe', return_value=response):
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])
        self.assertFalse(audit_view(self.run)['findings'])
        self.assertEqual(audit['samples'][0]['status'], 'uncertain')

    def test_composition_both_directions_individual_apply_and_undo(self):
        self.run.edit_tags([[self.source['id'], self.candidate['id']]],
                           {'mode': 'set', 'tags': ['upper body', 'from below', 'blue hair']})
        caption = self.run.tag_file(self.candidate['tag'])
        original = caption.read_bytes()
        response = validate_observation({
            **OBSERVATION, 'framing': 'cowboy shot', 'face_visible': 'yes', 'vertical': 'from above', 'from_side': 'yes',
            'torso_surface': 'flank', 'shoulder_view': 'profile', 'pitch_basis': 'top_planes',
            'framing_reason': '露脸，画面下沿截在大腿处', 'angle_reason': '从侧上方看向主体',
            'body_parts': {**VISIBLE, 'left_knee': 'out_of_frame', 'right_knee': 'out_of_frame',
                           'left_foot': 'out_of_frame', 'right_foot': 'out_of_frame'},
        })
        with patch('dataset_pipeline.tag_audit.observe', return_value=response):
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])
        self.assertEqual(caption.read_bytes(), original)
        findings = audit_view(self.run)['findings']
        self.assertEqual({(f['action'], f['tag']) for f in findings}, {
            ('remove', 'upper body'), ('remove', 'from below'), ('add', 'from above'), ('add', 'from side'),
            ('add', 'cowboy shot')})
        for action in ('remove', 'add'):
            ids = [f['id'] for f in findings if f['action'] == action]
            edit_audit(self.run, {'action': 'apply_audit', 'ids': ids})
        self.assertEqual(caption.read_text('utf-8').strip(), 'blue hair, cowboy shot, from above, from side')
        for batch in reversed(self.run.data['tag_audit']['batches']):
            edit_audit(self.run, {'action': 'undo_audit', 'batch': batch['id']})
        self.assertEqual(caption.read_bytes(), original)
        self.assertTrue(all(f['status'] == 'pending' for f in audit_view(self.run)['findings']))

    def test_independent_angle_rerun_and_forbidden_supplements(self):
        def scan(vertical, surface, side='no', forbidden=()):
            shoulders = 'rear_oblique' if side == 'yes' else 'rear_pair' if surface == 'back' else 'front_pair'
            pitch = {'from above': 'top_planes', 'from below': 'undersides', 'level': 'eye_level'}
            response = validate_observation({**OBSERVATION, 'vertical': vertical, 'torso_surface': surface,
                                             'shoulder_view': shoulders, 'pitch_basis': pitch.get(vertical, 'uncertain'),
                                             'from_side': side, 'from_behind': 'yes' if surface == 'back' else 'no',
                                             'framing': 'full body', 'body_parts': VISIBLE})
            with patch('dataset_pipeline.tag_audit.observe', return_value=response):
                options = {**self.options, 'forbidden': list(forbidden)}
                self.assertEqual(audit_run(self.run, options, lambda *_: None), [])
            audit = audit_view(self.run)
            return audit['samples'][0]['status'], {f['tag'] for f in audit['findings'] if f['action'] == 'add'}

        self.assertEqual(scan('from below', 'back'), ('complete', {'from below', 'from behind'}))
        self.assertEqual(scan('uncertain', 'front'), ('uncertain', {'from below'}))
        self.assertEqual(scan('from above', 'back', 'yes', ['from side']), ('complete', {'from above', 'from behind'}))
        self.assertEqual(scan('level', 'front'), ('complete', set()))
        with self.assertRaises(ValueError):
            validate_observation({**OBSERVATION, 'from_side': None})

    def test_missing_full_body_respects_crop_evidence_and_manual_edits(self):
        pair = [[self.source['id'], self.candidate['id']]]
        self.run.edit_tags(pair, {'mode': 'set', 'tags': ['blue hair']})
        self.source['detection'] = {'persons': [{'score': 1}]}
        response = {**OBSERVATION, 'framing': 'full body', 'body_parts': VISIBLE}
        with patch('dataset_pipeline.tag_audit.observe', return_value=response):
            self.geometry.return_value = ('conflict', '裁框外有脚踝')
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])
            self.assertFalse(audit_view(self.run)['findings'])
            self.geometry.return_value = ('neutral', '')
            self.assertEqual(audit_run(self.run, self.options, lambda *_: None), [])
        finding, = audit_view(self.run)['findings']
        self.assertEqual((finding['tag'], finding['action']), ('full body', 'add'))
        self.run.edit_tags(pair, {'mode': 'add', 'tags': ['full body']})
        self.assertEqual(audit_view(self.run)['findings'][0]['status'], 'stale')
        with self.assertRaises(ValueError):
            edit_audit(self.run, {'action': 'apply_audit', 'ids': [finding['id']]})

    def test_write_failure_restores_caption_and_batch_record(self):
        finding = self.check()[0]
        path = self.run.tag_file(self.candidate['tag'])
        before = path.read_bytes()
        write = self.run.write_tag_file

        def fail_after_write(tag):
            write(tag)
            raise OSError('simulated disk failure')

        with patch.object(self.run, 'write_tag_file', side_effect=fail_after_write):
            with self.assertRaises(OSError):
                edit_audit(self.run, {'action': 'apply_audit', 'ids': [finding['id']]})
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(Run.load(self.run.directory).data['tag_audit']['batches'], [])

    def test_manifest_failure_restores_audit_decisions_and_related_findings(self):
        finding = next(f for f in self.check() if f['category'] == 'count')
        path = self.run.tag_file(self.candidate['tag'])

        def check_rollback(request):
            caption = path.read_bytes()
            before = Run.load(self.run.directory).data
            with patch.object(self.run, 'save', side_effect=OSError('simulated manifest failure')):
                with self.assertRaises(OSError):
                    edit_audit(self.run, request)
            self.assertEqual(path.read_bytes(), caption)
            self.assertEqual(self.run.data['sources'], before['sources'])
            self.assertEqual(self.run.data['tag_audit'], before['tag_audit'])

        check_rollback({'action': 'ignore_audit', 'ids': [finding['id']]})
        apply = {'action': 'apply_audit', 'ids': [finding['id']]}
        check_rollback(apply)
        edit_audit(self.run, apply)
        batch = self.run.data['tag_audit']['batches'][-1]
        check_rollback({'action': 'undo_audit', 'batch': batch['id']})

    def test_http_check_apply_ignore_undo_and_progress(self):
        server = make_server(self.run.directory, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = f'http://127.0.0.1:{server.server_port}'
        session = requests.Session()
        session.trust_env = False
        self.addCleanup(session.close)
        token = session.get(url + '/api/session', timeout=5).json()['token']
        session.headers['X-Review-Token'] = token
        caption = self.run.tag_file(self.candidate['tag'])
        original = self.caption.read_bytes()
        response = session.post(url + '/api/edit', json={'action': 'start_audit',
                                'audit': {**self.options, 'concurrency': 0}}, timeout=5)
        self.assertEqual(response.status_code, 400, response.text)
        with patch('dataset_pipeline.tag_audit.observe', return_value=OBSERVATION):
            response = session.post(url + '/api/edit', json={'action': 'start_audit',
                                    'audit': {**self.options, 'concurrency': 2}}, timeout=5)
            self.assertEqual(response.status_code, 202, response.text)
            for _ in range(100):
                job = session.get(url + '/api/job', timeout=5).json()
                if job['status'] != 'running':
                    break
                time.sleep(.02)
            self.assertEqual(job['status'], 'complete', job)
        self.assertEqual(caption.read_bytes(), original)
        state = session.get(url + '/api/state?compact=1', timeout=5).json()
        audit = state['tag_audit']
        self.assertEqual(audit['options']['concurrency'], 2)
        self.assertEqual({f['tag'] for f in audit['findings']},
                         {'1girl', 'solo', 'full body', 'lower body', 'virtual youtuber'})
        ids = [f['id'] for f in audit['findings']]

        def decide(action, **data):
            payload = {'action': action, 'auditVersion': state['auditVersion'], **data}
            response = session.post(url + '/api/edit', json=payload, timeout=5)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()['result']

        applied = decide('apply_audit', ids=ids)['auditPatch']
        self.assertEqual(applied['statuses'], dict.fromkeys(ids, 'applied'))
        self.assertEqual(applied['tags'][0]['tags'], ['blue hair', 'lower body'])
        self.assertEqual(caption.read_text(encoding='utf-8'), 'blue hair, lower body\n')
        undone = decide('undo_audit', batch=applied['batch']['id'])['auditPatch']
        self.assertTrue(undone['batch']['undone'])
        self.assertEqual(undone['statuses'], dict.fromkeys(ids, 'pending'))
        self.assertEqual(caption.read_bytes(), original)
        rule = next(f['id'] for f in audit['findings'] if f['category'] == 'rule')
        others = [i for i in ids if i != rule]
        ignored = decide('ignore_audit', ids=others)['auditPatch']
        self.assertEqual(ignored['statuses'], dict.fromkeys(others, 'ignored'))
        # 其他标签从 TXT 被外部修改时，禁用词仍可忽略，但要通知前端重新获取最新标签。
        caption.write_bytes(original.rstrip() + b', ribbon\n')
        self.assertNotIn('auditPatch', decide('ignore_audit', ids=[rule]))
        fresh = session.get(url + '/api/state', timeout=5).json()
        self.assertIn('ribbon', fresh['sources'][self.source['id']]['candidates'][0]['tag']['tags'])
        self.assertEqual(next(f['status'] for f in fresh['tag_audit']['findings'] if f['id'] == rule), 'ignored')
        self.assertEqual(self.caption.read_bytes(), original)

    def serve(self, server):
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f'http://127.0.0.1:{server.server_port}'

    def test_shared_models_apply_without_forge_and_keep_rules_in_dataset(self):
        path = self.root / 'webui.json'
        path.write_text('{"llm_proxy_enabled": true}', encoding='utf-8')
        config = load_settings(path)
        self.assertIsNone(config['model_settings'])
        url = self.serve(make_server(self.run.directory, 0, config=config, settings_path=path))
        local = {'endpoint': 'http://127.0.0.1:23333/v1', 'model': 'shared-local', 'concurrency': 3}
        external = {'endpoint': 'https://example.invalid/v1', 'model': 'shared-external'}
        models = {'local': local, 'external': external}
        selection = {'source': self.source['id'], 'candidate': self.candidate['id']}
        describe = {'action': 'describe_costume', 'runDir': str(self.run.directory),
                    'costumeReference': selection, 'audit': self.options}
        with requests.Session() as session:
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']
            invalid = session.post(url + '/api/settings', json={'model_settings': {**models, 'local': external}}, timeout=5)
            self.assertEqual(invalid.status_code, 400)
            payload = {'local': {**local, 'forbidden': ['dataset only']},
                       'external': {**external, 'apiKey': 'secret'}}
            saved = session.post(url + '/api/settings', json={'model_settings': payload}, timeout=5)
            self.assertTrue(saved.ok, saved.text)
            self.assertEqual(load_settings(path)['model_settings'], models)
            self.assertNotIn('secret', path.read_text(encoding='utf-8'))
            self.assertNotIn('model_settings', session.get(url + '/api/session', timeout=5).json()['startupConfig'])
            audit = session.get(url + '/api/state', timeout=5).json()['tag_audit']
            self.assertEqual(audit['options'], {**local, 'visual': True, 'forbidden': []})
            self.assertEqual(audit['costumeDescriptionModel'], external)
            with patch('webui.server.describe_costume', return_value='白衬衫') as call:
                response = session.post(url + '/api/edit', json=describe, timeout=5)
                self.assertTrue(response.ok, response.text)
                self.assertEqual(call.call_args.args[1]['model'], local['model'])
                consent = {**external, 'sfwConfirmed': True}
                remote = {**describe, 'externalConsent': consent}
                response = session.post(url + '/api/edit', json=remote, timeout=5)
                self.assertTrue(response.ok, response.text)
                self.assertEqual(call.call_args.args[1], external)
                self.assertEqual(call.call_args.kwargs['proxy'], config['llm_proxy_url'])
                rules = {'ratings': ['rating:g'], 'include': ['blue hair'], 'exclude': []}
                changed = session.post(url + '/api/edit', json={'action': 'save_external_filter',
                    'runDir': str(self.run.directory), 'externalFilter': rules}, timeout=5)
                self.assertTrue(changed.ok, changed.text)
                self.assertTrue(session.post(url + '/api/edit', json=remote, timeout=5).ok)
                rules['exclude'] = ['solo']
                changed = session.post(url + '/api/edit', json={'action': 'save_external_filter',
                    'runDir': str(self.run.directory), 'externalFilter': rules}, timeout=5)
                self.assertTrue(changed.ok, changed.text)
                self.assertEqual(session.post(url + '/api/edit', json=remote, timeout=5).status_code, 400)
                self.assertEqual(call.call_count, 3)
            saved = session.post(url + '/api/settings', json={'model_settings': {**models, 'external': None}}, timeout=5)
            self.assertTrue(saved.ok, saved.text)
            audit = session.get(url + '/api/state', timeout=5).json()['tag_audit']
            self.assertIsNone(audit['costumeDescriptionModel'])
            self.assertEqual(audit['externalFilter'], rules)
            stored = Run.load(self.run.directory).data['tag_audit']
            self.assertEqual(stored['externalFilter'], rules)
            self.assertNotIn('costumeDescriptionModel', stored)

    def test_http_clear_anomaly_results_preserves_captions_and_other_statuses(self):
        findings = self.check()
        applied, = [finding for finding in findings if finding['category'] == 'rule']
        edit_audit(self.run, {'action': 'apply_audit', 'ids': [applied['id']]})
        self.run.edit_tags([[self.source['id'], self.candidate['id']]], {'mode': 'add', 'tags': ['2girls']})
        audit = self.run.data['tag_audit']
        audit['samples'][0]['status'] = 'uncertain'
        audit['samples'].append({'source': 'removed_source', 'candidate': 'full', 'name': 'removed.png',
                                 'status': 'failed', 'error': 'service timeout'})
        self.run.save()
        work_caption = self.run.tag_file(self.candidate['tag'])
        original_captions = (self.caption.read_bytes(), work_caption.read_bytes())
        url = self.serve(make_server(self.run.directory, 0))

        with requests.Session() as session:
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']

            def clear(status, category='all', run_dir=self.run.directory):
                return session.post(url + '/api/edit', json={
                    'action': 'clear_audit_results', 'runDir': str(run_dir), 'status': status, 'category': category,
                }, timeout=5)

            def cleared(status, category='all'):
                response = clear(status, category)
                self.assertEqual(response.status_code, 200, response.text)
                return response.json()['result']['changed']

            self.assertEqual(clear('uncertain', run_dir=self.root / 'other').status_code, 400)
            self.assertEqual(clear('applied').status_code, 400)
            self.assertEqual(cleared('uncertain'), 1)
            self.assertEqual(cleared('pending', 'framing'), 1)
            self.assertEqual(cleared('stale', 'framing'), 0)
            self.assertEqual(cleared('pending', 'composition'), 1)
            view = session.get(url + '/api/state', timeout=5).json()['tag_audit']
            self.assertEqual({(finding['category'], finding['status']) for finding in view['findings']},
                             {('count', 'stale'), ('rule', 'applied')})
            self.assertEqual([sample['status'] for sample in view['samples']], ['failed'])
            self.assertEqual(cleared('stale', 'count'), 2)
            self.assertEqual(cleared('failed'), 1)

        saved = Run.load(self.run.directory).data['tag_audit']
        self.assertEqual(saved['samples'], [])
        self.assertEqual(saved['findings'], [applied])
        self.assertEqual(saved['batches'], audit['batches'])
        self.assertEqual((self.caption.read_bytes(), work_caption.read_bytes()), original_captions)

    def test_stop_mixed_feature_checks_finishes_only_inflight_requests(self):
        folder = self.caption.parent
        for stem in ('b', 'c', 'd', 'e'):
            Image.new('RGB', (100, 100), 'blue').save(folder / f'{stem}.png')
            (folder / f'{stem}.txt').write_bytes(self.caption.read_bytes())
        selection = self.add_reference_sample()
        first = edit_feature(self.run, {**FEATURE, 'reference': selection})['id']
        second = edit_feature(self.run, {**FEATURE, 'tag': 'red_bow', 'reference': selection})['id']
        versions = {(s['id'], c['id']): image_version(self.run, s, c)
                    for s in self.run.data['sources'].values() if Path(s['relative']).stem in ('b', 'c', 'd')
                    for c in s['candidates']}
        routing = ExternalBatch({'model': 'external', 'endpoint': 'https://example.invalid'}, versions, None, None)
        url = self.serve(make_server(self.run.directory, 0))
        started, release = threading.Event(), threading.Event()
        calls = []

        def observe(path, options, feature, **transport):
            calls.append(options['model'])
            if len(calls) == 3:
                started.set()
            if not release.wait(5):
                raise TimeoutError()
            return PRESENT

        with requests.Session() as session, patch('webui.server.prepare_external_batch', return_value=routing), \
                patch('dataset_pipeline.tag_audit.observe_feature', side_effect=observe):
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']
            response = session.post(url + '/api/edit', json={
                'action': 'start_audit', 'featureIds': [first, second], 'runDir': str(self.run.directory),
                'externalBatch': True, 'audit': {**self.options, 'concurrency': 1, 'externalConcurrency': 2},
            }, timeout=5)
            self.assertEqual(response.status_code, 202, response.text)
            try:
                self.assertTrue(started.wait(5))
                job = session.get(url + '/api/job', timeout=5).json()
                response = session.post(url + '/api/edit', json={'action': 'stop_audit', 'jobId': job['id']}, timeout=5)
                self.assertTrue(response.ok, response.text)
                job = session.get(url + '/api/job', timeout=5).json()
                self.assertTrue(job['stopping'])
                self.assertEqual(job['status'], 'running')
            finally:
                release.set()
            for _ in range(100):
                job = session.get(url + '/api/job', timeout=5).json()
                if job['status'] != 'running':
                    break
                time.sleep(.02)
            self.assertEqual((job['status'], job['done'], job['total'], job['failedCount']), ('stopped', 3, 12, 0))
            self.assertCountEqual(calls, ['test', 'external', 'external'])
            runs = Run.load(self.run.directory).data['tag_audit']['featureRuns']
            self.assertEqual(len(runs[first]['samples']), 3)
            self.assertNotIn(second, runs)

    def test_http_retry_replaces_only_targeted_observations(self):
        folder = self.caption.parent
        for stem, color in (('b', 'blue'), ('c', 'red'), ('d', 'green'), ('e', 'yellow')):
            Image.new('RGB', (100, 100), color).save(folder / f'{stem}.png')
            (folder / f'{stem}.txt').write_bytes(self.caption.read_bytes())
        self.run, errors = import_sources(self.run.config)
        self.assertEqual(errors, [])
        captions = {self.run.tag_file(c['tag']): self.run.tag_file(c['tag']).read_bytes()
                    for s in self.run.data['sources'].values() for c in s['candidates']}
        url = self.serve(make_server(self.run.directory, 0))
        failures = {(0, 0, 255): 'invalid JSON', (255, 0, 0): 'invalid JSON'}
        uncertain = {(0, 128, 0), (255, 255, 0)}
        checked = []

        def observe_sample(path, _options, **transport):
            with Image.open(path) as image:
                color = image.getpixel((0, 0))
            checked.append(color)
            if color in failures:
                raise ValueError(failures[color])
            if color in uncertain:
                return {**OBSERVATION, 'count_certain': False}
            return OBSERVATION

        with requests.Session() as session, patch('dataset_pipeline.tag_audit.observe', side_effect=observe_sample):
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']

            def submit(action, **fields):
                return session.post(url + '/api/edit', json={
                    'action': action,
                    'audit': self.options,
                    **fields,
                }, timeout=5)

            def wait_for_results(action, total, failed, **fields):
                response = submit(action, **fields)
                self.assertEqual(response.status_code, 202, response.text)
                for _ in range(100):
                    job = session.get(url + '/api/job', timeout=5).json()
                    if job['status'] != 'running':
                        break
                    time.sleep(.02)
                self.assertEqual(job['status'], 'complete', job)
                self.assertEqual(job['errors'], [])
                self.assertEqual((job['done'], job['total'], job['failedCount']), (total, total, failed))
                return session.get(url + '/api/state', timeout=5).json()['tag_audit']

            first = wait_for_results('start_audit', 5, 2)
            completed, = [s for s in first['samples'] if s['status'] == 'complete']
            uncertain_rows = {Path(s['name']).stem: s for s in first['samples'] if s['status'] == 'uncertain'}
            self.assertEqual(uncertain_rows.keys(), {'d', 'e'})
            rule_ids = {f['id'] for f in first['findings'] if f['category'] == 'rule'}
            self.assertEqual(len(rule_ids), 5)
            self.assertEqual({s['error'] for s in first['samples'] if s['status'] == 'failed'}, {'invalid JSON'})

            checked.clear()
            failures = {(255, 0, 0): 'service timeout'}
            second = wait_for_results('retry_audit_failed', 2, 1)
            self.assertCountEqual(checked, [(0, 0, 255), (255, 0, 0)])
            self.assertIn(completed, second['samples'])
            self.assertEqual(len(second['samples']), 5)
            remaining, = [s for s in second['samples'] if s['status'] == 'failed']
            self.assertEqual((Path(remaining['name']).stem, remaining['error']), ('c', 'service timeout'))
            self.assertTrue(all(f in second['findings'] for f in first['findings']))

            checked.clear()
            failures[(0, 128, 0)] = 'service timeout'
            retry_target = {key: uncertain_rows['d'][key] for key in ('source', 'candidate')}
            targeted = wait_for_results('retry_audit_samples', 1, 1, retryStatus='uncertain', retrySample=retry_target)
            self.assertEqual(checked, [(0, 128, 0)])
            changed_row, = [s for s in targeted['samples'] if s['source'] == retry_target['source']]
            self.assertEqual((changed_row['status'], changed_row['error']), ('failed', 'service timeout'))
            self.assertIn(uncertain_rows['e'], targeted['samples'])
            self.assertIn(remaining, targeted['samples'])
            self.assertEqual(submit('retry_audit_samples', retryStatus='uncertain', retrySample=retry_target).status_code, 400)

            checked.clear()
            uncertain.clear()
            resolved = wait_for_results('retry_audit_samples', 1, 0, retryStatus='uncertain')
            self.assertEqual(checked, [(255, 255, 0)])
            self.assertFalse(any(s['status'] == 'uncertain' for s in resolved['samples']))

            checked.clear()
            failures.clear()
            final = wait_for_results('retry_audit_failed', 2, 0)
            self.assertCountEqual(checked, [(255, 0, 0), (0, 128, 0)])
            self.assertEqual({s['status'] for s in final['samples']}, {'complete'})
            self.assertEqual(len(final['samples']), 5)
            self.assertEqual({f['id'] for f in final['findings'] if f['category'] == 'rule'}, rule_ids)
            self.assertEqual(sum(f['tag'] == 'full body' for f in final['findings']), 5)
            self.assertEqual(submit('retry_audit_failed').status_code, 400)
            self.assertEqual({path: path.read_bytes() for path in captions}, captions)

    def add_reference_sample(self):
        folder = self.caption.parent
        Image.new('RGB', (80, 40), 'cyan').save(folder / 'reference.png')
        (folder / 'reference.txt').write_text('white_shirt, red bow\n', encoding='utf-8')
        self.run, errors = import_sources(self.run.config)
        self.assertEqual(errors, [])
        self.source, self.candidate = self.run.locate(self.source['id'], self.candidate['id'])
        source = next(item for item in self.run.data['sources'].values() if Path(item['relative']).stem == 'reference')
        return {'source': source['id'], 'candidate': source['candidates'][0]['id']}

    def test_http_clear_additions_respects_round_status_and_undo_history(self):
        folder = self.caption.parent
        for stem, color in (('b', 'green'), ('uncertain', 'red'), ('failed', 'blue')):
            Image.new('RGB', (100, 100), color).save(folder / f'{stem}.png')
            (folder / f'{stem}.txt').write_text('blue hair\n', encoding='utf-8')
        selection = self.add_reference_sample()
        feature_id = edit_feature(self.run, {**FEATURE, 'reference': selection})['id']
        reference = prepare_costume_reference(self.run, selection)
        reference['description'] = '上衣为白色衬衫。'

        def observe_addition(path, *_, **transport):
            with Image.open(path) as image:
                color = image.getpixel((0, 0))
            if color == (0, 0, 255):
                raise ValueError('service timeout')
            if color == (255, 0, 0):
                return {**PRESENT, 'state': 'uncertain', 'regions': []}
            return {**PRESENT, 'regions': []}

        with patch('dataset_pipeline.tag_audit.observe_feature', side_effect=observe_addition), \
                patch('dataset_pipeline.tag_audit.observe_costume', side_effect=observe_addition):
            audit_run(self.run, self.options, lambda *_: None, feature_id)
            audit_run(self.run, self.options, lambda *_: None, costume_reference=reference)
        audit = self.run.data['tag_audit']
        applied, = [finding['id'] for finding in audit['findings']
                    if finding['category'] == 'costume' and finding['source'] != self.source['id']]
        edit_audit(self.run, {'action': 'apply_audit', 'ids': [applied]})
        self.run.edit_tags([[self.source['id'], self.candidate['id']]], {'mode': 'add', 'tags': ['white shirt']})
        paths = {self.run.tag_file(c['tag']) for s in self.run.data['sources'].values() for c in s['candidates']}
        captions_before = {path: path.read_bytes() for path in paths | set(folder.glob('*.txt'))}
        url = self.serve(make_server(self.run.directory, 0))

        with requests.Session() as session:
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']

            def clear(category, status, round_id):
                return session.post(url + '/api/edit', json={
                    'action': 'clear_audit_results', 'runDir': str(self.run.directory),
                    'category': category, 'status': status, 'auditRunId': round_id,
                }, timeout=5)

            feature_round = audit['featureRuns'][feature_id]['id']
            costume_round = audit['costumeRun']['id']
            self.assertEqual(clear('feature', 'pending', costume_round).status_code, 400)
            self.assertEqual(clear('costume', 'applied', costume_round).status_code, 400)
            for category, status, round_id in (
                    ('feature', 'stale', feature_round), ('feature', 'pending', feature_round),
                    ('feature', 'failed', feature_round), ('costume', 'uncertain', costume_round),
                    ('costume', 'pending', costume_round)):
                response = clear(category, status, round_id)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()['result']['changed'], 1)

            saved = Run.load(self.run.directory).data['tag_audit']
            self.assertEqual({sample['status'] for sample in saved['featureRuns'][feature_id]['samples']},
                             {'consistent', 'uncertain'})
            self.assertEqual({sample['status'] for sample in saved['costumeRun']['samples']}, {'absent', 'present', 'failed'})
            self.assertEqual([(finding['id'], finding['status']) for finding in saved['findings']], [(applied, 'applied')])
            self.assertEqual(saved['features'], audit['features'])
            self.assertEqual(saved['costumeRun']['reference'], reference)
            self.assertEqual(saved['batches'], audit['batches'])
            self.assertEqual({path: path.read_bytes() for path in captions_before}, captions_before)
            response = session.post(url + '/api/edit', json={
                'action': 'undo_audit', 'batch': saved['batches'][0]['id'],
            }, timeout=5)
            self.assertEqual(response.status_code, 200, response.text)

    def test_costume_http_compares_two_images_and_only_applies_selected_tags(self):
        folder = self.caption.parent
        cases = {
            'change': ('red', 'different_type', 'blue hair'),
            'tagged': ('green', 'different_type', 'alternate_costume'),
            'same': ('blue', 'same', 'blue hair'),
            'headwear_only': ('pink', 'same', 'blue hair'),
            'hidden': ('black', 'different_construction', 'blue hair'),
            'motion': ('purple', 'wear_state', 'blue hair'),
            'motion_with_same': ('yellow', 'minor', 'blue hair'),
            'motion_uncertain': ('gray', 'minor', 'blue hair'),
            'failed': ('orange', 'invalid', 'blue hair'),
        }
        additional_comparisons = {'change': 'uncertain', 'motion_with_same': 'same', 'motion_uncertain': 'uncertain'}
        additional_by_color = {}
        states = {(255, 255, 255): 'same'}
        for name, (color, state, caption) in cases.items():
            image = Image.new('RGB', (100, 100), color)
            image.save(folder / f'{name}.png')
            pixel = image.getpixel((0, 0))
            states[pixel] = state
            if name in additional_comparisons:
                additional_by_color[pixel] = additional_comparisons[name]
            (folder / f'{name}.txt').write_text(caption + '\n', encoding='utf-8')
        selection = self.add_reference_sample()
        work = {Path(s['relative']).stem: self.run.tag_file(s['candidates'][0]['tag'])
                for s in self.run.data['sources'].values()}
        original = {path: path.read_bytes() for path in [*work.values(), *folder.glob('*.txt')]}
        calls = []
        request_options = []
        description = '上衣为白色衬衫，外套为深色长外套。'
        confirmed = '上衣为白色条纹衬衫，深色长外套带红色内衬。'

        class VisionHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                request_options.append((self.server.server_port, {key: value for key, value in data.items()
                                                                  if key != 'messages'}))
                colors = []
                content = data['messages'][0]['content']
                for part in content:
                    if part['type'] == 'image_url':
                        encoded = part['image_url']['url'].split(',', 1)[1]
                        with Image.open(io.BytesIO(base64.b64decode(encoded))) as image:
                            colors.append(image.getpixel((0, 0)))
                calls.append((colors, confirmed in content[0]['text']))
                if len(colors) == 1:
                    observation = {'description': description}
                else:
                    comparison = states[colors[-1]]
                    observation = {'regions': [{
                        'region': 'outerwear' if comparison == 'wear_state' else 'top',
                        'comparison': comparison, 'referenceVisible': True,
                        'targetVisible': colors[-1] != (0, 0, 0),
                        'reference': '双排扣长外套' if comparison == 'wear_state' else '白色条纹衬衫',
                        'target': {'different_type': '泳装上衣', 'minor': '同款条纹衬衫，衣摆被动作掀起',
                                   'wear_state': '同款外套，右袖已脱下',
                                   'different_construction': '仅露出衣领'}.get(comparison, '白色条纹衬衫'),
                    }]}
                    additional = additional_by_color.get(colors[-1])
                    if colors[-1] in ((255, 0, 0), (255, 192, 203)):
                        observation['regions'].append({
                            'region': 'headwear', 'comparison': 'different_construction',
                            'referenceVisible': True, 'targetVisible': True,
                            'reference': '双环发带带菱形扣', 'target': '单条发带带圆形扣',
                        })
                    if additional:
                        observation['regions'].append({
                            'region': 'bottom', 'comparison': additional,
                            'referenceVisible': True, 'targetVisible': True, 'reference': '深色短裙',
                            'target': '深色短裙' if additional == 'same' else '深色布料，剪裁难以确认',
                        })
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({'choices': [{'message': {'content': json.dumps(observation)}}]}).encode())

        endpoint = self.serve(ThreadingHTTPServer(('127.0.0.1', 0), VisionHandler))
        description_server = ThreadingHTTPServer(('127.0.0.1', 0), VisionHandler)
        description_endpoint = self.serve(description_server)
        url = self.serve(make_server(self.run.directory, 0))
        with requests.Session() as session:
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']

            def edit(action, **data):
                return session.post(url + '/api/edit', json={'action': action, **data}, timeout=5)

            def audit_state():
                return session.get(url + '/api/state', timeout=5).json()['tag_audit']

            def wait_job():
                for _ in range(100):
                    response = session.get(url + '/api/job', timeout=5)
                    self.assertTrue(response.ok, response.text)
                    job = response.json()
                    if job['status'] != 'running':
                        break
                    time.sleep(.02)
                return job

            options = {**self.options, 'endpoint': endpoint + '/v1', 'visual': False, 'concurrency': 2}
            draft = edit('describe_costume', runDir=str(self.run.directory), audit=options, costumeReference=selection)
            self.assertTrue(draft.ok, draft.text)
            self.assertEqual(draft.json()['result']['description'], description)
            self.assertEqual(calls, [([(0, 255, 255)], False)])
            self.assertNotIn('tag_audit', Run.load(self.run.directory).data)
            default_description_request = request_options[-1]
            self.assertEqual(default_description_request[1]['model'], options['model'])

            remote_model = {'endpointType': 'deepseek', 'endpoint': 'https://api.deepseek.com', 'model': 'deepseek-flash'}
            with patch('dataset_pipeline.tag_audit.requests.Session') as model_session:
                post = model_session.return_value.__enter__.return_value.post
                post.return_value.status_code = 401
                post.return_value.json.return_value = {
                    'choices': [{'message': {'content': json.dumps({'description': description})}}],
                }
                invalid_model = {**remote_model, 'endpoint': 'https://other.example.test/v1'}
                rejected = edit('save_costume_description_model', runDir=str(self.run.directory),
                                modelOptions=invalid_model)
                self.assertEqual(rejected.status_code, 400)
                saved_model = edit('save_costume_description_model', runDir=str(self.run.directory),
                                   modelOptions=remote_model)
                self.assertTrue(saved_model.ok, saved_model.text)
                self.assertEqual(audit_state()['costumeDescriptionModel'], remote_model)
                post.assert_not_called()
                consent = {'endpoint': remote_model['endpoint'], 'model': remote_model['model'], 'sfwConfirmed': True}
                draft = edit('describe_costume', runDir=str(self.run.directory), audit=options,
                             costumeReference=selection, externalConsent=consent)
                self.assertIn('HTTP 401', draft.json()['error'])
                self.assertIsNone(post.call_args.kwargs['headers'])
                post.reset_mock()

                credential = {'endpoint': remote_model['endpoint'], 'apiKey': 'test-description-key'}
                mismatch = {**credential, 'endpoint': 'https://other.example.test/v1'}
                rejected = edit('describe_costume', runDir=str(self.run.directory), audit=options,
                                costumeReference=selection, externalConsent=consent, credential=mismatch)
                self.assertEqual(rejected.status_code, 400)
                post.assert_not_called()

                post.return_value.status_code = 200
                draft = edit('describe_costume', runDir=str(self.run.directory), audit=options,
                             costumeReference=selection, externalConsent=consent, credential=credential)
                self.assertTrue(draft.ok, draft.text)
                self.assertEqual(draft.json()['result']['description'], description)
                post.assert_called_once()
                self.assertEqual(post.call_args.args[0], remote_model['endpoint'] + '/chat/completions')
                self.assertEqual(post.call_args.kwargs['json']['model'], remote_model['model'])
                self.assertEqual(post.call_args.kwargs['headers'], {'Authorization': 'Bearer test-description-key'})
                self.assertNotIn(credential['apiKey'], json.dumps(post.call_args.kwargs['json']))
                self.assertFalse(post.call_args.kwargs['allow_redirects'])
                self.assertNotIn(credential['apiKey'], (self.run.directory / 'manifest.json').read_text(encoding='utf-8'))
            common_check = edit('start_costume_audit', audit={**options, **remote_model},
                                costumeReference=selection, costumeDescription=confirmed)
            self.assertEqual(common_check.status_code, 400)

            description_model = {'endpoint': description_endpoint + '/v1', 'model': 'description-model'}
            saved_model = edit('save_costume_description_model', runDir=str(self.run.directory),
                               modelOptions=description_model)
            self.assertTrue(saved_model.ok, saved_model.text)
            draft = edit('describe_costume', runDir=str(self.run.directory), audit=options, costumeReference=selection)
            self.assertTrue(draft.ok, draft.text)
            self.assertEqual(request_options[-1], default_description_request)
            consent = {**description_model, 'sfwConfirmed': True}
            draft = edit('describe_costume', runDir=str(self.run.directory), audit=options,
                         costumeReference=selection, externalConsent=consent)
            self.assertTrue(draft.ok, draft.text)
            self.assertEqual(request_options[-1], (description_server.server_port, {'model': 'description-model'}))

            description_model = {
                **description_model, 'max_tokens': 2048, 'temperature': 0, 'top_k': 8, 'presence_penalty': -0.2,
                'min_p': None, 'reasoning_effort': 'xhigh',
            }
            saved_model = edit('save_costume_description_model', runDir=str(self.run.directory),
                               modelOptions=description_model)
            self.assertTrue(saved_model.ok, saved_model.text)
            self.assertEqual(audit_state()['costumeDescriptionModel'], description_model)
            draft = edit('describe_costume', runDir=str(self.run.directory), audit={**options, 'model': ''},
                         costumeReference=selection, externalConsent=consent)
            self.assertTrue(draft.ok, draft.text)
            self.assertEqual(draft.json()['result']['description'], description)
            self.assertEqual(calls[-1], ([(0, 255, 255)], False))
            custom_request = {key: value for key, value in description_model.items()
                              if key != 'endpoint' and value is not None}
            self.assertEqual(request_options[-1], (description_server.server_port, custom_request))
            calls.clear()
            request_options.clear()
            self.assertEqual(edit('start_costume_audit', audit=options, costumeReference=selection).status_code, 400)
            start = edit('start_costume_audit', audit=options, costumeReference=selection, costumeDescription=confirmed)
            self.assertEqual(start.status_code, 202, start.text)
            job = wait_job()
            self.assertEqual((job['status'], job['done'], job['failedCount']), ('complete', len(work) - 1, 1))
            self.assertCountEqual(calls, [([(0, 255, 255), color], True) for color in states])
            self.assertEqual(set(port for port, _ in request_options), {default_description_request[0]})
            self.assertTrue(all(data == default_description_request[1] for _, data in request_options))
            audit = audit_state()
            self.assertEqual(audit['costumeDescriptionModel'], description_model)
            self.assertEqual(audit['costumeRun']['reference']['description'], confirmed)
            self.assertEqual({Path(s['name']).stem: s['status'] for s in audit['costumeRun']['samples']}, {
                'a': 'absent', 'reference': 'absent', 'change': 'present', 'tagged': 'consistent',
                'same': 'absent', 'headwear_only': 'uncertain', 'hidden': 'unobservable', 'motion': 'minor', 'motion_with_same': 'minor',
                'motion_uncertain': 'uncertain', 'failed': 'failed',
            })
            finding, = audit['findings']
            self.assertEqual((finding['category'], finding['tags']), ('costume', ['alternate costume']))
            result = audit['costumeRun']
            by_name = {Path(s['name']).stem: s for s in result['samples']}
            self.assertIn('右袖已脱下', by_name['motion']['reason'])
            self.assertIn('单条发带带圆形扣', by_name['headwear_only']['reason'])
            self.assertIn('头部配饰', by_name['change']['reason'])
            self.assertEqual(by_name['hidden']['regions'], [{
                'region': 'top', 'comparison': 'different_construction', 'referenceVisible': True,
                'targetVisible': False, 'reference': '白色条纹衬衫', 'target': '仅露出衣领',
            }])
            self.assertNotIn('regions', by_name['failed'])
            execution = audit['executions'][by_name['change']['executionId']]
            self.assertEqual(execution['protocolVersion'], 'described_regions_v2')
            self.assertEqual(execution['options'], {**options, 'visual': True})
            calls.clear()
            retry = edit('retry_audit_samples', audit={**options, 'model': 'retry-costume'}, retryCategory='costume',
                         retryStatus='failed', auditRunId=result['id'])
            self.assertEqual(retry.status_code, 202, retry.text)
            job = wait_job()
            self.assertEqual((job['status'], job['done'], job['total'], job['failedCount']), ('complete', 1, 1, 1))
            self.assertEqual(calls, [([(0, 255, 255), (255, 165, 0)], True)])
            retried = audit_state()
            self.assertEqual(retried['findings'], [finding])
            self.assertEqual(retried['costumeRun']['id'], result['id'])
            for sample in retried['costumeRun']['samples']:
                if Path(sample['name']).stem == 'failed':
                    attempt = retried['executions'][sample['executionId']]
                    self.assertEqual((attempt['roundId'], attempt['options']['model']), (result['id'], 'retry-costume'))
                else:
                    self.assertEqual(sample, by_name[Path(sample['name']).stem])
            persisted = Run.load(self.run.directory).data['tag_audit']
            self.assertEqual(persisted['costumeRun']['samples'], retried['costumeRun']['samples'])
            self.assertEqual(persisted['executions'][result['id']], execution)
            self.assertEqual({path: path.read_bytes() for path in original}, original)
            self.assertTrue(edit('apply_audit', ids=[finding['id']]).ok)
            self.assertEqual(work['change'].read_text(encoding='utf-8').strip(), 'blue hair, alternate costume')
            self.assertEqual((folder / 'change.txt').read_bytes(), original[folder / 'change.txt'])

            legacy = Run.load(self.run.directory)
            legacy_audit = legacy.data['tag_audit']
            legacy_samples = {Path(s['name']).stem: s for s in legacy_audit['costumeRun']['samples']}
            for name in ('motion', 'motion_with_same'):
                legacy_samples[name].update(status='uncertain', reason='旧版不确定依据')
            legacy_samples['motion_with_same'].pop('regions')
            legacy.save()
            reopened = audit_state()
            reopened_samples = {Path(s['name']).stem: s for s in reopened['costumeRun']['samples']}
            self.assertEqual(reopened_samples['motion'], by_name['motion'])
            self.assertEqual(reopened_samples['motion_with_same'], legacy_samples['motion_with_same'])
            self.assertEqual(reopened_samples['motion_uncertain'], by_name['motion_uncertain'])
            self.assertEqual(reopened['batches'], legacy_audit['batches'])
            self.assertTrue(edit('undo_audit', batch=reopened['batches'][-1]['id']).ok)
            self.assertEqual({path: path.read_bytes() for path in original}, original)
            legacy = Run.load(self.run.directory)
            legacy.data['tag_audit']['costumeRun'].pop('input')
            legacy.save()
            self.assertEqual(audit_state()['findings'][0]['status'], 'stale')
            self.assertEqual(edit('apply_audit', ids=[finding['id']]).status_code, 400)
            _, reference = self.run.locate(selection['source'], selection['candidate'])
            reference_path = asset(self.run.directory, reference['tag']['image'])
            encoding_reference, finish_encoding = threading.Event(), threading.Event()

            def pause_reference_encoding(path):
                if path == reference_path:
                    encoding_reference.set()
                    if not finish_encoding.wait(5):
                        raise TimeoutError('参考图编码未恢复')
                return image_part(path)

            rejected = edit('start_costume_audit', audit=options, costumeReference={**selection, 'source': 'missing'})
            self.assertEqual(rejected.status_code, 400)
            self.assertEqual(sum(s['status'] == 'failed' for s in audit_state()['costumeRun']['samples']), 1)

            states[(255, 165, 0)] = 'same'
            with patch('dataset_pipeline.tag_audit.image_part', side_effect=pause_reference_encoding):
                try:
                    start = edit('start_costume_audit', audit=options, costumeReference=selection, costumeDescription=confirmed)
                    self.assertEqual(start.status_code, 202, start.text)
                    self.assertTrue(encoding_reference.wait(5))
                    self.assertFalse(any(s['status'] == 'failed' for s in audit_state()['costumeRun']['samples']))
                    with patch.object(Run, 'load', side_effect=PermissionError('暂时无法读取运行记录')):
                        response = session.get(url + '/api/job', timeout=5)
                        self.assertTrue(response.ok, response.text)
                        job = response.json()
                        self.assertEqual((job['status'], job['failedCount']), ('running', 0))
                finally:
                    finish_encoding.set()
                    job = wait_job()
            self.assertEqual((job['status'], job['done'], job['failedCount']), ('complete', len(work) - 1, 0))
            audit = audit_state()
            self.assertFalse(any(s['status'] == 'failed' for s in audit['costumeRun']['samples']))
            self.assertEqual({path: path.read_bytes() for path in original}, original)
            finding, = audit['findings']
            Image.new('RGB', (31, 32), 'white').save(reference_path)
            self.assertEqual(audit_state()['findings'][0]['status'], 'stale')
            self.assertEqual(edit('apply_audit', ids=[finding['id']]).status_code, 400)

            reset_model = edit('save_costume_description_model', runDir=str(self.run.directory), modelOptions=None)
            self.assertTrue(reset_model.ok, reset_model.text)
            draft = edit('describe_costume', runDir=str(self.run.directory), audit=options, costumeReference=selection)
            self.assertTrue(draft.ok, draft.text)
            self.assertEqual(request_options[-1], default_description_request)

    def test_specialty_records_scope_visibility_retry_and_external_review(self):
        folder = self.caption.parent
        for stem, color in (('partly', 'red'), ('absent', 'blue'), ('cropped', 'black')):
            Image.new('RGB', (80, 80), color).save(folder / f'{stem}.png')
            (folder / f'{stem}.txt').write_text('blue hair\n', encoding='utf-8')
        reference = self.add_reference_sample()
        costume = {**prepare_costume_reference(self.run, reference), 'description': '深色外套有双排扣。'}
        with patch('dataset_pipeline.tag_audit.observe_costume',
                   return_value={'state': 'minor', 'reason': '配饰有差异', 'regions': []}):
            audit_run(self.run, self.options, lambda *_: None, costume_reference=costume)
        legacy = audit_view(self.run)
        work = {self.run.tag_file(s['candidates'][0]['tag']) for s in self.run.data['sources'].values()}
        captions = {path: path.read_bytes() for path in work | set(folder.glob('*.txt'))}
        targets = {Path(s['relative']).stem: {'source': s['id'], 'candidate': s['candidates'][0]['id']}
                   for s in self.run.data['sources'].values()}
        calls = []
        failed_once = set()

        class VisionHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                content = data['messages'][0]['content']
                images = [part for part in content if part['type'] == 'image_url']
                calls.append((data['model'], self.headers.get('Authorization'), images))
                with Image.open(io.BytesIO(base64.b64decode(images[-1]['image_url']['url'].split(',', 1)[1]))) as image:
                    pixel = image.getpixel((0, 0))
                if pixel == (255, 0, 0) and not failed_once:
                    failed_once.add(pixel)
                    self.send_response(503)
                    self.end_headers()
                    return
                state = {(255, 255, 255): 'worn',
                         (255, 0, 0): 'partly_removed'}.get(pixel, 'not_worn')
                observation = {'observable': pixel != (0, 0, 0), 'state': state, 'reason': '测试视觉依据'}
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({'choices': [{'message': {'content': json.dumps(observation)}}]}).encode())

        endpoint = self.serve(ThreadingHTTPServer(('127.0.0.1', 0), VisionHandler)) + '/v1'
        external = self.serve(ThreadingHTTPServer(('127.0.0.1', 0), VisionHandler)) + '/v1'
        url = self.serve(make_server(self.run.directory, 0))
        with requests.Session() as session:
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']

            def edit(action, **data):
                return session.post(url + '/api/edit', json={'action': action, 'runDir': str(self.run.directory), **data},
                                    timeout=5)

            def state():
                return session.get(url + '/api/state', timeout=5).json()['tag_audit']

            def check(scope_id, **data):
                response = edit('start_specialty_audit', auditRunId=scope_id,
                                audit={**self.options, 'endpoint': endpoint, 'model': 'local'}, **data)
                self.assertEqual(response.status_code, 202, response.text)
                for _ in range(100):
                    job = session.get(url + '/api/job', timeout=5).json()
                    if job['status'] != 'running':
                        break
                    time.sleep(.02)
                self.assertEqual(job['status'], 'complete', job)
                return job

            def observations(key):
                return {sample['source']: sample for sample in state()['specialtyRuns'][key]['samples']}

            self.assertNotIn('specialtyRuns', state())
            saved_reference = edit('save_costume_reference', costumeReference=reference, costumeDescription=costume['description'])
            self.assertTrue(saved_reference.ok, saved_reference.text)
            self.assertEqual(state()['costumeRun'], legacy['costumeRun'])
            self.assertEqual(edit('save_specialty_scope', specialtyKind='outerwear', description='双排扣外套').status_code, 400)
            outerwear = edit('save_specialty_scope', specialtyKind='outerwear', description='双排扣外套', hasOuterwear=True)
            self.assertTrue(outerwear.ok, outerwear.text)
            self.assertEqual(edit('save_specialty_scope', specialtyKind='accessory').status_code, 400)
            outerwear_id = outerwear.json()['result']['id']
            model = {'endpoint': external, 'model': 'external-review'}
            self.assertTrue(edit('save_costume_description_model', modelOptions=model).ok)

            check(outerwear_id)
            before_retry = observations('outerwear')
            selected = targets['partly']
            self.assertEqual(before_retry[selected['source']]['local']['status'], 'failed')
            self.assertEqual({model_id for model_id, _, _ in calls}, {'local'})
            self.assertEqual(check(outerwear_id, retryStatus='failed', specialtyTarget=selected)['total'], 1)
            coat = observations('outerwear')
            self.assertEqual({name: coat[target['source']]['local']['state'] for name, target in targets.items()
                              if name != 'reference'},
                             {'a': 'worn', 'partly': 'partly_removed', 'absent': 'not_worn', 'cropped': 'unknown'})
            self.assertEqual(coat[targets['a']['source']], before_retry[targets['a']['source']])

            review = edit('save_specialty_review', auditRunId=outerwear_id, specialtyTarget=selected, specialtyState='worn')
            self.assertTrue(review.ok, review.text)
            consent = {**model, 'sfwConfirmed': True}
            credential = {'endpoint': external, 'apiKey': 'test-specialty-key'}
            call_count = len(calls)
            for bad in ({'specialtyTarget': selected, 'externalConsent': model},
                        {'specialtyTarget': reference, 'externalConsent': consent}, {'externalConsent': consent}):
                self.assertEqual(edit('start_specialty_audit', auditRunId=outerwear_id, **bad).status_code, 400)
            self.assertEqual(len(calls), call_count)
            check(outerwear_id, specialtyTarget=selected, externalConsent=consent, credential=credential)
            expected_images = []
            for pair in (reference, selected):
                _, candidate = self.run.locate(pair['source'], pair['candidate'])
                expected_images.append(image_part(asset(self.run.directory, candidate['tag']['image'])))
            self.assertEqual(calls[call_count:], [('external-review', 'Bearer test-specialty-key', expected_images)])

        persisted = Run.load(self.run.directory)
        reopened = audit_view(persisted)
        self.assertEqual(reopened['costumeRun'], legacy['costumeRun'])
        self.assertEqual(reopened['findings'], legacy['findings'])
        result = reopened['specialtyRuns']['outerwear']
        sample = next(item for item in result['samples'] if item['source'] == selected['source'])
        self.assertEqual((sample['local']['state'], sample['external']['state'], sample['review']['state']),
                         ('partly_removed', 'partly_removed', 'worn'))
        self.assertEqual(sample['external']['inputVersion'], result['id'])
        self.assertEqual(reopened['executions'][sample['external']['executionId']]['protocolVersion'], 'outerwear_wear_v1')
        self.assertNotIn('test-specialty-key', (self.run.directory / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual({path: path.read_bytes() for path in captions}, captions)

    def test_feature_http_scan_batch_export_and_undo(self):
        folder = self.caption.parent
        cases = {
            'b': ('red', 'present'), 'c': ('yellow', 'present'),
            'tagged': ('green', 'present'), 'absent': ('blue', 'absent'),
            'hidden': ('black', 'unobservable'), 'uncertain': ('purple', 'uncertain'),
            'invalid': ('orange', 'invalid'), 'bad-state': ('navy', 'bad-state'), 'refusal': ('pink', 'refusal'),
            'truncated': ('brown', 'length'), 'unsupported': ('gray', 'unsupported'),
        }
        states = {(255, 255, 255): 'present'}
        for name, (color, state) in cases.items():
            image = Image.new('RGB', (100, 100), color)
            image.save(folder / f'{name}.png')
            states[image.getpixel((0, 0))] = state
            caption = {'b': 'blue hair, white shirt', 'tagged': 'blue hair, white_shirt, collar',
                       'absent': 'blue hair, white_shirt'}.get(name, 'blue hair')
            (folder / f'{name}.txt').write_text(caption + '\n', encoding='utf-8')
        self.run, errors = import_sources(self.run.config)
        self.assertEqual(errors, [])
        self.run.data['drop_tags_override'] = ['collar']
        self.run.save()
        origins = {path: path.read_bytes() for path in folder.glob('*.txt')}
        work = {Path(s['relative']).stem: self.run.tag_file(s['candidates'][0]['tag'])
                for s in self.run.data['sources'].values()}
        before = {name: path.read_bytes() for name, path in work.items()}
        calls = []

        class VisionHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                content = data['messages'][0]['content']
                images = []
                for part in content:
                    if part['type'] == 'image_url':
                        encoded = part['image_url']['url'].split(',', 1)[1]
                        with Image.open(io.BytesIO(base64.b64decode(encoded))) as image:
                            images.append((image.getpixel((0, 0)), image.size))
                state = states[images[-1][0]]
                prompt = ' '.join(part['text'] for part in content if part['type'] == 'text')
                calls.append((len(images), images[-1][1], FEATURE['description'] in prompt,
                              any(tag in prompt for tag in ('blue hair', 'white shirt', '"collar"'))))
                message = {'content': json.dumps({**PRESENT, 'state': state}, ensure_ascii=False)}
                finish = 'stop'
                if state == 'refusal':
                    message = {'content': json.dumps(PRESENT), 'refusal': '拒绝'}
                if state == 'length':
                    message = {'content': json.dumps(PRESENT)}
                    finish = 'length'
                if state == 'invalid':
                    message = {'content': 'not JSON'}
                unsupported = state == 'unsupported'
                self.send_response(400 if unsupported else 200)
                self.end_headers()
                self.wfile.write(json.dumps({'choices': [{'message': message, 'finish_reason': finish}]}).encode())

        endpoint = self.serve(ThreadingHTTPServer(('127.0.0.1', 0), VisionHandler))
        url = self.serve(make_server(self.run.directory, 0))
        with requests.Session() as session:
            session.trust_env = False
            session.headers['X-Review-Token'] = session.get(url + '/api/session', timeout=5).json()['token']
            reference = next(item for item in self.run.data['sources'].values() if Path(item['relative']).stem == 'tagged')
            selection = {'source': reference['id'], 'candidate': reference['candidates'][0]['id']}
            feature_data = {**FEATURE, 'tags': ['white_shirt', 'collar'], 'runDir': self.run.directory.as_posix(),
                            'reference': selection}
            bad_tag = session.post(url + '/api/tag-audit/feature', json={**feature_data, 'tags': ['white shirt', 'red bow']}, timeout=5)
            self.assertEqual(bad_tag.status_code, 400)
            self.assertIn('工作标签', bad_tag.text)
            bad_image = session.post(url + '/api/tag-audit/feature', json={**feature_data, 'reference': {
                **selection, 'source': 'missing',
            }}, timeout=5)
            self.assertEqual(bad_image.status_code, 400)
            response = session.post(url + '/api/tag-audit/feature', json={**feature_data, 'reference': {
                **selection, 'region': [0.25, 0.25, 0.75, 0.75],
            }}, timeout=5)
            self.assertTrue(response.ok, response.text)
            feature_id = response.json()['result']['id']
            manifest_audit = Run.load(self.run.directory).data['tag_audit']
            feature = manifest_audit['features'][feature_id]
            self.assertEqual(feature['reference'], selection)
            ref = session.get(url + '/image', params={key: selection[key] for key in ('source', 'candidate')}
                              | {'kind': 'tag'}, timeout=5)
            self.assertTrue(ref.ok, ref.text)

            def edit(action, **data):
                return session.post(url + '/api/edit', json={'action': action, **data}, timeout=5)

            def wait_job():
                for _ in range(200):
                    job = session.get(url + '/api/job', timeout=5).json()
                    if job['status'] in ('complete', 'failed'):
                        return job
                    time.sleep(.02)
                self.fail('后台任务未完成')

            audit_options = {**self.options, 'endpoint': endpoint, 'concurrency': 2}
            conflict = edit('start_audit', featureId=feature_id, audit={**audit_options, 'forbidden': ['white_shirt']})
            self.assertEqual(conflict.status_code, 400)
            self.assertIn('禁用', conflict.text)
            response = edit('start_audit', featureId=feature_id, audit=audit_options)
            self.assertEqual(response.status_code, 202, response.text)
            job = wait_job()
            self.assertEqual((job['done'], job['total'], job['failedCount']), (len(work), len(work), 5))
            self.assertEqual(len(calls), len(work))
            self.assertEqual(set(calls), {(1, (100, 100), True, False)})
            self.assertEqual({name: path.read_bytes() for name, path in work.items()}, before)
            result = session.get(url + '/api/state', timeout=5).json()['tag_audit']
            samples = {Path(sample['name']).stem: sample['status']
                       for sample in result['featureRuns'][feature_id]['samples']}
            expected = {name: state for name, (_, state) in cases.items()}
            expected.update(a='present', tagged='consistent', invalid='failed', refusal='failed',
                            truncated='failed', unsupported='failed')
            expected['bad-state'] = 'failed'
            self.assertEqual(samples, expected)
            findings = {Path(f['name'].split(' · ')[0]).stem: f['id'] for f in result['findings']}
            self.assertEqual(set(findings), {'a', 'b', 'c'})
            missing = {Path(f['name'].split(' · ')[0]).stem: f['tags'] for f in result['findings']}
            self.assertEqual(missing, {'a': ['white shirt', 'collar'], 'b': ['collar'],
                                       'c': ['white shirt', 'collar']})
            work['c'].write_bytes(before['c'].rstrip() + b', white shirt\n')
            self.assertFalse(edit('apply_audit', ids=[findings['c']]).ok)
            work['c'].write_bytes(before['c'])
            self.assertTrue(edit('apply_audit', ids=[findings['a'], findings['b'], findings['a']]).ok)
            after = {name: path.read_bytes() for name, path in work.items()}
            self.assertEqual(after['a'].splitlines(), [before['a'].rstrip() + b', white shirt, collar'])
            self.assertEqual(after['b'].splitlines(), [before['b'].rstrip() + b', collar'])
            self.assertEqual({name for name in after if after[name] != before[name]}, {'a', 'b'})
            saved = json.loads((self.run.directory / 'manifest.json').read_text(encoding='utf-8'))
            persisted = {Path(s['relative']).stem: s['candidates'][0]['tag']['tags'] for s in saved['sources'].values()}
            self.assertEqual(persisted['a'], after['a'].decode().strip().split(', '))
            self.assertEqual(persisted['b'], after['b'].decode().strip().split(', '))
            self.assertFalse(edit('apply_audit', ids=[findings['b']]).ok)
            self.assertTrue(edit('export').ok)
            self.assertEqual(wait_job()['status'], 'complete')
            exported = Path(self.run.config['output_dir'])
            for name in ('a', 'b'):
                caption = (exported / f'{name}.txt').read_text(encoding='utf-8')
                self.assertIn('white shirt', caption)
                self.assertIn('collar', caption)
            self.assertNotIn('white shirt', (exported / 'c.txt').read_text(encoding='utf-8'))
            self.assertEqual(len(list(exported.rglob('*.png'))), len(work))
            batch = saved['tag_audit']['batches'][-1]
            self.assertTrue(edit('undo_audit', batch=batch['id']).ok)
            self.assertEqual({name: path.read_bytes() for name, path in work.items()}, before)
            self.assertEqual({path: path.read_bytes() for path in origins}, origins)

            def audit_state():
                return session.get(url + '/api/state', timeout=5).json()['tag_audit']

            second_feature = session.post(url + '/api/tag-audit/feature', json={
                **feature_data, 'name': '领口', 'description': '可见的翻领', 'tags': ['collar'],
            }, timeout=5)
            self.assertTrue(second_feature.ok, second_feature.text)
            second_id = second_feature.json()['result']['id']
            first = audit_state()
            first_round = first['featureRuns'][feature_id]
            legacy = Run.load(self.run.directory)
            legacy_audit = legacy.data['tag_audit']
            legacy_audit['featureRun'] = legacy_audit.pop('featureRuns')[feature_id]
            legacy.save()
            self.assertEqual(audit_state()['featureRuns'][feature_id], first_round)
            self.assertEqual(edit('start_audit', featureIds=[second_id, 'missing'], audit=audit_options).status_code, 400)
            self.assertEqual(audit_state()['featureRuns'][feature_id], first_round)

            response = edit('start_audit', featureIds=[second_id], audit=audit_options)
            self.assertEqual(response.status_code, 202, response.text)
            self.assertEqual(wait_job()['status'], 'complete')
            both = audit_state()
            self.assertEqual(both['featureRuns'][feature_id], first_round)
            self.assertTrue(all(f in both['findings'] and f['status'] == 'pending' for f in first['findings']))

            retry_options = {**audit_options, 'model': 'retry-feature', 'concurrency': 1}
            retry = {'audit': retry_options, 'retryCategory': 'feature', 'retryStatus': 'failed',
                     'featureId': feature_id, 'auditRunId': first_round['id']}
            self.assertEqual(edit('retry_audit_samples', **{**retry, 'featureId': second_id}).status_code, 400)
            invalid_color = next(color for color, state in states.items() if state == 'invalid')
            states[invalid_color] = 'present'
            calls.clear()
            response = edit('retry_audit_samples', **retry)
            self.assertEqual(response.status_code, 202, response.text)
            job = wait_job()
            self.assertEqual((job['status'], job['done'], job['total'], job['failedCount']), ('complete', 5, 5, 4))
            self.assertEqual(calls, [(1, (100, 100), True, False)] * 5)
            after_retry = audit_state()
            self.assertEqual(after_retry['featureRuns'][second_id], both['featureRuns'][second_id])
            retried_round = after_retry['featureRuns'][feature_id]
            self.assertEqual(retried_round['id'], first_round['id'])
            self.assertTrue(all(s in retried_round['samples'] for s in first_round['samples'] if s['status'] != 'failed'))
            recovered, = [s for s in retried_round['samples'] if Path(s['name']).stem == 'invalid']
            self.assertEqual(recovered['status'], 'present')
            self.assertEqual(after_retry['executions'][recovered['executionId']]['options'], retry_options)
            self.assertEqual(after_retry['executions'][first_round['id']]['options'], audit_options)

            calls.clear()
            response = edit('start_audit', featureIds=[feature_id, second_id], audit=audit_options)
            self.assertEqual(response.status_code, 202, response.text)
            job = wait_job()
            self.assertEqual((job['status'], job['done'], job['total'], job['failedCount']),
                             ('complete', 2 * len(work), 2 * len(work), 8))
            self.assertEqual(calls, [(1, (100, 100), True, False)] * len(work)
                             + [(1, (100, 100), False, False)] * len(work))
            latest = audit_state()
            for key in (feature_id, second_id):
                round_id = latest['featureRuns'][key]['id']
                self.assertNotEqual(round_id, both['featureRuns'][key]['id'])
                self.assertEqual(latest['executions'][round_id]['protocolVersion'], 'target_only_v1')
            self.assertEqual({name: path.read_bytes() for name, path in work.items()}, before)

    def test_feature_stale_after_target_or_definition_changes(self):
        selection = self.add_reference_sample()
        feature_id = edit_feature(self.run, {**FEATURE, 'reference': selection})['id']
        update = {**FEATURE, 'featureId': feature_id, 'reference': selection}
        with patch('dataset_pipeline.tag_audit.observe_feature', return_value=PRESENT):
            def scan():
                audit_run(self.run, self.options, lambda *_: None, feature_id)
                return audit_view(self.run)['findings'][0]['id']

            def assert_stale(fid):
                finding, = audit_view(self.run)['findings']
                self.assertEqual((finding['id'], finding['status']), (fid, 'stale'))
                with self.assertRaises(ValueError):
                    edit_audit(self.run, {'action': 'apply_audit', 'ids': [fid]})

            fid = scan()
            path = asset(self.run.directory, self.candidate['tag']['image'])
            Image.new('RGB', (110, 110), 'white').save(path)
            assert_stale(fid)
            fid = scan()
            edit_feature(self.run, {**update, 'description': '更新后的可观察细节'})
            assert_stale(fid)
            fid = scan()
            self.run.data['tag_audit']['featureRuns'][feature_id].pop('input')
            assert_stale(fid)
            fid = scan()
            _, reference = self.run.locate(selection['source'], selection['candidate'])
            reference_path = asset(self.run.directory, reference['tag']['image'])
            Image.new('RGB', (90, 45), 'cyan').save(reference_path)
            assert_stale(fid)
            with self.assertRaises(ValueError):
                audit_run(self.run, self.options, lambda *_: None, feature_id)
            edit_feature(self.run, update)
            fid = scan()
            self.run.edit_tags([(selection['source'], selection['candidate'])],
                               {'mode': 'remove', 'tags': ['white shirt']})
            assert_stale(fid)
            self.run.edit_tags([(selection['source'], selection['candidate'])],
                               {'mode': 'add', 'tags': ['white shirt']})
            fid = scan()
            self.run.edit_tags([(self.source['id'], self.candidate['id'])],
                               {'mode': 'add', 'tags': ['white_shirt']})
            assert_stale(fid)
            self.assertEqual(self.candidate['tag']['tags'].count('white shirt'), 1)

    def test_ignored_feature_survives_rescans_and_other_features_preserve_undo(self):
        feature_data = {**FEATURE, 'reference': self.add_reference_sample()}
        one = edit_feature(self.run, feature_data)['id']
        two = edit_feature(self.run, {**feature_data, 'name': '红色蝴蝶结', 'tag': 'red bow'})['id']
        with patch('dataset_pipeline.tag_audit.observe_feature', return_value=PRESENT):
            def scan(feature_id):
                audit_run(self.run, self.options, lambda *_: None, feature_id)
                finding, = [f for f in audit_view(self.run)['findings'] if f['feature']['id'] == feature_id]
                return finding

            finding = scan(one)
            edit_audit(self.run, {'action': 'ignore_audit', 'ids': [finding['id']]})
            other = scan(two)
            edit_audit(self.run, {'action': 'apply_audit', 'ids': [other['id']]})
            batch = self.run.data['tag_audit']['batches'][-1]['id']
            self.run = Run.load(self.run.directory)
            ignored = scan(one)
            self.assertEqual((ignored['status'], ignored['id']), ('ignored', finding['id']))
            edit_audit(self.run, {'action': 'undo_audit', 'batch': batch})
            self.assertEqual(self.run.tag_file(self.candidate['tag']).read_bytes(), self.caption.read_bytes())
            edit_feature(self.run, {'action': 'delete_feature', 'featureId': one})
            self.assertEqual(next(f for f in audit_view(self.run)['findings'] if f['feature']['id'] == one)['status'],
                             'stale')
