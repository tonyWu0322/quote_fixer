"""
quote_fixer 测试。
"""
import sys
from pathlib import Path

# 允许 `python -m unittest` 在项目根目录运行
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import unittest

from quote_fixer import fix_text, QuoteFixer


class TestBasicFix(unittest.TestCase):
    def test_chinese_double(self):
        # 中文场景下的直双引号
        text = '他说: "今天天气真好"。'
        out = fix_text(text)
        self.assertNotIn('"', out)
        # 中文风格使用弯引号
        self.assertIn('\u201C', out)
        self.assertIn('\u201D', out)

    def test_english_double(self):
        # 英文场景下的直双引号
        text = 'He said: "hello world".'
        out = fix_text(text)
        self.assertNotIn('"', out)
        self.assertIn('\u201C', out)
        self.assertIn('\u201D', out)

    def test_double_left_quotes_chinese(self):
        # AI 常见:双左引号
        text = '"今天"他说"很好"'
        out = fix_text(text)
        # 检查没有连续双左
        self.assertNotIn('\u201C\u201C', out)
        self.assertNotIn('\u201D\u201D', out)
        # 引号数量配对
        self.assertEqual(out.count('\u201C'), out.count('\u201D'))

    def test_double_right_quotes(self):
        # 全部右引号
        text = '"今天"他说"很好"'
        out = fix_text(text)
        self.assertEqual(out.count('\u201C'), out.count('\u201D'))

    def test_single_quotes_in_english(self):
        text = "It's a 'test' for quotes."
        out = fix_text(text)
        # 应该有弯单引号
        self.assertIn('\u2018', out)
        self.assertIn('\u2019', out)
        # 不应有直单引号
        self.assertNotIn("'", out)

    def test_already_curly_kept(self):
        # 已经是弯引号,不应该被改坏
        text = '他说\u201C你好\u201D。'
        out = fix_text(text)
        self.assertIn('\u201C你好\u201D', out)

    def test_corner_bracket(self):
        # CJK 角引号风格
        text = '他说: "今天天气真好"。'
        out = fix_text(text, cjk_style='corner')
        self.assertIn('\u300C', out)
        self.assertIn('\u300D', out)
        self.assertNotIn('\u201C', out)
        self.assertNotIn('\u201D', out)

    def test_quote_balance(self):
        # 配对正确
        text = '"a" and "b" and "c"'
        out = fix_text(text)
        self.assertEqual(out.count('\u201C'), out.count('\u201D'))
        self.assertEqual(out.count('\u201C'), 3)

    def test_no_quotes(self):
        # 没有引号
        text = 'Just a normal sentence with no quotes.'
        out = fix_text(text)
        self.assertEqual(out, text)

    def test_cjk_detection(self):
        # 引号周围有 CJK 字符,应使用 CJK 风格
        text = '"中文"和"English"'
        out = fix_text(text)
        # 应该都是弯引号
        self.assertIn('\u201C', out)
        self.assertIn('\u201D', out)

    def test_quote_with_punctuation(self):
        # 引号 + 标点
        text = '"你好,世界!"他说。'
        out = fix_text(text)
        self.assertIn('\u201C', out)
        self.assertIn('\u201D', out)

    def test_mixed_curly_and_straight(self):
        # 弯直混用:外层弯引号+内层直引号
        text = '他说\u201C"你好\u201D"。'
        out = fix_text(text)
        # 配对仍然平衡
        self.assertEqual(out.count('\u201C'), out.count('\u201D'))
        # 没有剩余直引号
        self.assertNotIn('"', out)
        self.assertNotIn("'", out)

    def test_paragraphs_preserved(self):
        text = '"第一段"\n"第二段"'
        out = fix_text(text)
        # 段落边界保留
        self.assertIn('\n', out)
        lines = out.split('\n')
        self.assertEqual(len(lines), 2)

    def test_french_guillemets(self):
        # 法文引号归一
        text = 'Il a dit \u00ABbonjour\u00BB.'
        out = fix_text(text)
        self.assertNotIn('\u00AB', out)
        self.assertIn('\u201C', out)


class TestAIOutputScenarios(unittest.TestCase):
    def test_chatgpt_chinese(self):
        """模拟 ChatGPT 风格的中文输出"""
        text = (
            '"机器学习是人工智能的一个分支。"他说,"'
            '它通过算法和模型,让计算机能够从数据中学习规律。"\n'
            '"深度学习"是机器学习的一个子领域,它使用'
            '"神经网络"来处理复杂的问题。'
        )
        out = fix_text(text)
        # 配对正确
        self.assertEqual(out.count('\u201C'), out.count('\u201D'))
        # 没有连续双左/双右
        self.assertNotIn('\u201C\u201C', out)
        self.assertNotIn('\u201D\u201D', out)

    def test_nested_quotes(self):
        """嵌套引号"""
        text = '"他说: \'你好\'"'
        out = fix_text(text)
        # 应该有外双 + 内单
        self.assertGreaterEqual(out.count('\u201C'), 1)
        self.assertGreaterEqual(out.count('\u201D'), 1)
        self.assertGreaterEqual(out.count('\u2018'), 1)
        self.assertGreaterEqual(out.count('\u2019'), 1)


class TestQuoteFixerClass(unittest.TestCase):
    def test_fixer_run(self):
        fixer = QuoteFixer()
        out = fixer.run('"hello"')
        self.assertIn('\u201C', out)

    def test_fixer_cjk_style(self):
        fixer = QuoteFixer(cjk_style='corner')
        out = fixer.run('"中文"')
        self.assertIn('\u300C', out)

    def test_fixer_streaming(self):
        fixer = QuoteFixer()
        out1 = fixer.feed('"hello')
        self.assertEqual(out1, '')  # 没有换行,缓冲
        out2 = fixer.feed(' world"\n')
        self.assertIn('\u201C', out2)

    def test_skip_code_block(self):
        """代码块里的引号不应被改"""
        text = (
            '描述: "你好"代码:\n'
            '```python\n'
            'print("hi")\n'
            'name = \'alice\'\n'
            '```\n'
            '又说 "再见".'
        )
        out = fix_text(text)
        # 代码块内仍为直引号
        self.assertIn('print("hi")', out)
        self.assertIn("name = 'alice'", out)
        # 代码块外变为弯引号
        self.assertIn('“你好”', out)
        self.assertIn('“再见”', out)

    def test_skip_inline_code(self):
        """行内代码里的引号不应被改"""
        text = '试试 `print("x")` 还有 "正确" 的引号。'
        out = fix_text(text)
        self.assertIn('`print("x")`', out)
        self.assertIn('“正确”', out)

    def test_skip_code_off(self):
        """skip_code=False 时代码块也修"""
        text = '```\nprint("x")\n```\n说"你好"'
        out = fix_text(text, skip_code=False)
        # 代码块内被改
        self.assertIn('print(“x”)', out)
        # 代码块外也改
        self.assertIn('“你好”', out)

    def test_corner_quote_around_cjk(self):
        """corner 风格 + CJK 上下文"""
        text = '"中文"和"英文"'
        out = fix_text(text, cjk_style='corner')
        # 都是 CJK 上下文,都该用「」
        self.assertIn('「中文」', out)
        self.assertIn('「英文」', out)


if __name__ == '__main__':
    unittest.main(verbosity=2)
