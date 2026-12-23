# external-data-layer Specification

## Purpose
把来自第三方 `kaoyan-Math-2.0` 的有用外部数据收进仓库顶层 `data/external/`，并把维护这些数据的构建/校验脚本集中在 `data/tools/`，使派生数据可离线重建、不再依赖仓库外目录。

## Requirements
### Requirement: 外部数据正典位于仓库内
系统 SHALL 将第三方数据集（真题全量、1987–2008 标注与解析、公式手册、大纲索引）存放在仓库顶层 `data/external/`，并且仓库内的构建脚本与回归测试 SHALL 只从该目录读取，不再依赖仓库外的 `kaoyan-Math-2.0/` 目录。

#### Scenario: 离线重建 1987–2026 逐年题量
- **WHEN** 在 `考研数学第二大脑/mp` 下运行 `npm run build:decade`
- **THEN** 脚本从 `data/external/all_questions.json` 读取并生成 `mp/data/decade.js`

#### Scenario: 公式数据契约回归
- **WHEN** 运行 `node scripts/test-formula-data.js`
- **THEN** 脚本从 `data/external/formulas.json` 读取正典，找不到即失败（不再跳过）

### Requirement: 构建脚本集中存放
系统 SHALL 将维护 `data/external/` 数据的生成/校验脚本集中在 `data/tools/`，其输入输出路径均相对仓库根解析，不出现硬编码的 `kaoyan-Math-2.0` 路径。

#### Scenario: 公式重建脚本
- **WHEN** 运行 `node data/tools/build-mp-formulas.cjs --data`
- **THEN** 读取 `data/external/formulas.json` 并写出 `考研数学第二大脑/mp/packageFormula/data/formulas.js`

#### Scenario: 标注与解析校验
- **WHEN** 运行 `node data/tools/classify-apply.cjs --check` 或 `node data/tools/archive-solutions-apply.cjs --check`
- **THEN** 读取 `data/external/` 下对应中间产物并通过校验

