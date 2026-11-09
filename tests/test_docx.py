"""
docx 处理测试。

重点验证:Word 里一个段落常常横跨多个 run(格式不同就拆 run),
引号修复必须按整段配对,并且不能破坏 run 级别的格式。
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:
    from docx import Document
    HAVE_DOCX = True
except ImportError:
    HAVE_DOCX = False

from quote_fixer.docx_utils import fix_docx


@unittest.skipUnless(HAVE_DOCX, '需要 python-docx')
class TestFixDocx(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'sample.docx'

    def tearDown(self):
        self.tmp.cleanup()

    def _make_doc(self):
        doc = Document()
        p = doc.add_paragraph()
        p.add_run('他说')
        r2 = p.add_run('"今天')
        r2.bold = True
        r3 = p.add_run('很好"')
        r3.italic = True
        doc.add_paragraph('普通段落 "hello" 结束。')
        doc.save(str(self.path))

    def test_cross_run_quote(self):
        self._make_doc()
        changes = fix_docx(self.path, in_place=True)
        self.assertGreater(changes, 0)
        doc = Document(str(self.path))
        runs = [(r.text, r.bold, r.italic) for r in doc.paragraphs[0].runs]
        self.assertEqual(runs[0][0], '他说')
        self.assertEqual(runs[1][0], '“今天')
        self.assertTrue(runs[1][1], '加粗格式应保留')
        self.assertEqual(runs[2][0], '很好”')
        self.assertTrue(runs[2][2], '斜体格式应保留')
        self.assertIn('“hello”', doc.paragraphs[1].text)

    def test_idempotent(self):
        self._make_doc()
        fix_docx(self.path, in_place=True)
        first = Document(str(self.path)).paragraphs[0].text
        changes = fix_docx(self.path, in_place=True)
        second = Document(str(self.path)).paragraphs[0].text
        self.assertEqual(changes, 0)
        self.assertEqual(first, second)

    def test_out_file(self):
        self._make_doc()
        out = self.path.with_name('out.docx')
        fix_docx(self.path, out=out)
        self.assertTrue(out.exists())
        self.assertIn('“hello”', Document(str(out)).paragraphs[1].text)
        # 原文件不变
        self.assertIn('"hello"', Document(str(self.path)).paragraphs[1].text)


if __name__ == '__main__':
    unittest.main(verbosity=2)
