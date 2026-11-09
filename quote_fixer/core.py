"""
quote_fixer.core
================
引号修复核心逻辑。

设计思路
--------
AI 输出的文本中常出现以下引号问题:
  1. 全部使用直引号 " ' 而非弯引号 “ ” ‘ ’
  2. 双左引号 “ “ ... “ “(中文 AI 文本常见)
  3. 双右引号 ” ” ... ” ”(英文 AI 文本常见)
  4. 已知弯引号与直引号混用,风格不统一

本模块与 Obsidian 插件(obsidian-plugin/src/core.ts)使用同一套算法:
  - Step 0: 把所有引号切成 token(已知引号自带开/闭信息,直引号待定)
  - Step 1: 用「带代价的最优搜索」(DFS + 记忆化)求解每个引号的开/闭角色
           代价模型能同时兼顾:保持已知引号、遵守上下文启发式、
           避免同类引号嵌套、删除 AI 多写的重复引号
  - Step 2: 按配对可行性剪枝,保证结果尽可能配平
  - Step 3: 根据上下文(CJK vs ASCII)与风格渲染最终字符

可选:跳过 Markdown 代码块(默认开启)、数学公式、YAML frontmatter。
"""
from __future__ import annotations

import re
import sys
from dataclasses import dataclass, field
from typing import Literal, Optional

# 递归深度保护:DFS 深度 = 段落内引号数量
sys.setrecursionlimit(max(sys.getrecursionlimit(), 10000))

CjkStyle = Literal['curly', 'corner', 'split', 'straight']

# ---------------------------------------------------------------------------
# 引号字符表
# ---------------------------------------------------------------------------
_KIND_DOUBLE = 'double'
_KIND_SINGLE = 'single'

_ROLE_OPEN = 'open'
_ROLE_CLOSE = 'close'


@dataclass(frozen=True)
class _KnownQuote:
    kind: str
    role: str


# 已知引号(已自带开/闭 + 单/双信息)
_KNOWN_QUOTES: dict[str, _KnownQuote] = {
    '“': _KnownQuote(_KIND_DOUBLE, _ROLE_OPEN),    # "
    '”': _KnownQuote(_KIND_DOUBLE, _ROLE_CLOSE),   # "
    '‘': _KnownQuote(_KIND_SINGLE, _ROLE_OPEN),    # '
    '’': _KnownQuote(_KIND_SINGLE, _ROLE_CLOSE),   # '
    '「': _KnownQuote(_KIND_DOUBLE, _ROLE_OPEN),    # 「
    '」': _KnownQuote(_KIND_DOUBLE, _ROLE_CLOSE),   # 」
    '『': _KnownQuote(_KIND_SINGLE, _ROLE_OPEN),    # 『
    '』': _KnownQuote(_KIND_SINGLE, _ROLE_CLOSE),   # 』
    '«': _KnownQuote(_KIND_DOUBLE, _ROLE_OPEN),    # «
    '»': _KnownQuote(_KIND_DOUBLE, _ROLE_CLOSE),   # »
    '„': _KnownQuote(_KIND_DOUBLE, _ROLE_OPEN),    # „
    '‚': _KnownQuote(_KIND_SINGLE, _ROLE_OPEN),    # ‚
    '‛': _KnownQuote(_KIND_SINGLE, _ROLE_CLOSE),   # ‛
    '〝': _KnownQuote(_KIND_DOUBLE, _ROLE_OPEN),   # 〝
    '〞': _KnownQuote(_KIND_DOUBLE, _ROLE_CLOSE),  # 〞
}

_STRAIGHT_DOUBLE = '"'
_STRAIGHT_SINGLE = "'"

_CORNER_CHARS = frozenset('「」『』')

# ---------------------------------------------------------------------------
# 代价模型
# ---------------------------------------------------------------------------
_COST = {
    'known_flip': 40,        # 违背已知引号(弯引号)自身角色
    'straight_flip': 6,      # 违背直引号的上下文启发式偏好
    'delete': 20,            # 删除一个重复引号
    'unmatched_close': 100,  # 闭引号找不到对应开引号
    'unclosed_open': 12,     # 段末仍未闭合的开引号
    'same_kind_nest': 25,    # 同类弯引号嵌套(双左引号的典型形态)
    'infeasible': 1_000_000,  # 违反配对可行性
}

