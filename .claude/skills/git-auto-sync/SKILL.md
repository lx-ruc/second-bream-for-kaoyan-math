---
name: git-auto-sync
description: 代码自动同步与自动提交。每次打开项目时优先检查本地代码是否与 GitHub 远端最新（落后自动拉取、领先自动推送）；每次改完代码后自动 git add/commit/push 到 origin/main。当用户说「同步代码」「检查是不是最新」「拉一下最新代码」「提交代码」「推送 GitHub」「更新完提交」「自动提交」「项目打开先检查更新」，或在本仓库完成任何文件修改、准备结束时，都应使用本技能。含保护规则：永不提交 kaoyan-Math-2.0/、.env、node_modules、.playwright-mcp、*.zip 等敏感或超大路径。
---

# git-auto-sync — 打开项目先同步、改完代码自动提交

本仓库（`/Users/lixin/liman`，remote `origin` 走 `ssh://git@ssh.github.com:443/...`）的自动同步规则。脚本在 `.claude/skills/git-auto-sync/scripts/`（已软链到 `~/.claude/skills/git-auto-sync`）。两个 hook 同时注册在**用户全局** `~/.claude/settings.json`（绝对路径，从任意子目录启动都能触发）和**项目** `.claude/settings.json`（随仓库迁移）里：

- **SessionStart hook**（`hook-session-start.sh` → `sync-on-open.sh`）：每次打开/恢复项目时 `git fetch`，落后则 `pull --rebase --autostash`，领先则 `git push`，把状态摘要注入本轮上下文。**会话开始后若看到 `git-auto-sync:` 提示，先确认同步结果；若提示失败/冲突，先处理再继续用户任务。**
- **Stop hook**（`hook-stop.sh` → `auto-commit-push.sh`）：每次回复结束（代码改完）自动 `git add` + commit + push。有变更才提交，无变更不产生空提交。

两个 hook 只在 `CLAUDE_PROJECT_DIR` 位于 `/Users/lixin/liman` 下时生效（其他项目安静退出），每次执行结果追加到 `~/.git-auto-sync.log`，可据此确认自动触发已生效。

> 注意：Claude Code 在会话启动时快照 hooks，修改 settings 后需**重开会话**（或在 `/hooks` 里确认）才会开始自动触发。

## 手动用法（hook 未触发、或需要自定义提交说明时）

```bash
# 检查并同步（打开项目时）
bash ~/.claude/skills/git-auto-sync/scripts/sync-on-open.sh

# 自动提交并推送（可传提交说明，遵循 conventional commits）
bash ~/.claude/skills/git-auto-sync/scripts/auto-commit-push.sh "feat(skill): 新增 xxx"
```

脚本输出以 `git-auto-sync:` 开头，正常情况：
- `已是最新（main @ abc1234）`
- `已拉取 N 个远端新提交（old → new）：…`
- `已提交并推送 abc1234 到 origin/main（feat: …）`
- `无可提交的改动`（无需操作）

## 自动提交的安全规则（脚本内置，不要绕过）

- 暂存用 `git add -A -- . "${EXCLUDES[@]}"`，排除：`kaoyan-Math-2.0/`（约 1.1GB 未跟踪目录，历史约束**绝不**整目录提交）、`**/.env`、`**/node_modules`、`**/.playwright-mcp`、`*.zip`、`.DS_Store`、`.workbuddy/applications.yaml`、`.wbapp_*.genie`。
- 暂存后再做一次兜底扫描：若暂存区仍出现上述禁止路径，自动 `git reset` 撤出并告警。
- 处于 merge / rebase / cherry-pick 冲突中时不提交，直接跳过。
- Push 被拒（远端有新提交）时先 `git pull --rebase --autostash origin <branch>` 再推一次；变基失败会 `rebase --abort` 并在输出中报告，需人工处理。
- 远端必须走 443（仓库 remote 已配置好），脚本设置 `GIT_TERMINAL_PROMPT=0` 且 ssh 带 `BatchMode=yes`、`ConnectTimeout=10`，不会卡在交互输入。
- 不要使用 `git add -A` / `git add .` 直接对仓库根操作（会把 `kaoyan-Math-2.0/` 加进来）；需要手工提交时用显式路径 add，或调用本脚本。

## 冲突/失败时怎么做

1. `sync-on-open.sh` 输出 `⚠️ 拉取远端新提交失败`：`git status` 查看冲突文件，`git rebase --abort` 已自动执行，手工解决冲突后重跑脚本。
2. `auto-commit-push.sh` 输出 `提交失败` 或 `推送失败`：按提示先修 hook/环境（如 SSH 认证），再重跑。
3. 只想临时不自动提交：设置环境变量 `GIT_AUTO_SYNC_SKIP=1`（Stop hook 会跳过）。
4. 检查 hooks 是否生效：`cat .claude/settings.json`；修改 hook 后需重开会话生效。

## 设计说明（为什么这样做）

- 会话打开先 `fetch`+同步，是为了避免多机开发时在旧代码上开工、最后产生冲突。
- 每次改完即 commit+push，是用户明确的长期要求（见 memory `commit-and-push-every-update`），也让另一台机器和 `.workbuddy/memory/` 能接着用。
- hook 永远以 0 退出，异常只提示不阻断会话；脚本可独立运行，也便于在任意 git 仓库复用（`GIT_AUTO_SYNC_ROOT=/path/to/repo bash …/sync-on-open.sh`）。
