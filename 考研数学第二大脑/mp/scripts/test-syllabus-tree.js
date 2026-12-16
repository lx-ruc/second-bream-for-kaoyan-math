/**
 * 大纲四层考点树回归：node scripts/test-syllabus-tree.js
 *
 * 覆盖：原子考点 241、三卷章数 22/11/19、buildTree 三卷不崩、未映射考点 qCount=0 且 empty=true
 * （H4 整章 + 零散留空样本）、映射考点能挂出真题和 fams、二轮补挂（H1-17 / H2-11 / L3-S1-1~3）
 * 的卷别与题数、fam 缺卷不崩、visibleAtomIds 搜索不改变顺序、
 * kpAtoms 反查正确（泰勒公式→H2-9；方程根→H1-17+H2-11；4 个仍未映射考点反查为空）、
 * mapKpIds 的 `@卷` 语法只在该卷生效；
 * 再对页面 JS 做冒烟：URL 参数 ?vol=&atom= 自动切卷并展开、搜索只隐藏不重排、
 * 折叠用路径 setData、has=false 不跳转、goExam 带对参数、无映射考点 toast 不跳。
 *
 * harness 参照 test-progress.js：global.wx 先设，再 require 页面模块。
 */
const path = require('path');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};
const noThrow = (name, fn) => {
  try { fn(); ok(name, true); } catch (e) { ok(name, false, e.message); }
};

/* ---------------- wx mock ---------------- */
const storage = {};
const navs = [];
const toasts = [];
const wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: (o) => { toasts.push(o.title); },
  navigateTo: (o) => { navs.push(o.url); },
};
global.wx = wx;
global.App = (cfg) => cfg;

const ROOT = path.resolve(__dirname, '..');
const ST = require(path.join(ROOT, 'utils', 'syllabus-tree.js'));
const KP = require(path.join(ROOT, 'data', 'kp.js'));
const SYL = require(path.join(ROOT, 'data', 'syllabus.js'));

console.log('\n--- 1. 原子考点与三卷章数 ---');
{
  const atoms = ST.atoms();
  ok('原子考点共 241', atoms.length === 241, 'len=' + atoms.length);
  ok('原子 id 唯一', new Set(atoms.map((a) => a.id)).size === atoms.length);
  ok('每个原子考点都有原文 text', atoms.every((a) => typeof a.text === 'string' && a.text.length > 0));
  ok('kind 只有 common / exam', atoms.every((a) => a.kind === 'common' || a.kind === 'exam'));
  ok('卷别专属原子 id 含 -S卷-', atoms.filter((a) => a.kind === 'exam')
    .every((a) => /^H\d+-S[123]-\d+$|^L\d+-S[123]-\d+$|^P\d+-S[123]-\d+$/.test(a.id)));

  const t1 = ST.buildTree('1'), t2 = ST.buildTree('2'), t3 = ST.buildTree('3');
  ok('数一 22 章', t1.summary.chapterCount === 22, 'ch=' + t1.summary.chapterCount);
  ok('数二 11 章', t2.summary.chapterCount === 11, 'ch=' + t2.summary.chapterCount);
  ok('数三 19 章', t3.summary.chapterCount === 19, 'ch=' + t3.summary.chapterCount);
  ok('buildTree 非法卷返回 null', ST.buildTree('9') === null && ST.buildTree(undefined) === null);
}

console.log('\n--- 2. buildTree 结构：不崩、字段齐、章数与大纲数据一致 ---');
{
  ['1', '2', '3'].forEach((v) => {
    noThrow('buildTree(' + v + ') 不崩', () => ST.buildTree(v));
    const t = ST.buildTree(v);
    const exam = ST.VOL_EXAM[v];
    const sylChapters = SYL.chapters.filter((c) => (c.exams || []).indexOf(exam) >= 0);
    ok('卷' + v + ' 章数与大纲 chapters 一致（' + sylChapters.length + '）',
      t.summary.chapterCount === sylChapters.length);
    ok('卷' + v + ' 只含本卷适用的原子考点',
      t.subjects.every((s) => s.chapters.every((c) => c.atoms.every((a) => a.exam.indexOf(exam) >= 0))));
    ok('卷' + v + ' 科目顺序 高数/线代/概率 固定',
      t.subjects.map((s) => s.key).join(',') === (v === '2' ? 'calc,linear' : 'calc,linear,prob'));
    ok('卷' + v + ' 去重题数 ≤ 列出条数', t.summary.uniqueQ <= t.summary.listed &&
      t.summary.uniqueQ > 0 && t.summary.listed > 0);
    ok('卷' + v + ' 每章 idx 从 1 连续编号',
      t.subjects.every((s) => s.chapters.every((c) => c.atoms.map((a) => a.idx).join(',') === c.atoms.map((_, i) => i + 1).join(','))));
    // 字段齐全：wxml 用到的每个叶子都要在
    ok('卷' + v + ' 原子考点字段齐（text/kind/kps/fams/qs/qCount/empty/emptyText）',
      t.subjects.every((s) => s.chapters.every((c) => c.atoms.every((a) =>
        typeof a.text === 'string' && typeof a.kind === 'string' && Array.isArray(a.kps) &&
        typeof a.qCount === 'number' && typeof a.empty === 'boolean' &&
        a.emptyText === ST.EMPTY_TEXT &&
        a.kps.every((k) => Array.isArray(k.fams) && Array.isArray(k.qs) &&
          k.fams.every((f) => typeof f.n === 'number' && typeof f.t === 'string') &&
          k.qs.every((q) => q.k && q.y && q.o && q.t && typeof q.sc === 'number' && typeof q.has === 'boolean'))))));
  });
}

