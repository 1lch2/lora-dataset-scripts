"""检查裁切证据与训练图检测的坐标边界。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from core.dataset_pipeline.audit_geometry import framing_evidence, needs_detection
from core.dataset_pipeline.core import DEFAULTS, asset, run_lock
from core.dataset_pipeline.datasets import import_sources


class AuditGeometryTests(unittest.TestCase):
    def test_pose_distinguishes_waist_edge_from_unreliable_hips_and_visible_knees(self):
        points = [[0, 0, 0] for _ in range(18)]
        points[2], points[5] = [30, 40, .75], [70, 42, .7]
        points[8], points[11] = [37, 94, .6], [66, 92, .65]
        person = {'score': .75, 'box': [10, 0, 90, 100], 'points': points}
        source = {'working_size': [100, 100], 'detection': {'persons': [person], 'heads': [
            {'box': [40, 5, 60, 25], 'score': .9},
        ]}}
        candidate = {'box': None}
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'waist_edge')
        person['score'] = .9
        points[8][2], points[11][2] = .27, .35
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'legs_uncertain')
        points[9], points[12] = [30, 78, .71], [70, 81, .68]
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'knees_only')

    def test_feet_inside_requires_both_feet_and_allows_clipped_toe(self):
        points = [[0, 0, 0] for _ in range(24)]
        for i in (10, 13, 18, 19, 20, 21, 22, 23):
            points[i] = [40 if i in (13, 18, 19, 20) else 60, 80, .7]
        person = {'score': .95, 'box': [20, 0, 80, 100], 'points': points}
        source = {'working_size': [100, 100], 'detection': {'persons': [person], 'heads': [
            {'box': [40, 5, 60, 25], 'score': .9},
        ]}}
        candidate = {'box': [0, 0, 100, 85]}
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'feet_inside')
        points[22] = [60, 89, .93]
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'neutral')
        points[22] = [60, 80, .1]
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'neutral')
        points[22] = [60, 80, .7]
        points[4] = [45, 93, .92]
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'conflict')

    def test_crop_outside_landmark_and_unrelated_head(self):
        points = [[0, 0, 0] for _ in range(18)]
        points[10] = [54, 94, .94]
        points[13] = [53, 80, .91]
        person = {'score': .95, 'box': [40, 0, 90, 100], 'points': points}
        source = {'working_size': [100, 100], 'detection': {'persons': [person], 'heads': [
            {'box': [50, 10, 60, 20], 'score': .96},
            {'box': [0, 0, 10, 10], 'score': .93},
        ]}}
        candidate = {'box': [30, 0, 100, 85]}
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'conflict')
        # 不可靠的脚踝和裁框以外另一人的头不能作为删除依据。
        points[10][2] = .1
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'review')
        points[10] = [60, 79, .91]
        self.assertEqual(framing_evidence(None, source, candidate)[0], 'neutral')

    def test_imported_image_review_does_not_leak_to_replacement_or_crop_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / 'input' / 'character'
            folder.mkdir(parents=True)
            Image.new('RGB', (100, 100), 'white').save(folder / 'a.png')
            (folder / 'a.txt').write_text('1girl, upper body', encoding='utf-8')
            table = root / 'tags.csv'
            table.write_text('name,category\nfull_body,0\n', encoding='utf-8')
            config = {**DEFAULTS, 'input_dir': str(folder.parent), 'run_dir': str(root / 'run'),
                      'output_dir': str(root / 'output'), 'crop_mode': 'prepared', 'import_captions': True,
                      'min_area': 1, 'tags_csv': str(table)}
            run, errors = import_sources(config)
            self.assertEqual(errors, [])
            source = next(iter(run.data['sources'].values()))
            candidate = source['candidates'][0]
            path = asset(run.directory, candidate['tag']['image'])
            detected = {'persons': [{'box': [10, 0, 90, 100], 'score': .93, 'points': []}], 'heads': []}
            empty = {'persons': [], 'heads': []}
            with run_lock(run.directory), patch('core.dataset_pipeline.vision.detect', side_effect=[detected, empty]):
                self.assertTrue(needs_detection(run, source, candidate))
                self.assertEqual(framing_evidence(run, source, candidate)[0], 'review')
                self.assertFalse(needs_detection(run, source, candidate))
                Image.new('RGB', (90, 90), 'blue').save(path)
                self.assertEqual(framing_evidence(run, source, candidate)[0], 'neutral')
            self.assertEqual(source['detection'], empty)
            self.assertTrue(run.current_tag(source, candidate))
