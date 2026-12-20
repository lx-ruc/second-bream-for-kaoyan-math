#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 data/external/formulas.json 打包成单文件「公式背诵」网页（内联 KaTeX，离线双击即用）。

数据正典与小程序「公式随身看」(mp/packageFormula) 同一份：
  data/external/formulas.json —— README 定义的公式手册唯一来源。
跑法：python3 build_formula.py（在本目录下）
"""
import base64
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src")
DIST = os.path.join(HERE, "dist")
CANON = os.path.normpath(os.path.join(HERE, "..", "..", "data", "external", "formulas.json"))
# KaTeX 走仓库内的 npm 依赖（同 build.py，勿用 /tmp 或 CDN）
KATEX = os.path.join(HERE, "node_modules", "katex", "dist")

if not os.path.exists(CANON):
    sys.exit("缺正典：%s\n先 git pull 拿到 data/external/（另一台机器 7148de5 引入）" % CANON)
if not os.path.exists(os.path.join(KATEX, "katex.min.css")):
    sys.exit("缺 KaTeX：请在 %s 下先执行 `npm install`（依赖见 package.json）" % HERE)

with open(CANON, encoding="utf-8") as f:
    canon = json.load(f)

# ---- 精简载荷：chapters + paperChapters 即够（byKp 是给考点反查用的，页面用不上） ----
chapters = []
for ch in canon["chapters"]:
    chapters.append(dict(
        part=ch["part"], chapter=ch["chapter"], papers=ch["papers"],
        entries=[dict(id=e["id"], title=e["title"], latex=e["latex"], note=e["note"],
                      kps=e["kps"], papers=e["papers"]) for e in ch["entries"]],
    ))
payload = dict(chapters=chapters, paperChapters=canon.get("paperChapters", {}))
pjson = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))

# ---- KaTeX 内联（css 字体转 base64，与 build.py 同配方） ----
css = open(os.path.join(KATEX, "katex.min.css"), encoding="utf-8").read()
fontdir = os.path.join(KATEX, "fonts")
for fn in os.listdir(fontdir):
    if not fn.endswith(".woff2"):
        continue
    b64 = base64.b64encode(open(os.path.join(fontdir, fn), "rb").read()).decode()
    css = css.replace("fonts/%s" % fn, "data:font/woff2;base64,%s" % b64)
css = re.sub(r"src:url\(fonts/[^)]+\.woff\)[^;]*;", "", css)
kjs = open(os.path.join(KATEX, "katex.min.js"), encoding="utf-8").read()

tpl = open(os.path.join(SRC, "formula.html"), encoding="utf-8").read()
html = (tpl.replace("/*__KATEX_CSS__*/", css)
           .replace("/*__KATEX_JS__*/", kjs)
           .replace("/*__DATA__*/", pjson))

os.makedirs(DIST, exist_ok=True)
out = os.path.join(DIST, "公式背诵.html")
with open(out, "w", encoding="utf-8") as f:
    f.write(html)

n = sum(len(c["entries"]) for c in chapters)
print("写出 %s  %.2f MB" % (out, len(html.encode()) / 1048576))
print("公式 %d 条 / 章 %d / 卷别章序 %s" % (
    n, len(chapters),
    {k: len(v) for k, v in payload["paperChapters"].items()}))
