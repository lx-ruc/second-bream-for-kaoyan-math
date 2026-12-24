/* ===== views-home.js：首页（题库目录） ===== */

const BANK_OPTIONS = [
  { key: 'all', name: '全部题库' },
  { key: 'gaoshu', name: '高等数学' },
  { key: 'xiandai', name: '线性代数' },
  { key: 'gailv', name: '概率统计' },
];

/** 考研初试按 12 月倒数第二个周六估算，仅作倒计时氛围（与小程序一致） */
function calcCountdown() {
  const now = new Date();
  const year = now.getFullYear();
  for (let y = year; y <= year + 1; y += 1) {
    const sat = new Date(y, 11, 31);
    while (sat.getDay() !== 6) sat.setDate(sat.getDate() - 1);
    sat.setDate(sat.getDate() - 7);
    const start = new Date(sat.getFullYear(), sat.getMonth(), sat.getDate());
    if (start.getTime() > now.getTime()) {
      return { days: Math.ceil((start.getTime() - now.getTime()) / 86400000), year: y };
    }
  }
  return { days: 0, year: year };
}

/** 今日一练：优先没做过的题，凑满 10 道；都做完了就从题库随机 10 道 */
function buildTodayList(records, bankKey) {
  const Q = App.mod.Q;
  const inBank = (item) => bankKey === 'all' || item.subject === bankKey;
  const fresh = Q.QUESTIONS.filter((item) => inBank(item) && !records[item.id]);
  let picked = Q.shuffle(fresh).slice(0, 10);
  if (!picked.length) picked = Q.shuffle(Q.QUESTIONS.filter(inBank)).slice(0, 10);
  return picked.map((item) => Q.decorate(item));
}

function buildHomeData() {
  const Q = App.mod.Q;
  const store = App.store;
  const bankKey = Ui.bankKey;
  const records = store.getSummary().records;

  const toc = Q.getToc(bankKey).map((group) => {
    const chapters = group.chapters.map((c) => {
      const list = Q.getByChapter(c.key);
      let done = 0;
      let right = 0;
      list.forEach((item) => {
        const rec = records[item.id];
        if (rec) {
          done += 1;
          if (rec.r) right += 1;
        }
      });
      return Object.assign({}, c, {
        done: done,
        right: right,
        rate: done ? Math.round((right / done) * 100) : 0,
        finished: done >= list.length,
      });
    });
    let gDone = 0;
    let gTotal = 0;
    chapters.forEach((c) => { gDone += c.done; gTotal += c.total; });
    return { key: group.key, title: group.title, chapters: chapters, done: gDone, total: gTotal };
  });

  const totalAll = Q.countBank(bankKey);
  let doneAll = 0;
  let rightAll = 0;
  Q.QUESTIONS.forEach((item) => {
    if (bankKey !== 'all' && item.subject !== bankKey) return;
    const rec = records[item.id];
    if (rec) {
      doneAll += 1;
      if (rec.r) rightAll += 1;
    }
  });

  return {
    toc: toc,
    totalAll: totalAll,
    doneAll: doneAll,
    rightAll: rightAll,
    togetherPercent: totalAll > 0 ? Math.round((doneAll * 100) / totalAll) : 0,
  };
}

