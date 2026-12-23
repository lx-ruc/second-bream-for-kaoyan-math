#!/usr/bin/env bash
# Claude Code Stop hook：每次回复结束（代码改完后）自动提交并推送。
# 仅在 /Users/lixin/liman 仓库内生效；永远以 0 退出，不阻断会话；无改动时什么都不做。
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="/Users/lixin/liman"
[ "${GIT_AUTO_SYNC_SKIP:-}" = "1" ] && exit 0
CWD_IN="${CLAUDE_PROJECT_DIR:-$PWD}"
case "$CWD_IN" in
  "$REPO_ROOT"|"$REPO_ROOT"/*) export GIT_AUTO_SYNC_ROOT="$REPO_ROOT" ;;
  *) exit 0 ;;
esac
OUT="$("$HERE/auto-commit-push.sh" 2>&1 || true)"
printf '%s\n' "$OUT"
printf '[%s] Stop %s\n' "$(date '+%F %T')" "$(printf '%s' "$OUT" | tr '\n' ' ')" >> "$HOME/.git-auto-sync.log"
exit 0
