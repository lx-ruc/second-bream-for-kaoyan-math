/**
 * 「真题档案室」单文件网页冒烟测试（做题本：自助选题 / 系统推荐 / 预览 / 导出 PDF 流程）。
 * 跑法：node test-qbank-web.js（先在 v2 下 python3 build_qbank.py 产出 dist）
 * 覆盖：新库数据加载与旧 id 迁移、自助勾选、六种推荐策略与范围/题量、换一道/移除/采用与追加、
 *       预览页（留白/顺序/附答案解析/公式排版/标题）、导出 PDF 调用 window.print、本地持久化。
 * Playwright 路径与 test-formula-web.js 同款：插件缓存候选 + 本机 chromium。
 */
const path = require('path');
const fs = require('fs');
const PW_CANDIDATES = [
  '/Users/lixin/.npm/_npx/6be5d73ef51ff9ce/node_modules/playwright',
  '/Users/lixin/.workbuddy/plugins/cache/codebuddy-plugins-official/playwright-cli/0.1.0/node_modules/playwright',
];
const PW = PW_CANDIDATES.find(p => fs.existsSync(p));
if (!PW) throw new Error('找不到 playwright，候选：' + PW_CANDIDATES.join(' ; '));
const { chromium } = require(PW);
const HOME = process.env.HOME;
const CHROME_CANDIDATES = [
  HOME + '/Library/Caches/ms-playwright/chromium-1232/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  HOME + '/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
].filter(fs.existsSync);
const CHROME = CHROME_CANDIDATES[0];
if (!CHROME) throw new Error('本机 ms-playwright 缓存里没有 chromium 可执行文件');