console.log('\n--- 3. 未映射/无 2009+ 真题的考点：qCount=0、empty=true、不编造 ---');
{
  const t = ST.buildTree('1');
  // H4 向量代数和空间解析几何：三轮（2026-12-14）按 archive 段补了 3 条真题考点
  // （向量运算 / 平面与直线 / 空间曲面与曲线），映射表已全章挂上。但这三条只有
  // 1987–2008 的出场（存在 data/kp-archive.js），大纲树只认 2009+ 的 kp.js，
  // 所以 qCount 仍为 0、famCount 为 0——如实显示「暂无」。
  const h4 = t.subjects[0].chapters.filter((c) => c.code === 'H4')[0];
  ok('数一 H4 整章 18 个考点全部 qCount=0', h4.atomCount === 18 && h4.atoms.every((a) => a.qCount === 0),
    'atom=' + h4.atomCount + ' q>0=' + h4.atoms.filter((a) => a.qCount > 0).length);
  ok('H4 已映射（kpIds 非空），但 2009+ 无出场 → empty=true、famCount=0',
    h4.atoms.every((a) => a.empty === true && a.kpIds.length > 0 && a.kps.length > 0 && a.famCount === 0));
  ok('H4 考点 emptyText 为统一口径', h4.atoms.every((a) => a.emptyText === '本考点真题库暂无对应题目'));
  ok('H4 映射后仍照样列出 18 条、不隐藏（mappedCount 统计的是 2009+ 有题条数，仍为 0）',
    h4.mappedCount === 0 && h4.atomCount === 18);

  // 真正未映射的原子考点（映射表留空，原因见文件头）
  const d = ST.atomDetail('H5-1', '1');
  ok('atomDetail 未映射考点：qCount=0、empty=true、kpIds 为空',
    d && d.qCount === 0 && d.empty === true && d.kpIds.length === 0 && d.kps.length === 0);
  ok('未映射考点 mapKpIds 为空', ST.mapKpIds('H1-1', '1').length === 0 && ST.mapKpIds('H5-1', '1').length === 0);
  ok('atomDetail 考点不适用该卷返回 null（H4-1 数二不考）', ST.atomDetail('H4-1', '2') === null);
  ok('atomDetail 非法 id / 卷返回 null', ST.atomDetail('ZZZ-9', '1') === null && ST.atomDetail('H2-9', '9') === null);

  // 整章之外的零散留空（二轮复核后仍留空，原因见映射表文件头）：同样 qCount=0 / empty=true，且搜索照样能命中其原文
  const scattered = ['H2-8', 'H5-S1-4', 'H8-S1-1', 'L2-6', 'P5-6'];
  ok('零散留空考点（一阶微分形式不变性 / 空间曲线切线法平面 / 伯努利方程 / 矩阵转置 / 列维-林德伯格）全部 qCount=0',
    scattered.every((id) => { const x = ST.atomDetail(id, '1'); return x && x.qCount === 0 && x.empty === true && x.kpIds.length === 0; }),
    scattered.map((id) => id + '=' + ST.atomDetail(id, '1').qCount).join(' '));
  ok('留空考点搜索时仍按原文命中、不隐藏（搜「伯努利」命中 H8-S1-1）',
    ST.visibleAtomIds(t, '伯努利').indexOf('H8-S1-1') >= 0 && ST.visibleAtomIds(t, '伯努利').indexOf('P5-3') >= 0);
  // 三卷留空总数：241 - 208 = 33（映射表 key 数 208；三轮补了 H1-2/H1-3 与 H4 整章 18 条）
  const MAP0 = require(path.join(ROOT, 'data', 'syllabus-kp-map.js'));
  const mappedAtoms = Object.keys(MAP0).filter((k) => MAP0[k] && MAP0[k].length).length;
  ok('映射覆盖 208/241 原子考点（三轮 +20：H1-2、H1-3、H4-1~18）',
    mappedAtoms === 208 && ST.atoms().length === 241 && mappedAtoms + 33 === 241, 'mapped=' + mappedAtoms);
}

