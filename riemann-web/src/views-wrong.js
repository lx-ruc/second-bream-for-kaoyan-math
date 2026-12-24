/* ===== views-wrong.js：错题集（按章节整理；同题连答对 2 次自动移出） ===== */

function buildWrongGroups() {
  const Q = App.mod.Q;
  const records = App.store.getWrongList().data || [];
  const buckets = {};
  records.forEach((rec) => {
    const item = Q.getById(rec.id);
    if (!item) return;
    if (!buckets[item.chapter]) buckets[item.chapter] = [];
    buckets[item.chapter].push({
      id: item.id,
      question: item,
      count: rec.count || 1,
      optionsView: (item.options || []).map((text, i) => ({
        letter: LETTERS[i] || String(i + 1),
        text: text,
        isAnswer: (item.answer || []).indexOf(i) >= 0,
      })),
    });
  });
  const groups = [];
  Q.CHAPTERS.forEach((c) => {
    const list = buckets[c.key];
    if (!list || !list.length) return;
    groups.push({
      key: c.key,
      name: c.name,
      tag: c.tag,
      subjectName: subjectShort(c.subject),
      count: list.length,
      items: list,
    });
  });
  return groups;
}

function renderWrong() {
  const groups = buildWrongGroups();
  const total = groups.reduce((sum, g) => sum + g.count, 0);

  const head = '<div class="sub-head">' +
    '<div class="sh-row"><h1 class="sh-title">错题集</h1><span class="sh-rule">同题连答对 2 次自动移出</span></div>' +
    '<span class="sh-sub">共 ' + total + ' 道错题，按章节整理</span>' +
  '</div>';

  if (!total) {
    return '<div class="page">' + head +
      '<div class="state-card">' +
        '<div class="state-mark">✓</div>' +
        '<div class="state-title">错题集是空的</div>' +
        '<div class="state-desc">做错的题会自动收进这里，答对两次就自动出库。</div>' +
        '<button class="btn" data-act="wrong-go-practice">去刷题</button>' +
      '</div>' +
    '</div>' + tabbar('wrong');
  }

  const groupsHtml = groups.map((g) => {
    const expanded = Ui.wrongExpanded === g.key;
    const detail = expanded ? '<div class="detail">' + g.items.map((it) => (
      '<div class="detail-item">' +
        '<div class="detail-stem">' + renderBlocks(it.question.blocks, 'small') + '</div>' +
        '<div class="detail-options">' + it.optionsView.map((o) => (
          '<div class="detail-option' + (o.isAnswer ? ' ans' : '') + '"><span class="dl">' + esc(o.letter) + '</span><span>' + esc(o.text) + '</span></div>'
        )).join('') + '</div>' +
        '<div class="detail-analysis">' + esc(it.question.analysis || '暂无解析') + '</div>' +
        '<div class="detail-foot"><span class="detail-times">错 ' + it.count + ' 次</span><button class="detail-remove" data-act="wrong-remove" data-id="' + esc(it.id) + '">移出</button></div>' +
      '</div>'
    )).join('') + '</div>' : '';

    return '<div class="group">' +
      '<div class="group-row">' +
        '<div class="group-main">' +
          '<div class="group-name">' + esc(g.name) + '</div>' +
          '<div class="group-meta"><span class="chip chip-gray">' + esc(g.subjectName) + '</span><span>共 ' + g.count + ' 道</span></div>' +
        '</div>' +
        '<div class="group-actions">' +
          '<button class="mini-btn ghost" data-act="wrong-view" data-key="' + esc(g.key) + '">' + (expanded ? '收起' : '查看错题') + '</button>' +
          '<button class="mini-btn" data-act="wrong-redo" data-key="' + esc(g.key) + '">重练</button>' +
        '</div>' +
      '</div>' +
      detail +
    '</div>';
  }).join('');

  return '<div class="page">' + head +
    '<div class="list-wrap">' +
      '<div class="all-card">' +
        '<div><div class="t">全部错题</div><div class="c">共 ' + total + ' 道</div></div>' +
        '<button class="mini-btn" data-act="wrong-redo-all">重练错题</button>' +
      '</div>' +
      groupsHtml +
      '<div class="foot-actions"><button class="foot-clear" data-act="wrong-clear">清空错题集</button></div>' +
    '</div>' +
  '</div>' + tabbar('wrong');
}

Object.assign(Actions, {
  'wrong-go-practice'() { go('#/home'); },
  'wrong-view'(t) {
    const key = t.dataset.key;
    Ui.wrongExpanded = Ui.wrongExpanded === key ? '' : key;
    renderRoute();
  },
  'wrong-redo'(t) {
    const g = buildWrongGroups().filter((x) => x.key === t.dataset.key)[0];
    if (!g) return;
    const list = g.items.map((it) => it.question);
    startPractice({ title: g.name + ' · 重练', subtitle: list.length + ' 题', list: list, mode: 'wrong', backTo: '#/wrong' });
  },
  'wrong-redo-all'() {
    const groups = buildWrongGroups();
    const all = [];
    groups.forEach((g) => g.items.forEach((it) => all.push(it.question)));
    if (!all.length) { showToast('暂无可练题目'); return; }
    startPractice({ title: '全部错题 · 重练', subtitle: all.length + ' 题', list: all, mode: 'wrong', backTo: '#/wrong' });
  },
  async 'wrong-remove'(t) {
    const id = t.dataset.id;
    const ok = await confirmModal({ title: '移出错题集', content: '移出后该题的错题记录将被清除。', confirmText: '移出', danger: true });
    if (!ok) return;
    const r = App.store.removeWrong(id);
    if (r.error) { showToast('操作失败'); return; }
    showToast('已移出');
    renderRoute();
  },
  async 'wrong-clear'() {
    const groups = buildWrongGroups();
    const total = groups.reduce((sum, g) => sum + g.count, 0);
    if (!total) return;
    const ok = await confirmModal({ title: '清空错题集', content: '将删除全部 ' + total + ' 道错题记录，且不可恢复。', confirmText: '清空', danger: true });
    if (!ok) return;
    App.store.clearWrong();
    Ui.wrongExpanded = '';
    renderRoute();
  },
});

Views.wrong = { render: renderWrong };
