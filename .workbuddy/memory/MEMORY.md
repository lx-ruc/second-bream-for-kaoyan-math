# 第二大脑项目 · 长期记忆

## 仓库与协作
- **本机开发目录：`/Users/lixin/liman`**（2026-11-30 从 `/Users/lixin/WorkBuddy/第二大脑` 整体 mv 过来，原目录已空）。所有脚本/路径引用以此为准。
- 远程：`ssh://git@ssh.github.com:443/lx-ruc/second-bream-for-kaoyan-math.git`（**必须 443**，22 端口不通；走 https 要先清掉失效的 `http.proxy`）
- 多机开发：**每次动手前先 `git pull`**；**提交时全量提交**（含 `.workbuddy/memory/`），另一台机器的 WorkBuddy 靠仓库延续上下文；**每次有更新都提交并推送到 GitHub**（用户 2026-12-21 要求，不攒本地）。 已用 `git-auto-sync` skill + `.claude/settings.json` hooks 自动化：SessionStart 检查/拉取最新，Stop 自动提交推送（排除 `kaoyan-Math-2.0/`、`.env` 等）。
- 语料来源：作者本人的腾讯文档空间（三卷真题索引 / 75 篇逐题精讲 / 「为你代研」考频表），非爬取。

## 产品
考研数学纠偏工具，小程序名 **黎曼刷题辅助**。参赛「AI 创造公开赛 · 考研小工具限时挑战」（截稿 2027-01-06）。核心不是错题本，是「这道题该不该做」。方案见 `设计/考研数学第二大脑-设计方案.html`（v0.3）。

## 硬约束（用户纠正过，别再犯）
1. 模型不判断「重不重要」，重要性只能由真题统计得出。
2. 题 ↔ 思路族的对应由**用户点选**。精讲解析里的「法一／法二」是同一道题的**不同解法**，不是思路族编号——这条例错两次，用户明确纠正过。
3. 熟练度只记四档行为事实（独立做出 1.0 / 提示后 0.6 / 看答案 0.2 / 还是不会 0），不采自评。
4. 考频表的 239 个考点与真题索引的 92 个考点**名称匹配仅 8%**，`泰勒公式`会错配到「根据通项公式求极限」，不能自动合并，必须人工映射表。→ 已建 `v2/build_kpmap.py`（覆盖 225/239 行、92/92 考点；空间解析几何 15 行有意留空）；评分见 `v2/build_prior.py`，三步链 `build_kpmap → build_prior → build`。
5. 三卷共用一棵超集考点树；画像按五个池聚合（高数三卷分池、线代三卷合并、概率一三合并）。
6. **两套语料不能互相校准**。考频表的一对多映射按 1/n 等额分摊，不许用真题库出场数做权重——那是用 A 语料校正 B 语料，违反「重要性只能由真题统计得出」。等额分摊的不确定性留在界面上说明，不藏起来。
7. **数据分不出高下时不许假装分得出**。同分考点名次必须并列，不按名字硬拆成 1..92。这与「模型不判断重要性」是同一条约束。**并列组数必须从数据动态派生，不硬编码**——2026-11-24 实测 `v2/data/prior.json` 为 **12 组并列 / 32 个考点**（rank 1..90、72 个不同名次、跳号 20）；旧记录「8 组」来自 `build_prior.py` 注释，与当前数据不符；2026-11-24 已裁决并将该注释同步更正为 12 组（主理人复核 + 开发双向实测一致）。

## 语料事实（2026-11-08 全量后）
1224 条题坐标 / 92 考点 / **170 篇精讲全覆盖**（数一68/数二45/数三57）/ **1224 题题干+答案+解析全量**（qbank.js 1.4MB，走 packageExam 分包，答案默认折叠）/ 239 行考频。抓取用 `v2/fetch_space.py`（官方 MCP 端点，token 走环境变量）。
坐标题是热度统计的分母，不能删；「仅坐标」概念已被全量题干取代，但界面入口仍保留跳转真题详情。