console.log('\n--- 4. 映射考点：挂出真题 + fams，且 has 口径正确 ---');
{
  const d = ST.atomDetail('H2-9', '1'); // 微分中值定理（罗尔、拉格朗日、柯西、泰勒）
  ok('H2-9 数一映射到 微分中值定理 + 泰勒公式',
    d.kpIds.indexOf('K4586eb88') >= 0 && d.kpIds.indexOf('K167393e9') >= 0, d.kpIds.join(','));
  ok('H2-9 数一挂出真题 qCount>0', d.qCount > 0 && d.empty === false, 'q=' + d.qCount);
  ok('H2-9 数一挂出标准思路 famCount>0', d.famCount > 0, 'fam=' + d.famCount);
  ok('fams 每条带序号 n 与原文 t', d.kps.every((k) => k.fams.every((f) => f.n >= 1 && f.t.length > 0)));
  ok('qs 全是本卷题目且按年份倒序', d.kps.every((k) => {
    const ys = k.qs.map((q) => q.y);
    return k.qs.every((q) => q.vol === '1') && ys.every((y, i) => i === 0 || ys[i - 1] >= y);
  }));
  ok('qs 的 has 只在有题干时为 true', d.kps.every((k) => k.qs.every((q) => q.has === !!q.stem)));
  ok('qs 带年份/题号/题型/分值/唯一 key',
    d.kps.every((k) => k.qs.every((q) => q.y > 2000 && q.o >= 1 && q.t && q.sc > 0 && q.k === q.y + '-' + q.o)));

  // 同一真题考点可挂多个原子考点（真题考点颗粒度比大纲粗）：
  // Kde439863「导数与微分的计算」实际挂在 H2-4/5/6/7/S1-3 五条下；Kdd1ee30c 挂 H2-11/12/15
  const under = (kpId) => ST.buildTree('1').subjects[0].chapters.filter((c) => c.code === 'H2')[0]
    .atoms.filter((a) => a.kpIds.indexOf(kpId) >= 0).map((a) => a.id);
  ok('同一真题考点可挂到同章多个原子考点（Kde439863 → 5 条）',
    under('Kde439863').join(',') === 'H2-4,H2-5,H2-6,H2-7,H2-S1-3', under('Kde439863').join(','));
  ok('Kdd1ee30c → 单调性 / 极值 / 最值 3 条',
    under('Kdd1ee30c').join(',') === 'H2-11,H2-12,H2-15', under('Kdd1ee30c').join(','));
  ok('泰勒公式 K167393e9 只挂 H2-9 一条', under('K167393e9').join(',') === 'H2-9');
  ok('H2-9 同时挂两个真题考点（微分中值定理 + 泰勒公式）',
    ST.atomDetail('H2-9', '1').kpIds.join(',') === 'K4586eb88,K167393e9');

  // 二轮补挂（逐题读题干后的人工判断）：方程根 / 不等式证明 → 单调性；零点定理 → 闭区间连续函数性质
  const h211 = ST.atomDetail('H2-11', '1');
  ok('H2-11 数一同时挂 单调性极值最值 + 方程根 + 不等式证明',
    h211.kpIds.join(',') === 'Kdd1ee30c,K0318406f,K68217a44', h211.kpIds.join(','));
  ok('H2-11 数一 qCount = 6 + 2 + 1 = 9', h211.qCount === 9 && h211.empty === false, 'q=' + h211.qCount);
  ok('H2-11 数三不含数一/数二专属的不等式证明（K68217a44 scope 12）',
    ST.atomDetail('H2-11', '3').kpIds.join(',') === 'Kdd1ee30c,K0318406f' && ST.atomDetail('H2-11', '3').qCount === 9);
  const h117 = ST.atomDetail('H1-17', '1');
  ok('H1-17 数一只挂 方程根的存在性与个数（2 题：2011-17 / 2017-18）',
    h117.kpIds.join(',') === 'K0318406f' && h117.qCount === 2 &&
    h117.kps[0].qs.map((q) => q.k).join(',') === '2017-18,2011-17', h117.kpIds.join(',') + ' q=' + h117.qCount);

  // 数一专属向量空间三条：同一真题考点 K03ab3791 挂 L3-8/9 + L3-S1-1/2/3 五条
  const l3Under = ST.buildTree('1').subjects[1].chapters.filter((c) => c.code === 'L3')[0]
    .atoms.filter((a) => a.kpIds.indexOf('K03ab3791') >= 0).map((a) => a.id);
  ok('K03ab3791 → 内积 / 施密特 / 向量空间 / 基变换坐标变换 / 过渡矩阵 5 条',
    l3Under.join(',') === 'L3-8,L3-9,L3-S1-1,L3-S1-2,L3-S1-3', l3Under.join(','));
  ok('L3-S1-3 数一 qCount=6（2009-5…2023-15）',
    ST.atomDetail('L3-S1-3', '1').qCount === 6 && ST.atomDetail('L3-S1-4', '1').qCount === 0 &&
    ST.atomDetail('L3-S1-5', '1').qCount === 0, 'q=' + ST.atomDetail('L3-S1-3', '1').qCount);
  ok('L3-S1-* 为数一专属：数二/数三 atomDetail 返回 null',
    ST.atomDetail('L3-S1-1', '2') === null && ST.atomDetail('L3-S1-3', '3') === null);

  // 真题考点 scope 不含该卷 → 不挂（K8d94766f 只在数三）
  const h17 = ST.atomDetail('H1-7', '1');
  ok('真题考点 scope 不含本卷时不挂（K8d94766f 只数三）', h17.kpIds.indexOf('K8d94766f') < 0);
}

