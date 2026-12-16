#!/usr/bin/env node
/**
 * 1987-2008 archive 段「答案 + 解析」批量生成（LLM）。
 *
 * 用法：
 *   node data/tools/archive-solutions-gen.cjs                # 跑全部批次（已完成批次自动跳过）
 *   node data/tools/archive-solutions-gen.cjs --only 01,02   # 只跑指定批次
 *   node data/tools/archive-solutions-gen.cjs --batch 6 --concurrency 8
 *
 * 输入：data/external/sol-work/{input.json,atoms.json}
 * 产出：data/external/sol-work/out/batch-NN.json
 * 每批写完即落盘，可随时中断续跑。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const WORK = path.join(ROOT, 'data', 'external', 'sol-work');
const OUT_DIR = path.join(WORK, 'out');
const INPUT = path.join(WORK, 'input.json');
const ATOMS_PATH = path.join(WORK, 'atoms.json');

const EX = { '1': '数学一', '2': '数学二', '3': '数学三' };

function arg(flag, dflt) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const BATCH_SIZE = parseInt(arg('--batch', '6'), 10);
const CONCURRENCY = parseInt(arg('--concurrency', '8'), 10);
const ONLY = arg('--only', '');
const MODEL = process.env.ANTHROPIC_MODEL || 'deepseek-v4.1-flash-1214';
const BASE = process.env.ANTHROPIC_BASE_URL;
const KEY = process.env.ANTHROPIC_AUTH_TOKEN;

if (!BASE || !KEY) {
  console.error('✗ 缺 ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN');
  process.exit(1);
}

const input = JSON.parse(fs.readFileSync(INPUT, 'utf8'));
const ATOMS = JSON.parse(fs.readFileSync(ATOMS_PATH, 'utf8'));
const items = input.items;
const byId = new Map(items.map((x) => [x.i, x]));

fs.mkdirSync(OUT_DIR, { recursive: true });

const SYS = `你是资深的考研数学命题与阅卷专家。请为 1987–2008 年考研数学真题写标准答案和解析，严格基于教育部考研数学考试大纲规定的知识点（题目给出的「可选大纲知识点」原文，来自官方大纲）。

硬性要求：
1. atoms 必须从该题给出的可选大纲知识点 id 中选择 1–3 个，最重要的放第一位；禁止编造 id 或知识点名称。
2. sol 是完整中文解析：开头写「【大纲知识点】」并照抄所选知识点的原文（多个用「；」隔开），随后写出紧扣这些知识点的可核验推导。
   - 选择题：写出推导过程，最后明确「故选 X。」；a 只填选项字母（如 "B"）。
   - 填空题：写出求解过程，最后明确结果；a 填最终结果（LaTeX）。
   - 解答题：分步写出完整解答与最终结果；a 填最终结果（LaTeX，简短）。
   - 证明题：写出完整证明；a 填「证明见解析」。
   - 判断题：写出理由并给出正确/错误；a 填「正确」或「错误」。
3. 数学公式用 LaTeX，行内 $...$；不要用 Markdown 标题、不要 \`\`\` 代码块。
4. 如果题面写着「如图/图中」但图未给出，依据题干已知条件与考研真题常见图形正常作答，并在解析中注明图形依据。
5. 只输出一个 JSON 数组，不要任何额外文字。每项格式：
{"i":题号,"a":"答案","atoms":["原子考点id"],"sol":"解析"}`;

function qblock(it) {
  const lines = [];
  const papers = it.p.join('、');
  const no = it.p.map((p) => EX[p] + '第' + (it.n[p] || '?') + '题').join(' / ');
  lines.push('【题 ' + it.i + '】' + it.y + ' 年 ' + papers + ' ' + no + ' | ' + it.t);
  lines.push('题面：' + it.s);
  if (it.o && Object.keys(it.o).length) {
    lines.push('选项：' + Object.keys(it.o).map((k) => k + '. ' + it.o[k]).join('；'));
  }
  lines.push('可选大纲知识点（atoms 只能从以下 id 中选）：');
  const papersByAtom = {};
  it.p.forEach((p) => {
    (it.atomsByPaper[p] || []).forEach((aid) => {
      (papersByAtom[aid] = papersByAtom[aid] || []).push(EX[p]);
    });
  });
  it.allowed.forEach((aid) => {
    lines.push('- ' + aid + ' [' + (papersByAtom[aid] || []).join('/') + '] ' + ATOMS[aid].text);
  });
  return lines.join('\n');
}

function buildPrompt(batch) {
  return '请为以下 ' + batch.length + ' 道题写出答案与解析，输出 JSON 数组：\n\n' + batch.map(qblock).join('\n\n');
}

function extractJsonArray(text) {
  let t = String(text || '').trim();
  // 去掉 ```json 围栏
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = t.indexOf('[');
  const end = t.lastIndexOf(']');
  if (start < 0 || end < start) return null;
  try {
    const arr = JSON.parse(t.slice(start, end + 1));
    return Array.isArray(arr) ? arr : null;
  } catch (e) {
    return null;
  }
}

function normalizeItem(raw, it) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.i);
  if (id !== it.i) return null;
  let a = raw.a == null ? '' : String(raw.a).trim();
  const sol = raw.sol == null ? '' : String(raw.sol).trim();
  let atoms = Array.isArray(raw.atoms) ? raw.atoms.map(String) : [];
  atoms = Array.from(new Set(atoms));
  if (!a || !sol || !atoms.length) return null;
  if (sol.length < 30) return null;
  if (!atoms.every((x) => it.allowed.includes(x))) return null;
  if (atoms.length > 3) atoms = atoms.slice(0, 3);

  if (it.t === '选择题') {
    const m = a.match(/^[（(]?\s*([A-Da-d])\s*[)）]?$/);
    if (!m) return null;
    a = m[1].toUpperCase();
  } else if (it.t === '判断题') {
    if (/^(正确|对|√|true)$/i.test(a)) a = '正确';
    else if (/^(错误|错|×|false)$/i.test(a)) a = '错误';
    else return null;
  }
  if (!sol.includes('【大纲知识点】')) return null;
  return { i: id, a, atoms, sol };
}

async function callApi(prompt, maxTokens) {
  const body = JSON.stringify({
    model: MODEL,
    max_tokens: maxTokens,
    temperature: 0.2,
    system: SYS,
    messages: [{ role: 'user', content: prompt }],
  });
  const res = await fetch(BASE.replace(/\/$/, '') + '/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': KEY,
      'anthropic-version': '2023-06-01',
    },
    body,
  });
  if (!res.ok) {
    const t = await res.text();
    const err = new Error('HTTP ' + res.status + ': ' + t.slice(0, 300));
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const text = (data.content || []).map((c) => c.text || '').join('');
  return { text, stop: data.stop_reason, usage: data.usage || {} };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function solveBatch(batch, label, attempt) {
  attempt = attempt || 1;
  // 单题也要给足输出预算：证明/解答题解析可能很长，预算太小会被 max_tokens 截断
  const maxTokens = batch.length <= 1 ? 12000 : Math.min(24000, 3000 + batch.length * 2200);
  let out;
  try {
    out = await callApi(buildPrompt(batch), maxTokens);
  } catch (e) {
    if (attempt >= 4) throw e;
    const wait = /HTTP 429|HTTP 5\d\d/.test(e.message) ? 8000 * attempt : 1500 * attempt;
    console.error('  [' + label + '] 第 ' + attempt + ' 次请求失败：' + e.message.slice(0, 120) + '，' + Math.round(wait / 1000) + 's 后重试');
    await sleep(wait);
    return solveBatch(batch, label, attempt + 1);
  }
  const arr = extractJsonArray(out.text);
  const got = new Map();
  if (arr) {
    arr.forEach((r) => {
      const it = byId.get(Number(r && r.i));
      if (!it) return;
      const n = normalizeItem(r, it);
      if (n) got.set(n.i, n);
    });
  }
  const missing = batch.filter((it) => !got.has(it.i));
  if (!missing.length) return Array.from(got.values());
  // 缺题/不合规：把已拿到的结果保留，只补缺的题
  let rest;
  if (batch.length > 1) {
    if (attempt >= 2 || out.stop !== 'end_turn') {
      // 拆成更小批次逐个补
      const mid = Math.ceil(batch.length / 2);
      const left = await solveBatch(batch.slice(0, mid), label + 'a', 1);
      const right = await solveBatch(batch.slice(mid), label + 'b', 1);
      rest = left.concat(right);
      return Array.from(got.values()).concat(rest);
    }
  }
  if (attempt >= 4) {
    throw new Error('[' + label + '] 仍缺 ' + missing.length + ' 题：' + missing.map((x) => x.i).join(','));
  }
  console.error('  [' + label + '] 第 ' + attempt + ' 次输出不完整（缺 ' + missing.length + ' 题，stop=' + out.stop + '），重试');
  await sleep(1000 * attempt);
  rest = await solveBatch(missing, label, attempt + 1);
  return Array.from(got.values()).concat(rest);
}

const batches = [];
for (let i = 0; i < items.length; i += BATCH_SIZE) {
  batches.push({ no: String(batches.length + 1).padStart(2, '0'), items: items.slice(i, i + BATCH_SIZE) });
}
if (ONLY) {
  const want = new Set(ONLY.split(',').map((s) => s.trim().padStart(2, '0')));
  for (let k = batches.length - 1; k >= 0; k--) if (!want.has(batches[k].no)) batches.splice(k, 1);
}

function validOut(file, batch) {
  if (!fs.existsSync(file)) return false;
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(d.items)) return false;
    const want = new Set(batch.items.map((x) => x.i));
    if (d.items.length !== want.size) return false;
    return d.items.every((x) => want.has(x.i));
  } catch (e) {
    return false;
  }
}

let done = 0;
const todo = batches.filter((b) => {
  if (validOut(path.join(OUT_DIR, 'batch-' + b.no + '.json'), b)) {
    done += 1;
    return false;
  }
  return true;
});
console.log('总批次 ' + batches.length + '，已完成 ' + done + '，待跑 ' + todo.length + '（每批 ' + BATCH_SIZE + ' 题，并发 ' + CONCURRENCY + '，模型 ' + MODEL + '）');

let next = 0;
let okCount = 0;
const failed = [];
async function worker() {
  while (next < todo.length) {
    const b = todo[next++];
    const t0 = Date.now();
    try {
      const res = await solveBatch(b.items, b.no, 1);
      const file = path.join(OUT_DIR, 'batch-' + b.no + '.json');
      fs.writeFileSync(file, JSON.stringify({ batch: b.no, model: MODEL, items: res }, null, 1), 'utf8');
      okCount += 1;
      console.log('✓ batch-' + b.no + ' ' + res.length + ' 题 ' + Math.round((Date.now() - t0) / 1000) + 's');
    } catch (e) {
      failed.push({ batch: b.no, error: e.message });
      console.error('✗ batch-' + b.no + ' ' + e.message.slice(0, 200));
    }
  }
}

(async () => {
  const t0 = Date.now();
  const workers = [];
  for (let k = 0; k < Math.max(1, CONCURRENCY); k++) workers.push(worker());
  await Promise.all(workers);
  console.log('完成：成功 ' + okCount + ' 批，失败 ' + failed.length + ' 批，耗时 ' + Math.round((Date.now() - t0) / 1000) + 's');
  if (failed.length) {
    console.error('失败批次：' + failed.map((f) => f.batch).join(','));
    process.exit(1);
  }
})();
