#!/usr/bin/env bash
# Claude Code SessionStart hook：打开项目时优先检查并同步代码。
# 无论成败都以 0 退出，不阻断会话；stdout 会作为上下文提示给 Claude。
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${CLAUDE_PROJECT_DIR:-}" ] && [ -z "${GIT_AUTO_SYNC_ROOT:-}" ]; then
  export GIT_AUTO_SYNC_ROOT="$CLAUDE_PROJECT_DIR"
fi
"$HERE/sync-on-open.sh" 2>/dev/null || echo "git-auto-sync: 同步检查脚本执行异常，请手动运行 sync-on-open.sh"
exit 0