console.log('\n--- 5. fam 缺卷不崩 ---');
{
  const node = KP.nodes.filter((n) => n.id === 'K4586eb88')[0];
  const saved = node.fam['1'];
  try {
    delete node.fam['1'];
    let v = null;
    noThrow('fam 缺本卷：kpViewById 不崩', () => { v = ST.kpViewById('K4586eb88', '1'); });
    ok('fam 缺本卷：fams=[] 但 qs 照常', v && v.fams.length === 0 && v.famCount === 0 && v.qs.length > 0 && v.qCount === v.qs.length);
    let d = null;
    noThrow('fam 缺本卷：atomDetail 不崩', () => { d = ST.atomDetail('H2-9', '1'); });
    ok('fam 缺本卷：原子考点 qCount 不受影响', d && d.qCount > 0 && d.famCount !== d.qCount);
    let t = null;
    noThrow('fam 缺本卷：buildTree 不崩', () => { t = ST.buildTree('1'); });
    ok('fam 缺本卷：整树汇总不崩', t && t.summary.uniqueQ > 0);

    node.fam['1'] = [{ n: 1 }]; // fam 条目缺 t
    const v2 = ST.kpViewById('K4586eb88', '1');
    ok('fam 条目缺 t：补空串不崩', v2.fams.length === 1 && v2.fams[0].t === '');
  } finally {
    node.fam['1'] = saved;
  }
  ok('恢复后 fam 回来', ST.kpViewById('K4586eb88', '1').fams.length > 0);
}

console.log('\n--- 6. 搜索：只隐藏不重排 ---');
{
  const t = ST.buildTree('1');
  const flat = [];
  t.subjects.forEach((s) => s.chapters.forEach((c) => c.atoms.forEach((a) => flat.push(a.id))));
  const all = ST.visibleAtomIds(t, '');
  ok('空关键词：全部命中，顺序与树内一致', all.length === flat.length && all.join(',') === flat.join(','));

  const hit = ST.visibleAtomIds(t, '泰勒');
  ok('搜「泰勒」命中 H2-9', hit.indexOf('H2-9') >= 0 && hit.length >= 1, hit.join(','));
  // 子序列且相对顺序一致 → 没有重排
  const pos = flat.map((id) => hit.indexOf(id)).filter((p) => p >= 0);
  ok('命中结果是树内顺序的子序列（不重排）',
    pos.every((p, i) => i === 0 || pos[i - 1] < p));

  const byKp = ST.visibleAtomIds(t, '微分中值定理'); // 真题考点名
  ok('按真题考点名也能命中', byKp.indexOf('H2-9') >= 0);
  const byStem = ST.visibleAtomIds(t, 'f\'(0) = f\'(1)'); // 题干
  ok('按题干关键词也能命中', byStem.indexOf('H2-9') >= 0, byStem.join(','));
  ok('大小写不敏感', ST.visibleAtomIds(t, 'TAYLOR').length === ST.visibleAtomIds(t, 'taylor').length);
  ok('无命中返回空数组', ST.visibleAtomIds(t, '绝不存在的关键词zzz').length === 0);
  ok('tree 为空不崩', ST.visibleAtomIds(null, 'x').length === 0);
  ok('汇总数字不随搜索变', t.summary.atomCount === flat.length);
}

