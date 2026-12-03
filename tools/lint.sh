#!/usr/bin/env bash
# 用 EGO 官方静态分析器 Shexli 检查可上传的扩展包。
# 首次运行自动创建 .venv-lint 并安装 shexli（PyPI）。
# 用法：tools/lint.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -x .venv-lint/bin/shexli ]; then
    echo "bootstrapping shexli into .venv-lint ..." >&2
    python3 -m venv .venv-lint
    .venv-lint/bin/pip install -q shexli
fi

# 始终检查最新打包结果，而不是旧 zip
tools/package.sh >/dev/null
ZIP="dist/$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json | head -1).shell-extension.zip"

.venv-lint/bin/shexli "$ZIP"