_ASSIGN_APOS = 'apos'   # 英文撇号(渲染为 ')
_ASSIGN_DELETE = 'delete'

# ---------------------------------------------------------------------------
# 占位符:保护行内代码 / 行内公式(Unicode 私有区)
# ---------------------------------------------------------------------------
_MASK_OPEN = ''
_MASK_CLOSE = ''
_MASK_DIGITS = ''

_INLINE_CODE_RE = re.compile(r'(`+)([^`\n]*?)\1')
_INLINE_MATH_RE = re.compile(r'\$[^$\n]+\$')
# 行内 HTML 标签:<tag attr="value">
_INLINE_HTML_RE = re.compile(r'</?[A-Za-z][^<>\n]*>')
# Markdown 链接 / 图片的目标部分:[text](url "title") —— 标题里的引号是语法,不能动
_LINK_DEST_RE = re.compile(r'(\[[^\]\n]*\])\(([^)\n]*)\)')
_MASK_RE = re.compile(_MASK_OPEN + r'([' + _MASK_DIGITS + r']*)' + _MASK_CLOSE)


def _encode_mask(index: int) -> str:
    return _MASK_OPEN + ''.join(_MASK_DIGITS[int(d)] for d in str(index)) + _MASK_CLOSE


def _decode_mask(seq: str) -> int:
    return int(''.join(str(_MASK_DIGITS.index(ch)) for ch in seq))


def _restore_mask(text: str, mapping: list[str]) -> str:
    if not mapping:
        return text

    def repl(m: re.Match) -> str:
        n = _decode_mask(m.group(1))
        return mapping[n] if n < len(mapping) else m.group(0)

    return _MASK_RE.sub(repl, text)


# ---------------------------------------------------------------------------
# 字符工具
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


_ASCII_LETTER_RE = re.compile(r'[A-Za-z]')
_ASCII_ALNUM_RE = re.compile(r'[A-Za-z0-9]')


def _is_space(ch: str) -> bool:
    return ch in ' \t\n\r'


def _prev_significant(text: str, idx: int) -> Optional[str]:
    j = idx - 1
    while j >= 0:
        if not _is_space(text[j]):
            return text[j]
        j -= 1
    return None


def _next_significant(text: str, idx: int) -> Optional[str]:
    for j in range(idx, len(text)):
        if not _is_space(text[j]):
            return text[j]
    return None


# ---------------------------------------------------------------------------
# Token 与角色求解
# ---------------------------------------------------------------------------
@dataclass
class _Token:
    kind: str
    known: Optional[str]
    corner: bool
    start: int
    end: int


def _tokenize(text: str) -> list[_Token]:
    tokens: list[_Token] = []
    for i, ch in enumerate(text):
        known = _KNOWN_QUOTES.get(ch)
        if known is not None:
            tokens.append(_Token(known.kind, known.role, ch in _CORNER_CHARS, i, i + 1))
        elif ch == _STRAIGHT_DOUBLE:
            tokens.append(_Token(_KIND_DOUBLE, None, False, i, i + 1))
        elif ch == _STRAIGHT_SINGLE:
            tokens.append(_Token(_KIND_SINGLE, None, False, i, i + 1))
    return tokens


def _top_kind(stack: str) -> Optional[str]:
    if not stack:
        return None
    return _KIND_DOUBLE if stack[-1] in 'Dd' else _KIND_SINGLE


def _top_is_known(stack: str) -> bool:
    return bool(stack) and stack[-1] in 'DS'


def _pending_count(stack: str, kind: str) -> int:
    chars = 'Dd' if kind == _KIND_DOUBLE else 'Ss'
    return sum(1 for c in stack if c in chars)


