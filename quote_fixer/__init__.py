"""quote_fixer: 修复 AI 输出中错误的引号,转成规范的中英文弯引号。"""
from .core import fix_text, QuoteFixer

__version__ = "0.1.0"
__all__ = ["fix_text", "QuoteFixer"]
