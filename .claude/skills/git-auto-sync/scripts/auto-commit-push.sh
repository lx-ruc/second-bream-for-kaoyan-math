#!/usr/bin/env bash
# 把当前工作区的改动自动提交并推送到远端。
# 用法：auto-commit-push.sh [提交说明]
# 排除 kaoyan-Math-2.0、.env、node_modules、.playwright-mcp、*.zip 等敏感/超大路径。
# 没有可提交的改动时安静退出 0。
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$HERE/lib.sh"

ROOT="$(resolve_repo_root)"
if [ -z "$ROOT" ] || ! git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  echo "git-auto-sync: 未找到 git 仓库，跳过自动提交"
  exit 0
fi
cd "$ROOT" || exit 0
export_git_net_env

# 合并/变基/拣选进行中不提交，避免打断冲突解决
if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ] \
   || [ -f "$(git rev-parse --git-path MERGE_HEAD)" ] || [ -f "$(git rev-parse --git-path CHERRY_PICK_HEAD)" ]; then
  echo "git-auto-sync: 仓库正处于合并/变基中，跳过自动提交"
  exit 0
fi

# 1) 暂存所有改动（排除敏感/超大路径）
git add -A -- . "${EXCLUDES[@]}"

# 2) 兜底：若暂存区仍混入禁止路径（例如之前被手工 add），逐个撤出并警告
STAGED_LIST="$(git diff --cached --name-only -z)"
if [ -n "$STAGED_LIST" ]; then
  while IFS= read -r -d '' f; do
    if is_forbidden_path "$f"; then
      git reset -q -- "$f" 2>/dev/null || true
      echo "git-auto-sync: 已跳过不允许提交的路径：$f"
    fi
  done < <(git diff --cached --name-only -z)
fi

if git diff --cached --quiet; then
  echo "git-auto-sync: 无可提交的改动"
  exit 0
fi

MSG="${1:-chore: 自动提交 $(date '+%Y-%m-%d %H:%M')}"
case "$MSG" in
  *"Co-Authored-By:"*) ;;
  *) MSG="$MSG"$'\n\n'"Co-Authored-By: Claude Code <noreply@anthropic.com>" ;;
esac

if ! git commit --quiet -m "$MSG" 2>/tmp/git-auto-sync-commit.err; then
  ERR="$(head -3 /tmp/git-auto-sync-commit.err | tr '\n' ' ')"
  echo "git-auto-sync: 提交失败：$ERR"
  exit 1
fi
HASH="$(git rev-parse --short HEAD)"
FILES="$(git show --stat --oneline --format= HEAD | tail -n 20 | wc -l | tr -d ' ')"

BRANCH="$(branch_name)"
if [ "$BRANCH" = "HEAD" ]; then
  echo "git-auto-sync: 已提交 ${HASH}（游离 HEAD，未推送）"
  exit 0
fi

# 3) 推送；若远端有新提交先 rebase 再推一次
if git push --quiet origin "$BRANCH" 2>/tmp/git-auto-sync-push.err; then
  FIRST_LINE="$(printf '%s' "$MSG" | head -1)"
  echo "git-auto-sync: 已提交并推送 ${HASH} 到 origin/${BRANCH}（${FIRST_LINE}）"
  exit 0
fi
if git pull --rebase --autostash --quiet origin "$BRANCH" 2>/tmp/git-auto-sync-pull.err \
   && git push --quiet origin "$BRANCH" 2>>/tmp/git-auto-sync-push.err; then
  echo "git-auto-sync: 已提交、变基并推送 $(git rev-parse --short HEAD) 到 origin/$BRANCH"
  exit 0
fi
git rebase --abort >/dev/null 2>&1 || true
ERR="$(head -2 /tmp/git-auto-sync-push.err | tr '\n' ' ')"
echo "git-auto-sync: 已在本地提交 ${HASH}，但推送 origin/$BRANCH 失败（${ERR}）"
exit 1
