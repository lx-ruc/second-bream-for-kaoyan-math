---
name: kaoyan-math-zhenti-daquan
slug: kaoyan-math-zhenti-daquan
display_name: 考研数学第二大脑
displayName: 考研数学第二大脑
version: 2.0.0
summary: 考研数学第二大脑：包括 1987–2024 年考研数学一/二/三真题（题库实际收录 1987–2026 年共 2761 道，含答案与解析）；可检索相似真题、判断值不值得刷、智能组卷模考、背公式、记知识卡、看考频与大纲考点树。
description: 考研数学第二大脑（真题大全 + 刷题推荐 + 学习系统）。当用户发来一道考研数学题（数一/数二/数三，文字、LaTeX 或图片），问「这道题值得刷吗」「和真题像不像 / 相似度多少」「有没有类似的真题」「推荐几道同类题练习」「这题考什么 / 难度如何」，或者想按考点批量刷真题、组卷模考、背公式、记错题/知识卡、看某考点考频/标准思路/大纲考点树、做诊断和冲刺计划时，必须使用本技能：基于内置 1987–2026 年考研数学一/二/三 2761 道真题库（含答案与解析）与小程序同款的考频、大纲、公式、知识卡数据，本地零依赖完成检索、判定、练习与复习。即使没有明说“真题”“相似度”，只要是评估一道考研数学题的含金量、判断要不要花时间做、找替代练习题、制定刷题或复习计划，也应触发。
tags: [考研数学, 考研真题, 刷题推荐, 数学一, 数学二, 数学三, 公式背诵, 错题本]
license: MIT
author: lixin
---

# 考研数学第二大脑

内置数据（全部离线，无第三方依赖）：

- `data/qbank.json`：1987–2026 年数学一/二/三真题 2827 道（有效 2761 道；2027 扫描版 66 道待补答案，默认排除），带章节、考点 `kpId/kp`、题型、分值、LaTeX 题干/选项/答案/解析。
- `data/formulas.json`：512 张公式卡（LaTeX + 注解 + 适用卷别 + 关联考点）。
- `data/kp-tree.json` · `kp-archive.json` · `kp-prior.json` · `prior.json`：考点树（标准思路族 `fam`、出场题目 `qs`）、1987–2008 逐题判定出场统计、考频先验综合分、239 行考频明细。
- `data/syllabus.json` · `syllabus-kp-map.json` · `rubric.json` · `decade.json`：官方大纲 22 章与考试内容条目、大纲原子考点→真题考点映射、值不值得刷评分权重、40 年题量聚合。

> 这些能力与「黎曼刷题辅助」小程序一致：小程序是「记一道题 / 诊断 / 考点 / 考频 / 大纲 / 真题 / 公式随身看 / 今日复习 / 冲刺计划」。在 Claude 中由下列 Node 脚本（Node 18+，零依赖）完成相同的事。

约定：`SKILL="${SKILL_DIR:-$HOME/.claude/skills/kaoyan-math-zhenti-daquan}"`。本地状态（作答记录、复习进度、公式自评、知识卡、收藏、错题本、试卷）默认存 `~/.kaoyan-math-study/state.json`，可用 `--state <文件>` 或 `KAOYAN_STATE` 覆盖；不上传任何数据。

## 快速自检

```bash
node "$SKILL/scripts/selftest.mjs"      # 全部命令冒烟自检（用临时 state，不碰你的数据）
```

## 零、交互：需要追问时，拉起选择框让用户选（AskUserQuestion）

用户上传/粘贴了一道题但没说要做什么，或流程走到需要用户确认的岔路口（卷别、主考点候选、掌握度、组卷策略、要不要记录）时，**用 `AskUserQuestion` 工具拉起选择框让用户点选**——不要只发一段文字追问，也不要信息不足时硬猜。若当前宿主没有 `AskUserQuestion` 工具，就在回复里列出同样的编号选项等用户回复。

选择框写法约束（工具限制）：一次 1–4 个问题，每题 2–4 个选项，`header` ≤ 12 字，选项 `label` 简短（1–5 个词）、`description` 说明后果；有推荐项时放第一位并在 `label` 末尾标 `(Recommended)`；可多选的题设 `multiSelect: true`；用户还可以选自动附带的「Other」自己写。**选项必须对应本技能真实能力**（下表），不要编造技能没有的功能。用户消息里已经说清要做什么（如「帮我看看像不像真题」「按变限积分组 6 题」）时直接执行，不要多弹一次。

