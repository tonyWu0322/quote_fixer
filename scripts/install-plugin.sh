#!/usr/bin/env bash
#
# 把 Quote Fixer 插件安装到指定的 Obsidian vault。
#
#   ./scripts/install-plugin.sh "/home/you/Documents/6810/diary"
#
# 做的事:
#   1. 先打包(如果 node 依赖已安装)
#   2. 拷贝 manifest.json / main.js / styles.css 到 <vault>/.obsidian/plugins/quote-fixer/
#   3. 把 quote-fixer 加进 community-plugins.json(启用插件)
#
set -euo pipefail

VAULT="${1:-}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLUGIN_SRC="$REPO_ROOT/obsidian-plugin"
PLUGIN_ID="quote-fixer"

if [[ -z "$VAULT" ]]; then
    echo "用法: $0 <vault 路径>" >&2
    exit 1
fi

if [[ ! -d "$VAULT/.obsidian" ]]; then
    echo "错误: '$VAULT' 不是 Obsidian vault(缺少 .obsidian 目录)" >&2
    exit 1
fi

# ---- 1. 打包 ----
if command -v node >/dev/null 2>&1 && [[ -d "$PLUGIN_SRC/node_modules" ]]; then
    echo "==> 打包插件"
    (cd "$PLUGIN_SRC" && node esbuild.config.mjs production >/dev/null)
fi

if [[ ! -f "$PLUGIN_SRC/main.js" ]]; then
    echo "错误: 没有 $PLUGIN_SRC/main.js,请先在 obsidian-plugin 目录执行 npm install && npm run build" >&2
    exit 1
fi

# ---- 2. 拷贝文件 ----
DEST="$VAULT/.obsidian/plugins/$PLUGIN_ID"
mkdir -p "$DEST"
cp "$PLUGIN_SRC/manifest.json" "$PLUGIN_SRC/main.js" "$PLUGIN_SRC/styles.css" "$DEST/"
echo "==> 已安装到 $DEST"

# ---- 3. 启用插件 ----
python3 - "$VAULT/.obsidian/community-plugins.json" "$PLUGIN_ID" <<'PY'
import json, os, sys

path, plugin_id = sys.argv[1], sys.argv[2]
plugins = []
if os.path.exists(path):
    with open(path, encoding='utf-8') as f:
        plugins = json.load(f)
if plugin_id not in plugins:
    plugins.append(plugin_id)
with open(path, 'w', encoding='utf-8') as f:
    json.dump(plugins, f, indent=2, ensure_ascii=False)
    f.write('\n')
print(f'==> 已在 community-plugins.json 中启用 {plugin_id}')
PY

cat <<EOF

完成。启动 Obsidian 后:
  - 命令面板 → "Quote Fixer: 修复当前文件的引号"(或左侧栏的引号图标)
  - 设置 → 第三方插件 → Quote Fixer → 可配置引号风格 / 保护范围
EOF
