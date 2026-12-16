# Tasks

## 1. 建立目录并迁入数据与脚本

- [x] 1.1 创建 `data/external/`，拷入 `all_questions.json`、`anno-1987.json`、`anno-1987-labels.json`、`anno-1987-solutions.json`、`formulas.json`、`syllabus.json`、`syllabus-index.json`、`syllabus-index.log`、`classify/`、`sol-work/`
- [x] 1.2 创建 `data/tools/`，拷入 `build-mp-formulas.cjs`、`add-formula-ids.cjs`、`lib/latex-to-text.cjs`、`classify-prep.cjs`、`classify-apply.cjs`、`archive-solutions-prep.cjs`、`archive-solutions-gen.cjs`、`archive-solutions-apply.cjs`、`archive-solutions-pdf.cjs`、`build_syllabus_index.py`、`enrich_families.py`、`render_index_html.py`

## 2. 改写引用路径

- [x] 2.1 `mp/scripts/build-decade.js`：数据源指向 `data/external/all_questions.json`，更新 `meta.source` 与注释
- [x] 2.2 `mp/scripts/build-kp-archive.js`：`ANNO_BASE` 指向 `data/external/`
- [x] 2.3 `mp/scripts/test-formula-data.js`：正典指向 `data/external/formulas.json`，去掉镜像副本与跳过逻辑
- [x] 2.4 `data/tools/` 下的 JS 脚本：`ROOT`/`DATA`/`WORK`/输入输出路径改为仓库内相对路径；`build-mp-formulas.cjs`、`add-formula-ids.cjs` 去掉镜像副本，只读写单一正典
- [x] 2.5 `data/tools/` 下的 Python 脚本：`build_syllabus_index.py`、`enrich_families.py`、`render_index_html.py` 的 `HERE`/`ROOT`/输入/输出/KATEX 路径改为新布局

## 3. 验证

- [x] 3.1 重跑 `node scripts/build-decade.js` 与 `node scripts/build-kp-archive.js`，确认产物除来源字符串外不变
- [x] 3.2 跑 `node data/tools/classify-apply.cjs --check`、`node data/tools/archive-solutions-apply.cjs --check`
- [x] 3.3 跑 `node data/tools/build-mp-formulas.cjs --data`，确认 `formulas.js` 仅头注释变化
- [x] 3.4 跑 `python3 data/tools/build_syllabus_index.py`、`python3 data/tools/render_index_html.py`，确认《大纲真题索引》可重建
- [x] 3.5 `cd 考研数学第二大脑/mp && npm run verify` 全绿
- [x] 3.6 全仓 grep 确认不再有脚本引用 `kaoyan-Math-2.0/` 路径