### 上传一道题后先弹的选择框（用户没说目的时）

**问题 1**（header：`这道题`，multiSelect: true）：**这道题你想做什么？**

| label | description | 对应能力 |
|---|---|---|
| 分析相似度 + 值不值得刷 (Recommended) | 检索最相似真题、是否原题、F1–F6 贴近度与性价比结论 | `find_similar.mjs` + `qbank.mjs original/judge/assess`（一.2、一.3） |
| 解析题目 | 考点拆分（大纲编码）、题目画像、核心方法、标准答案与解析 | `qbank.mjs match/show`；题库未收录的题只给方法推导并标「AI 推导，需核对」 |
| 推荐同类真题练习 | 4–6 道三档同类真题（必刷/巩固/拔高），默认带答案 | `find_similar.mjs --kp` / `--paper`（一.2） |
| 智能组卷 | 按这道题的考点 / 薄弱项 / 错题 / 某年整卷 / 随机组一套卷，可导出 MD/HTML | `exam.mjs exam --kp\|--weak\|--wrong\|--year\|--random`（三） |

**问题 2**（header：`附加`，multiSelect: true）：**还要做什么？**

| label | description | 命令 |
|---|---|---|
| 记一道题（选掌握度） | 判四档掌握度并计入自适应刷题与诊断 | `qbank.mjs intake` → `study.mjs record --mastery …` |
| 记入错题本 | 把这道题加入错题本，之后可组错题重考卷 | `qbank.mjs wrong --id`（或 `cards.mjs add --type wrong` 并补迁移规则；收藏用 `qbank.mjs fav --id`） |
| 编辑识别出的题干 | 图片/OCR 转录有误时先改题干再继续 | 按用户粘贴或修改后的文字重写 `/tmp/kaoyan-q.txt` 再跑脚本 |
| 暂不需要 | 只看结果，不写任何状态 | — |

**图片题的「编辑题干」**：读图转录后先把识别出的题干（LaTeX/文字）贴给用户；用户说识别不对、或选择「编辑题干」时，重新读图或让用户粘贴/修改题干后再继续，不要用错误转录去跑检索。

### 其他需要拉起选择框的岔路口

| 场景 | 问题（header） | 选项 |
|---|---|---|
| 用户没指定卷别且从题目判断不了 | 按哪个卷种处理？（`卷别`，单选） | 数学一 / 数学二 / 数学三 / 不限卷别全卷检索 (Recommended) |
| `intake` / `match` 给出主考点候选 top3 | 主考点选哪个？（`考点`，单选） | 候选 1 / 候选 2 / 候选 3（不对可在 Other 里自己写） |
| 记录掌握度（`study grade --record` / `record` / 记一道题） | 这道题你做到哪一步？（`掌握度`，单选） | 独立做出（1.0） / 提示后做出（0.6） / 看答案才懂（0.2） / 还是不会（0.0） |
| 说「组卷 / 来套卷子」但没说策略 | 组哪种卷？（`组卷`，单选） | 薄弱点组卷（`--weak`）(Recommended) / 错题重考（`--wrong`） / 某年真题整卷（`--year`） / 考点专项（`--kp`） |
| 组卷缺卷种或年份 | 哪个卷种？哪一年？（`卷别`） | 数学一 / 数学二 / 数学三（年份在 Other 里写） |
| 同类题推荐后用户说「再来点 / 下一步呢」 | 接下来想做什么？（`下一步`，multiSelect: true） | 再做一组同类题 / 看该考点热度与标准思路（`kp.mjs info`） / 背相关公式（`formula.mjs next`） / 把错题记入错题本 |
| 首次使用未配置 | 你考哪个卷种？（`卷种`，单选） | 数学一 / 数学二 / 数学三 |

## 一、题目入口：搜题 / 相似度 / 值不值得刷

### 1. 整理输入

