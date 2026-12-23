#!/usr/bin/env bash
# 公共：仓库定位、排除规则、远端连接参数。
# 可被 source，不直接执行。

GIT_AUTO_SYNC_DEFAULT_ROOT="/Users/lixin/liman"

resolve_repo_root() {
  local root="${GIT_AUTO_SYNC_ROOT:-}"
  if [ -z "$root" ]; then
    root="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  fi
  if [ -z "$root" ] || [ ! -d "$root/.git" ] && [ -z "$(git -C "${root:-/nonexistent}" rev-parse --git-dir 2>/dev/null || true)" ]; then
    if [ -n "${CLAUDE_PROJECT_DIR:-}" ] && [ -d "$CLAUDE_PROJECT_DIR/.git" ]; then
      root="$CLAUDE_PROJECT_DIR"
    elif [ -d "$GIT_AUTO_SYNC_DEFAULT_ROOT/.git" ]; then
      root="$GIT_AUTO_SYNC_DEFAULT_ROOT"
    fi
  fi
  printf '%s' "$root"
}

# 永不自动纳入版本控制的路径（历史约束：kaoyan-Math-2.0 约 1.1GB 未跟踪目录；密钥/依赖不提交）
EXCLUDES=(
  ':(exclude)kaoyan-Math-2.0'
  ':(exclude,glob)**/.env'
  ':(exclude,glob)**/node_modules/**'
  ':(exclude)node_modules/**'
  ':(exclude,glob)**/.playwright-mcp/**'
  ':(exclude).playwright-mcp/**'
  ':(exclude,glob)**/.DS_Store'
  ':(exclude,glob)**/*.zip'
  ':(exclude).workbuddy/applications.yaml'
  ':(exclude,glob).wbapp_*.genie'
)

is_forbidden_path() {
  case "$1" in
    kaoyan-Math-2.0/*|kaoyan-Math-2.0) return 0 ;;
    */.env|.env) return 0 ;;
    */node_modules/*|node_modules/*) return 0 ;;
    */.playwright-mcp/*|.playwright-mcp/*) return 0 ;;
    *.zip|*.DS_Store) return 0 ;;
    .workbuddy/applications.yaml) return 0 ;;
    .wbapp_*.genie) return 0 ;;
  esac
  return 1
}

export_git_net_env() {
  export GIT_TERMINAL_PROMPT=0
  export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=10}"
}

branch_name() {
  git symbolic-ref --quiet --short HEAD 2>/dev/null || printf 'HEAD'
}
