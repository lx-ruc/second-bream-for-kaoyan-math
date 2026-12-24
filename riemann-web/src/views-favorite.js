/* ===== views-favorite.js：我的收藏 ===== */

function buildFavoriteList() {
  const Q = App.mod.Q;
  const records = App.store.getFavoriteList().data || [];
  return records.map((rec) => {
    const item = Q.getById(rec.id);
    if (!item) return null;
    return {
      id: item.id,
      question: item,
      chapterName: chapterName(item.chapter),
      subjectName: subjectShort(item.subject),
      answerLetters: (item.answer || []).map((i) => LETTERS[i]).join(''),
      optionsView: (item.options || []).map((text, i) => ({
        letter: LETTERS[i] || String(i + 1),
        text: text,
        isAnswer: (item.answer || []).indexOf(i) >= 0,
      })),
    };
  }).filter(Boolean);
}

function renderFavorite() {
  const list = buildFavoriteList();
  const head = topbar('我的收藏', { backAct: 'fav-back' });

  if (!list.length) {
    return '<div class="page full">' + head +
      '<div class="state-card">' +
        '<div class="state-mark" style="background:var(--amber-soft);color:var(--amber)">☆</div>' +
        '<div class="state-title">还没有收藏</div>' +
        '<div class="state-desc">刷题时点底部的星标，题目就会出现在这里。</div>' +
        '<button class="btn" data-act="fav-go-practice">去刷题</button>' +
      '</div>' +
    '</div>';
  }

  const itemsHtml = list.map((it) => {
    const expanded = Ui.favExpanded === it.id;
    const detail = expanded ? '<div class="fav-detail">' +
      '<div class="detail-options">' + it.optionsView.map((o) => (
        '<div class="detail-option' + (o.isAnswer ? ' ans' : '') + '"><span class="dl">' + esc(o.letter) + '</span><span>' + esc(o.text) + '</span></div>'
      )).join('') + '</div>' +
      '<div class="detail-analysis">' + esc(it.question.analysis || '暂无解析') + '</div>' +
      '<div class="detail-foot"><span></span><button class="detail-remove" data-act="fav-remove" data-id="' + esc(it.id) + '">取消收藏</button></div>' +
    '</div>' : '';

    return '<div class="fav-item">' +
      '<div class="fav-head">' +
        '<div class="fav-meta"><span class="chip chip-gray">' + esc(it.subjectName) + '</span><span class="fav-chapter">' + esc(it.chapterName) + '</span></div>' +
        '<button class="fav-toggle" data-act="fav-toggle" data-id="' + esc(it.id) + '">' + (expanded ? '收起' : '展开') + '</button>' +
      '</div>' +
      '<div class="fav-stem">' + renderBlocks(it.question.blocks, 'small') + '</div>' +
      '<div class="fav-foot"><span>答案 <b class="fav-answer">' + esc(it.answerLetters) + '</b></span></div>' +
      detail +
    '</div>';
  }).join('');

  return '<div class="page full">' + head +
    '<div class="sub-head" style="padding-top:0"><span class="sh-sub">共 ' + list.length + ' 道 · 重点题标星后集中在这里，复习时优先看</span></div>' +
    '<div class="list-wrap">' + itemsHtml + '</div>' +
    '<div style="padding:14px 14px 0"><button class="btn" data-act="fav-practice">练习收藏的 ' + list.length + ' 道题</button></div>' +
  '</div>';
}

Object.assign(Actions, {
  'fav-back'() { go('#/home'); },
  'fav-go-practice'() { go('#/home'); },
  'fav-toggle'(t) {
    const id = t.dataset.id;
    Ui.favExpanded = Ui.favExpanded === id ? '' : id;
    renderRoute();
  },
  'fav-remove'(t) {
    const r = App.store.toggleFavorite(t.dataset.id);
    if (r.error) { showToast('操作失败'); return; }
    showToast('已取消收藏');
    Ui.favExpanded = '';
    renderRoute();
  },
  'fav-practice'() {
    const list = buildFavoriteList().map((it) => it.question);
    if (!list.length) { showToast('暂无可练题目'); return; }
    startPractice({ title: '收藏夹练习', subtitle: list.length + ' 题', list: list, mode: 'favorite', backTo: '#/favorite' });
  },
});

Views.favorite = { render: renderFavorite };