- 用户只上传了题目、没说想做什么：先按「零、交互」弹选择框，再按所选路线执行（选多项就依次做完，或先做「分析相似度」）。
- 用户发图片：先读图并准确转录成 LaTeX/文字（小程序走 OCR，这里由你直接读图），保留所有条件、问法与选项；转录结果先贴给用户核对。
- 没指定卷别时：能判断就收窄（概率统计 / 无穷级数 → 数一或数三；数二不考概率、无穷级数、空间解析几何）；判断不了就**不限卷别检索**并在报告开头说明，不要默认数二。
- 只有考点没有题目：用 `--kp`；不确定考点名时先 `find_similar.mjs --list-kps --paper 数学二` 或 `kp.mjs top`。

### 2. 检索相似真题（`scripts/find_similar.mjs`，BM25 + TF-IDF，约 0.1 秒）

```bash
cat > /tmp/kaoyan-q.txt <<'EOF'
（把用户题目贴在这里，纯文本或 LaTeX 均可）
EOF
node "$SKILL/scripts/find_similar.mjs" --query-file /tmp/kaoyan-q.txt --paper 数学二 --top 8 --full
node "$SKILL/scripts/find_similar.mjs" --kp "变限积分" --paper 数学二 --top 6 --full
node "$SKILL/scripts/find_similar.mjs" --list-kps --paper 数学二
node "$SKILL/scripts/find_similar.mjs" --stats
```

参数：`--paper`（数学一/二/三，省略=全卷）、`--kp`（考点名或 kpId）、`--from/--to`（默认 1987–2026）、`--top`（1–50）、`--full`（完整解析）、`--json`、`--include-pending`。
先跑 `--top 8 --full`；top 考点跑偏就换关键句或 `--kp` 再跑；综合题可两个 `--kp` 各检一次合并候选。输出里 `likelyOriginal=true` 或题面几乎一致 → 必须标明「这是 20XX 年数学X第X题原题」。**只能引用脚本返回的真题，年份/题号/答案/解析以题库为准，绝不编造。** **同题多卷**：同一道真题常同时出现在多套试卷（同年、同题，数一/数二/数三题号可能不同）——引用年份·卷别·题号时必须把脚本给出的**全部卷别与题号都写上**（如「2018 年 · 数学一第 19 题 / 数学二第 21 题 / 数学三第 19 题」），不能只写一卷，也不要拆成多行。`find_similar.mjs` 已按题目 id 去重（同题只返回一条），标题行已展开全部卷别·题号，`--json` 的 `occurrences` / `cite` 字段即全部出场。

### 3. 原题判定 / 刷题价值 / 考点匹配 / 纠偏（`scripts/qbank.mjs`，与小程序 `engine.js` 同口径）

```bash
# 刷题价值四带：≥55% 真题级·值得精刷；≥34% 同考法·值得刷；≥23% 考法存疑·挑着做；<23% 真题不考·建议跳过
node "$SKILL/scripts/qbank.mjs" original --query-file /tmp/kaoyan-q.txt --paper 数学二
# 考点候选 top3（2-gram Jaccard，带置信度，需用户确认主考点）
node "$SKILL/scripts/qbank.mjs" match --query-file /tmp/kaoyan-q.txt --paper 数学二
# 纠偏判定：超纲 / 族外解法 / 贴合高频·低频·近六年未考（--fam 0 = 族外解法）
node "$SKILL/scripts/qbank.mjs" judge --kp 变限积分 --paper 数学二 --fam 1
# rubric 五维评分（层级 / 科目占比 / 贴近度 / 迁移 / 个人增益）→ 收益 R、性价比 R/C、结论
node "$SKILL/scripts/qbank.mjs" assess --paper 数学二 --tags H2.3,H3.2 --fidelity 1,1,1,1,1,1 \
  --level 掌握 --format 解答 --minutes 15 --transfer high
```

说明：`--fidelity` 为 F1–F6 六位 0/1（考点在纲 / 通性通法 / 计算量相当 / 综合自然 / 题型匹配 / 条件干净），拿不准判 0；`--veto 超纲|卷种错配|题干不全` 命中直接判「不值得做」；`--transfer high|mid|low`；`--personal 0–1`。脚本结论属**启发式**，必须标注可复核、可推翻；官方条文级只有大纲考点、卷种边界、要求层级、分值占比。不得编造「近十年考了 N 次」——考频只能引用 `kp.mjs` / `find_similar.mjs --list-kps` 的真实统计。

