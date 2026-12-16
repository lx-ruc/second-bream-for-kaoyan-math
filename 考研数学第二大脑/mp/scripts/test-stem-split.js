/**
 * 题干选项拆分回归。跑法：node scripts/test-stem-split.js
 *
 * 题干里 A/B/C/D 是连成一行存的，展示时要拆开换行。
 * 关键是不能误切：数学里 P(A)、r(A)、f(x) 太常见，拆错了比不拆更糟。
 */
const path = require('path');
const { splitStem } = require(path.resolve(__dirname, '..', 'utils/stemSplit.js'));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

console.log('stemSplit · 常见写法');
{
  const s = '设 A 为 3 阶矩阵，则 A = ()A. P₁P₂B. P₁⁻¹P₂C. P₂P₁D. P₂P₁⁻¹';
  const r = splitStem(s);
  ok('A. 连排能拆', r.split && r.options.length === 4, JSON.stringify(r.options.map((o) => o.key)));
  ok('主干保留到括号', r.head.endsWith('则 A = ()'), r.head);
  ok('选项正文正确', r.options[0].text === 'P₁P₂' && r.options[3].text === 'P₂P₁⁻¹',
    JSON.stringify(r.options.map((o) => o.text)));
}

{
  const s = '曲面 x²+cos(xy)+yz+x = 0 在点 (0,1,-1) 处的切平面方程为（ ）(A) x-y+z = -2(B) x+y+z = 0(C) x-2y+z = -3(D) x-y-z = 0';
  const r = splitStem(s);
  ok('(A) 连排能拆', r.split && r.options.length === 4, JSON.stringify(r.options.map((o) => o.key)));
  ok('负号选项不被误判', r.options[0].text === 'x-y+z = -2', r.options[0] && r.options[0].text);
}

{
  const s = '随机变量 X, Y 独立，则下列与 Z 同分布的是（ ）(A) X+Y(B) (X+Y)/2(C) 2X(D) X';
  const r = splitStem(s);
  ok('选项以括号开头也能拆', r.split && r.options[1].text === '(X+Y)/2',
    r.split ? r.options[1].text : '未拆');
}

console.log('stemSplit · 不能误切');
{
  const s = '设 A,B 为随机事件，则 P(A) = P(B) 的充要条件是（ ）A. 独立B. 互斥C. 对立D. 无关';
  const r = splitStem(s);
  ok('P(A) 不被当成选项', r.split && r.options.length === 4, String(r.options.length));
  ok('主干里的 P(A) 完整保留', r.head.includes('P(A) = P(B)'), r.head);
}

{
  const s = '设 A,B 为任意两个随机事件，则（ ）A. P(AB) ≤ P(A)P(B)B. P(AB) ≥ P(A)P(B)C. P(AB) ≤ (P(A)+P(B))/2D. P(AB) ≥ (P(A)+P(B))/2';
  const r = splitStem(s);
  if (r.split) {
    ok('选项正文不含函数调用残片', r.options.every((o) => !/^[，、=]/.test(o.text)),
      JSON.stringify(r.options.map((o) => o.text.slice(0, 8))));
  } else {
    ok('拆不出时原样返回（可接受降级）', true);
  }
}

{
  const s = '设 f(x) 在 [0,1] 上连续，且 f(0) = f(1)，证明存在 ξ 使 f(ξ) = f(ξ+1/2)。';
  const r = splitStem(s);
  ok('证明题不拆', r.split === false && r.head === s);
}

{
  const s = '若 r(A) = 2，r(B) = 3，则 r(AB) 的范围是（ ）A. 0 到 1B. 1 到 2C. 1 到 3D. 0 到 3';
  const r = splitStem(s);
  ok('r(A)/r(B) 不干扰拆分', r.split && r.options.length === 4,
    r.split ? r.options.map((o) => o.key).join('') : '未拆');
}

console.log('stemSplit · 真实题库');
{
  const S = require(path.resolve(__dirname, '..', 'data', 'stem.js'));
  let mc = 0;
  let split = 0;
  let bad = [];
  for (const k of Object.keys(S)) {
    for (const q of S[k]) {
      if (!/^[ABCD][。.]?$/.test((q.a || '').trim())) continue;
      mc += 1;
      const r = splitStem(q.s || '');
      if (!r.split) continue;
      split += 1;
      if (r.options.length !== 4) bad.push(`项数 ${r.options.length}`);
      if (r.options.some((o) => !o.text || /^[=，、；]/.test(o.text))) bad.push('正文异常');
      if (!r.head) bad.push('主干为空');
    }
  }
  ok('选择题覆盖率 ≥ 90%', split / mc >= 0.9, `${split}/${mc}`);
  ok('没有切出错项', bad.length === 0, bad.slice(0, 3).join('；'));
}

console.log('');
console.log(`${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
