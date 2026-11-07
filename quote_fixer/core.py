"""
quote_fixer.core
================
引号修复核心逻辑。

设计思路
--------
AI 输出的文本中常出现以下引号问题:
  1. 全部使用直引号 " ' 而非弯引号 " " ' '
  2. 双左引号 " " ... " " (常见于中文 AI 文本)
  3. 双右引号 " " ... " " (常见于英文 AI 文本)
  4. 已知弯引号与直引号混用,风格不统一

本模块用"占位符 + 栈式配对"的方法修复:
  - Step 0: 把所有已知的引号字符(无论开闭)归一为带"开闭/单双"信息的占位符
  - Step A: 用栈式奇偶配对决定直引号的开闭角色
  - Step B: 修复 AI 常见的"双开/双闭"模式
  - Step C: 跨段平衡(简单情况)
  - Step D: 根据上下文(中/英)渲染最终的左右弯引号

可选:跳过 Markdown 代码块(默认开启)
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

# ---------------------------------------------------------------------------
# 占位符 (使用 Unicode Private Use Area,确保不和原文冲突)
# ---------------------------------------------------------------------------
_OD = '\uE000'  # open double    (已知双开)
_CD = '\uE001'  # close double   (已知双闭)
_OS = '\uE002'  # open single    (已知单开)
_CS = '\uE003'  # close single   (已知单闭)
_SD = '\uE004'  # straight double (直双,待定)
_SS = '\uE005'  # straight single (直单,待定)

_PLACEHOLDERS: tuple[str, ...] = (_OD, _CD, _OS, _CS, _SD, _SS)

# 已知引号 → 占位符(已经编码了开/闭 + 单/双)
_KNOWN_QUOTES: dict[str, str] = {
    # 英文/通用 双
    '\u201C': _OD,  # "
    '\u201D': _CD,  # "
    # 英文/通用 单
    '\u2018': _OS,  # '
    '\u2019': _CS,  # '
    # CJK 角引号 双
    '\u300C': _OD,  # 「
    '\u300D': _CD,  # 」
    # CJK 嵌套 单
    '\u300E': _OS,  # 『
    '\u300F': _CS,  # 』
    # 法/俄/德 guillemets 双
    '\u00AB': _OD,  # «
    '\u00BB': _CD,  # »
    # 德文下双
    '\u201E': _OD,  # „
    # 单下
    '\u201A': _OS,  # ‚
    '\u201B': _CS,  # ‛
    # 中式直立双
    '\u301D': _OD,  # 〝
    '\u301E': _CD,  # 〞
    # 重音符(常被当开单引号)
    '\u0060': _OS,  # `
}

# ---------------------------------------------------------------------------
# 字符类型检测
# ---------------------------------------------------------------------------
def _is_cjk_char(ch: str) -> bool:
    """判断字符是否属于 CJK 文字。"""
    if not ch:
        return False
    cp = ord(ch)
    return (
        0x4E00 <= cp <= 0x9FFF        # CJK Unified Ideographs
        or 0x3400 <= cp <= 0x4DBF     # CJK Ext A
        or 0x20000 <= cp <= 0x2A6DF   # CJK Ext B
        or 0x2A700 <= cp <= 0x2B73F   # CJK Ext C
        or 0x2B740 <= cp <= 0x2B81F   # CJK Ext D
        or 0x3040 <= cp <= 0x30FF     # Hiragana + Katakana
        or 0xAC00 <= cp <= 0xD7AF     # Hangul Syllables
        or 0x3000 <= cp <= 0x303F     # CJK Symbols and Punctuation
        or 0xFF00 <= cp <= 0xFFEF     # Fullwidth Forms
    )


def _style_at(text: str, idx: int) -> Literal['cjk', 'ascii']:
    """
    根据 idx 位置的上下文判断该处应该用 CJK 风格引号还是 ASCII 风格引号。
    策略:看左右最近一个非空白字符是否为 CJK。
    """
    j = idx - 1
    while j >= 0 and text[j] in ' \t':
        j -= 1
    if j >= 0 and text[j] not in _PLACEHOLDERS and _is_cjk_char(text[j]):
        return 'cjk'
    k = idx + 1
    while k < len(text) and text[k] in ' \t':
        k += 1
    if k < len(text) and text[k] not in _PLACEHOLDERS and _is_cjk_char(text[k]):
        return 'cjk'
    return 'ascii'


# ---------------------------------------------------------------------------
# 归一化:把已知引号映射为占位符
# ---------------------------------------------------------------------------
def _normalize(text: str) -> str:
    out: list[str] = []
    for ch in text:
        if ch in _KNOWN_QUOTES:
            out.append(_KNOWN_QUOTES[ch])
        elif ch == '"':
            out.append(_SD)
        elif ch == "'":
            out.append(_SS)
        else:
            out.append(ch)
    return ''.join(out)


# ---------------------------------------------------------------------------
# 段落级处理
# ---------------------------------------------------------------------------
def _fix_paragraph(para: str, cjk_style: str) -> str:
    # Step 0: 归一化已知引号为占位符
    chars: list[str] = list(_normalize(para))

    # Step A: 栈式配对决定直引号的开/闭角色
    sd_positions = [i for i, c in enumerate(chars) if c == _SD]
    sd_stack: list[int] = []
    for pos in sd_positions:
        if sd_stack:
            chars[pos] = _CD
            sd_stack.pop()
        else:
            chars[pos] = _OD
            sd_stack.append(pos)

    ss_positions = [i for i, c in enumerate(chars) if c == _SS]
    ss_stack: list[int] = []
    for pos in ss_positions:
        if ss_stack:
            chars[pos] = _CS
            ss_stack.pop()
        else:
            chars[pos] = _OS
            ss_stack.append(pos)

    s = ''.join(chars)

    # Step B: 修复 AI 常见的"双开/双闭"模式
    # 形如 "  " (中间可有空白) → 第二个改成对应闭
    s = re.sub(
        _OD + r'([ \t]*)' + _OD,
        lambda m: _OD + m.group(1) + _CD,
        s,
    )
    s = re.sub(
        _CD + r'([ \t]*)' + _CD,
        lambda m: _CD + m.group(1) + _OD,
        s,
    )
    s = re.sub(
        _OS + r'([ \t]*)' + _OS,
        lambda m: _OS + m.group(1) + _CS,
        s,
    )
    s = re.sub(
        _CS + r'([ \t]*)' + _CS,
        lambda m: _CS + m.group(1) + _OS,
        s,
    )

    # Step C: 渲染
    return _render(s, cjk_style)


# ---------------------------------------------------------------------------
# 渲染:占位符 → 实际引号
# ---------------------------------------------------------------------------
def _render(text: str, cjk_style: str) -> str:
    result: list[str] = []
    for i, ch in enumerate(text):
        if ch not in _PLACEHOLDERS:
            result.append(ch)
            continue
        style = _style_at(text, i)
        is_double = ch in (_OD, _CD)
        is_open = ch in (_OD, _OS)
        result.append(_pick_quote(is_open, is_double, style, cjk_style))
    return ''.join(result)


def _pick_quote(is_open: bool, is_double: bool,
                style: str, cjk_style: str) -> str:
    """
    根据开/闭、单/双、上下文风格、cjk_style 选择具体字符。
    cjk_style:
      - 'curly'  → " " ' '  (GB/T 15834 标准)
      - 'corner' → 「 」 『 』 (CJK 角引号)
    """
    if style == 'cjk' and cjk_style == 'corner':
        if is_double:
            return '\u300C' if is_open else '\u300D'   # 「 」
        return '\u300E' if is_open else '\u300F'       # 『 』

    # 默认 curly (Unicode 左右弯引号,中英文都用)
    if is_double:
        return '\u201C' if is_open else '\u201D'       # " "
    return '\u2018' if is_open else '\u2019'           # ' '


# ---------------------------------------------------------------------------
# 公开 API
# ---------------------------------------------------------------------------
@dataclass
class QuoteFixer:
    """
    可配置状态的引号修复器。

    使用:
        fixer = QuoteFixer(cjk_style='curly')
        out = fixer.feed(text)             # 一次喂一段
        out = fixer.feed_paragraph(para)   # 段落级(保留段落边界)
        out = fixer.finish()               # 收尾
    或直接:
        out = QuoteFixer(cjk_style='curly').run(text)
    """
    cjk_style: Literal['curly', 'corner'] = 'curly'
    _buffer: str = field(default='', init=False, repr=False)

    # 一次性处理整段文本
    def run(self, text: str) -> str:
        out_paragraphs: list[str] = []
        for para in text.split('\n'):
            out_paragraphs.append(_fix_paragraph(para, self.cjk_style))
        return '\n'.join(out_paragraphs)

    # 增量流式
    def feed(self, chunk: str) -> str:
        self._buffer += chunk
        if '\n' in self._buffer:
            head, _, self._buffer = self._buffer.partition('\n')
            return _fix_paragraph(head, self.cjk_style)
        return ''

    def feed_paragraph(self, para: str) -> str:
        return _fix_paragraph(para, self.cjk_style)

    def finish(self) -> str:
        if not self._buffer:
            return ''
        last, self._buffer = self._buffer, ''
        return _fix_paragraph(last, self.cjk_style)


def fix_text(text: str, cjk_style: Literal['curly', 'corner'] = 'curly',
             skip_code: bool = True) -> str:
    """
    修复文本中的引号。

    Args:
        text: 输入文本
        cjk_style: 中文风格
            - 'curly'  (默认) → " " ' '
            - 'corner'         → 「 」 『 』
        skip_code: 是否跳过 Markdown 代码块(``` 包围的代码、4 空格缩进代码、
                   行内 `code`)。默认 True。

    Returns:
        修复后的文本
    """
    if not skip_code:
        return QuoteFixer(cjk_style=cjk_style).run(text)

    # 分行,识别代码块并跳过
    lines = text.split('\n')
    in_code_block = False
    out_lines: list[str] = []
    for line in lines:
        stripped = line.lstrip()
        if stripped.startswith('```') or stripped.startswith('~~~'):
            # 代码块边界
            in_code_block = not in_code_block
            out_lines.append(line)
            continue
        if in_code_block:
            out_lines.append(line)
            continue
        # 缩进代码块(Markdown: 4 空格或 Tab)
        if line.startswith('    ') or line.startswith('\t'):
            out_lines.append(line)
            continue
        # 行内 `code` 保护
        out_lines.append(_protect_inline_code(line, cjk_style))
    return '\n'.join(out_lines)


_INLINE_CODE_RE = re.compile(r'`[^`\n]+`')
_PROTECT_OPEN = '\uE010'   # 不可与引号占位符冲突
_PROTECT_CLOSE = '\uE011'


def _protect_inline_code(line: str, cjk_style: str) -> str:
    """
    对一行中的行内代码 `foo` 内的引号不修复。
    实现:把行内 code 用占位符 `\uE010NNNN\uE011` 替换,处理后再还原。
    """
    placeholders: list[str] = []

    def repl(m: re.Match) -> str:
        placeholders.append(m.group(0))
        return f'{_PROTECT_OPEN}{len(placeholders)-1:04d}{_PROTECT_CLOSE}'

    masked = _INLINE_CODE_RE.sub(repl, line)
    fixed = _fix_paragraph(masked, cjk_style)
    for i, code in enumerate(placeholders):
        fixed = fixed.replace(f'{_PROTECT_OPEN}{i:04d}{_PROTECT_CLOSE}', code)
    return fixed