### 4. 值不值得刷 与 输出报告

判定参考（结合数学判断，勿机械套用）：

- **值得刷**：近 10 年高频考点或经典题型；核心方法通用、能迁移；题面干净、计算量合理；能暴露常见错误；或本身是真题/高质量改编。
- **可刷（优先级一般）**：与前几年真题重复度高；方法常规但计算量大；偏题但在考纲内。
- **不建议刷**：超出所考卷别大纲；纯靠特殊技巧或超纲结论；条件含糊/答案存疑；与真题主流考法脱节（`original` 判 skip）。
- 原题或只改数字：结论应是「值得快速过一遍 / 必须掌握」，不要说「太老不用刷」；年份老但近年仍考的考点要指出近年复现（用检索到的年份支撑）。

输出模板（中文，LaTeX 用 `$...$` / `$$...$$`，先结论后展开）：

```markdown
## 一句话结论
**值得刷 / 可刷但优先级低 / 不建议刷** —— 一句话理由（含最匹配真题）。

## 题目画像
- **卷别 / 题型 / 分值**：…
- **考点**：主考点（用题库考点名）＋次考点；**核心方法**：2–4 步解法骨架
- **难度 / 计算量 / 易错点**：…

## 与真题的相似度
| 排名 | 年份·卷别·题号（同题多卷写全） | 题型/分值 | 考点 | 相似度 | 像在哪 / 差别 |
|---|---|---|---|---|---|
| 1 | 2018·数学一第19题/数学二第21题/数学三第19题 | 解答题/10–11分 | 数列敛散性的判定 | 极高（原题） | … |

相似度分级：极高（原题/只改数字）/ 高（同考点同方法，1–2 处变化）/ 中（同考点不同方法或同方法跨考点）/ 低（仅词汇相近）。

> 同题多卷：同一道题在多套试卷都出了——年份只写一次，**所有卷别·题号都写上**（如 `2018·数学一第19题/数学二第21题/数学三第19题`），不要只写一卷，也不要拆成多行；分值不同时写清各卷分值。`find_similar.mjs` 已按题目 id 去重，照返回的 `occurrences` / `cite` 抄全。

## 值不值得刷
结论 + 3 条理由（考点频率 / 方法价值 / 时间投入）+ 具体刷法（限时、重点步骤、做完核对什么）；判定「不建议刷」时给出替代真题。

## 推荐同类真题练习（N 道）
按三档分组（总数默认 4–6 道）：
- **必刷 · 同模板/同考点（2–3 道）**
- **巩固 · 同方法变式（1–2 道）**
- **拔高 · 跨考点综合（0–1 道，可选）**

每道题：**[年份 · 卷别 · 第X题 · 题型 · 分值] 考点：xxx** + 完整题干 + 推荐理由 / 建议限时。
同题多卷时卷别·题号写全，如 **[2018 · 数学一第19题 / 数学二第21题 / 数学三第19题 · 解答题 · 10–11分]**，年份只写一次。

## 答案与解析
放在最后，只列推荐题；**答案：** …；**关键步骤：** …（以题库解析为准）
```

用户说「只要题不要答案」则省略最后一节；数量超过 10 道分两批。

## 二、图鉴类能力：考频 / 考点热度 / 大纲 / 考点树

### 考频先验排行（`scripts/kp.mjs top` / `prior`）

```bash
node "$SKILL/scripts/kp.mjs" top --paper 数学二 --n 25       # S = 频率 F×0.7 + 难度 D×0.3；含 hard 预估错误率、年均题次
node "$SKILL/scripts/kp.mjs" prior --search 变限             # 考频先验明细：章节/题型/考点/考频/难度/分值
```

回答「哪个考点最该优先投入」「这个考点考频高不高」时引用这里；`hard` 高 = 历年得分普遍偏低，适合优先补。

### 考点画像：热度 + 标准思路 + 出场真题（`scripts/kp.mjs info`）

```bash
node "$SKILL/scripts/kp.mjs" info 变限积分 --paper 数学二
```

