#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把「真题档案室」网页（v2/src/qbank.html）打包成离线单文件 HTML。

数据来源：
  考研数学第二大脑/mp/packageBank{1,2,3}/data/qbank.js   题库（1987–2027，新库 id）
  data/external/qbank-tex/数学{一,二,三}.json            同 id 的 LaTeX 原文（build-qbank-tex.cjs 生成）
  data/external/kp-notes/*.json                          考点精讲讲义
  MathJax（内联 tex-svg-full.js，公式离线排版）

产物：
  v2/dist/真题档案室.html                                 入库的单文件成品
  kaoyan-Math-2.0/preview/qbank-web-preview.html         存在该目录时同步一份（本机预览用）
  /tmp/claude-501/webpreview/index.html                  存在该目录时同步一份（本地 serve.py 用）

MathJax 查找顺序：环境变量 QBANK_MATHJAX → v2/node_modules/mathjax-full →
  kaoyan-Math-2.0/node_modules/mathjax-full。都没有时在 v2 下 npm install mathjax-full。

跑法：python3 build_qbank.py（在本目录下）
"""
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "src", "qbank.html")
DIST = os.path.join(HERE, "dist")
LIMAN = os.path.normpath(os.path.join(HERE, "..", ".."))
MP = os.path.normpath(os.path.join(HERE, "..", "mp"))
TEX_DIR = os.path.join(LIMAN, "data", "external", "qbank-tex")
NOTES_DIR = os.path.join(LIMAN, "data", "external", "kp-notes")
NOTES_FILES = ["gaoshu-1.json", "gaoshu-2.json", "xiandai-gailv.json"]
PAPER_OF = {"1": "数学一", "2": "数学二", "3": "数学三"}
OUT_NAME = "真题档案室.html"
COPIES = [
    os.path.join(LIMAN, "kaoyan-Math-2.0", "preview", "qbank-web-preview.html"),
    "/tmp/claude-501/webpreview/index.html",
]
MATHJAX_CANDIDATES = [
    os.environ.get("QBANK_MATHJAX", ""),
    os.path.join(HERE, "node_modules", "mathjax-full", "es5", "tex-svg-full.js"),
    os.path.join(LIMAN, "kaoyan-Math-2.0", "node_modules", "mathjax-full", "es5", "tex-svg-full.js"),
]


def fail(msg):
    sys.exit("✗ " + msg)


def assert_safe(text, label):
    if re.search(r"</script", text, re.I) or "<!--" in text:
        fail("数据中含不安全片段: " + label)


def read_json(path, label):
    if not os.path.exists(path):
        fail("缺少 %s：%s" % (label, path))
    with open(path, encoding="utf-8") as f:
        raw = f.read()
    assert_safe(raw, label)
    try:
        return json.loads(raw)
    except ValueError as e:
        fail("%s JSON 解析失败：%s -> %s" % (label, path, e))


if not os.path.exists(SRC):
    fail("缺少模板：" + SRC)
with open(SRC, encoding="utf-8") as f:
    template = f.read()
if "<!--DATA-->" not in template:
    fail("模板缺少 <!--DATA-->")
if "<!--MATHJAX-->" not in template:
    fail("模板缺少 <!--MATHJAX-->")

scripts = []
for v in ["1", "2", "3"]:
    bank_path = os.path.join(MP, "packageBank" + v, "data", "qbank.js")
    if not os.path.exists(bank_path):
        fail("缺少题库：" + bank_path)
    with open(bank_path, encoding="utf-8") as f:
        raw = f.read()
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end <= start:
        fail("题库文件格式不对：" + bank_path)
    bank_json = raw[start:end + 1]
    assert_safe(bank_json, "bank vol " + v)
    try:
        bank = json.loads(bank_json)
    except ValueError as e:
        fail("题库 JSON 解析失败：%s -> %s" % (bank_path, e))
    n = sum(len(y["questions"]) for ch in bank["chapters"] for kp in ch["kps"] for y in kp["years"])
    scripts.append('<script type="application/json" id="bank-%s">%s</script>\n' % (v, bank_json))
    print("· 题库 %s：%d 题" % (PAPER_OF[v], n))

for v in ["1", "2", "3"]:
    tex_path = os.path.join(TEX_DIR, PAPER_OF[v] + ".json")
    tex = read_json(tex_path, "LaTeX 旁路 " + PAPER_OF[v])
    by_id = tex.get("byId")
    if not isinstance(by_id, dict):
        fail("LaTeX 旁路缺少 byId：" + tex_path)
    scripts.append('<script type="application/json" id="tex-%s">%s</script>\n'
                   % (v, json.dumps(by_id, ensure_ascii=False, separators=(",", ":"))))

merged = {}
for fn in NOTES_FILES:
    p = os.path.join(NOTES_DIR, fn)
    if not os.path.exists(p):
        print("警告：缺少讲义文件 %s，网页中这些考点会显示「精讲还在整理中」" % fn)
        continue
    notes = read_json(p, "kp-notes " + fn)
    if not isinstance(notes, dict):
        fail("kp-notes 顶层必须是对象：" + p)
    for kp_id in notes:
        if kp_id in merged:
            fail("kp-notes 重复考点: %s (%s)" % (kp_id, fn))
        merged[kp_id] = notes[kp_id]
notes_json = json.dumps({"byKp": merged}, ensure_ascii=False, separators=(",", ":"))
assert_safe(notes_json, "kp-notes merged")
scripts.append('<script type="application/json" id="kp-notes">%s</script>\n' % notes_json)
print("· 考点精讲讲义：%d 个考点" % len(merged))

mj_path = next((p for p in MATHJAX_CANDIDATES if p and os.path.exists(p)), "")
if not mj_path:
    fail("找不到 MathJax（tex-svg-full.js），候选：\n  " + "\n  ".join(p for p in MATHJAX_CANDIDATES if p) +
         "\n可在 v2 下执行 npm install mathjax-full，或设 QBANK_MATHJAX 指向该文件")
with open(mj_path, encoding="utf-8") as f:
    mj = f.read()
if "</script" in mj:
    fail("MathJax 源码含 </script，不能直接内嵌")
# JS 正则 /<!--.*?-->/ 里的 <!-- 会被 HTML 解析器当作脚本转义序列，等价改写为 <!-[-]
mj = mj.replace("<!--", "<!-[-]")
print("· MathJax：%s" % mj_path)

data_html = "".join(scripts)
mj_html = "<script>\n" + mj + "\n</script>"
html = template.replace("<!--DATA-->", data_html).replace("<!--MATHJAX-->", mj_html)
if "<!--DATA-->" in html or "<!--MATHJAX-->" in html:
    fail("占位符替换不完整")

os.makedirs(DIST, exist_ok=True)
out = os.path.join(DIST, OUT_NAME)
with open(out, "w", encoding="utf-8") as f:
    f.write(html)
print("✓ 写出 %s  %.2f MB" % (out, len(html.encode("utf-8")) / 1048576))

for dst in COPIES:
    if os.path.isdir(os.path.dirname(dst)):
        shutil.copyfile(out, dst)
        print("· 同步 %s" % dst)
