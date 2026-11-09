"""
quote_fixer.cli
===============
命令行入口。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Sequence

from .core import fix_text
from .docx_utils import fix_docx, HAVE_DOCX

# Windows 下默认 stdout/stderr 不是 UTF-8,强制设置以正确显示中文
try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

TXT_EXTS = {'.txt', '.md', '.markdown', '.rst', '.text'}
DOCX_EXTS = {'.docx'}


def _classify(path: Path) -> str:
    suf = path.suffix.lower()
    if suf in DOCX_EXTS:
        return 'docx'
    if suf in TXT_EXTS:
        return 'text'
    return 'unknown'


def _process_text_file(in_path: Path, out_path: Path, cjk_style: str) -> int:
    text = in_path.read_text(encoding='utf-8')
    new_text = fix_text(text, cjk_style=cjk_style)
    if new_text == text:
        return 0
    out_path.write_text(new_text, encoding='utf-8')
    return 1


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog='quote-fixer',
        description='修复 AI 输出文本中错误的引号,转换为规范的中英文弯引号。',
    )
    parser.add_argument(
        'paths',
        nargs='+',
        help='要处理的文件或目录(.txt/.md/.markdown/.rst/.text/.docx)',
    )
    parser.add_argument(
        '-o', '--output',
        help='输出文件路径(单文件模式);目录模式则作为输出目录',
    )
    parser.add_argument(
        '-r', '--recursive',
        action='store_true',
        help='递归处理目录下的所有支持文件',
    )
    parser.add_argument(
        '--in-place', '-i',
        action='store_true',
        help='直接修改原文件(慎用)',
    )
    parser.add_argument(
        '--cjk-style',
        choices=['curly', 'split', 'straight', 'corner'],
        default='curly',
        help='引号样式:curly → 全角弯引号 “ ”(默认);split → 中英分别 “ ” / " ";'
             'straight → 半角直引号 " ";corner → CJK 角引号 「 」',
    )
    parser.add_argument(
        '--dry-run',
        action='store_true',
        help='只打印会修改的文件,不实际写入',
    )
    parser.add_argument(
        '--stdout',
        action='store_true',
        help='将修复结果输出到 stdout(仅单文件 .txt/.md 时可用)',
    )

    args = parser.parse_args(argv)

    files: list[Path] = []
    for raw in args.paths:
        p = Path(raw)
        if p.is_dir():
            it = p.rglob('*') if args.recursive else p.iterdir()
            for f in it:
                if f.is_file() and _classify(f) != 'unknown':
                    files.append(f)
        else:
            files.append(p)

    if not files:
        print('没有可处理的文件', file=sys.stderr)
        return 1

    total_changes = 0
    for f in files:
        kind = _classify(f)
        if kind == 'unknown':
            print(f'[skip] 不支持的文件: {f}', file=sys.stderr)
            continue

        if args.stdout and kind == 'text':
            text = f.read_text(encoding='utf-8')
            sys.stdout.write(fix_text(text, cjk_style=args.cjk_style))
            return 0

        if args.dry_run:
            print(f'[dry-run] {kind}: {f}')
            continue

        try:
            if kind == 'text':
                if args.in_place:
                    out = f
                elif args.output and len(files) == 1:
                    out = Path(args.output)
                else:
                    out = f.with_suffix(f.suffix + '.fixed')
                n = _process_text_file(f, out, args.cjk_style)
            else:  # docx
                if not HAVE_DOCX:
                    print('[error] 处理 .docx 需要安装 python-docx: pip install python-docx', file=sys.stderr)
                    return 2
                n = fix_docx(f, cjk_style=args.cjk_style, in_place=args.in_place)
            verb = '修改' if n else '无需修改'
            print(f'[{verb}] ({n} 处) {f}')
            total_changes += n
        except Exception as e:
            print(f'[error] {f}: {e}', file=sys.stderr)

    print(f'\n共修改 {total_changes} 处')
    return 0


if __name__ == '__main__':
    sys.exit(main())