输出：近六年 2021–2026（`n6`）/ 2009–2020（`old`）/ 1987–2008 题面判定（`arc`）**分段热度**（不同可信度不混报）+ 逐年出场 + 该卷标准思路族 `fam` + 出场真题年份题号。`study.mjs` 的 `diagnose` 与 `next` 用同一套 `n6` 算优先级。

### 官方大纲 与 大纲考点树（`scripts/kp.mjs outline` / `tree`）

```bash
node "$SKILL/scripts/kp.mjs" outline --paper 数学一 --chapter H1
node "$SKILL/scripts/kp.mjs" outline --paper 数学二 --search 中值
node "$SKILL/scripts/kp.mjs" tree --paper 数学二 --chapter H1
node "$SKILL/scripts/kp.mjs" tree --paper 数学一 --kp 变限积分
```

`tree` 是四层树：大纲章 → 原子考点（按大纲原文「；」拆分，不改写）→ 映射的真题考点 → 标准思路族 → 出场真题。大纲只规定考什么，**大纲与真题热度两棵树不互校**；没映射就如实显示「真题库暂无对应题目」。卷别边界另见 `references/exam-scope.md`。

## 三、练习与模考

### 摸底 / 自适应刷题 / 掌握度 / 诊断（`scripts/study.mjs`）

```bash
node "$SKILL/scripts/study.mjs" init --paper 数学二 --target 120 --exam-date 2026-12-20
node "$SKILL/scripts/study.mjs" diagnostic --paper 数学二 --n 12 --seed 1   # 按近年章节分值分层抽题，先题后答案
node "$SKILL/scripts/study.mjs" next --paper 数学二 --n 8                   # 到期复习 → 薄弱考点 → 补充新题
node "$SKILL/scripts/study.mjs" grade --qid 2256 --answer A --record --minutes 3   # 客观题自动判分
node "$SKILL/scripts/study.mjs" grade --qid 2256 --answer B --record        # 判错并写入错题/复习队列
node "$SKILL/scripts/study.mjs" record --qid 2256 --mastery 0.6 --mode intake     # 四档掌握度
node "$SKILL/scripts/study.mjs" due --paper 数学二                          # 今日到期复习（1/3/7/15/30/60 天）
node "$SKILL/scripts/study.mjs" mastery --paper 数学二                      # 章节掌握度热力表
node "$SKILL/scripts/study.mjs" diagnose --paper 数学二                     # 优先级 = 近六年考频 × (1−掌握度)
node "$SKILL/scripts/study.mjs" plan --paper 数学二 --target 120 --exam-date 2026-12-20 --hours-per-week 15
node "$SKILL/scripts/study.mjs" report --days 7                             # 周报：正确率/用时/薄弱点/连续打卡
node "$SKILL/scripts/study.mjs" graph --paper 数学二 --format mermaid       # 章节—考点图谱（mermaid|json|text）
node "$SKILL/scripts/study.mjs" focus --minutes 25 --note "复盘错题"        # 专注/打卡记录
```

四档行为掌握度（与小程序一致，不二值化「对错」）：`1.0` 独立做出、`0.6` 提示后做出、`0.2` 看答案才懂、`0.0` 还是不会；`>= 0.6` 记为掌握。解答题/证明题由你按步骤判分，用 `record --correct true|false` 或 `grade --correct true|false --record` 记录，并写清给分理由。

### 智能组卷 / 模考阅卷 / 错题重考（`scripts/exam.mjs`）

```bash
# 全真卷：选择 10×5 + 填空 6×5 + 解答 6 题 70 分 = 150 分，180 分钟；可导出 Markdown / 打印 HTML（含 MathJax）
node "$SKILL/scripts/exam.mjs" exam --paper 数学二 --weak --out /tmp/paper.html
node "$SKILL/scripts/exam.mjs" exam --paper 数学二 --kp 变限积分 --n 6 --out /tmp/kp.md
node "$SKILL/scripts/exam.mjs" exam --paper 数学二 --year 2024 --out /tmp/2024.md      # 某年真题整卷
node "$SKILL/scripts/exam.mjs" exam --paper 数学二 --wrong --out /tmp/wrong.md         # 错题重考卷
node "$SKILL/scripts/exam.mjs" exam --paper 数学二 --random --seed 7 --json --with-answers
# 交卷判分：客观题自动；解答题用 --scores "序号:得分" 按步骤给分；错题自动写入复习队列
node "$SKILL/scripts/exam.mjs" grade-exam --exam <考试id> --answers "1:D,2:B,12:1/2" --scores "17:10,18:6"
node "$SKILL/scripts/exam.mjs" grade-exam --exam <考试id> --key                    # 只看答案与解析
```

