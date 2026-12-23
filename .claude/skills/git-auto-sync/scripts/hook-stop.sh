#!/usr/bin/env bash
# Claude Code Stop hook：每次回复结束（即代码改完后）自动提交并推送。
# 永远以 0 退出，避免阻断会话；没有改动时什么都不做。
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "${GIT_AUTO_SYNC_SKIP:-}" = "1" ] && exit 0
if [ -n "${CLAUDE_PROJECT_DIR:-}" ] && [ -z "${GIT_AUTO_SYNC_ROOT:-}" ]; then
  export GIT_AUTO_SYNC_ROOT="$CLAUDE_PROJECT_DIR"
fi
"$HERE/auto-commit-push.sh" 2>/dev/null || true
exit 0
