#!/usr/bin/env bash
# Claude Code SessionStart hook：打开项目时优先检查并同步代码。
# 仅在 /Users/lixin/liman 仓库内生效；无论成败都以 0 退出，不阻断会话。
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="/Users/lixin/liman"
CWD_IN="${CLAUDE_PROJECT_DIR:-$PWD}"
case "$CWD_IN" in
  "$REPO_ROOT"|"$REPO_ROOT"/*) export GIT_AUTO_SYNC_ROOT="$REPO_ROOT" ;;
  *) exit 0 ;;
esac
OUT="$("$HERE/sync-on-open.sh" 2>&1 || echo "git-auto-sync: 同步检查脚本执行异常，请手动运行 sync-on-open.sh")"
printf '%s\n' "$OUT"
printf '[%s] SessionStart %s\n' "$(date '+%F %T')" "$(printf '%s' "$OUT" | tr '\n' ' ')" >> "$HOME/.git-auto-sync.log"
exit 0