组卷策略：`--random`（随机）、`--weak`（按掌握度加权，薄弱考点优先）、`--wrong`（错题本题重组）、`--year`（整卷）、`--kp`（考点专项）；`--n` 可组小题量专项卷（按题型名额比例分配）；`--from/--to` 限定年份；`--with-answers` / `--show-source` 控制是否带答案与出处。旧结构（2020 及以前）套卷只作知识点训练，不计全真模考成绩。用户说「组卷」但没说策略或卷别时，先按「零、交互」弹选择框。

## 四、公式随身看（`scripts/formula.mjs`）

```bash
node "$SKILL/scripts/formula.mjs" list --paper 数学二 --search 等价无穷小
node "$SKILL/scripts/formula.mjs" show --id f_d399832150
node "$SKILL/scripts/formula.mjs" next --paper 数学二 --n 10          # 背记队列：到期在前 → 新卡
node "$SKILL/scripts/formula.mjs" next --paper 数学二 --n 10 --with-answer
node "$SKILL/scripts/formula.mjs" rate --id f_d399832150 --choice known   # 三档自评：known 记得 / vague 模糊 / forgot 忘了
node "$SKILL/scripts/formula.mjs" stats --paper 数学二
node "$SKILL/scripts/formula.mjs" next --paper 数学二 --quick         # 快翻：按章全量，不写进度
```

间隔 1 / 3 / 7 / 15 / 30 天：`known` 升级、`vague` 至少 level 1、`forgot` 归零重来。陪背时先只给标题让用户回忆，再给 `show` 核对，最后按用户自评 `rate`。

## 五、知识卡 与 今日复习（`scripts/cards.mjs`）

```bash
node "$SKILL/scripts/cards.mjs" add --type wrong --title "中值定理构造辅助函数" \
  --tags H2.3,H3.2 --error-type 思路缺失 --source "2024 数二真题 T17" --difficulty 4 \
  --body "题干要点：…\n正解关键：…\n迁移规则：见到二阶导 → 两次罗尔"
node "$SKILL/scripts/cards.mjs" list --tag H2.3
node "$SKILL/scripts/cards.mjs" show --id 20261223-001
node "$SKILL/scripts/cards.mjs" due                      # 今日到期，按错因聚类→章节→难度
node "$SKILL/scripts/cards.mjs" done --id 20261223-001 --result ok    # ok 升级 / again 归零
node "$SKILL/scripts/cards.mjs" stats                    # 类型/错因分布/反复卡住
node "$SKILL/scripts/cards.mjs" export --id 20261223-001 # 导出 Markdown
node "$SKILL/scripts/cards.mjs" remove --id 20261223-001
```

五类卡：`wrong` 错题 / `concept` 知识点 / `method` 方法 / `formula` 公式 / `assessment` 题评。错因固定五类：思路缺失、概念不清、计算失误、审题错误、公式记错；标签用大纲编码 `H2.3 / L5 / P7`。**题评卡不进复习清单**；没有「迁移规则」的错题卡视为未完成，要提醒用户补。间隔 1/3/7/15/30/60 天。

## 六、记一道题（`scripts/qbank.mjs intake`，对应小程序拍照录入）

```bash
node "$SKILL/scripts/qbank.mjs" intake --query-file /tmp/kaoyan-q.txt --paper 数学二
```

一次输出：① 刷题价值四带；② 考点候选 top3（需用户确认）；③ 主考点热度 + 标准思路族；④ 四档掌握度选项。流程：
1. 用户上传图片/文字 → 读图转录（不必要求用户自己打字）；只说上传了一道题、没说做什么时先弹选择框（见「零、交互」）。
2. 跑 `intake`，用选择框让用户确认考点/思路族（不要只发文字追问）。
3. 用选择框让用户选四档掌握度 → `study.mjs record --qid <原题 id> --mastery <1.0|0.6|0.2|0.0> --mode intake`；需要沉淀就 `cards.mjs add --type wrong ...`（补迁移规则）。
4. 若 `original` 命中原题且与用户题目一致：以题库标准题干替换识别结果，并说明已命中 20XX 年真题。

