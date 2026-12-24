/* ===== views-practice.js：答题页（练题 / 背题、计分、解析、真题相似度、答题卡） ===== */

function practiceSimilarHtml(sim) {
  const top = sim.top;
  if (!top) return '';
  const items = Ui.showSimilar ? sim.list.map((it) => (
    '<div class="similar-item">' +
      '<div class="similar-item-head">' +
        '<span class="similar-item-title">' + it.year + ' ' + esc(it.paperName) + ' · 第 ' + it.no + ' 题</span>' +
        '<span class="similar-item-score ' + esc(it.level) + '">' + it.score + '%</span>' +
      '</div>' +
      '<div class="similar-bar"><i class="' + esc(it.level) + '" style="width:' + Math.max(0, Math.min(100, it.score)) + '%"></i></div>' +
      '<span class="similar-stem">' + esc(it.stem) + '</span>' +
      '<div class="similar-topics">' + (it.topics || []).map((t) => '<span class="similar-topic">' + esc(t) + '</span>').join('') + '</div>' +
    '</div>'
  )).join('') +
  '<span class="similar-note">按章节归属、考点关键词与题干特征比对，仅供复习参考</span>' : '';

  return '<div class="similar">' +
    '<button class="similar-head" data-act="prac-similar">' +
      '<span class="similar-head-left"><span class="similar-title">真题相似度</span><span class="similar-level ' + esc(top.level) + '">' + esc(top.levelText) + '</span></span>' +
      '<span class="similar-head-right"><span class="similar-score">' + top.score + '%</span><span class="similar-arrow">' + (Ui.showSimilar ? '收起' : '展开') + '</span></span>' +
    '</button>' +
    '<span class="similar-summary">最接近 ' + top.year + ' 年' + esc(top.paperName) + '第 ' + top.no + ' 题（' + top.scoreWeight + ' 分）</span>' +
    (Ui.showSimilar ? '<div class="similar-body">' + items + '</div>' : '') +
  '</div>';
}

