"""
quote_fixer.docx_utils
======================
对 .docx 文件进行引号修复。
"""
from __future__ import annotations

from pathlib import Path
from typing import Union

from .core import fix_paragraph, fix_text, QuoteFixer

try:
    from docx import Document
    from docx.document import Document as _Document
    from docx.table import _Cell, Table
    HAVE_DOCX = True
except ImportError:
    HAVE_DOCX = False
    Document = None
    _Document = None
    _Cell = None
    Table = None


_QUOTE_CHARS = frozenset('"\'“”‘’「」『』')


def _redistribute(run_texts: list[str], fixed: str) -> list[str]:
    """
    把修复后的整段文本重新分配回各个 run。

    引号修复只会把引号字符换成另一个引号字符(或删掉一个重复引号),
    其余字符完全不变 —— 因此可以逐字符对齐后原样分配,
    不会破坏 run 级别的格式(加粗、斜体、颜色等)。
    """
    out: list[str] = []
    j = 0
    for text in run_texts:
        buf: list[str] = []
        for ch in text:
            if j < len(fixed) and fixed[j] == ch:
                buf.append(ch)
                j += 1
            elif ch in _QUOTE_CHARS:
                # 引号被改写(或被删除):取修复后对应的引号
                if j < len(fixed) and fixed[j] in _QUOTE_CHARS:
                    buf.append(fixed[j])
                    j += 1
                # 否则说明这个引号被删除,直接跳过
            else:  # 理论上不会走到这里,保底原样保留
                buf.append(ch)
        out.append(''.join(buf))
    return out


def _fix_docx_paragraphs(paragraphs, fixer: QuoteFixer) -> int:
    """
    修改一组段落里的引号,返回修改的 run 数量。

    注意:Word 的一个段落常常横跨多个 run(格式不同就会拆 run),
    所以先把整段拼起来修复,再分配回各个 run —— 否则跨 run 的引号会配错。
    """
    changes = 0
    for p in paragraphs:
        runs = [r for r in p.runs if r.text]
        if not runs:
            continue
        original = ''.join(r.text for r in runs)
        fixed = fix_paragraph(original, fixer.cjk_style)
        if fixed == original:
            continue
        for run, text in zip(runs, _redistribute([r.text for r in runs], fixed)):
            if run.text != text:
                run.text = text
                changes += 1
    return changes


def fix_docx(
    path: Union[str, Path],
    out: Union[str, Path, None] = None,
    *,
    cjk_style: str = 'curly',
    in_place: bool = False,
) -> int:
    """
    修复 .docx 文件中的引号。

    Args:
        path: 输入文件路径
        out: 输出文件路径(若 None 且 in_place=False,默认在同目录下生成 <name>.fixed.docx)
        cjk_style: 'curly' 或 'corner'
        in_place: 是否覆盖原文件

    Returns:
        实际修改的 run 数量
    """
    if not HAVE_DOCX:
        raise RuntimeError(
            "需要 python-docx 才能处理 .docx 文件,运行: pip install python-docx"
        )

    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(path)

    if in_place:
        out_path = path
    elif out is None:
        out_path = path.with_suffix('.fixed.docx')
    else:
        out_path = Path(out)

    doc: _Document = Document(str(path))
    fixer = QuoteFixer(cjk_style=cjk_style)
    changes = 0

    # 正文段落
    changes += _fix_docx_paragraphs(doc.paragraphs, fixer)

    # 表格
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                changes += _fix_docx_paragraphs(cell.paragraphs, fixer)

    # 页眉 / 页脚
    for section in doc.sections:
        for header in (section.header, section.first_page_header, section.even_page_header):
            if header is not None:
                changes += _fix_docx_paragraphs(header.paragraphs, fixer)
                for table in header.tables:
                    for row in table.rows:
                        for cell in row.cells:
                            changes += _fix_docx_paragraphs(cell.paragraphs, fixer)
        for footer in (section.footer, section.first_page_footer, section.even_page_footer):
            if footer is not None:
                changes += _fix_docx_paragraphs(footer.paragraphs, fixer)
                for table in footer.tables:
                    for row in table.rows:
                        for cell in row.cells:
                            changes += _fix_docx_paragraphs(cell.paragraphs, fixer)

    doc.save(str(out_path))
    return changes
