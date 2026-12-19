"""合成参考图与模拟兼容接口，检查两阶段实际请求内容和外发边界。"""
import io
import json
import unittest
from unittest.mock import patch

from PIL import Image

from tools.training_prompts import analyze_triggers, describe_reference


class TrainingPromptTests(unittest.TestCase):
    def setUp(self):
        self.local = {'provider': 'local', 'options': {'endpoint': 'http://127.0.0.1:1234/v1', 'model': 'local'}}
        options = {'endpoint': 'https://example.invalid/v1', 'model': 'remote'}
        self.external = {'provider': 'external', 'options': options,
                         'externalConsent': {**options, 'sfwConfirmed': True}}
        mock = patch('requests.Session.post')
        self.post = mock.start()
        self.addCleanup(mock.stop)
        self.post.return_value.status_code = 200

    def respond(self, content):
        self.post.return_value.json.return_value = {'choices': [{'message': {'content': json.dumps(content)}}]}

    def test_reference_image_then_text_only_analysis(self):
        image = io.BytesIO()
        Image.new('RGB', (12, 10), 'red').save(image, 'PNG')
        tags = ['rating:g', 'blue hair', 'white shirt', 'ribbon', 'standing']
        self.respond({'description': '蓝发，白衬衫，丝带。'})
        description = describe_reference(image, tags, self.local)
        content = self.post.call_args.kwargs['json']['messages'][0]['content']
        self.assertTrue(content[1]['image_url']['url'].startswith('data:image/png;base64,'))
        self.assertNotIn('blue hair', content[0]['text'])

        self.respond({'appearance': ['Blue_hair', 'invented', 'solo', 'white background', 'standing'],
                      'clothing': ['blue hair', 'white shirt'], 'accessories': ['ribbon']})
        counts = [{'tag': tag, 'count': 3} for tag in tags + ['white background', 'solo']]
        options = self.external['options']
        data = {**self.external, 'externalConsent': {**options, 'textConfirmed': True}}
        result = analyze_triggers(counts, 4, tags, description, data)
        prompt = self.post.call_args.kwargs['json']['messages'][0]['content']
        self.assertIsInstance(prompt, str)
        self.assertNotIn('rating:g', prompt)
        self.assertNotIn('data:image', prompt)
        sent = json.loads(prompt.splitlines()[-1])
        self.assertEqual(sent['reference_tags'], tags[1:])
        self.assertEqual(sent['description'], description)
        self.assertEqual(sent['frequencies']['blue hair'], 3)
        self.assertEqual(result, {'appearance': ['blue hair'], 'clothing': ['white shirt'], 'accessories': ['ribbon']})

    def test_rejects_remote_without_matching_consent_or_eligible_reference(self):
        for overrides, tags in [
            ({'provider': 'local'}, []),
            ({'externalConsent': None}, []),
            ({'options': {**self.external['options'], 'model': 'changed'}}, []),
            ({'credential': {'endpoint': 'https://other.invalid', 'apiKey': 'example'}}, []),
            ({'externalFilter': {'ratings': ['rating:g']}}, ['rating:s']),
            ({'externalFilter': {'all': True}}, ['rating:e']),
        ]:
            with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                describe_reference(None, tags, {**self.external, **overrides})
        with self.assertRaises(ValueError):
            analyze_triggers([{'tag': 'blue hair', 'count': 1}], 1, ['blue hair'], '蓝发', self.external)
        self.post.assert_not_called()
