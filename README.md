# quote_fixer

> 修复 AI 输出文本中错误的引号,转换为规范的中英文弯引号。

AI 倾向于使用直引号 `"` `'` 或不一致的弯引号(比如 `"…"` 都是左引号),
而人类写作通常使用成对的左右弯引号。本工具能自动识别并修复这些问题。

**两个前端,同一套算法**:

| 入口 | 场景 | 说明 |
| --- | --- | --- |
| **Obsidian 插件** | 日常写作 / 日报 / 笔记 | 主入口,见下方「安装插件」 |
| Python CLI / API | 批处理、脚本化、.docx | 保留,行为与插件完全一致 |

两套实现共用同一份用例集 `tests/fixtures/quotes.json`,由 CI 式测试保证行为一致。

## ✨ 特性

- ✅ 支持 **.txt / .md / .rst / .markdown / .text** 等纯文本
- ✅ 支持 **.docx** (Word 文档,含表格、页眉页脚;跨 run 的引号也能正确配对)
- ✅ 自动检测中/英文环境,选用合适的引号风格
- ✅ 四种引号样式可选:
  | 样式 | 中文语境 | 英文语境 |
  | --- | --- | --- |
  | `curly`(默认)全角弯引号 | `“内容”` | `“content”` |
  | `split` 中英分别 | `“内容”` | `"content"` |
  | `straight` 半角直引号 | `"内容"` | `"content"` |
  | `corner` CJK 角引号 | `「内容」` | `“content”`
- ✅ 智能修复 AI 典型错误:
  - 直引号 → 弯引号
  - 双左引号 / 双右引号 → 正确开闭配对(必要时删除多写的那个)
  - 弯直混用、嵌套引号
- ✅ **按段落配对**:引号跨行也不会配错
- ✅ **保护 Markdown 结构**:代码块、行内代码、数学公式、YAML frontmatter、HTML 与链接标题都不会被动
- ✅ 英文缩写撇号(`It's` → `It’s`)不会变成左单引号
- ✅ 提供 Python API + 命令行工具

---

## 📦 安装 Obsidian 插件(推荐)

```bash
# 1. 打包
cd obsidian-plugin && npm install && npm run build

# 2. 安装到 vault(会自动写进 community-plugins.json 并启用)
cd .. && ./scripts/install-plugin.sh "/path/to/your/vault"
```

也可以直接把 `obsidian-plugin/` 目录里的 `manifest.json`、`main.js`、`styles.css`
三个文件复制到 `<vault>/.obsidian/plugins/quote-fixer/`,再在
「设置 → 第三方插件」里启用。

### 插件的快捷入口(三种,都是单文件)

| 入口 | 位置 | 说明 |
| --- | --- | --- |
| 左侧栏引号图标 | 左上角功能区 | 点一下 = 修复当前文件 |
| 底部状态栏按钮 | 右下角,显示当前样式(`“”` / `中/英` / `""` / `「」`) | 点一下 = 修复当前文件;悬停可看当前样式 |
| 编辑器右键菜单 | 在笔记里右键 | 「修复引号」= 修复当前文件 |

另外还有两个命令:

| 命令 | 作用 |
| --- | --- |
| `Quote Fixer: 修复选中文字的引号` | 只修复选中的部分 |
| `Quote Fixer: 切换引号样式` | 在四种样式之间循环切换 |

修复时**光标位置与选区会被保留**,可以直接放在任何编辑流程里用。

### 插件设置

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| 引号样式 | 全角弯引号 `“ ”` | 四选一:全角弯引号 / 中英分别 / 半角直引号 / CJK 角引号 |
| 保护代码块 | 开 | `` ``` `` 围栏、缩进代码、行内 `code` 不动 |
| 保护数学公式 | 开 | `$$ 块` 与 `$行内$` 不动 |
| 保护 YAML frontmatter | 开 | 文件头 `---` 区域不动(**关掉会破坏 YAML**) |
| 保护 HTML 与链接标题 | 开 | `<div class="x">`、`<!-- 注释 -->`、`[链接](url "标题")` 不动 |
| 保存时自动修复 | 关 | 保存后自动修复该文件 |
| 操作后弹出提示 | 开 | |

---

## 📦 安装 Python 包(批处理 / .docx)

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
# 他说: “今天天气真好”。

# 英文
print(fix_text('He said: "hello world".'))
# He said: “hello world”.

# 嵌套
print(fix_text('"nested \'quotes\'" example'))
# “nested ‘quotes’” example

# 使用角引号风格
print(fix_text('他说"你好"', cjk_style='corner'))
# 他说「你好」

# 中英分别:中文用全角弯引号,英文用半角直引号
print(fix_text('他说"你好"，he said "hi"', cjk_style='split'))
# 他说“你好”，he said "hi"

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

# 切换引号样式:curly(全角弯引号)/ split(中英分别)/ straight(半角直引号)/ corner(角引号)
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

---

## 🧠 工作原理

```
输入文本
   ↓
[Step 0] 切分 Markdown 结构:frontmatter / 代码块 / 公式 / 段落
   ↓
[Step 1] 把段落里的引号切成 token(弯引号自带开闭信息,直引号待定)
   ↓
[Step 2] 带代价的最优搜索(DFS + 记忆化)求解每个引号的开/闭角色
         代价:保持已知角色 0 · 直引号违背上下文偏好 +6 · 同类弯引号嵌套 +25
               删除重复引号 +20 · 闭引号无主 +100 · 段末未闭合 +12
   ↓
[Step 3] 配对可行性剪枝(剩余同类引号必须够闭合已开的引号)
   ↓
[Step 4] 按上下文(CJK vs ASCII)与风格渲染最终字符
输出文本
```

第 2 步是关键:把「这段引号应该是开还是闭」变成一个带代价的最优标注问题,
因此能同时处理双左、双右、弯直混用、嵌套这几类错误,而不是靠一堆正则补丁。

## 🧪 测试

```bash
# Python(单元测试 + 跨语言共享用例)
.venv/bin/python -m unittest discover -s tests -p "test_*.py"

# Obsidian 插件(核心算法 + 插件层冒烟测试)
cd obsidian-plugin && npm test

# 重新生成共享用例集(改算法后)
cd obsidian-plugin && npm run fixtures
```

## 📝 已知限制

- **引号跨段落配对**:一个段落开头的引号与上一段结尾配对的情况,本版本不支持(逐段处理)
- **未闭合引号**:段落末尾多出来的直引号按「开引号」处理
- **代码块检测**:仅识别 Markdown 风格的围栏代码块,不识别 HTML `<code>` 标签
- **.docx**:只改文字,不改动样式;跨 run 的引号会按整段配对后再分配回各 run

## 📄 License

MIT

## 🔗 相关项目

- [mattkleinberg/smart-quotes-fixer](https://github.com/mattkleinberg/smart-quotes-fixer) —— 简单的智能引号转换
- [WPPlugins/smart-quote-fixer](https://github.com/WPPlugins/smart-quote-fixer) —— WordPress 端的反向转换

本项目的差异点：**修的是 AI 写错的引号**（双左引号、双右引号、弯直混用、嵌套），
而不是把直引号机械转成弯引号；并按中/英文境选择风格、保护 Markdown 结构与缩写撇号。