function renderHome() {
  const store = App.store;
  const d = buildHomeData();
  const stats = store.getStats().data;
  const streak = stats.streakDays || 0;
  const todayDone = store.getTodayDone();
  const scoreSum = store.getScoreSummary();
  const scoreText = formatScore(scoreSum.today);
  const wrongCount = store.getWrongList().data.length;
  const favCount = store.getFavoriteList().data.length;
  const countdown = calcCountdown();
  const bankName = BANK_OPTIONS.filter((b) => b.key === Ui.bankKey).map((b) => b.name)[0] || '全部题库';
  Ui.todayList = buildTodayList(store.getRecords().data, Ui.bankKey);

  const tocHtml = d.toc.map((group) => {
    const collapsed = !!Ui.collapsed[group.key];
    const chaptersHtml = collapsed ? '' : group.chapters.map((c) => (
      '<button class="chapter" data-act="home-chapter" data-key="' + esc(c.key) + '">' +
        '<span class="chapter-main">' +
          '<span class="chapter-name-row"><span class="chapter-name">' + esc(c.name) + '</span><span class="chapter-tag">' + esc(c.tag) + '</span></span>' +
          '<span class="chapter-rate">正确率：' + c.rate + '%</span>' +
        '</span>' +
        '<span class="chapter-progress' + (c.finished ? ' done' : '') + '">' + c.done + '/' + c.total + '</span>' +
      '</button>'
    )).join('');
    return '<div class="toc-group">' +
      '<button class="group-head" data-act="home-group" data-key="' + esc(group.key) + '">' +
        '<span class="group-title">' + esc(group.title) + '</span>' +
        '<span class="group-right"><span class="num">' + group.done + '/' + group.total + '</span><span class="arrow' + (collapsed ? ' down' : '') + '">⌄</span></span>' +
      '</button>' +
      chaptersHtml +
    '</div>';
  }).join('');

  return '<div class="page">' +
    '<section class="bank-head">' +
      '<div class="bank-top">' +
        '<div class="bank-title-row"><h1 class="bank-title">' + esc(bankName) + '</h1><span class="bank-tag">27版</span></div>' +
        '<button class="bank-switch" data-act="home-bank">切换题库<i>›</i></button>' +
      '</div>' +
      '<div class="bank-sub">' +
        '<span class="bank-sub-text">正确率（答对 ' + d.rightAll + ' / 已答 ' + d.doneAll + ' / 共 ' + d.totalAll + '）</span>' +
        (countdown.days > 0 ? '<span class="bank-day">距考试<b>' + countdown.days + '</b>天</span>' : '') +
      '</div>' +
      '<div class="bank-bar"><i style="width:' + d.togetherPercent + '%"></i></div>' +
    '</section>' +

    '<button class="daily-card" data-act="home-daily">' +
      '<span class="daily-left">' +
        '<span class="daily-title-row"><span class="daily-title">每日一练</span><span class="daily-badge">10 题训练营</span></span>' +
        '<span class="daily-meta">' +
          '<span>累计坚持 ' + streak + ' 天</span><span class="dot">·</span>' +
          '<span>今日已练 ' + todayDone + ' 题</span><span class="dot">·</span>' +
          '<span class="score">今日 ' + esc(scoreText) + ' 分</span>' +
        '</span>' +
        '<span class="daily-tags"><span class="daily-tag">难度适中</span><span class="daily-tag">预计 5 分钟</span><span class="daily-tag">共 ' + d.totalAll + ' 题</span></span>' +
      '</span>' +
      '<span class="daily-btn">开始</span>' +
    '</button>' +

    '<div class="tool-row">' +
      '<button class="tool-item" data-act="home-random"><span class="tool-icon">∞</span><span>随机练习</span></button>' +
      '<button class="tool-item" data-act="tab" data-href="#/wrong"><span class="tool-icon">' + wrongCount + '</span><span>错题集</span></button>' +
      '<button class="tool-item" data-act="home-fav"><span class="tool-icon">' + favCount + '</span><span>我的收藏</span></button>' +
      '<button class="tool-item" data-act="home-scan"><span class="tool-icon">▣</span><span>扫描做题</span></button>' +
    '</div>' +

    '<div class="toc">' + tocHtml + '</div>' +
    '<div class="foot-note">题目覆盖数一数二数三公共考点，解析逐题精讲</div>' +
  '</div>' + tabbar('home');
}

Object.assign(Actions, {
  async 'home-bank'() {
    const v = await optionSheet({
      title: '切换题库',
      options: BANK_OPTIONS.map((b) => ({ value: b.key, label: b.name })),
      current: Ui.bankKey,
    });
    if (v && v !== Ui.bankKey) {
      Ui.bankKey = v;
      Ui.collapsed = {};
      renderRoute();
    }
  },
  'home-group'(t) {
    const key = t.dataset.key;
    Ui.collapsed[key] = !Ui.collapsed[key];
    renderRoute();
  },
  'home-chapter'(t) {
    const key = t.dataset.key;
    const list = App.mod.Q.getByChapter(key);
    if (!list.length) { showToast('该章节暂无题目'); return; }
    startPractice({
      title: chapterName(key) || '章节练习',
      subtitle: list.length + ' 题',
      list: list,
      mode: 'chapter',
    });
  },
  'home-daily'() {
    const streak = App.store.getStats().data.streakDays || 0;
    startPractice({
      title: '每日一练',
      subtitle: '10 题 · 坚持第 ' + (streak + 1) + ' 天',
      list: (Ui.todayList || []).slice(),
      mode: 'daily',
    });
  },
  'home-random'() {
    const list = App.mod.Q.getRandom(Ui.bankKey === 'all' ? '' : Ui.bankKey, 10);
    startPractice({ title: '随机练习', subtitle: '10 题 · 打乱顺序模拟考场', list: list, mode: 'random' });
  },
  'home-fav'() { go('#/favorite'); },
  'home-scan'() { go('#/scan'); },
});

Views.home = { render: renderHome };
