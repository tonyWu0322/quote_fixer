"""
quote_fixer.docx_utils
======================
对 .docx 文件进行引号修复。
"""
from __future__ import annotations

from pathlib import Path
from typing import Union

from .core import fix_text, QuoteFixer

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


def _fix_docx_paragraphs(paragraphs, fixer: QuoteFixer) -> int:
    """
    修改一组段落里的引号,返回修改次数。
    注意:我们只改每个 run 内部的文本,不动格式。
    """
    changes = 0
    for p in paragraphs:
        for run in p.runs:
            if not run.text:
                continue
            new_text = fixer.run(run.text)
            if new_text != run.text:
                run.text = new_text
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