## 七、真题档案室 / 收藏 / 错题本（`scripts/qbank.mjs`）

```bash
node "$SKILL/scripts/qbank.mjs" stats --paper 数学二
node "$SKILL/scripts/qbank.mjs" browse --paper 数学二 --year 2024 --type 选择题 --limit 20
node "$SKILL/scripts/qbank.mjs" browse --paper 数学二 --kp 变限积分
node "$SKILL/scripts/qbank.mjs" show --id 2256                       # 题干/选项/答案/解析 + 考点热度 + 标准思路
node "$SKILL/scripts/qbank.mjs" fav --id 2256                        # 收藏（--remove 取消）
node "$SKILL/scripts/qbank.mjs" wrong --id 2256                      # 错题本（--remove 移出）
node "$SKILL/scripts/qbank.mjs" favs --paper 数学二
node "$SKILL/scripts/qbank.mjs" wrongs --paper 数学二
```

## 硬规则

- **不编造数学与真题**：题目条件、答案、数值、公式、年份、题号、解析一律以题库为准；不确定就标「待核对」。变式题必须标注「AI 生成，答案需自行验算」。
- **不编造真题频次**：不说「近十年考了 N 次」「命中率 90%」；只用 `kp.mjs` / `qbank.mjs` / `find_similar.mjs` 的真实统计，并区分 n6 / old / arc 三段口径。
- **不把启发式当官方**：F1–F6 贴近度、迁移价值、值不值得刷属启发式，必须带判据并标明可推翻；只有大纲考点、卷种边界、要求层级、分值占比是官方条文级。大纲不规定「像不像真题」。
- **四档掌握度**：不二值化「对错」；用户没记录 ≠ 没掌握（覆盖度只说明没测）。
- **不制造焦虑**：倒计时、进度、不推荐结论只陈述事实，不评价用户能力。
- **不擅自改用户数据**：状态文件只经脚本写入；不覆盖、不批量删除 `~/.kaoyan-math-study/state.json` 以外的东西。
- **数学符号**：输出统一 `$...$` / `$$...$$`，直接用脚本返回的 LaTeX 字段（`stemTex/optionsTex/answerTex/solutionTex`）。
- **追问用选择框**：凡是需要用户做选择或确认（做什么、卷别、主考点、掌握度、组卷策略、是否记录）一律用 `AskUserQuestion` 选择框让用户点选，不要只发文字追问，也不要信息不足时硬猜（见「零、交互」）。

## 资源

- `scripts/find_similar.mjs` — 真题相似检索（BM25 + TF-IDF，疑似原题标记）。
- `scripts/qbank.mjs` — 真题档案室 / 搜题匹配 / 原题判定与刷题价值 / 纠偏 / intake / assess / 收藏 / 错题本。
- `scripts/study.mjs` — 摸底、自适应选题、判分、掌握度、诊断、计划、周报、图谱、专注。
- `scripts/exam.mjs` — 智能组卷（全真/薄弱/错题/年份/考点）、导出 Markdown/HTML、模考判分。
- `scripts/formula.mjs` — 公式随身看（清单/翻卡/背记队列/三档自评/进度）。
- `scripts/kp.mjs` — 考频排行、考点热度与标准思路、考频明细、官方大纲、大纲考点树、40 年档案。
- `scripts/cards.mjs` — 五类知识卡、今日复习、错因统计、导出。
- `scripts/lib_qbank.mjs` · `scripts/lib_extra.mjs` — 共享状态与数据层。
- `scripts/selftest.mjs` — 全命令自检（56 项）。
- `scripts/build_data.mjs` — 维护脚本：从真题源数据重建 `data/qbank.json`。
- `references/exam-scope.md` — 数一/二/三考纲范围与章节速查。
- `data/*.json` — 题库、公式、考点树、考频、大纲、rubric、40 年档案。