def _solve_roles(tokens: list[_Token], text: str) -> list[str]:
    """
    求解每个引号的开/闭角色。

    代价模型(越小越好):
      - 保持已知引号原有角色:0
      - 直引号符合上下文启发式:0
      - 违背已知角色:+40(仅在必要时发生,用于修复双左/双右)
      - 同类弯引号嵌套:+25
      - 删除相邻重复引号:+20
      - 闭引号无对应开引号:+100
      - 段末未闭合:+12/个
    """
    n = len(tokens)
    # 预计算:每个位置之后还有多少个同类引号
    remaining: list[list[int]] = []
    for kind in (_KIND_DOUBLE, _KIND_SINGLE):
        rem = [0] * (n + 1)
        for i in range(n - 1, -1, -1):
            rem[i] = rem[i + 1] + (1 if tokens[i].kind == kind else 0)
        remaining.append(rem)

    def remaining_same_kind(i: int, kind: str) -> int:
        idx = 0 if kind == _KIND_DOUBLE else 1
        return remaining[idx][i + 1]

    memo: dict[tuple[int, str], tuple[float, tuple[str, ...]]] = {}

    def is_apostrophe_context(i: int) -> bool:
        tok = tokens[i]
        if tok.kind != _KIND_SINGLE:
            return False
        if not (tok.start > 0 and not _is_space(text[tok.start - 1])):
            return False
        prev = _prev_significant(text, tok.start)
        nxt = _next_significant(text, tok.end)
        return (
            prev is not None and bool(_ASCII_LETTER_RE.match(prev))
            and nxt is not None and bool(_ASCII_LETTER_RE.match(nxt))
        )

    def heuristic(i: int, stack: str) -> str:
        tok = tokens[i]
        if _top_kind(stack) == tok.kind:
            # 栈顶是已知弯引号 → 直引号更可能是"内层引号"(弯外直内)
            # 栈顶是直引号 → 按奇偶配对,当前应闭合
            return _ROLE_OPEN if _top_is_known(stack) else _ROLE_CLOSE

        prev = _prev_significant(text, tok.start)
        nxt = _next_significant(text, tok.end)
        attached = tok.start > 0 and not _is_space(text[tok.start - 1])

        if is_apostrophe_context(i):
            return _ASSIGN_APOS
        if (
            attached and prev is not None and bool(_ASCII_ALNUM_RE.match(prev))
            and not (nxt is not None and bool(_ASCII_LETTER_RE.match(nxt)))
        ):
            return _ROLE_CLOSE
        return _ROLE_OPEN

    def candidates(i: int, stack: str) -> list[tuple[str, int]]:
        tok = tokens[i]
        out: list[tuple[str, int]] = []
        if tok.known is not None:
            if tok.known == _ROLE_CLOSE and is_apostrophe_context(i):
                # 已知的右单引号,但实际是英文撇号(It's)—— 保持为撇号
                out.append((_ASSIGN_APOS, 0))
                out.append((_ROLE_CLOSE, _COST['straight_flip']))
                out.append((_ROLE_OPEN, _COST['known_flip']))
            else:
                out.append((tok.known, 0))
                out.append(
                    (_ROLE_CLOSE if tok.known == _ROLE_OPEN else _ROLE_OPEN,
                     _COST['known_flip'])
                )
        else:
            pref = heuristic(i, stack)
            out.append((pref, 0))
            if pref == _ASSIGN_APOS:
                out.append((_ROLE_OPEN, _COST['straight_flip']))
                out.append((_ROLE_CLOSE, _COST['straight_flip']))
            else:
                out.append(
                    (_ROLE_CLOSE if pref == _ROLE_OPEN else _ROLE_OPEN,
                     _COST['straight_flip'])
                )

        # 删除候选:
        #   a) 相邻的同类引号(AI 典型的"双引号"重复)
        #   b) 同类开引号已经挂着(典型的"双左引号")
        # 是否真的删除由配对可行性剪枝决定 —— 删掉之后仍能配平才会被选中。
        adjacent_dup = (
            i > 0
            and tokens[i - 1].kind == tok.kind
            and not text[tokens[i - 1].end:tok.start].strip()
        )
        if adjacent_dup or _pending_count(stack, tok.kind) > 0:
            out.append((_ASSIGN_DELETE, _COST['delete']))
        return out

    def dfs(i: int, stack: str) -> tuple[float, tuple[str, ...]]:
        if i == n:
            return (len(stack) * _COST['unclosed_open'], ())
        key = (i, stack)
        hit = memo.get(key)
        if hit is not None:
            return hit

        tok = tokens[i]
        pending = _pending_count(stack, tok.kind)
        remain = remaining_same_kind(i, tok.kind)
        best: tuple[float, tuple[str, ...]] = (float('inf'), ())

        for role, base_cost in candidates(i, stack):
            extra = base_cost
            next_stack = stack
            feasible = True
            if role == _ROLE_OPEN:
                # 同类嵌套只在"已知弯引号套已知弯引号"时视为错误(典型双左引号)
                if _top_kind(stack) == tok.kind and tok.known is not None:
                    extra += _COST['same_kind_nest']
                next_stack = stack + (
                    ('D' if tok.known else 'd')
                    if tok.kind == _KIND_DOUBLE
                    else ('S' if tok.known else 's')
                )
                if remain < pending + 1:
                    feasible = False
            elif role == _ROLE_CLOSE:
                if _top_kind(stack) != tok.kind:
                    extra += _COST['unmatched_close']
                else:
                    next_stack = stack[:-1]
                if pending < 1:
                    feasible = False
                if remain < pending - 1:
                    feasible = False
            else:
                # delete / apos:不影响栈
                if remain < pending:
                    feasible = False
            if not feasible:
                extra += _COST['infeasible']

            sub_cost, sub_roles = dfs(i + 1, next_stack)
            total = extra + sub_cost
            if total < best[0]:
                best = (total, (role,) + sub_roles)

        memo[key] = best
        return best

    return list(dfs(0, '')[1])