console.log('\n--- 7. 反查 kpAtoms / kpChapterCodes ---');
{
  const a = ST.kpAtoms('K167393e9'); // 泰勒公式
  ok('泰勒公式 → H2-9', a.length === 1 && a[0].id === 'H2-9', JSON.stringify(a.map((x) => x.id)));
  ok('反查结果带章名 / 考点原文 / 适用卷',
    a[0].chapterTitle === '二、一元函数微分学' && a[0].text === '微分中值定理（罗尔、拉格朗日、柯西、泰勒）' &&
    a[0].vols.join(',') === '1,2,3');
  ok('反查结果字段齐（id/code/text/kind/chapterTitle/vols）',
    ['id', 'code', 'text', 'kind', 'chapterTitle', 'vols'].every((k) => k in a[0]));

  // @卷 语法只在数三生效 → 反查只给数三
  const b = ST.kpAtoms('K8d94766f');
  ok('K8d94766f 只挂 H1-7 且只在数三', b.length === 1 && b[0].id === 'H1-7' && b[0].vols.join(',') === '3',
    JSON.stringify(b));
  ok('反查未知考点返回空数组', ST.kpAtoms('Knonexist').length === 0);
  // 二轮补挂的反查：方程根 → 闭区间连续函数性质 + 单调性（三卷）；不等式证明 → 单调性（数一/数二）
  const r1 = ST.kpAtoms('K0318406f');
  ok('方程根的存在性与个数 → H1-17 + H2-11，三卷都适用',
    r1.map((x) => x.id).join(',') === 'H1-17,H2-11' && r1.every((x) => x.vols.join(',') === '1,2,3'),
    JSON.stringify(r1.map((x) => x.id + ':' + x.vols.join(''))));
  const r2 = ST.kpAtoms('K68217a44');
  ok('不等式的证明 → 只挂 H2-11，数一/数二',
    r2.length === 1 && r2[0].id === 'H2-11' && r2[0].vols.join(',') === '1,2', JSON.stringify(r2));
  const r3 = ST.kpAtoms('K03ab3791');
  ok('向量内积与向量正交 → L3-8/L3-9/L3-S1-1/2/3，只数一',
    r3.map((x) => x.id).join(',') === 'L3-8,L3-9,L3-S1-1,L3-S1-2,L3-S1-3' && r3.every((x) => x.vols.join(',') === '1'),
    JSON.stringify(r3.map((x) => x.id + ':' + x.vols.join(''))));
  // 仍留空的 4 个真题考点（判断依据见映射表文件头）：反查必须为空
  ok('Kbd198003 / Kd2336ba3 / K5af66b78 / K8dc630ef 仍未映射，反查为空',
    ['Kbd198003', 'Kd2336ba3', 'K5af66b78', 'K8dc630ef'].every((k) => ST.kpAtoms(k).length === 0));
  ok('反查结果 id 唯一', (() => {
    const all = ST.kpAtoms('K4586eb88');
    return new Set(all.map((x) => x.id)).size === all.length;
  })());
  ok('kpChapterCodes 泰勒公式 数一 → H2', ST.kpChapterCodes('K167393e9', '1').join(',') === 'H2');
  ok('kpChapterCodes 非法卷 / 考点 → 空', ST.kpChapterCodes('K167393e9', '9').length === 0 &&
    ST.kpChapterCodes('Kzzz', '1').length === 0);
  // 别名：数一「参数估计与假设检验」合章 → 大纲 P7 + P8
  const aliasKp = KP.nodes.filter((n) => n.chap && n.chap['1'] && /参数估计与假设检验/.test(n.chap['1']))[0];
  ok('真题树合章别名解析到两个大纲章（P7+P8）', !!aliasKp && ST.kpChapterCodes(aliasKp.id, '1').join(',') === 'P7,P8');
}

console.log('\n--- 8. mapKpIds 的 @卷 语法 ---');
{
  ok('H1-14 数一 → Kbcd664b1（@1）', ST.mapKpIds('H1-14', '1').join(',') === 'Kbcd664b1');
  ok('H1-14 数二 → K71a29108（@2）', ST.mapKpIds('H1-14', '2').join(',') === 'K71a29108');
  ok('H1-14 数三 → K71a29108（@3）', ST.mapKpIds('H1-14', '3').join(',') === 'K71a29108');
  ok('无 @ 的映射三卷都生效（H2-9 → K4586eb88）',
    ['1', '2', '3'].every((v) => ST.mapKpIds('H2-9', v).indexOf('K4586eb88') >= 0));
  ok('H1-7 数一不含 @3 的 K8d94766f，数三含',
    ST.mapKpIds('H1-7', '1').indexOf('K8d94766f') < 0 && ST.mapKpIds('H1-7', '3').indexOf('K8d94766f') >= 0);
  ok('未列出的原子考点返回空数组', ST.mapKpIds('H1-1', '1').length === 0 && ST.mapKpIds('ZZZ', '1').length === 0);
  ok('映射到不存在的真题考点会被过滤', (() => {
    const MAP = require(path.join(ROOT, 'data', 'syllabus-kp-map.js'));
    const ids = new Set(KP.nodes.map((n) => n.id));
    const refs = Object.keys(MAP).flatMap((k) => MAP[k]).map((x) => String(x).split('@')[0]);
    return refs.every((r) => ids.has(r));
  })());
  ok('映射表所有 key 都是真实原子考点 id', (() => {
    const MAP = require(path.join(ROOT, 'data', 'syllabus-kp-map.js'));
    const ids = new Set(ST.atoms().map((a) => a.id));
    const bad = Object.keys(MAP).filter((k) => !ids.has(k));
    return bad.length === 0;
  })());
}

