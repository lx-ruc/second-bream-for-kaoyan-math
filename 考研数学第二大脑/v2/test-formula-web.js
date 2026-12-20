/**
 * 「公式背诵」单文件网页冒烟测试。
 * 跑法：node test-formula-web.js（先 python3 build_formula.py 产出 dist）
 * 覆盖：加载/翻卡/KaTeX 渲染/三档自评语义/到期优先队列/卷别切换/清单搜索/键盘/进度持久化。
 * Playwright 路径与 test-web.js 同款：本机插件 + 本机 chromium。
 */
const path = require('path');
const fs = require('fs');
// playwright 与浏览器都按候选路径找：插件缓存/npx 缓存的版本号会随时间漂移，写死单路径已烂过一次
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

const URL = 'file://' + encodeURI(path.resolve(__dirname, 'dist/公式背诵.html'));
const KEY = 'ekb.formulas.html.v1';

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

  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForTimeout(600);

  // ---- 1. 首屏加载 ----
  const s1 = await page.evaluate(() => ({
    entries: document.querySelectorAll('.row').length, // list 未开，先看启动日志与统计
    stats: document.getElementById('stats').innerText.replace(/\s+/g, ' '),
    mode: FB.S.mode, paper: FB.paper(),
    queueLen: FB.S.queue.length, counter: document.getElementById('stage-counter').textContent,
    title: document.querySelector('.front-title').textContent,
  }));
  ok('默认 背记模式 + 数一', s1.mode === 'review' && s1.paper === '数学一', s1);
  ok('队列已建且 ≤ 20（BATCH 上限）', s1.queueLen > 0 && s1.queueLen <= 20, s1.queueLen);
  ok('统计条渲染', /今日到期/.test(s1.stats), s1.stats);
  ok('正面有标题', s1.title.length > 1, s1.title);

  // ---- 2. 翻卡 + KaTeX 渲染 ----
  await page.click('#flip');
  await page.waitForTimeout(500);
  const s2 = await page.evaluate(() => ({
    flipped: FB.S.flipped,
    katex: document.querySelectorAll('#stage-body .katex').length,
    rateShown: document.getElementById('rate').classList.contains('show'),
    rateBtns: document.querySelectorAll('#rate button').length,
    hints: Array.from(document.querySelectorAll('#rate button .k')).map(b => b.textContent),
  }));
  ok('翻面成功', s2.flipped === true);
  ok('背面主公式 KaTeX 已渲染', s2.katex >= 1, s2.katex);
  ok('三档自评按钮出现', s2.rateShown && s2.rateBtns === 3);
  ok('档位间隔提示（1/3/7/15/30 天）', s2.hints.every(h => /天后再见$/.test(h)), s2.hints);

  // ---- 3. 自评语义（与 mp formulaProgress.js 对齐的纯函数，页内直测）----
  const s3 = await page.evaluate(() => {
    const today = '2026-12-20';
    const g = FB.grade;
    return {
      fresh_known: g(undefined, 'known', today),        // 新卡记得 → L1, +1天
      l3_known: g({ level: 3, due: 'x' }, 'known', today),   // L3 记得 → L4, +7天
      cap: g({ level: 5, due: 'x' }, 'known', today),        // L5 记得 → 封顶 L5, +30天
      vague_fresh: g(undefined, 'vague', today),        // 新卡模糊 → L1, +1天
      vague_l4: g({ level: 4, due: 'x' }, 'vague', today),   // L4 模糊 → 保级 L4, +15天
      forgot_l4: g({ level: 4, due: 'x' }, 'forgot', today), // L4 忘了 → 归 L1, +1天
    };
  });
  ok('新卡·记得 → L1 明天见', s3.fresh_known.level === 1 && s3.fresh_known.due === '2026-12-21', s3.fresh_known);
  ok('L3·记得 → L4 十五天见', s3.l3_known.level === 4 && s3.l3_known.due === '2027-01-04', s3.l3_known);
  ok('L5·记得 → 封顶 L5 三十天见', s3.cap.level === 5 && s3.cap.due === '2027-01-19', s3.cap);
  ok('新卡·模糊 → L1（不归零）', s3.vague_fresh.level === 1, s3.vague_fresh);
  ok('L4·模糊 → 保级 L4 十五天见', s3.vague_l4.level === 4 && s3.vague_l4.due === '2027-01-04', s3.vague_l4);
  ok('L4·忘了 → L1 明天见', s3.forgot_l4.level === 1 && s3.forgot_l4.due === '2026-12-21', s3.forgot_l4);

  // ---- 4. 点「忘了」→ 写 localStorage + 本轮末尾重现 + 统计条立即更新 ----
  const before = await page.evaluate(() => Object.keys(FB.records).length);
  const learned0 = await page.evaluate(() => document.querySelectorAll('.stat')[1].querySelector('b').innerText.split(/[^0-9]/)[0]);
  const curId = await page.evaluate(() => FB.S.queue[FB.S.qIndex].id);
  await page.click('#rate .b-forgot');
  await page.waitForTimeout(300);
  const learned1 = await page.evaluate(() => document.querySelectorAll('.stat')[1].querySelector('b').innerText.split(/[^0-9]/)[0]);
  ok('自评后统计条「已学」立即 +1', Number(learned1) === Number(learned0) + 1, { learned0, learned1 });
  const s4 = await page.evaluate((id) => ({
    rec: FB.records[id],
    idx: FB.S.qIndex,
    reappear: FB.S.queue.slice(FB.S.qIndex + 1).some(e => e.id === id),
    stored: JSON.parse(localStorage.getItem('ekb.formulas.html.v1'))[id],
  }), curId);
  ok('忘了 → 记录写入内存与 localStorage', s4.rec && s4.rec.level === 1 && s4.stored && s4.stored.due, s4);
  ok('忘了 → 队列前进且该卡本轮末尾重现', s4.idx === 1 && s4.reappear, s4);

  // ---- 5. 键盘：空格翻面 + 3=记得（先给当前卡垫一条 L1 记录，验证 L1·记得 → L2·三天见）----
  await page.evaluate(() => {
    const id = FB.S.queue[FB.S.qIndex].id;
    records[id] = { level: 1, due: '2026-12-19', last: '2026-12-18', lastChoice: 'forgot' };
    store.set(KEY_REC, records);
  });
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  const flipped = await page.evaluate(() => FB.S.flipped);
  const id5 = await page.evaluate(() => FB.S.queue[FB.S.qIndex].id);
  await page.keyboard.press('3');
  await page.waitForTimeout(200);
  const s5 = await page.evaluate((id) => ({ rec: FB.records[id], flipped: FB.S.flipped }), id5);
  ok('空格翻面', flipped === true);
  ok('数字键 3 = 记得（L1→L2，三天后见）',
    s5.rec && s5.rec.level === 2 && s5.rec.lastChoice === 'known' && s5.rec.due === '2026-12-23', s5.rec);
  ok('评分后自动翻回正面', s5.flipped === false);

  // ---- 6. 到期优先：注入过期记录后重载，队首必须是到期卡 ----
  await page.evaluate(() => {
    const ids = FB.inScope('数学一', false).slice(0, 3).map(e => e.id);
    const recs = JSON.parse(localStorage.getItem('ekb.formulas.html.v1') || '{}');
    for (const id of ids) recs[id] = { level: 2, due: '2026-12-18', last: '2026-12-15', lastChoice: 'known' };
    localStorage.setItem('ekb.formulas.html.v1', JSON.stringify(recs));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  const s6 = await page.evaluate(() => ({
    first: FB.S.queue[0] && { id: FB.S.queue[0].id, due: FB.records[FB.S.queue[0].id] && FB.records[FB.S.queue[0].id].due },
    stats: document.getElementById('stats').innerText.replace(/\s+/g, ' '),
  }));
  ok('重载后进度持久', s6.first && s6.first.due === '2026-12-18', s6);
  ok('统计条计入今日到期', /今日到期/.test(s6.stats) && !/^0\b/.test(s6.stats.split('今日到期')[0].trim().split(' ').pop()), s6.stats);

  // ---- 7. 卷别切换：数二范围更小 ----
  await page.click('#paper-seg button:nth-child(2)');
  await page.waitForTimeout(400);
  const s7 = await page.evaluate(() => ({ paper: FB.paper(), n: FB.inScope(FB.paper(), false).length }));
  const n1 = await page.evaluate(() => FB.inScope('数学一', false).length);
  ok('切到数二且范围变小', s7.paper === '数学二' && s7.n < n1, { 数一: n1, 数二: s7.n });
  await page.click('#paper-seg button:nth-child(1)');
  await page.waitForTimeout(300);

  // ---- 8. 清单：搜索 + 展开 + 快翻模式 ----
  await page.click('#mode-seg button:nth-child(3)');
  await page.waitForTimeout(300);
  await page.fill('#search', '泰勒');
  await page.waitForTimeout(300);
  const s8a = await page.evaluate(() => ({
    rows: document.querySelectorAll('#groups .row').length,
    meta: document.getElementById('list-meta').textContent,
    marks: document.querySelectorAll('#groups mark').length,
  }));
  ok('搜索「泰勒」有命中且高亮', s8a.rows > 0 && s8a.marks > 0, s8a);
  await page.click('#groups .row');
  await page.waitForTimeout(200);
  const s8b = await page.evaluate(() => ({
    open: document.querySelector('#groups .row').classList.contains('open'),
    katex: document.querySelectorAll('#groups .row .katex').length,
  }));
  ok('点条目展开渲染 KaTeX', s8b.open && s8b.katex > 0, s8b);

  await page.click('#mode-seg button:nth-child(2)');
  await page.waitForTimeout(300);
  const s8c = await page.evaluate(() => ({
    mode: FB.S.mode, total: FB.S.quickOrder.length,
    rateHidden: document.getElementById('rate').style.display === 'none',
  }));
  ok('快翻：全量乱序且不评分', s8c.mode === 'quick' && s8c.total > 100 && s8c.rateHidden, s8c);

  // ---- 9. 复杂公式渲染抽查（矩阵 / cases / aligned）----
  const s9 = await page.evaluate(() => {
    const cases = FB.render.ktx('\\begin{cases}a & x>0\\\\b & x\\le 0\\end{cases}', true);
    const mat = FB.render.ktx('\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}', true);
    return { cases: cases.includes('katex') && !cases.includes('f-raw'), mat: mat.includes('katex') && !mat.includes('f-raw') };
  });
  ok('cases 环境渲染', s9.cases);
  ok('pmatrix 环境渲染', s9.mat);

  // ---- 10. 手机端（390×844 触屏）：布局 / 点按 / 滑动 ----
  const mCtx = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
  });
  const mp = await mCtx.newPage();
  const merrs = [];
  mp.on('console', m => { if (m.type() === 'error') merrs.push(m.text()); });
  mp.on('pageerror', e => merrs.push('pageerror: ' + e.message));
  await mp.goto(URL, { waitUntil: 'load' });
  await mp.waitForTimeout(600);
  const m1 = await mp.evaluate(() => ({
    bodyLocked: getComputedStyle(document.body).overflow === 'hidden',
    noPageScroll: document.documentElement.scrollHeight <= window.innerHeight + 1,
    overflowX: document.documentElement.scrollWidth <= window.innerWidth + 1,
    cardH: document.querySelector('.flip-inner').getBoundingClientRect().height,
    navHidden: getComputedStyle(document.getElementById('stage-nav')).display === 'none',
    footerHidden: getComputedStyle(document.querySelector('footer')).display === 'none',
    statsRow: getComputedStyle(document.getElementById('stats')).display === 'flex',
  }));
  ok('手机：页面锁定不滚动（scrollHeight ≤ 视口）', m1.noPageScroll && m1.bodyLocked, m1);
  ok('手机：无横向溢出', m1.overflowX, m1.overflowX);
  ok('手机：卡片占满剩余空间（≥340px）', m1.cardH >= 340, m1.cardH);
  ok('手机：翻页按钮/页脚隐藏，滑动切卡', m1.navHidden && m1.footerHidden, m1);
  ok('手机：统计压成单行', m1.statsRow, m1);
  // 点按翻面 + 点按自评
  await mp.tap('#flip'); await mp.waitForTimeout(500);
  const m2 = await mp.evaluate(() => FB.S.flipped);
  ok('手机：点按翻面', m2 === true);
  await mp.tap('#rate .b-known'); await mp.waitForTimeout(300);
  const m3 = await mp.evaluate(() => ({ idx: FB.S.qIndex, stored: Object.keys(JSON.parse(localStorage.getItem('ekb.formulas.html.v1'))).length }));
  ok('手机：点按「记得」评分并前进', m3.idx >= 1 && m3.stored >= 1, m3);
  // 长注解卡：翻面后内容在卡内滚，页面依然不动
  const longScroll = await mp.evaluate(() => {
    let worst = 0;
    const inner = document.querySelector('.flip-inner');
    if (inner){
      const back = inner.querySelector('.face.back');
      worst = back ? Math.max(0, back.scrollHeight - back.clientHeight) : 0;
    }
    return {
      inCard: worst,
      pageScroll: document.documentElement.scrollHeight - window.innerHeight,
      innerMinH: inner ? inner.style.minHeight : 'n/a',
    };
  });
  ok('手机：卡内自适应无 JS 撑高（minHeight 空）', longScroll.innerMinH === '', longScroll);
  ok('手机：页面零纵向溢出', longScroll.pageScroll <= 1, longScroll);
  // 滑动切卡：左滑下一张、纵向不切
  const swipe = (x0, y0, x1, y1) => mp.evaluate(([a, b, c, d]) => {
    const t = (x, y) => new Touch({ identifier: 1, target: document.body, clientX: x, clientY: y });
    // 监听器在 document 上，合成事件必须 bubbles 才能冒上去（真实触点事件默认冒泡）
    document.body.dispatchEvent(new TouchEvent('touchstart', { touches: [t(a, b)], bubbles: true }));
    document.body.dispatchEvent(new TouchEvent('touchend', { changedTouches: [t(c, d)], bubbles: true }));
  }, [x0, y0, x1, y1]);
  const idx0 = await mp.evaluate(() => FB.S.qIndex);
  await swipe(320, 400, 100, 402); await mp.waitForTimeout(250);
  const afterL = await mp.evaluate(() => FB.S.qIndex);
  await swipe(100, 400, 320, 402); await mp.waitForTimeout(250);
  const afterR = await mp.evaluate(() => FB.S.qIndex);
  await swipe(200, 200, 202, 500); await mp.waitForTimeout(250);
  const afterV = await mp.evaluate(() => FB.S.qIndex);
  ok('手机：左滑下一张 / 右滑上一张 / 纵向不切卡', afterL === idx0 + 1 && afterR === idx0 && afterV === idx0,
    { idx0, afterL, afterR, afterV });
  await mp.screenshot({ path: '/tmp/fb-mobile-front.png' });
  await mp.tap('#flip'); await mp.waitForTimeout(500);
  await mp.screenshot({ path: '/tmp/fb-mobile-back.png' });
  ok('手机：无 console error / pageerror', merrs.length === 0, merrs);
  await mCtx.close();

  // ---- 11. console 干净 ----
  ok('无 console error / pageerror', errs.length === 0, errs);

  await browser.close();
  console.log('\n结果：' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试跑挂了：', e); process.exit(1); });
