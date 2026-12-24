/* ===== views-shared.js：跨页面共用的小组件与动作 ===== */

const ICONS = {
  book: '<svg viewBox="0 0 24 24"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a3 3 0 0 1 3 3v15a3 3 0 0 0-3-3H4.5A2.5 2.5 0 0 1 2 15.5z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H14a3 3 0 0 0-3 3v15a3 3 0 0 1 3-3h5.5a2.5 2.5 0 0 0 2.5-2.5z"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24"><path d="M6.5 3h11a1 1 0 0 1 1 1v17l-6.5-4L5.5 21V4a1 1 0 0 1 1-1z"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
};

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const LEVEL_TEXT = ['', '基础', '强化', '冲刺'];
const MODE_NAMES = { original: '原图', enhance: '增强', binary: '黑白' };

function go(hash) {
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}

function tabbar(active) {
  const wrongCount = App.store ? App.store.getWrongList().data.length : 0;
  const badge = wrongCount > 0 ? '<span class="badge-dot">' + esc(wrongCount > 99 ? '99+' : wrongCount) + '</span>' : '';
  return '<nav class="tabbar" aria-label="底部导航">' +
    '<button class="tab' + (active === 'home' ? ' on' : '') + '" data-act="tab" data-href="#/home">' + ICONS.book + '<span>刷题</span></button>' +
    '<button class="tab' + (active === 'wrong' ? ' on' : '') + '" data-act="tab" data-href="#/wrong">' + ICONS.bookmark + badge + '<span>错题集</span></button>' +
    '<button class="tab' + (active === 'profile' ? ' on' : '') + '" data-act="tab" data-href="#/profile">' + ICONS.user + '<span>我的</span></button>' +
  '</nav>';
}

function topbar(title, opts) {
  const o = opts || {};
  const backAct = o.backAct || 'nav-back';
  const right = o.rightHtml || '<span class="t-pad"></span>';
  return '<header class="topbar">' +
    '<button class="back" data-act="' + esc(backAct) + '" aria-label="返回">‹</button>' +
    '<div class="t-title">' + esc(title) + '</div>' +
    right +
  '</header>';
}

function subjectShort(key) {
  const s = App.mod.Q.SUBJECTS.filter((x) => x.key === key)[0];
  return s ? s.short : '';
}

function chapterName(key) {
  const c = App.mod.Q.CHAPTER_MAP[key];
  return c ? c.name : '';
}

function formatScore(value) {
  if (!value) return '0';
  return value > 0 ? '+' + value : '−' + Math.abs(value);
}

/** 开启一轮练习（章节 / 每日一练 / 随机 / 错题重练 / 收藏练习） */
function startPractice(payload) {
  if (!payload || !payload.list || !payload.list.length) {
    showToast('暂无可练题目');
    return;
  }
  Ui.practice = {
    title: payload.title || '章节练习',
    subtitle: payload.subtitle || '',
    list: payload.list,
    mode: payload.mode || 'chapter',
    backTo: payload.backTo || '#/home',
    index: 0,
    answers: {},
    sessionScore: 0,
  };
  Ui.practiceMode = 'practice';
  Ui.showSimilar = false;
  Ui.showAnalysis = true;
  Ui.showCard = false;
  go('#/practice');
}

function resultOf(p, item) {
  const done = p.answers[item.id];
  if (done) return done.correct ? 'right' : 'wrong';
  const rec = App.store.getRecord(item.id);
  if (!rec) return 'none';
  return rec.r ? 'right' : 'wrong';
}

function buildCardItems(p) {
  return p.list.map((item, i) => ({
    index: i,
    no: i + 1,
    status: resultOf(p, item),
    current: i === p.index,
  }));
}

function countResults(p) {
  let right = 0;
  let wrong = 0;
  p.list.forEach((item) => {
    const st = resultOf(p, item);
    if (st === 'right') right += 1;
    else if (st === 'wrong') wrong += 1;
  });
  return { right: right, wrong: wrong };
}

function formatDateTime(ts) {
  const d = new Date(ts);
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

Object.assign(Actions, {
  tab(t) { location.hash = t.dataset.href; },
  'nav-back'() {
    if (history.length > 1) history.back();
    else go('#/home');
  },
});