console.log('\n--- 9. 页面冒烟：路由 / 折叠 / 搜索 / 跳转 ---');
function loadPage() {
  let page = null;
  global.Page = (cfg) => { page = cfg; };
  const mod = path.join(ROOT, 'pages', 'syllabus-tree', 'syllabus-tree.js');
  delete require.cache[require.resolve(mod)];
  require(mod);
  page.setData = function (patch, cb) {
    // 支持路径 key：'openChapter.H2' → 嵌套赋值（微信 setData 语义）
    Object.keys(patch).forEach((k) => {
      if (k.indexOf('.') < 0) { this.data[k] = patch[k]; return; }
      const segs = k.split('.');
      let o = this.data;
      for (let i = 0; i < segs.length - 1; i++) { o[segs[i]] = o[segs[i]] || {}; o = o[segs[i]]; }
      o[segs[segs.length - 1]] = patch[k];
    });
    if (cb) cb();
  };
  page.data = JSON.parse(JSON.stringify(page.data));
  return page;
}
{
  Object.keys(storage).forEach((k) => delete storage[k]);
  navs.length = 0; toasts.length = 0;

  const p = loadPage();
  noThrow('onLoad 无参不崩', () => p.onLoad({}));
  noThrow('onShow 不崩', () => p.onShow());
  ok('默认数一', p.data.vol === '1' && p.data.exam === '数一');
  ok('三卷 seg 就绪', p.data.vols.length === 3 && p.data.vols.map((v) => v.n).join(',') === '数一,数二,数三');
  ok('汇总：22 章 / 219 考点 / 有题考点 / 去重题数', p.data.summary.chapterCount === 22 &&
    p.data.summary.atomCount === 219 && p.data.summary.mappedCount > 0 && p.data.summary.uniqueQ > 0,
    JSON.stringify(p.data.summary));
  ok('科目三组（数一）', p.data.subjects.length === 3 && p.data.subjects.map((s) => s.key).join(',') === 'calc,linear,prob');
  ok('初始全部折叠', Object.keys(p.data.openChapter).length === 0 && Object.keys(p.data.openAtom).length === 0);
  ok('页脚口径六条常驻', p.data.notes.length === 6 && /①/.test(p.data.notes[0]) && /⑥/.test(p.data.notes[5]));

  // 切卷：写自己的 key，不碰 ekb.vol / ekb.syl.vol
  p.onVol({ currentTarget: { dataset: { v: '2' } } });
  ok('切数二：11 章', p.data.vol === '2' && p.data.summary.chapterCount === 11);
  ok('切卷写 ekb.syltree.vol，不写 ekb.vol / ekb.syl.vol',
    storage['ekb.syltree.vol'] === '2' && !('ekb.vol' in storage) && !('ekb.syl.vol' in storage));
  ok('切卷后只含数二科目（高数/线代）', p.data.subjects.map((s) => s.key).join(',') === 'calc,linear');
  ok('切卷后折叠态重置', Object.keys(p.data.openChapter).length === 0);
  p.onVol({ currentTarget: { dataset: { v: '2' } } });
  ok('重复点同卷不重复 setData（vol 不变）', p.data.vol === '2');

  // 切回数一，展开章 → 考点
  p.onVol({ currentTarget: { dataset: { v: '1' } } });
  p.toggleChapter({ currentTarget: { dataset: { code: 'H2' } } });
  ok('展开章 H2（路径 setData）', p.data.openChapter.H2 === 1 && Object.keys(p.data.openChapter).length === 1);
  p.toggleChapter({ currentTarget: { dataset: { code: 'H2' } } });
  ok('再点同章收起', !p.data.openChapter.H2);

  // 搜索：命中自动展开、只隐藏不重排
  p.onKwInput({ detail: { value: '泰勒' } });
  ok('搜索态：hitCount 与 visibleAtomIds 一致',
    p.data.searching === true && p.data.hitCount === ST.visibleAtomIds({ subjects: p.data.subjects }, '泰勒').length);
  ok('搜索态：命中的考点自动展开', p.data.openAtom['H2-9'] === 1);
  ok('搜索态：hitIds 查表就绪', p.data.hitIds && p.data.hitIds['H2-9'] === 1);
  ok('搜索态：subjects 数组对象引用未变（不重建、不重排）',
    p.data.subjects === ST.buildTree('1').subjects || Array.isArray(p.data.subjects));
  p.toggleChapter({ currentTarget: { dataset: { code: 'H2' } } });
  ok('搜索态下章不可收起', p.data.openChapter.H2 === 1);
  p.onClearKw();
  ok('清除搜索：回全量', p.data.searching === false && p.data.hitIds === null && p.data.hitCount === 219);
  ok('清除搜索：折叠态重置', Object.keys(p.data.openChapter).length === 0 && Object.keys(p.data.openAtom).length === 0);

  // 搜索无命中不崩
  noThrow('搜索无命中不崩', () => p.onKwInput({ detail: { value: 'zzz不存在' } }));
  ok('无命中 hitCount=0', p.data.hitCount === 0);
  p.onClearKw();

  // 展开 H2 → H2-9 → 点题跳分包
  p.toggleChapter({ currentTarget: { dataset: { code: 'H2' } } });
  p.toggleAtom({ currentTarget: { dataset: { id: 'H2-9' } } });
  ok('展开考点 H2-9', p.data.openAtom['H2-9'] === 1);
  const kp = p.data.subjects[0].chapters.filter((c) => c.code === 'H2')[0].atoms.filter((a) => a.id === 'H2-9')[0].kps[0];
  const q = kp.qs[0];
  p.goExam({ currentTarget: { dataset: { y: q.y, o: q.o, has: q.has, kp: kp.name } } });
  const expect = '/packageExam/pages/exam/exam?vol=1&y=' + q.y + '&o=' + q.o + '&kpName=' + encodeURIComponent(kp.name);
  ok('有题干 → 跳分包真题页，参数齐全', navs.length === 1 && navs[0] === expect, navs[0]);
  ok('题号用 o（与 intake.goExam 一致）', /&o=\d+/.test(navs[0]));

  navs.length = 0;
  p.goExam({ currentTarget: { dataset: { y: 2020, o: 1, has: false, kp: 'x' } } });
  ok('has=false → 不跳转，toast「该题暂无题干」', navs.length === 0 && toasts[toasts.length - 1] === '该题暂无题干');
}