## 小程序考频页已改为 92 考点排序视图（2026-11-24）
- `mp/pages/prior` 不再渲染 239 行考频表，改为按综合分 S 降序的 92 考点排行榜；数据 `mp/data/kpPrior.js` 由 `v2/build_mp_prior.py`（读 `prior.json` + `kp.json`，按 id 补 scope/chap）生成，幂等。
- **两个名次不能混**：`rank` = 三卷 92 考点合并名次（同分并列、跳号，不随卷别/搜索变）；`volRank` = 本卷序号（切卷重排，搜索只隐藏行不重编）。页面同时显示两者，避免用户误以为跨卷名次会变。
- 评分区只用于排序，**不是学习建议**；`nrow<=2` 展开详情给小样本提示。页脚五条口径说明常驻可见（239 行人工映射、1/n 等额分摊、三卷合并排名同分并列、数一缺空间解析几何整章、评分只用于排序）。
- `mp/data/prior.js` 旧 239 行数据保留，`engine.priorRows` 也保留（test-data 旧断言依赖），新增 `engine.priorKpRows(vol, kw)`。
- `cd mp && npm run verify` 全绿（静态 + 数据 + 37 + 21 + 30）；注意 `npm run verify` 不等于真机能跑。

## 当前进度（2026-11-09）
`mp/` 小程序四页 + 真题详情分包 packageExam 已完成。开发者工具编译验证通过（模拟器渲染正常，白屏修复确认）；正式 AppID `wx3b8baf398bf449d2` 已生效（touristappid 真机会报 41002），真机调试解锁。
**做题前纠偏四带**（2026-11-08）：`engine.practiceValue` 按与真题库最高相似度分带，边界 0.55/0.34/0.23 是全量标定出来的（同考点不同题 5873 对 p95=0.338、跨考点 14365 对 p99=0.226），不是拍的。
仍欠：App 域自动化冒烟（`npm run e2e` 已备好，需 IDE 扫码登录，见 memory/2026-11-07）、真机实跑拍照识题、发布（需在 mp 后台把 `mp-api.app.workbuddy.host` 加入 request 域名白名单，或把 urlCheck 改回 true）。
已知限制：小程序无 DOM 跑不了 KaTeX，公式用 Unicode 近似（`xᵐ`、`∫₀ˣ` 可用，矩阵失真）；热度归一化系数 n6/8 是拍的，语料做大后要重校。

## 云服务（2026-11-06）
- 小程序应用 `wbapp_0O2obdqnkhk3o0ON9v837l`（考研第二大脑）已开通云服务，仅用了 LLM 模块做拍照识题（视觉模型，免密钥）。记录仍存 wx.storage，用户明确选了本地存储。
- `endpoint` = `https://mp-api.app.workbuddy.host`；`publishableKey` 可入库，资源 id / provider key 不落地。
- 小程序 npm：`@tencent-ai/workbuddy-cloud-sdk@dev` 的 `/miniprogram` 子路径，必须配 `createDiagnosticWx(wx)`。
- **发布前检查**：小程序请求域名白名单必须包含 `mp-api.app.workbuddy.host`，否则运行时报 `auth_` 错误。

## 云网关约束（2026-11-09 实测，两端通用）
- **只接受 `stream: true`**，非流式一律 `request_invalid_parameter`。必须自己读 SSE。
- **SSE 解析必须留残留缓冲**：一次 `read()` 可能把 `data: {...}` 切成两半，不留缓冲会随机丢字符。
- 视觉可用模型：`glm-5.3-flash`（`glm-4.6v` 在该网关不可用）。
- ~~按 Origin 放行、Web 端可免后端直连~~ **已于 2026-11-24 失效，见下节。**

## ⚠ 云网关鉴权已变（2026-11-24 实测）
- 网关 `/.cloud/llm/*` 现在**强制登录态**，仅凭 `publishableKey` 裸调一律 `401 login_required`
  （curl 实测：纯文本、模型清单同样 401 → 整体策略变化，不是视觉模型单独限制）。
- **别再相信「免密钥」「Web 可直连」「publishableKey 写前端也盗不走」**——那是钻了网关当时不校验的空子。
- SDK 官方设计一直是必须登录：Web 走 `signInWithOAuth` + `handleWorkBuddyCallback`；
  小程序走 `signInWithWorkBuddyMiniProgram` + `handleWorkBuddyMiniProgramCallback`，并需配 `workBuddyOAuthClientId`。
- **小程序端从未实现过登录**，之前能识题全靠那个空子。