function renderPractice() {
  const p = Ui.practice;
  if (!p) return '<div class="boot">正在返回题库…</div>';
  const q = p.list[p.index];
  if (!q) return '<div class="boot">题目加载失败</div>';

  const mode = Ui.practiceMode;
  const done = p.answers[q.id];
  const reveal = mode === 'recite' || !!done;
  const picked = done ? done.picked : (Ui.pendingPick || []);
  const answer = (q.answer || []).slice().sort((a, b) => a - b);
  const isAns = (i) => answer.indexOf(i) >= 0;
  const isSel = (i) => picked.indexOf(i) >= 0;

  const optionsHtml = (q.options || []).map((text, i) => {
    let state = '';
    if (reveal) {
      if (isAns(i)) state = 'right';
      else if (isSel(i)) state = 'wrong';
    } else if (isSel(i)) {
      state = 'selected';
    }
    return '<button class="option ' + state + '" data-act="prac-option" data-key="' + i + '"' + (reveal ? ' disabled' : '') + '>' +
      '<span class="letter">' + (LETTERS[i] || String(i + 1)) + '</span>' +
      '<span class="opt-text">' + esc(text) + '</span>' +
    '</button>';
  }).join('');

  const rightAnswerText = answer.map((i) => LETTERS[i]).join('');
  const myAnswerText = (done ? done.picked : []).map((i) => LETTERS[i]).join('');
  const counts = countResults(p);
  const isFav = App.store.isFavorite(q.id);
  const isMulti = q.type === 'multi';
  const isLast = p.index === p.list.length - 1;
  const inRecite = mode === 'recite';
  const submitted = inRecite ? false : !!done;
  const scoreUtil = App.mod.score;
  const flash = Ui.cardFlash === q.id ? ' flash' : '';

  let afterHtml = '';
  if (submitted) {
    afterHtml += '<div class="compare">' +
      '<div class="compare-item"><span>正确答案</span><b class="right">' + rightAnswerText + '</b></div>' +
      '<div class="compare-div"></div>' +
      '<div class="compare-item"><span>你的答案</span><b class="' + (done.correct ? 'right' : 'wrong') + '">' + myAnswerText + '</b></div>' +
      '<div class="compare-div"></div>' +
      '<div class="compare-item"><span>本题得分</span><b class="' + (done.delta < 0 ? 'wrong' : done.delta > 0 ? 'right' : '') + flash + '">' + esc(done.text) + '</b></div>' +
    '</div>' +
    '<div class="score-note"><span>' + esc(done.tip) + '</span><span class="full">满分 ' + scoreUtil.fullScoreOf(q) + ' 分</span></div>';
  }
  if ((submitted || inRecite) && Ui.showAnalysis) {
    afterHtml += '<div class="analysis">' +
      '<div class="analysis-head"><span class="analysis-title">解析</span><button class="analysis-toggle" data-act="prac-analysis">收起</button></div>' +
      '<div class="analysis-text">' + esc(q.analysis || '暂无解析') + '</div>' +
    '</div>';
  } else if (submitted) {
    afterHtml += '<button class="analysis-collapsed" data-act="prac-analysis" style="width:100%">展开解析 ›</button>';
  }

  const sim = App.mod.sim.analyze(q, 3);
  afterHtml += practiceSimilarHtml(sim);

  const mainBtn = (mode === 'practice' && !done)
    ? '<button class="tool-main" data-act="prac-submit">提交</button>'
    : '<button class="tool-main ' + (isLast ? 'finish' : 'next') + '" data-act="prac-next">' + (isLast ? '完成' : '下一题') + '</button>';

  let cardSheet = '';
  if (Ui.showCard) {
    const items = buildCardItems(p);
    cardSheet = '<div class="mask" data-act="prac-card-close"></div>' +
      '<div class="sheet" role="dialog" aria-label="答题卡">' +
        '<div class="sheet-head"><span class="sheet-title">答题卡</span><button class="sheet-close" data-act="prac-card-close">关闭</button></div>' +
        '<div class="sheet-legend">' +
          '<span><i class="legend-dot ld-right"></i>答对 ' + counts.right + '</span>' +
          '<span><i class="legend-dot ld-wrong"></i>答错 ' + counts.wrong + '</span>' +
          '<span><i class="legend-dot ld-none"></i>未答</span>' +
        '</div>' +
        '<div class="card-grid">' +
          items.map((it) => '<button class="card-cell' + (it.status === 'right' ? ' right' : it.status === 'wrong' ? ' wrong' : '') + (it.current ? ' current' : '') + '" data-act="prac-jump" data-index="' + it.index + '">' + it.no + '</button>').join('') +
        '</div>' +
      '</div>';
  }

  return '<div class="page no-tab full" style="padding-bottom:calc(96px + var(--safe-b) + 12px)">' +
    '<header class="prac-nav">' +
      '<button class="back" data-act="prac-back" aria-label="返回">‹</button>' +
      '<div class="prac-center"><span class="prac-title">' + esc(p.title) + '</span><span class="prac-index">' + (p.index + 1) + '/' + p.list.length + '</span></div>' +
      '<div class="mode-switch">' +
        '<button class="mode-item' + (!inRecite ? ' on' : '') + '" data-act="prac-mode" data-mode="practice">练题</button>' +
        '<button class="mode-item' + (inRecite ? ' on' : '') + '" data-act="prac-mode" data-mode="recite">背题</button>' +
      '</div>' +
    '</header>' +
    '<div class="prac-body">' +
      '<div class="q-head">' +
        '<div class="q-head-left"><span class="q-type">' + esc(q.typeText) + '</span><span class="q-no">' + (p.index + 1) + '.</span></div>' +
        '<div class="session-score' + (p.sessionScore < 0 ? ' minus' : '') + '"><span>本轮</span><b>' + esc(formatScore(p.sessionScore)) + '</b></div>' +
      '</div>' +
      '<div class="q-card">' +
        '<div class="q-stem">' + renderBlocks(q.blocks) + '</div>' +
        '<div class="options">' + optionsHtml + '</div>' +
        (inRecite ? '<div class="recite-tip">背题模式：答案已标出，适合快速过题记忆</div>' : '') +
      '</div>' +
      afterHtml +
      '<div style="height:6px"></div>' +
    '</div>' +
    '<div class="toolbar">' +
      '<button class="tool-btn' + (isFav ? ' fav-on' : '') + '" data-act="prac-fav"><b>' + (isFav ? '★' : '☆') + '</b><span>收藏</span></button>' +
      '<button class="tool-btn" data-act="prac-card"><b>▤</b><span>答题卡</span></button>' +
      '<button class="tool-btn" data-act="prac-analysis"><b>≡</b><span>解析</span></button>' +
      (p.index > 0 ? '<button class="tool-prev" data-act="prac-prev">上一题</button>' : '<span style="margin-left:auto"></span>') +
      mainBtn +
    '</div>' +
    cardSheet +
  '</div>';
}

function goQuestion(i) {
  const p = Ui.practice;
  if (!p) return;
  p.index = i;
  Ui.showCard = false;
  Ui.showAnalysis = true;
  Ui.showSimilar = false;
  Ui.pendingPick = [];
  Ui.cardFlash = '';
  renderRoute();
  window.scrollTo(0, 0);
}