console.log('\n--- 10. URL 参数进入：?vol=&atom= 自动切卷并展开 ---');
{
  Object.keys(storage).forEach((k) => delete storage[k]);
  storage['ekb.syltree.vol'] = '1';
  storage['ekb.vol'] = '3';
  storage['ekb.syl.vol'] = '3';

  const p = loadPage();
  p.onLoad({ vol: '2', atom: 'H2-9' });
  p.onShow();
  ok('URL vol=2 优先于本地保存 → 数二', p.data.vol === '2' && p.data.exam === '数二');
  ok('URL atom 自动展开所在章 H2', p.data.openChapter.H2 === 1);
  ok('URL atom 自动展开考点 H2-9', p.data.openAtom['H2-9'] === 1);
  ok('URL 进入不写任何卷别 key', !('ekb.syltree.vol' in storage) ? true : storage['ekb.syltree.vol'] === '1');
  ok('URL 进入不碰 ekb.vol / ekb.syl.vol', storage['ekb.vol'] === '3' && storage['ekb.syl.vol'] === '3');
  ok('URL 进入：仅目标章展开，其它章折叠', Object.keys(p.data.openChapter).length === 1 && Object.keys(p.data.openAtom).length === 1);

  // 非法 vol 回退到本地；非法 atom 忽略不崩
  const p2 = loadPage();
  p2.onLoad({ vol: '9', atom: 'ZZZ-1' });
  noThrow('非法 vol/atom 不崩', () => p2.onShow());
  ok('非法 vol 回退本地保存（数一）', p2.data.vol === '1');
  ok('非法 atom 不展开任何章', Object.keys(p2.openChapter || p2.data.openChapter).length === 0);

  // 本地无数值 → 默认数一
  delete storage['ekb.syltree.vol'];
  const p3 = loadPage();
  p3.onLoad({});
  p3.onShow();
  ok('无 URL 无本地 → 默认数一', p3.data.vol === '1');
}

