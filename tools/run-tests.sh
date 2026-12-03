#!/usr/bin/env bash
# 运行全部单元测试；任一套件失败则以非 0 退出。
# 用法：tools/run-tests.sh（从项目根目录或任意位置调用均可）

set -u
cd "$(dirname "$0")/.."

status=0
for suite in tests/provider/*.js tests/test-panel-format.js tests/test-credentials-store.js; do
    if ! gjs -m "$suite"; then
        echo "FAIL: $suite" >&2
        status=1
    fi
done

if [ "$status" -eq 0 ]; then
    echo "ALL TEST SUITES PASSED"
fi
exit "$status"