# ---------------------------------------------------------------------------
# 渲染
# ---------------------------------------------------------------------------
def _detect_cjk_context(text: str, pos: int) -> bool:
    left = _prev_significant(text, pos)
    if left and _is_cjk_char(left):
        return True
    # 从引号之后开始找,跳过引号自身
    right = _next_significant(text, pos + 1)
    if right and _is_cjk_char(right):
        return True
    return False


def _pick_quote(role: str, kind: str, block_text: str, pos: int,
                cjk_style: str) -> str:
    """
    根据开/闭、单/双、上下文风格、cjk_style 选择具体字符。
    cjk_style:
      - 'curly'   全角弯引号:中文“内容” 英文“content”
      - 'split'   中英分别:中文“内容” 英文"content"
      - 'straight' 半角直引号:全部"content"
      - 'corner'  CJK 角引号:中文「内容」 英文“content”
    """
    cjk = _detect_cjk_context(block_text, pos)
    is_open = role == _ROLE_OPEN

    # 角引号:只在中文语境使用,英文语境仍用全角弯引号
    if cjk_style == 'corner':
        if cjk:
            if kind == _KIND_DOUBLE:
                return '「' if is_open else '」'
            return '『' if is_open else '』'
        if kind == _KIND_DOUBLE:
            return '“' if is_open else '”'
        return '‘' if is_open else '’'

    # 中英分别:中文用全角弯引号,英文用半角直引号
    if cjk_style == 'split':
        if cjk:
            if kind == _KIND_DOUBLE:
                return '“' if is_open else '”'
            return '‘' if is_open else '’'
        if kind == _KIND_DOUBLE:
            return '"'
        return "'"

    # 半角直引号:一律用 " 和 '
    if cjk_style == 'straight':
        return '"' if kind == _KIND_DOUBLE else "'"

    # 默认:全角弯引号
    if kind == _KIND_DOUBLE:
        return '“' if is_open else '”'
    return '‘' if is_open else '’'


def _fix_block(body: str, cjk_style: str) -> str:
    """修复一个 Markdown 块(段落)内的引号。"""
    tokens = _tokenize(body)
    if not tokens:
        return body
    roles = _solve_roles(tokens, body)

    out: list[str] = []
    cursor = 0
    for tok, role in zip(tokens, roles):
        out.append(body[cursor:tok.start])
        cursor = tok.end
        if role == _ASSIGN_DELETE:
            continue
        if role == _ASSIGN_APOS:
            # 英文撇号:It’s / it's
            out.append('’' if cjk_style in ('curly', 'corner') else "'")
            continue
        # 角引号在 curly 模式下保持原样:那是用户主动选的写法
        if tok.corner and cjk_style == 'curly':
            out.append(body[tok.start])
            continue
        out.append(_pick_quote(role, tok.kind, body, tok.start, cjk_style))
    out.append(body[cursor:])
    return ''.join(out)