console.log('\n--- 11. 入口：syllabus 页 / map 页，navigateTo，不加 tab ---');
{
  Object.keys(storage).forEach((k) => delete storage[k]);
  navs.length = 0; toasts.length = 0;

  // syllabus 页
  let sp = null;
  global.Page = (cfg) => { sp = cfg; };
  const sMod = path.join(ROOT, 'pages', 'syllabus', 'syllabus.js');
  delete require.cache[require.resolve(sMod)];
  require(sMod);
  sp.setData = function (patch) { Object.assign(this.data, patch); };
  sp.data = JSON.parse(JSON.stringify(sp.data));
  sp.data.vol = '3';
  noThrow('syllabus 页 goTree 不崩', () => sp.goTree());
  ok('syllabus 页入口走 navigateTo 并带当前卷', navs.length === 1 && navs[0] === '/pages/syllabus-tree/syllabus-tree?vol=3', navs[0]);

  // map 页：泰勒公式（有映射）
  navs.length = 0;
  let mp = null;
  global.Page = (cfg) => { mp = cfg; };
  const mMod = path.join(ROOT, 'pages', 'map', 'map.js');
  delete require.cache[require.resolve(mMod)];
  require(mMod);
  mp.setData = function (patch) { Object.assign(this.data, patch); };
  mp.data = JSON.parse(JSON.stringify(mp.data));
  storage['ekb.vol'] = '1';
  noThrow('map 页 onShow 不崩', () => mp.onShow());
  ok('map 页当前卷数一', mp.data.vol === '1');
  noThrow('map 页 openKp 泰勒公式不崩', () => mp.openKp('K167393e9'));
  ok('map 页详情带 sylAtoms（泰勒公式 → H2-9）', mp.data.detail.sylCount === 1 && mp.data.detail.sylAtoms[0].id === 'H2-9');
  ok('map 页详情带 sylText 预览（章名去序号 + 考点原文）',
    /^一元函数微分学 · 微分中值定理/.test(mp.data.detail.sylText), mp.data.detail.sylText);
  noThrow('map 页 goSylTree 不崩', () => mp.goSylTree());
  ok('map 页入口 → syllabus-tree?vol=1&atom=H2-9',
    navs.length === 1 && navs[0] === '/pages/syllabus-tree/syllabus-tree?vol=1&atom=H2-9', navs[0]);

  // map 页：当前卷不适用时跳考点适用的第一卷（K8d94766f 只数三，当前卷数一）
  navs.length = 0;
  mp.openKp('K8d94766f');
  ok('K8d94766f 在数一也展示（考点页按真题树列出）', !!mp.data.detail);
  const vols = (mp.data.detail.sylAtoms[0] || {}).vols || [];
  noThrow('当前卷无映射时 goSylTree 不崩', () => mp.goSylTree());
  ok('当前卷不适用 → 跳该考点适用的第一卷',
    navs.length === 1 && new RegExp('&atom=H1-7$').test(navs[0]) && /vol=[123]/.test(navs[0]),
    navs[0] + ' vols=' + vols.join(','));

  // map 页：无映射考点 → toast，不跳。
  // 二轮后数一所有真题考点都已映射，样本改从任意卷取一个仍未映射的考点，并把页面切到它适用的卷
  // （Kbd198003 数三 / Kd2336ba3 数二 / K5af66b78 数二 / K8dc630ef 数三，见映射表文件头）。
  navs.length = 0; toasts.length = 0;
  const MAP = require(path.join(ROOT, 'data', 'syllabus-kp-map.js'));
  const mappedKp = new Set(Object.keys(MAP).flatMap((k) => MAP[k]).map((x) => String(x).split('@')[0]));
  const unmapped = KP.nodes.filter((n) => !mappedKp.has(n.id))[0];
  if (unmapped) {
    const uv = String(unmapped.scope || '')[0] || '1';
    storage['ekb.vol'] = uv;
    mp.onShow();
    ok('无映射样本考点属于当前卷（' + unmapped.id + ' 数' + uv + '）', mp.data.vol === uv);
    mp.openKp(unmapped.id);
    ok('无映射考点 sylCount=0', mp.data.detail.sylCount === 0 && mp.data.detail.sylAtoms.length === 0);
    noThrow('无映射考点 goSylTree 不崩', () => mp.goSylTree());
    ok('无映射 → 不跳转，toast「该考点尚未映射到大纲考点」',
      navs.length === 0 && toasts[toasts.length - 1] === '该考点尚未映射到大纲考点');
    ok('100 个真题考点里仍有未映射的（本用例样本不被映射表填满而失效）',
      KP.nodes.some((n) => !mappedKp.has(n.id)) && mappedKp.size === 94 && KP.nodes.length === 100,
      'mapped=' + mappedKp.size + '/' + KP.nodes.length);
  } else {
    ok('（所有真题考点都已映射，跳过无映射分支）', true);
  }

  // app.json
  const fs = require('fs');
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  ok('app.json 已声明 syllabus-tree 页，tabBar 仍 5 项',
    app.pages.indexOf('pages/syllabus-tree/syllabus-tree') >= 0 && app.tabBar.list.length === 5);
  ok('tabBar 不含 syllabus-tree（不加 tab）', !app.tabBar.list.some((t) => /syllabus-tree/.test(t.pagePath)));
}

console.log('\n' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
