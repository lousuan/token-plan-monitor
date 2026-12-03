#!/usr/bin/env bash
# 打包可上传到 extensions.gnome.org 的 zip。
# 规则：文件必须在 zip 根目录；不能包含编译后的 gschemas.compiled、
# 凭据文件或测试；uuid 与 metadata.json 保持一致。
set -euo pipefail
cd "$(dirname "$0")/.."

UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json | head -1)
if [ -z "$UUID" ]; then
    echo "cannot read uuid from metadata.json" >&2
    exit 1
fi

OUT="dist/${UUID}.shell-extension.zip"
rm -rf dist
mkdir -p dist

zip -r "$OUT" \
    metadata.json \
    extension.js \
    prefs.js \
    panel-format.js \
    stylesheet.css \
    providers/*.js \
    schemas/org.gnome.shell.extensions.token-plan-usage.gschema.xml \
    README.md \
    LICENSE

unzip -l "$OUT"
echo "packaged: $OUT"