## 小程序登录已接入（2026-11-24，用户选「只修小程序端」）
- `utils/cloud.js`：补 `workBuddyOAuthClientId`（平台下发，`cb_jq6Q…_wbapp_…`，原样传、不拼接）；新增 `isLoggedIn()` / `signIn()`。
- `app.js`：`onShow(options)` 把 options **原样**交给 `handleWorkBuddyMiniProgramCallback`，挂 `authReady`；云初始化失败时给已 resolve 的 Promise，**App 层绝不抛**。
- `pages/intake`：`onShow` 先 `await getApp().authReady` 再读登录态；未登录识题 → 不发请求、`needLogin=true` 亮「登录后识别」常驻按钮（不是 toast）；登录回跳后自动 `reOcr` 续上。
- `utils/ocr.js`：`recognize` 前先判登录态；`mapError` 加 `login_required`（SDK 对 401 归 `kind:unauthenticated`，code 是服务端原样值，**不是 `auth_` 前缀**，之前会被兜底规则翻成「识别失败换张图」）。
- **被测试抓到的真 bug**：`onShow` 里先 `refreshLogin()`（它会把 `needLogin` 清成 false）再判断 `needLogin`，导致登录成功后识别永远续不上。修法：判断前先把 `wasBlocked` 记下来。
- 测试 `mp/scripts/test-login.js`（30 项，已串进 `npm run verify`）：mock `Module._load` 替换 SDK、mock `wx`，驱动**真实** `app.js` + `intake.js`。
  写 harness 的坑：`img.js` 模块顶层就碰 `wx`，`global.wx` 必须先于任何业务 require；`loadApp` 后要记得调 `app.onShow({})`（真实冷启动一定有）。
- **未验证**：真实授权往返只能在微信里跑（H5 预览做不了原生跳转）。需真机/开发者工具实测一次完整登录。
- **Web 原型未接登录**（用户决定只修小程序），其识题暂不可用；`v2/src/ocr-web.js` 仍是裸调，注释已标注失效。

## 小程序定名（2026-11-24）
- 产品名 **黎曼刷题辅助**，AppID `wx3b8baf398bf449d2`（未变）。
- 「第二大脑」仍是仓库/目录/设计方案名，**有意不改**（改了会破坏路径引用）。
- `v2/build.py` 的 KaTeX 现读 `v2/node_modules/katex/dist`（锁 0.16.22），首次要 `npm install`；曾写死 `/tmp` 重启即坏。
- `v2/test-web.js` 测试图在仓库内 `v2/testdata/test_problem.png`，不再依赖 `/tmp`。

## 题干匹配的硬约束（2026-11-09 标定，两端必须完全一致）
1. **阈值 0.55 不能动**。用 0.55~0.78 六档重标过，0.55 是命中率/误报的最优拐点
   （0.55 命中 90%，0.78 只剩 36%）。
2. **试卷元信息必须清**（年份/卷别/题号/分值）。不清：命中 73%；清：98%。
   带括号的整块必须最先删，否则会留下半边括号拼出新噪声。
3. **上下标必须归一**：Unicode 上下标 → ASCII，再抹掉 `^` `_`。
   p05 提升 0.424 → 0.605（含上下标的 1016 题、模拟 12% 漏字）。小程序库内含 `^` 812 处、`_` 1291 处。
4. **来源（src）不能被匹配结果改写**。拍照认出原题，来源仍是 photo——这是行为事实。
   曾经写成 `IN.orig ? "exam"`，导致来源分布直接失真。
5. 跨考点「错认」明细里，多数是**题库同一道题登记到两个考点**（题干字符完全一致、题号差 1），
   属语料重复，不是算法错，不用管。

8. **考点树不是大纲**。`data/kp.json` 92 个考点来自三卷真题索引、按真题出场归类；
   数二 11 章/数三 19 章与大纲逐章对齐，数一少「向量代数和空间解析几何」整章（源索引就没有），
   且把大纲「参数估计+假设检验」并成一章。页面与 README 必须写明来源，不许让人以为它按大纲编。
   核对脚本 `v2/build_audit.py`（章级对照 / 跨卷命名 vs 真实差异 / 承载性证据），可重跑。
   **2026-11-24 起已新增一棵独立的官方大纲树**（小程序「大纲」tab，`mp/data/syllabus.js` 由 `v2/build_syllabus.py` 从 skill v1.3.0 的 `outline.json` 转录）：**两棵并列、不合并、不互校**——不用大纲校正真题热度，也不用真题热度校正大纲；数一真题索引缺「向量代数和空间解析几何」整章，但官方大纲有 H4 这一章，两边各自显示、不互相补缺。大纲页卷别用 `ekb.syl.vol`，不覆盖 `ekb.vol`。
9. **大纲条目覆盖不能靠关键词自动匹配判定**。「向量运算」会命中「定积分的概念与性质」、
   「行列式展开」会命中「幂级数展开式」、「矩」被「矩阵」吞掉。这层只给证据、人工下结论。
10. **跨卷差集方向容易写反**：`union - s[v]` 是「本卷缺」，不是「本卷独有」。
    命名差异（同概念两个名字）必须与真实差异分开报，混报等于制造假缺口。