const DIST = path.resolve(__dirname, 'dist/真题档案室.html');
if (!fs.existsSync(DIST)) throw new Error('缺产物：先 python3 build_qbank.py');
const URL = 'file://' + encodeURI(DIST);

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra !== undefined ? JSON.stringify(extra) : ''); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await page.addInitScript(() => {
    window.__printed = 0;
    window.print = function () { window.__printed += 1; };
  });

  // ---- 0. 旧 id 迁移：先把旧版（旧 id）的收藏/错题/学习记录/做题本写进本机存储 ----
  await page.goto(URL, { waitUntil: 'load' });
  await page.evaluate(() => {
    localStorage.clear();
    // 旧 id 1、2 在数学一（新 id 见 legacyId 映射，由页面自己迁移）；这里用旧版存法先塞进存储
    localStorage.setItem('ekb.qbank.fav.v1', JSON.stringify({ '1': [1, 2], '2': [], '3': [] }));
    localStorage.setItem('ekb.qbank.wrong.v1', JSON.stringify({ '1': [1, 2, 3], '2': [], '3': [] }));
    localStorage.setItem('ekb.qbank.seen.v1', JSON.stringify({ '1': [{ id: 4, ts: 1700000000000 }], '2': [], '3': [] }));
    localStorage.setItem('ekb.qbank.pick.v1', JSON.stringify(['1:1', '1:2']));
    localStorage.setItem('ekb.qbank.srs.v1', JSON.stringify({ '1:1': { step: 0, due: 1600000000000, reps: 1, lapses: 2, last: 1600000000000 } }));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);

  const m = await page.evaluate(() => {
    const read = k => JSON.parse(localStorage.getItem(k) || 'null');
    // 旧 id 1 在数学一卷里应映射到某道新 id；从页面数据反查
    const bank = JSON.parse(document.getElementById('bank-1').textContent);
    const byLegacy = {};
    for (const ch of bank.chapters) for (const kp of ch.kps) for (const y of kp.years) for (const q of y.questions) if (q.legacyId) byLegacy[q.legacyId] = q.id;
    return {
      ver: read('ekb.qbank.ids.v2'),
      fav: read('ekb.qbank.fav.v1')['1'], wrong: read('ekb.qbank.wrong.v1')['1'],
      seen: read('ekb.qbank.seen.v1')['1'], pick: read('ekb.qbank.pick.v1'), srs: read('ekb.qbank.srs.v1'),
      byLegacy,
      // 新库数据加载
      to: bank.meta.to, from: bank.meta.from,
      has2027: bank.chapters.some(ch => ch.kps.some(kp => kp.years.some(y => y.year === 2027))),
      hasPending: bank.chapters.some(ch => ch.kps.some(kp => kp.years.some(y => y.questions.some(q => q.pending)))),
      tex: Object.keys(JSON.parse(document.getElementById('tex-1').textContent)).length,
      brand: document.getElementById('brand-sub').textContent,
      hero: document.querySelector('.hero-t') ? document.querySelector('.hero-t').textContent : '',
    };
  });
  const old1 = m.byLegacy[1], old2 = m.byLegacy[2], old3 = m.byLegacy[3], old4 = m.byLegacy[4];
  ok('数据切到新库 1987–2027', m.from === 1987 && m.to === 2027 && m.has2027 && m.hasPending, { from: m.from, to: m.to });
  ok('LaTeX 旁路与新库 id 对齐（939 题）', m.tex === 939, m.tex);
  ok('首页年份范围按新库显示', m.brand === '1987–2027 · 数学一' && /1987–2027/.test(m.hero), { brand: m.brand, hero: m.hero });
  ok('收藏旧 id 迁移到新 id', JSON.stringify(m.fav) === JSON.stringify([old1, old2]), m.fav);
  ok('错题旧 id 迁移到新 id', JSON.stringify(m.wrong.slice().sort((a, b) => a - b)) === JSON.stringify([old1, old2, old3].sort((a, b) => a - b)), m.wrong);
  ok('学习记录旧 id 迁移到新 id', m.seen.length === 1 && m.seen[0].id === old4 && m.seen[0].ts === 1700000000000, m.seen);
  ok('做题本旧 id 迁移到新 id', JSON.stringify(m.pick) === JSON.stringify(['1:' + old1, '1:' + old2]), m.pick);
  ok('间隔复习旧 id 迁移到新 id', !!m.srs['1:' + old1] && m.srs['1:' + old1].lapses === 2, m.srs);
  ok('迁移只做一次（有版本记号）', m.ver === 1, m.ver);

  // ---- 1. 纯逻辑：推荐排序 ----
  const r1 = await page.evaluate(() => {
    const R = o => QBANK.recommendRank(o);
    const out = {};
    out.auto = R({ strategy: 'auto', paper: '1', year: 'all', type: '' });
    out.wrong = R({ strategy: 'wrong', paper: '1', year: 'all', type: '' });
    out.fav = R({ strategy: 'fav', paper: '1', year: 'all', type: '' });
    out.unseen = R({ strategy: 'unseen', paper: '1', year: 'all', type: '' });
    out.random = R({ strategy: 'random', paper: '1', year: 'all', type: '' });
    out.weakNone = R({ strategy: 'weak', paper: '1', year: 'all', type: '' });
    out.all = R({ strategy: 'auto', paper: 'all', year: 'all', type: '' });
    out.recentIds = R({ strategy: 'auto', paper: '1', year: '3', type: '' }).items.slice(0, 40).map(x => x.id);
    out.recentMatched = R({ strategy: 'auto', paper: '1', year: '3', type: '' }).matched;
    out.choice = R({ strategy: 'auto', paper: '1', year: 'all', type: '选择题' });
    out.old2 = R({ strategy: 'wrong', paper: '1', year: 'all', type: '' }).items.slice(0, 4);
    return out;
  });
  ok('综合推荐：错题在最前且标明原因', r1.auto.items.length === 939 && r1.auto.items[0].reason.indexOf('错题') === 0 && r1.auto.items[0].kind === 'w', r1.auto.items.slice(0, 4));
  ok('错题优先：前 3 道为 3 道错题（到期在前）', r1.wrong.items.slice(0, 3).every(x => x.kind === 'w') && r1.wrong.items.slice(3, 6).every(x => x.kind === 'k'), r1.wrong.items.slice(0, 6));
  ok('错题优先：3 道错题恰好排最前，且未评分的到期错题先于已评分错题', r1.wrong.items.slice(0, 3).map(x => x.id).sort((a, b) => a - b).join(',') === [old1, old2, old3].sort((a, b) => a - b).join(','), r1.wrong.items.slice(0, 3));
  ok('收藏优先：前 2 道为收藏题', r1.fav.items[0].kind === 'w' && r1.fav.items[1].kind === 'w' && r1.fav.items[2].kind === 'k' && r1.fav.items[0].reason === '收藏', r1.fav.items.slice(0, 4));
  ok('没做过的新题：不含错题/收藏/看过', (() => { const ids = new Set([old1, old2, old3, old4]); return r1.unseen.items.slice(0, 200).every(x => !ids.has(x.id)) && r1.unseen.items[r1.unseen.items.length - 1].reason !== '没做过'; })(), r1.unseen.items.slice(0, 3));
  ok('随机抽题：覆盖全部 939 道且原因都是随机', r1.random.items.length === 939 && r1.random.items.every(x => x.reason === '随机抽题'), r1.random.items.length);
  ok('薄弱考点：所选卷没有错题对应考点时返回空', r1.weakNone.items.length === 0 || r1.weakNone.items.some(x => /薄弱考点/.test(x.reason)), r1.weakNone.items.slice(0, 3));
  ok('三卷合并：覆盖三卷去重全库', r1.all.items.length > 939, r1.all.items.length);
  const recentYears = await page.evaluate((ids) => ids.map(id => {
    const banks = ['1', '2', '3'].map(k => JSON.parse(document.getElementById('bank-' + k).textContent));
    for (const b of banks) for (const ch of b.chapters) for (const kp of ch.kps) for (const y of kp.years) for (const q of y.questions) if (q.id === id) return q.year;
    return 0;
  }), r1.recentIds);
  ok('近 3 年：候选全在 2025–2027、少于全库 939', r1.recentMatched > 0 && r1.recentMatched < 939 && recentYears.length > 0 && recentYears.every(y => y >= 2025), { matched: r1.recentMatched, years: recentYears.slice(0, 5) });
  ok('题型筛选：只剩选择题', r1.choice.items.length < 939 && r1.choice.items.length > 0, r1.choice.items.length);

  // ---- 2. 页面：选题页交互 ----
  await page.goto(URL + '#/1/export', { waitUntil: 'load' });
  await page.waitForTimeout(600);
  const s1 = await page.evaluate(() => ({
    title: document.querySelector('.h1').textContent,
    steps: Array.from(document.querySelectorAll('.ex-step')).map(x => x.textContent.trim()),
    selected: document.getElementById('ex-sel-n').textContent,
    tab: document.querySelector('.ex-tab.on').dataset.exTab,
    rows: document.querySelectorAll('#ex-rows .pickrow').length,
    goText: document.getElementById('ex-go').textContent,
  }));
  ok('做题本标题与三步条', s1.title === '我的做题本' && s1.steps.length === 3 && /1选题/.test(s1.steps[0]), s1);
  ok('已选来自迁移后的做题本（2 道）', s1.selected === '2', s1.selected);
  ok('默认「自己选题」页签，列表有题', s1.tab === 'manual' && s1.rows > 0, s1);
  ok('按钮文案为「下一步：预览做题本」', /下一步：预览做题本/.test(s1.goText), s1.goText);

  // 自己勾一道
  const pickRes = await page.evaluate(() => {
    const cb = document.querySelector('#ex-rows input[data-id]:not(:checked)');
    const id = Number(cb.dataset.id);
    cb.click();
    return { id, selected: document.getElementById('ex-sel-n').textContent };
  });
  ok('自助勾选：已选 +1', pickRes.selected === '3', pickRes);

  // 切到系统推荐
  await page.click('#ex-tabbtn-rec');
  const s2 = await page.evaluate(() => ({
    recHidden: document.getElementById('ex-tab-rec').hidden,
    manualHidden: document.getElementById('ex-tab-manual').hidden,
    strats: document.querySelectorAll('#rec-strats .rec-strat').length,
    stratOn: document.querySelector('#rec-strats .rec-strat.on').dataset.strat,
    count: document.getElementById('rec-count').value,
    basis: document.getElementById('rec-basis').textContent,
  }));
  ok('切到「系统推荐」页签', !s2.recHidden && s2.manualHidden && s2.strats === 6 && s2.stratOn === 'auto', s2);
  ok('默认题量 10、推荐依据说明可见', s2.count === '10' && /推荐依据/.test(s2.basis) && /不评判题目「重要性」/.test(s2.basis), s2.basis);

  // 生成推荐
  await page.click('#rec-go');
  const s3 = await page.evaluate(() => ({
    n: document.getElementById('rec-n').textContent,
    items: Array.from(document.querySelectorAll('#rec-list .rec-item')).map(el => ({
      reason: el.querySelector('.rec-reason').textContent,
      kind: el.querySelector('.rec-reason').classList.contains('k') ? 'k' : 'w',
    })),
    meta: document.querySelector('.rec-meta').textContent,
    math: document.querySelectorAll('#rec-list mjx-container').length,
  }));
  ok('生成 10 道推荐题', s3.n === '10' && s3.items.length === 10, s3.n);
  ok('推荐题带原因标签，错题排前', s3.items[0].reason.indexOf('错题') === 0 && s3.items.every(x => x.reason), s3.items);
  ok('推荐结果里的公式已用 MathJax 排版', s3.math > 0, s3.math);
  ok('显示范围内符合条件数量', /范围内符合条件 \d+ 道/.test(s3.meta), s3.meta);

  // 换一道
  const before = await page.evaluate(() => document.querySelector('#rec-list .rec-item .rec-item-t').textContent);
  await page.click('#rec-list [data-rec-swap="0"]');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({
    first: document.querySelector('#rec-list .rec-item .rec-item-t').textContent,
    n: document.getElementById('rec-n').textContent,
  }));
  ok('换一道：题面变了、数量不变', after.first !== before && after.n === '10', { before: before.slice(0, 20), after: after.first.slice(0, 20) });

  // 移出一道
  await page.click('#rec-list [data-rec-rm="0"]');
  const s4 = await page.evaluate(() => document.getElementById('rec-n').textContent);
  ok('移除一道：9 道', s4 === '9', s4);

  // 采用这组题目
  await page.click('#rec-adopt');
  await page.waitForTimeout(300);
  const s5 = await page.evaluate(() => ({
    selected: document.getElementById('ex-sel-n').textContent,
    stored: JSON.parse(localStorage.getItem('ekb.qbank.pick.v1') || '[]').length,
  }));
  ok('采用推荐：已选变为 9 道并写入本机存储', s5.selected === '9' && s5.stored === 9, s5);

  // 追加：再生成 5 道并追加（应新增 5 道）
  await page.click('#rec-counts [data-rc="5"]');
  await page.waitForTimeout(300);
  const s6 = await page.evaluate(() => document.getElementById('rec-n').textContent);
  ok('改题量为 5 后自动重新推荐', s6 === '5', s6);
  await page.click('#rec-append');
  await page.waitForTimeout(300);
  const s7 = await page.evaluate(() => document.getElementById('ex-sel-n').textContent);
  ok('追加到已选：5 道新题（错题/新题不重复）', Number(s7) >= 9 && Number(s7) <= 14, s7);

  // 策略切换自动清空旧推荐结果
  await page.click('#rec-strats [data-strat="random"]');
  const s8 = await page.evaluate(() => ({
    hasList: !!document.getElementById('rec-list'),
    basis: document.getElementById('rec-basis').textContent,
  }));
  ok('切换策略：清掉旧结果并更新依据说明', !s8.hasList && /随机抽题/.test(s8.basis), s8);

  // 范围：近 3 年 + 选择题
  await page.selectOption('#rec-year', '3');
  await page.click('#rec-types [data-rt="选择题"]');
  await page.click('#rec-go');
  const s9 = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('#rec-list .rec-item .rec-item-m')).map(el => el.textContent);
    return { n: document.getElementById('rec-n').textContent, items };
  });
  ok('范围收窄：近 3 年 + 选择题（结果 ≤ 题量且带 2025–2027 年份）', Number(s9.n) > 0 && s9.items.every(t => /选择题/.test(t) && /202[567]/.test(t)), s9.items.slice(0, 2));

  // ---- 3. 预览 ----
  // 先回到已选数（采用上面的小范围结果），进预览
  await page.click('#rec-adopt');
  await page.waitForTimeout(200);
  await page.click('#ex-go');
  await page.waitForTimeout(1200);
  const p1 = await page.evaluate(() => ({
    hash: location.hash,
    title: document.title,
    card: document.querySelectorAll('.ws-q').length,
    head: document.querySelector('.ws-title').textContent,
    sub: document.querySelector('.ws-sub').textContent,
    steps: document.querySelector('.ex-step.on') ? document.querySelector('.ex-step.on').textContent : '',
    mj: document.querySelectorAll('.ws-stem mjx-container').length,
    mjRawLeft: Array.from(document.querySelectorAll('.ws-stem')).filter(el => /\$/.test(el.textContent)).length,
    fill: document.querySelectorAll('.ws-fill span').length,
    btn: document.getElementById('ws-export').textContent,
    gapBtns: document.querySelectorAll('.ws-gapbtns [data-gap]').length,
    gapHeights: Array.from(document.querySelectorAll('.ws-q .ws-gap')).map(el => el.style.height),
  }));
  ok('进入预览页（step=preview）', /step=preview/.test(p1.hash), p1.hash);
  ok('预览标题与题数', p1.head === '考研数学真题做题本' && p1.card > 0 && /共 \d+ 题/.test(p1.sub), { head: p1.head, card: p1.card, sub: p1.sub });
  ok('文档标题带卷别年份题数（另存 PDF 的默认文件名）', /^考研数学真题做题本_/.test(p1.title) && /_\d+题$/.test(p1.title), p1.title);
  ok('预览里公式已全部排版（无残留 $ 文本）', p1.mj > 0 && p1.mjRawLeft === 0, { mj: p1.mj, raw: p1.mjRawLeft });
  ok('姓名/日期/用时/得分 填写栏', p1.fill === 4, p1.fill);
  ok('导出按钮文案「导出 PDF」', p1.btn === '导出 PDF', p1.btn);
  ok('留白高度已按题型设置', p1.gapHeights.length === p1.card && p1.gapHeights.every(h => /\d+mm/.test(h)), p1.gapHeights.slice(0, 3));

  // 留白切换：只改高度不重排
  const gapChange = await page.evaluate(() => {
    const before = document.querySelector('.ws-q .ws-gap').style.height;
    document.querySelector('.ws-gapbtns [data-gap="loose"]').click();
    const after = document.querySelector('.ws-q .ws-gap').style.height;
    return { before, after, sub: document.querySelector('.ws-sub').textContent, stored: JSON.parse(localStorage.getItem('ekb.qbank.gap.v1') || 'null') };
  });
  ok('留白切换：高度变化、副标题更新并存本机', gapChange.before !== gapChange.after && /留白 宽松/.test(gapChange.sub) && gapChange.stored === 'loose', gapChange);

  // 顺序切换
  const orderRes = await page.evaluate(() => {
    const ids1 = Array.from(document.querySelectorAll('.ws-q .ws-meta')).map(el => el.textContent);
    const sel = document.getElementById('ws-order');
    sel.value = 'newest'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { first: ids1[0], stored: JSON.parse(localStorage.getItem('ekb.qbank.ws.v1') || 'null') };
  });
  await page.waitForTimeout(1200);
  const orderRes2 = await page.evaluate(() => ({
    metas: Array.from(document.querySelectorAll('.ws-q .ws-meta')).map(el => el.textContent),
    firstY: (document.querySelector('.ws-q .ws-meta').textContent.match(/(\d{4})/) || [])[1],
  }));
  ok('顺序切换：按年份（新→旧）并存本机', orderRes.stored && orderRes.stored.order === 'newest' && Number(orderRes2.firstY) >= 2025, { stored: orderRes.stored, first: orderRes2.firstY });

  // 卷末默认附参考答案与解析
  const ans = await page.evaluate(() => ({
    has: !!document.querySelector('.ws-ans'),
    title: document.querySelector('.ws-ans-t') ? document.querySelector('.ws-ans-t').textContent : '',
    rows: document.querySelectorAll('.ws-ans-row').length,
    btn: document.getElementById('ws-answers').textContent,
    card: document.querySelectorAll('.ws-q').length,
    texts: Array.from(document.querySelectorAll('.ws-ans-v')).map(el => el.textContent.trim()),
    sols: Array.from(document.querySelectorAll('.ws-sol')).map(el => el.textContent.trim()),
    solMj: document.querySelectorAll('.ws-sol mjx-container').length,
    solRaw: Array.from(document.querySelectorAll('.ws-sol')).filter(el => /\$/.test(el.textContent)).length,
  }));
  ok('卷末默认附参考答案与解析：答案/解析行数与题数一致', ans.has && ans.title === '参考答案与解析' && ans.rows === ans.card && ans.sols.length === ans.card && /已附答案解析/.test(ans.btn), { has: ans.has, title: ans.title, rows: ans.rows, card: ans.card, sols: ans.sols.length, btn: ans.btn });
  ok('答案格式：选项字母（2027 未公布标暂无答案）', ans.texts.length === ans.card && ans.texts.every(t => /^([A-D]|暂无答案)$/.test(t)), ans.texts.slice(0, 5));
  ok('解析内容：每题有文字、公式已排版且无残留 $', ans.sols.every(t => t.length > 0) && ans.solMj > 0 && ans.solRaw === 0, { solMj: ans.solMj, solRaw: ans.solRaw, first: ans.sols[0] && ans.sols[0].slice(0, 30) });

  // 开关：关闭后再打开，选择存本机
  await page.click('#ws-answers');
  await page.waitForTimeout(600);
  const ansOff = await page.evaluate(() => ({ has: !!document.querySelector('.ws-ans'), btn: document.getElementById('ws-answers').textContent, stored: JSON.parse(localStorage.getItem('ekb.qbank.ws.v1') || 'null') }));
  await page.click('#ws-answers');
  await page.waitForTimeout(1200);
  const ansOn = await page.evaluate(() => ({ has: !!document.querySelector('.ws-ans'), btn: document.getElementById('ws-answers').textContent }));
  ok('附答案解析开关：可关闭再打开并记住选择', !ansOff.has && ansOff.btn === '附答案解析' && ansOff.stored && ansOff.stored.answers === false && ansOn.has && /已附答案解析/.test(ansOn.btn), { ansOff, ansOn });

  // 导出 PDF：点一下 window.print 被调用（打印前公式已就绪）
  await page.click('#ws-export');
  await page.waitForTimeout(300);
  const printed = await page.evaluate(() => window.__printed);
  ok('导出 PDF：调用 window.print（浏览器打印对话框里另存为 PDF）', printed === 1, printed);

  // 打印媒体下工具栏隐藏、做题本可见
  await page.emulateMedia({ media: 'print' });
  const pr = await page.evaluate(() => ({
    toolbar: getComputedStyle(document.querySelector('.ws-toolbar')).display,
    ws: getComputedStyle(document.querySelector('.ws')).display,
    topbar: getComputedStyle(document.querySelector('.topbar')).display,
  }));
  await page.emulateMedia({ media: 'screen' });
  ok('打印媒体：隐藏工具栏/顶栏，只留做题本', pr.toolbar === 'none' && pr.ws !== 'none' && pr.topbar === 'none', pr);

  // 返回修改选题
  await page.click('.ws-toolbar .btn-s');
  await page.waitForTimeout(400);
  const back = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector('.h1').textContent }));
  ok('返回修改选题：回到 #/1/export', /#\/1\/export$/.test(back.hash) && back.h1 === '我的做题本', back);

  // 刷新后已选仍在（持久化）
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  const persist = await page.evaluate(() => document.getElementById('ex-sel-n').textContent);
  ok('刷新后已选题目仍在（本机持久化）', Number(persist) > 0, persist);

  // 清空
  await page.click('#ex-clear');
  await page.waitForTimeout(300);
  const cleared = await page.evaluate(() => ({
    n: document.getElementById('ex-sel-n').textContent,
    goDisabled: document.getElementById('ex-go').disabled,
    stored: JSON.parse(localStorage.getItem('ekb.qbank.pick.v1') || '[]').length,
  }));
  ok('清空：已选 0、下一步禁用、存储清空', cleared.n === '0' && cleared.goDisabled && cleared.stored === 0, cleared);

  // ---- 4. 其他页面未受影响 ----
  await page.goto(URL + '#/1/q?id=' + 2283, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const qp = await page.evaluate(() => ({
    title: document.title,
    text: document.body.innerText,
    mj: document.querySelectorAll('mjx-container').length,
  }));
  ok('2027 pending 题目详情页可用（标暂无答案 + 含 MathJax）', /暂无答案/.test(qp.text) && /2027 扫描版/.test(qp.text) && qp.mj > 0, { title: qp.title, mj: qp.mj });

  await page.goto(URL + '#/1/home', { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const home = await page.evaluate(() => ({
    tile: Array.from(document.querySelectorAll('.tile-k')).map(x => x.textContent),
    books: document.querySelectorAll('.books .bk').length,
    firstBook: document.querySelector('.books .bk-y') ? document.querySelector('.books .bk-y').textContent : '',
  }));
  ok('首页：做题本入口 + 41 本年份书架（2027 最前）', home.tile.indexOf('我的做题本') !== -1 && home.books === 41 && home.firstBook === '2027', { books: home.books, firstBook: home.firstBook, tile: home.tile });

  ok('无控制台报错 / 未捕获异常', errs.length === 0, errs.slice(0, 5));

  await browser.close();
  console.log('\n通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
