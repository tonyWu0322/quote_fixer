# quote_fixer 迁移说明（Windows → Linux）

> 迁移日期：2026-11-07
> 旧路径：`C:\6810\CSFun\quote_fixer`（会话当时建在 `C:\6810\CSFun` 根目录）
> 新路径：`/home/yuanyou/Projects/quote_fixer`

## 1. 原始对话记录

- 完整 pi 会话（JSONL，129 条事件）：`.pi/chat/2026-10-09T07-28-32-143Z_01a11f90-498f-7d48-8c61-b157bd741730.jsonl`
- 已导入 pi 会话目录并改写 `cwd`，可直接续聊：
  `~/.pi/agent/sessions/--home-yuanyou-Projects-quote_fixer--/`

## 2. 原始需求

> 新建一个文件夹，做一个 引号 fixer：AI 输出内容倾向于使用直引号或双左引号，而人类一般用单双左右引号。
> 写一个程序，修复 txt、md，甚至 docx 中的引号问题。

## 3. 会话中确定的方案

- 包名/目录：`quote_fixer/`，CLI + Python API 双入口
- 纯文本支持：`.txt / .md / .rst / .markdown / .text`
- docx 支持：`docx_utils.py`，含表格、页眉页脚
- 中英文环境自动检测；CJK 两种风格：`curly`（默认 “ ” ‘ ’）、`corner`（「」『』）
- 修复 AI 典型错误：直引号 → 弯引号；双左 / 双右 → 正确开闭配对
- 默认跳过 Markdown 代码块（不破坏代码）
- 文件划分：`quote_fixer/{__init__,core,docx_utils,cli}.py` + `tests/test_core.py` + `examples/before.txt`

## 4. 当前状态（2026-11-09 已在 Linux 上跑通，并重构为 Obsidian 插件 ✅）

- 已是 git 仓库：首个提交 `e5f3661 feat: quote_fixer 初始版本（迁移自 Windows，含 MIGRATION.md）`
- 已在 Linux 上验证：Python 单元测试 30 项通过，CLI（txt/md）与 `.docx` 处理均正常
- 虚拟环境：项目内 `.venv/`（uv 创建，CPython 3.12），已 `pip install -e .`（含 `python-docx`）
- **2026-11-09 重构**：新增 `obsidian-plugin/`（TypeScript），与 Python 版共用一套算法与用例集

Linux 上复现步骤：

```bash
cd ~/Projects/quote_fixer
uv venv --python 3.12                      # 或 python3 -m venv .venv
UV_DEFAULT_INDEX=https://mirrors.aliyun.com/pypi/simple/ uv pip install -e .
.venv/bin/python -m unittest discover -s tests -p "test_*.py"

cd obsidian-plugin
npm install --registry=https://registry.npmmirror.com
npm test          # 打包 + 类型检查 + 核心算法测试 + 插件层冒烟测试
```

- `requirements.txt` / `pyproject.toml` 已存在；`python-docx` 是 docx 支持的可选依赖
- 纯文本部分零依赖，只用 docx 时才需要 `python-docx`
- `examples/before.txt` 是演示样例，可用 `quote-fixer` 命令跑一遍确认效果
- `examples/2026-11-07.md` 已用本工具就地修复（16 个直双引号 → 弯引号），并验证幂等（再跑一次 0 改动）

## 5. 已完成 / 可做的增强

- [x] 表格 / 列表 / 代码围栏等 Markdown 结构的更精细上下文识别（引号配对按段落，不跨段落）
- [x] 批量处理整个目录、原地写回与 `--dry-run`（`cli.py` 已实现 `-r` / `-i` / `--dry-run`）
- [x] 处理中英文混排时引号风格切换的边界（按 CJK 语境判定，角引号仅用于中文语境）
- [x] **Obsidian 插件**（`obsidian-plugin/`，TypeScript + esbuild），命令/设置/光标保持齐全
- [x] **跨语言共享用例集** `tests/fixtures/quotes.json`：Python 与 TS 两套实现跑同一份数据
- [x] YAML frontmatter / 数学公式保护（前端旧版会把 frontmatter 里的 `"` 改掉，直接破坏 YAML）
- [x] 插件 GUI 快捷入口：左侧栏图标 + 底部状态栏按钮 + 编辑器右键菜单
- [x] 四种引号样式：全角弯引号 / 中英分别 / 半角直引号 / CJK 角引号
- [x] 移除"批量修复整个仓库"命令（实用性不足）
- [ ] CLI 的改动计数目前统计的是"文件数"，文案 `共修改 N 处` 易误读为"引号处数"
- [ ] 插件的"保存时自动修复"基于 vault `modify` 事件，有一次额外的写盘
- [ ] 插件未做 i18n（界面文案目前是中文）
