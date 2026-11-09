"""
共享用例集测试。

用例数据在 tests/fixtures/quotes.json,TypeScript 侧(obsidian-plugin/tests/core.test.ts)
跑的是同一份文件 —— 两种实现必须给出完全一致的结果。
"""
import json
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from quote_fixer import fix_text

FIXTURE = Path(__file__).resolve().parent / 'fixtures' / 'quotes.json'
_QUOTE_CHARS_RE = re.compile(r'[“”‘’「」『』"\']')


class TestSharedFixtures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = json.loads(FIXTURE.read_text(encoding='utf-8'))
        cls.cases = data['cases']

    def test_fixture_not_empty(self):
        self.assertGreaterEqual(len(self.cases), 30)

    def test_shared_cases(self):
        for case in self.cases:
            with self.subTest(case=case['name']):
                out = fix_text(case['input'], **case.get('options', {}))
                self.assertEqual(out, case['expected'])

    def test_idempotent(self):
        for case in self.cases:
            with self.subTest(case=case['name']):
                once = fix_text(case['input'], **case.get('options', {}))
                twice = fix_text(once, **case.get('options', {}))
                self.assertEqual(twice, once)

    def test_body_unchanged(self):
        """除了引号,正文(包含空白)不应有任何改动。"""
        def strip(s: str) -> str:
            return _QUOTE_CHARS_RE.sub('', s)

        for case in self.cases:
            with self.subTest(case=case['name']):
                out = fix_text(case['input'], **case.get('options', {}))
                self.assertEqual(strip(out), strip(case['input']))


if __name__ == '__main__':
    unittest.main(verbosity=2)
