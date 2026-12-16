## Goals

- 把被小程序/原型消费的外部数据及其生成脚本收进本仓库，路径固定、可重现。
- 只迁有用的，不迁第三方平台代码、未消费数据与一次性产物。
- 尽量少改业务代码：仅改路径常量与来源字符串。

## Directory Layout

```
liman/
  data/
    external/                        # 外部数据正典（只读源）
      all_questions.json             # 2185 题，build-decade.js 输入
      anno-1987.json                 # 1987-2008 题面/卷别
      anno-1987-labels.json          # 1987-2008 考点标签（build-kp-archive.js 输入）
      anno-1987-solutions.json       # 1987-2008 答案与解析
      formulas.json                  # 公式正典（唯一一份）
      syllabus.json                  # build_syllabus_index.py 输入
      syllabus-index.json / .log     # 大纲真题索引产物
      classify/                      # 1987-2008 标注批次（classify-apply 输入）
      sol-work/                      # 答案解析生成中间产物
    tools/                           # 数据构建脚本
      build-mp-formulas.cjs / add-formula-ids.cjs / lib/latex-to-text.cjs
      classify-prep.cjs / classify-apply.cjs
      archive-solutions-{prep,gen,apply,pdf}.cjs
      build_syllabus_index.py / enrich_families.py / render_index_html.py
```

## Path Constants

- `data/tools/*.cjs`: `ROOT = path.resolve(__dirname, '..', '..')`（= liman 根）；`DATA = path.resolve(__dirname, '..', 'external')`；`REPO` 即 liman 根。
- `data/tools/*.py`: `HERE` = data/tools，`EXTERNAL = os.path.join(os.path.dirname(HERE), 'external')`，`ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))`。
- `mp/scripts/build-decade.js`：`SRC = <liman>/data/external/all_questions.json`（仍支持 `EKB_ALL_QUESTIONS` 覆盖），`meta.source = 'data/external/all_questions.json'`。
- `mp/scripts/build-kp-archive.js`：`ANNO_BASE = <liman>/data/external`。
- `mp/scripts/test-formula-data.js`：`CANON = <liman>/data/external/formulas.json`，删除镜像副本断言，改为「正典存在」强断言。
- `build-mp-formulas.cjs` / `add-formula-ids.cjs`：只读写单一 `CANON`，删除 `MIRROR` 与 md5 比对；生成模块头部来源注释改为 `data/external/formulas.json`。

## Constraints

- 不改变数据内容（除 `mp/data/decade.js` 来源字符串、`formulas.js` 头注释随脚本重生成外），所有派生数据逐字节等价。
- 不删除 `kaoyan-Math-2.0/` 目录本身。
- 不把 `kaoyan-Math-2.0` 的平台代码、未消费数据迁入。