def fix_paragraph(text: str, cjk_style: str = 'curly') -> str:
    """
    把一段文本当作单个段落处理(不切分块、不做代码保护)。

    docx 处理用这个入口:Word 的一个段落可能横跨多个 run,
    先拼成整段再修,才不会配错引号。
    """
    return _fix_block(text, cjk_style)


# ---------------------------------------------------------------------------
# 行分类 / 块聚合
# ---------------------------------------------------------------------------
@dataclass
class _ContentLine:
    prefix: str
    body: str


_INDENT_RE = re.compile(r'^[ \t]*')
_QUOTE_PREFIX_RE = re.compile(r'^(>[ \t]?)')
_LIST_RE = re.compile(r'^([-*+]|\d{1,9}[.)])([ \t]+)')
_HEADING_RE = re.compile(r'^#{1,6}(\s|$)')
_TABLE_RE = re.compile(r'^\|')
_HR_RE = re.compile(r'^(-{3,}|\*{3,}|_{3,})$')


def _split_prefix(raw: str) -> _ContentLine:
    """去掉缩进 / 块引用 / 列表标记。"""
    rest = raw
    prefix = ''

    m = _INDENT_RE.match(rest)
    assert m is not None
    prefix += m.group(0)
    rest = rest[len(m.group(0)):]

    # 引用块标记(可多层)
    while True:
        m = _QUOTE_PREFIX_RE.match(rest)
        if not m:
            break
        prefix += m.group(1)
        rest = rest[len(m.group(1)):]
        m2 = _INDENT_RE.match(rest)
        assert m2 is not None
        prefix += m2.group(0)
        rest = rest[len(m2.group(0)):]

    # 列表标记
    m = _LIST_RE.match(rest)
    if m:
        prefix += m.group(0)
        rest = rest[len(m.group(0)):]

    return _ContentLine(prefix, rest)