function submitAnswer(selected) {
  const p = Ui.practice;
  if (!p) return;
  const q = p.list[p.index];
  const store = App.store;
  const scoreUtil = App.mod.score;
  const answer = (q.answer || []).slice().sort((a, b) => a - b);
  const s = selected.slice().sort((a, b) => a - b);
  const isCorrect = s.length === answer.length && s.every((v, i) => v === answer[i]);

  const prev = store.getRecord(q.id);
  const sc = scoreUtil.calcAnswerScore(q, isCorrect, prev);

  p.answers[q.id] = { picked: s, correct: isCorrect, delta: sc.delta, text: sc.text, tip: sc.tip };
  store.markAnswered(q.id, isCorrect);
  store.touchToday();
  store.addScore(sc.delta);
  if (!isCorrect) {
    store.addWrong(q.id, { subject: q.subject, chapter: q.chapter });
  }
  p.sessionScore += sc.delta;
  Ui.pendingPick = [];
  Ui.cardFlash = q.id;
  renderRoute();
  setTimeout(() => { if (Ui.cardFlash === q.id) Ui.cardFlash = ''; }, 650);
  if (navigator.vibrate) { try { navigator.vibrate(isCorrect ? 12 : 24); } catch (e) { /* 忽略 */ } }
}

function finishPractice() {
  const p = Ui.practice;
  if (!p) return;
  const counts = countResults(p);
  const answered = counts.right + counts.wrong;
  const params = new URLSearchParams({
    total: String(answered),
    correct: String(counts.right),
    wrong: String(counts.wrong),
    score: String(p.sessionScore),
    title: p.title || '练习',
  });
  Ui.practice = null;
  Ui.showCard = false;
  go('#/result?' + params.toString());
}

Object.assign(Actions, {
  async 'prac-back'() {
    const p = Ui.practice;
    const back = (p && p.backTo) || '#/home';
    if (!p || Object.keys(p.answers).length === 0) {
      Ui.practice = null;
      go(back);
      return;
    }
    const ok = await confirmModal({
      title: '退出练习',
      content: '已做的题目会计入进度，但不会生成本次练习报告。',
      confirmText: '退出',
      danger: true,
    });
    if (ok) {
      Ui.practice = null;
      go(back);
    }
  },
  'prac-mode'(t) {
    const mode = t.dataset.mode;
    if (mode === Ui.practiceMode) return;
    Ui.practiceMode = mode;
    Ui.showAnalysis = true;
    Ui.pendingPick = [];
    renderRoute();
  },
  'prac-option'(t) {
    const p = Ui.practice;
    if (!p || Ui.practiceMode === 'recite') return;
    const q = p.list[p.index];
    if (p.answers[q.id]) return;
    const key = Number(t.dataset.key);
    if (q.type === 'multi') {
      const next = (Ui.pendingPick || []).slice();
      const pos = next.indexOf(key);
      if (pos >= 0) next.splice(pos, 1);
      else next.push(key);
      next.sort((a, b) => a - b);
      Ui.pendingPick = next;
      renderRoute();
      return;
    }
    submitAnswer([key]);
  },
  'prac-submit'() {
    const p = Ui.practice;
    if (!p || p.answers[p.list[p.index].id]) return;
    if (!(Ui.pendingPick || []).length) {
      showToast('请先选择答案');
      return;
    }
    submitAnswer(Ui.pendingPick.slice());
  },
  'prac-next'() {
    const p = Ui.practice;
    if (!p) return;
    if (p.index + 1 >= p.list.length) {
      if (Ui.practiceMode === 'recite') {
        showToast('已看完本章');
        Ui.practice = null;
        go('#/home');
        return;
      }
      finishPractice();
      return;
    }
    goQuestion(p.index + 1);
  },
  'prac-prev'() {
    const p = Ui.practice;
    if (!p || p.index === 0) return;
    goQuestion(p.index - 1);
  },
  'prac-fav'() {
    const p = Ui.practice;
    if (!p) return;
    const q = p.list[p.index];
    const res = App.store.toggleFavorite(q.id, { subject: q.subject, chapter: q.chapter });
    if (res.error) { showToast('操作失败，请重试'); return; }
    showToast(res.data.added ? '已收藏' : '已取消收藏');
    renderRoute();
  },
  'prac-card'() { Ui.showCard = true; Ui.cardFlash = ''; renderRoute(); },
  'prac-card-close'() { Ui.showCard = false; renderRoute(); },
  'prac-jump'(t) { goQuestion(Number(t.dataset.index) || 0); },
  'prac-analysis'() { Ui.showAnalysis = !Ui.showAnalysis; renderRoute(); },
  'prac-similar'() { Ui.showSimilar = !Ui.showSimilar; renderRoute(); },
});

Views.practice = { render: renderPractice };
