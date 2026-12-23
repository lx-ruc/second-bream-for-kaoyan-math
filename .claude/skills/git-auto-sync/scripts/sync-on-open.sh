#!/usr/bin/env bash
# 打开项目时检查本地代码是否最新：fetch → 落后则拉取同步 → 领先则推送。
# 输出一行状态摘要（SessionStart hook 会把它带给 Claude）。
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$HERE/lib.sh"

ROOT="$(resolve_repo_root)"
if [ -z "$ROOT" ] || ! git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  echo "git-auto-sync: 未找到 git 仓库，跳过同步检查"
  exit 0
fi
cd "$ROOT" || exit 0
export_git_net_env

BRANCH="$(branch_name)"
if [ -z "$BRANCH" ] || [ "$BRANCH" = "HEAD" ]; then
  echo "git-auto-sync: 当前处于游离 HEAD，跳过自动同步"
  exit 0
fi
REMOTE="origin"

if ! git remote get-url "$REMOTE" >/dev/null 2>&1; then
  echo "git-auto-sync: 未配置远端 ${REMOTE}，跳过同步检查"
  exit 0
fi

if ! git fetch --quiet "$REMOTE" "$BRANCH" --prune 2>/tmp/git-auto-sync-fetch.err; then
  ERR="$(head -2 /tmp/git-auto-sync-fetch.err | tr '\n' ' ')"
  echo "git-auto-sync: 远端不可达，未能检查是否为最新（${ERR}）"
  exit 0
fi

UPSTREAM="$REMOTE/$BRANCH"
if ! git rev-parse --verify --quiet "$UPSTREAM" >/dev/null; then
  echo "git-auto-sync: 远端还没有分支 ${BRANCH}，跳过同步检查"
  exit 0
fi

BEHIND="$(git rev-list --count "HEAD..$UPSTREAM")"
AHEAD="$(git rev-list --count "$UPSTREAM..HEAD")"
BEFORE="$(git rev-parse --short HEAD)"
DIRTY="$(git status --porcelain -- . "${EXCLUDES[@]}" 2>/dev/null | wc -l | tr -d ' ')"

if [ "$BEHIND" -gt 0 ]; then
  # 落后：rebase --autostash 同时兼容「本地领先」「工作区有未提交改动」
  if git pull --rebase --autostash --quiet "$REMOTE" "$BRANCH" 2>/tmp/git-auto-sync-pull.err; then
    PULLED="$(git log --oneline "$BEFORE..HEAD" 2>/dev/null | head -3 | tr '\n' '; ')"
    echo "git-auto-sync: 已拉取 $BEHIND 个远端新提交（$BEFORE → $(git rev-parse --short HEAD)）：$PULLED"
  else
    git rebase --abort >/dev/null 2>&1 || true
    ERR="$(head -2 /tmp/git-auto-sync-pull.err | tr '\n' ' ')"
    echo "git-auto-sync: ⚠️ 拉取远端新提交失败，需要人工处理（${ERR}）"
    exit 0
  fi
fi

AHEAD="$(git rev-list --count "$UPSTREAM..HEAD")"
if [ "$AHEAD" -gt 0 ]; then
  if git push --quiet "$REMOTE" "$BRANCH" 2>/tmp/git-auto-sync-push.err; then
    echo "git-auto-sync: 本地领先的 $AHEAD 个提交已推送到 $REMOTE/${BRANCH}（HEAD $(git rev-parse --short HEAD)）"
  else
    ERR="$(head -2 /tmp/git-auto-sync-push.err | tr '\n' ' ')"
    echo "git-auto-sync: ⚠️ 推送本地提交失败（${ERR}）"
    exit 0
  fi
fi

if [ "$BEHIND" -eq 0 ] && [ "$AHEAD" -eq 0 ]; then
  echo "git-auto-sync: 已是最新（$BRANCH @ $(git rev-parse --short HEAD)）"
fi
if [ "$DIRTY" -gt 0 ]; then
  echo "git-auto-sync: 工作区有 $DIRTY 处未提交改动，完成后会按规则自动提交"
fi
exit 0