def _starts_new_block(body: str) -> bool:
    """该行是否开启一个新的 Markdown 块。"""
    t = body.strip()
    if not t:
        return True
    if _HEADING_RE.match(t):
        return True
    if _LIST_RE.match(t):
        return True
    if _TABLE_RE.match(t):
        return True
    if _HR_RE.match(t):
        return True
    return False


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def fix_text(text: str,
             cjk_style: CjkStyle = 'curly',
             skip_code: bool = True,
             protect_math: bool = True,
             protect_frontmatter: bool = True,
             protect_html: bool = True) -> str:
    """
    修复文本中的引号。

    Args:
        text: 输入文本
        cjk_style: 中文风格
            - 'curly'  (默认) → “ ” ‘ ’
            - 'corner'         → 「 」 『 』
        skip_code: 是否跳过 Markdown 代码块(``` 围栏、缩进代码、行内 `code`)。默认 True。
        protect_math: 是否保护数学公式($$ 块 / $行内$)。默认 True。
        protect_frontmatter: 是否保护 YAML frontmatter。默认 True。
        protect_html: 是否保护 HTML(块 / 行内标签 / 注释)与链接标题。默认 True。

    Returns:
        修复后的文本
    """
    if not text:
        return text

    eol = '\r\n' if '\r\n' in text else '\n'
    lines = re.split(r'\r?\n', text)

    out: list[str] = [''] * len(lines)
    prefixes: list[str] = [''] * len(lines)
    bodies: list[str] = [''] * len(lines)
    maps: list[list[str]] = [[] for _ in lines]

    in_frontmatter = False
    fence: Optional[str] = None
    in_math = False
    in_html_comment = False
    in_html_block = False
    block: list[int] = []

    def flush_block() -> None:
        if not block:
            return
        joined = '\n'.join(bodies[i] for i in block)
        fixed = _fix_block(joined, cjk_style).split('\n')
        for k, line_idx in enumerate(block):
            piece = fixed[k] if k < len(fixed) else ''
            out[line_idx] = prefixes[line_idx] + _restore_mask(piece, maps[line_idx])
        block.clear()

    for i, raw in enumerate(lines):
        trimmed = raw.strip()

        # ---- YAML frontmatter ----
        if protect_frontmatter and i == 0 and trimmed == '---':
            in_frontmatter = True
            out[i] = raw
            continue
        if in_frontmatter:
            out[i] = raw
            if trimmed in ('---', '...'):
                in_frontmatter = False
            continue

        # ---- 代码围栏 ----
        if fence is not None:
            out[i] = raw
            if trimmed.startswith(fence):
                fence = None
            continue
        m = re.match(r'^(```+|~~~+)', trimmed)
        if m and skip_code:
            fence = m.group(1)
            out[i] = raw
            continue

        # ---- 数学块 ----
        if in_math:
            out[i] = raw
            if trimmed == '$$':
                in_math = False
            continue
        if protect_math and trimmed == '$$':
            in_math = True
            out[i] = raw
            continue

        # ---- HTML 注释 ----
        if protect_html:
            if in_html_comment:
                out[i] = raw
                if '-->' in trimmed:
                    in_html_comment = False
                continue
            if trimmed.startswith('<!--'):
                in_html_comment = '-->' not in trimmed
                out[i] = raw
                continue
            # ---- HTML 块(CommonMark: 以 <标签名 开头,到空行结束) ----
            if in_html_block:
                out[i] = raw
                if trimmed == '':
                    in_html_block = False
                continue
            if re.match(r'^<[A-Za-z]', trimmed):
                in_html_block = True
                out[i] = raw
                continue

        # ---- 缩进代码块(列表项的续行不算) ----
        if skip_code and re.match(r'^(?: {4}|\t)', raw):
            body = _split_prefix(raw).body
            if not re.match(r'^(?:[-*+]|\d{1,9}[.)])\s+', body.strip()):
                out[i] = raw
                continue

        # ---- 内容行 ----
        mapping: list[str] = []
        masked = raw
        if skip_code:
            def repl_code(m: re.Match) -> str:
                mapping.append(m.group(0))
                return _encode_mask(len(mapping) - 1)
            masked = _INLINE_CODE_RE.sub(repl_code, masked)
        if protect_math:
            def repl_math(m: re.Match) -> str:
                mapping.append(m.group(0))
                return _encode_mask(len(mapping) - 1)
            masked = _INLINE_MATH_RE.sub(repl_math, masked)
        if protect_html:
            def repl_html(m: re.Match) -> str:
                mapping.append(m.group(0))
                return _encode_mask(len(mapping) - 1)
            masked = _INLINE_HTML_RE.sub(repl_html, masked)

            def repl_link(m: re.Match) -> str:
                mapping.append(m.group(2))
                return m.group(1) + '(' + _encode_mask(len(mapping) - 1) + ')'
            masked = _LINK_DEST_RE.sub(repl_link, masked)

        split = _split_prefix(masked)
        prefixes[i] = split.prefix
        bodies[i] = split.body
        maps[i] = mapping

        if not split.body.strip():
            # 空白行:原样保留(注意不能丢掉行内的空格)
            out[i] = raw
            flush_block()
            continue

        is_quote_line = '>' in split.prefix
        prev_is_quote = bool(block) and '>' in prefixes[block[-1]]
        if block and not (is_quote_line and prev_is_quote) and _starts_new_block(split.body):
            flush_block()
        block.append(i)

    flush_block()
    return eol.join(out)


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
    cjk_style: CjkStyle = 'curly'
    skip_code: bool = True
    protect_math: bool = True
    protect_frontmatter: bool = True
    _buffer: str = field(default='', init=False, repr=False)

    # 一次性处理整段文本
    def run(self, text: str) -> str:
        return fix_text(
            text,
            cjk_style=self.cjk_style,
            skip_code=self.skip_code,
            protect_math=self.protect_math,
            protect_frontmatter=self.protect_frontmatter,
        )

    # 增量流式
    def feed(self, chunk: str) -> str:
        self._buffer += chunk
        if '\n' in self._buffer:
            head, _, self._buffer = self._buffer.partition('\n')
            return fix_paragraph(head, self.cjk_style)
        return ''

    def feed_paragraph(self, para: str) -> str:
        return fix_paragraph(para, self.cjk_style)

    def finish(self) -> str:
        if not self._buffer:
            return ''
        last, self._buffer = self._buffer, ''
        return fix_paragraph(last, self.cjk_style)
