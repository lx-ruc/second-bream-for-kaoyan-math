## Why

有用的外部数据（来自第三方 `kaoyan-Math-2.0` 的真题/公式/1987–2008 标注与解析）目前散落在仓库外的兄弟目录 `kaoyan-Math-2.0/` 里，构建脚本用硬编码相对路径去读它。那目录未纳入 git、含 600MB `node_modules` 与平台代码，一旦被移动或清理，小程序的 `decade` / `kp-archive` / `formula` 数据就无法重建。

## What Changes

- 在仓库顶层新增 `data/external/`（外部数据正典，单份）与 `data/tools/`（维护这些数据的构建脚本），把 `kaoyan-Math-2.0` 中**实际被消费或即将被消费**的数据与脚本迁入。
- 迁移数据：`all_questions.json`、`anno-1987.json`、`anno-1987-labels.json`、`anno-1987-solutions.json`、`formulas.json`、`syllabus.json`、`syllabus-index.json`、`syllabus-index.log`、`classify/`、`sol-work/`。
- 迁移脚本：`build-mp-formulas.cjs`、`add-formula-ids.cjs`、`lib/latex-to-text.cjs`、`classify-{prep,apply}.cjs`、`archive-solutions-{prep,gen,apply,pdf}.cjs`、`build_syllabus_index.py`、`enrich_families.py`、`render_index_html.py`。
- 改写所有引用点：`mp/scripts/build-decade.js`、`mp/scripts/build-kp-archive.js`、`mp/scripts/test-formula-data.js`，以及迁入脚本自身的输入/输出路径。
- 消除 `formulas.json` 两份镜像副本的 md5 校验，改为单一正典文件；`meta.source` 等来源字符串改为新路径。
- `kaoyan-Math-2.0/` 就地保留不删（未跟踪的外部目录，不再被任何脚本引用）。

## Capabilities

### New Capabilities

- `external-data-layer`: 仓库内的外部数据正典目录（`data/external/`）与对应构建脚本（`data/tools/`），保证派生数据可离线重建、不依赖仓库外路径。

### Modified Capabilities

（无）

## Impact

- 新增 `data/external/`、`data/tools/`；修改 `考研数学第二大脑/mp/scripts/` 3 个脚本；重新生成 `mp/data/decade.js`（仅来源字符串变化）与 `mp/packageFormula/data/formulas.js`（仅头部来源注释变化）；`npm run verify` 全绿。
