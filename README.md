# quote_fixer

> 修复 AI 输出文本中错误的引号,转换为规范的中英文弯引号。

AI 倾向于使用直引号 `"` `'` 或不一致的弯引号(比如 `"..."` `"..."` 都是左引号),
而人类写作通常使用成对的左右弯引号。本工具能自动识别并修复这些问题。

## ✨ 特性

- ✅ 支持 **.txt / .md / .rst / .markdown / .text** 等纯文本
- ✅ 支持 **.docx** (Word 文档,含表格、页眉页脚)
- ✅ 自动检测中/英文环境,选用合适的引号风格
- ✅ 两种 CJK 风格可选:
  - `curly`(默认):`"…"` `'…'`
  - `corner`:`「…」` `『…』`
- ✅ 智能修复 AI 典型错误:
  - 直引号 → 弯引号
  - 双左引号 / 双右引号 → 正确开闭配对
- ✅ **跳过 Markdown 代码块**(默认开启),不会破坏代码
- ✅ 提供 Python API + 命令行工具

## 📦 安装

```bash
# 推荐:项目内虚拟环境(不污染全局)
uv venv --python 3.12
UV_DEFAULT_INDEX=https://mirrors.aliyun.com/pypi/simple/ uv pip install -e .

# 或用标准 venv
python3 -m venv .venv && source .venv/bin/activate
pip install -e .          # 国内可加 -i https://mirrors.aliyun.com/pypi/simple/
```

Windows 下把 `source .venv/bin/activate` 换成 `.venv\Scripts\activate`。
纯文本处理零依赖;只有处理 `.docx` 时才需要 `python-docx`。

## 🚀 使用

### Python API

```python
from quote_fixer import fix_text

# 中文
print(fix_text('他说: "今天天气真好"。'))
# 他说: "今天天气真好"。

# 英文
print(fix_text('He said: "hello world".'))
# He said: "hello world".

# 嵌套
print(fix_text('"nested \'quotes\'" example'))
# "nested 'quotes'" example

# 使用角引号风格
print(fix_text('他说"你好"', cjk_style='corner'))
# 他说「你好」

# 关闭代码块保护(慎用)
print(fix_text('```\nprint("x")\n```', skip_code=False))
```

### 命令行

```bash
# 修复单个文件,生成 .fixed 后缀
quote-fixer examples/before.txt

# 直接覆盖原文件
quote-fixer -i examples/before.txt

# 递归处理目录
quote-fixer -r ./docs

# 输出到 stdout
quote-fixer --stdout examples/before.txt

# 切换为角引号风格
quote-fixer --cjk-style corner examples/before.txt

# 预览但不修改
quote-fixer --dry-run examples/
```

### 修复 .docx

```bash
quote-fixer report.docx
# 生成 report.fixed.docx

quote-fixer -i report.docx  # 原地修改
```

## 🧠 工作原理

```
输入文本
   ↓
[Step 0] 归一化所有已知引号 → 占位符(编码"开/闭"和"单/双"信息)
   ↓
[Step A] 栈式配对,决定直引号 " ' 的开/闭角色
   ↓
[Step B] 修复 AI 典型的"双开/双闭"模式
   ↓
[Step C] 根据上下文(CJK vs ASCII)选择最终字符
   ↓
输出文本
```

占位符使用 Unicode Private Use Area (`U+E000`-`U+E005`),确保不与原文冲突。

## 🧪 测试

```bash
python -m unittest tests.test_core -v
```

## 📝 已知限制

- **跨段配对**:一个段落开头的引号与上一段结尾配对的情况,本版本不支持(逐段处理)
- **缩略词边界**:英文缩写如 `It's` 中的 `'` 会被当作单引号处理
- **代码块检测**:仅识别 Markdown 风格的代码块,不识别 HTML `<code>` 标签

## 📄 License

MIT
