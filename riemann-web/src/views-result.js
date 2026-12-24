/* ===== views-result.js：答题报告 ===== */

function renderResult(params) {
  const total = Math.max(0, Number(params.total) || 0);
  const correct = Math.max(0, Number(params.correct) || 0);
  const wrong = params.wrong !== undefined ? Math.max(0, Number(params.wrong) || 0) : Math.max(0, total - correct);
  const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
  const title = params.title || '章节练习';
  const sessionScore = Number(params.score) || 0;

  let level = '待加强';
  let comment = '这些题对应的考点值得再回看一遍解析。';
  if (accuracy >= 90) {
    level = '非常稳';
    comment = '这个正确率放到考场上很稳，保持手感就行。';
  } else if (accuracy >= 75) {
    level = '较扎实';
    comment = '基础没问题，把错题吃透再冲一波。';
  } else if (accuracy >= 60) {
    level = '刚及格';
    comment = '错题对应的知识点要逐个补，别急着开新章节。';
  }

  const store = App.store;
  const todayDone = store.getTodayDone();
  const stats = store.getStats().data;
  const goal = stats.dailyGoal || 20;
  const goalPercent = Math.min(100, Math.round((todayDone / goal) * 100));
  const remain = todayDone >= goal ? 0 : goal - todayDone;
  const wrongCount = store.getWrongList().data.length;
  const scoreSum = store.getScoreSummary();
  const rank = App.mod.score.rankOf(scoreSum.total);
  const sessionScoreText = formatScore(sessionScore);
  const avgScore = total ? Math.round((sessionScore / total) * 10) / 10 : 0;

  return '<div class="page full">' +
    '<header class="topbar">' +
      '<button class="back" data-act="result-home" aria-label="返回题库">‹</button>' +
      '<div class="t-title">答题报告</div>' +
      '<span class="t-pad"></span>' +
    '</header>' +
    '<section class="result-head" style="padding-top:2px">' +
      '<span class="result-sub">' + esc(title) + '</span>' +
      '<div class="score-row"><div class="big"><b>' + accuracy + '</b><i>%</i></div><span>正确率</span></div>' +
      '<div class="stat-row">' +
        '<div class="stat"><b>' + total + '</b><span>试题</span></div><div class="stat-div"></div>' +
        '<div class="stat"><b class="green">' + correct + '</b><span>答对</span></div><div class="stat-div"></div>' +
        '<div class="stat"><b class="red">' + wrong + '</b><span>答错</span></div><div class="stat-div"></div>' +
        '<div class="stat"><b class="' + (sessionScore < 0 ? 'red' : 'blue') + '">' + esc(sessionScoreText) + '</b><span>本轮得分</span></div>' +
      '</div>' +
    '</section>' +
    '<div class="result-body">' +
      '<div class="card">' +
        '<div class="level-head"><span class="level-tag">' + esc(level) + '</span><span class="level-rate">' + accuracy + '% · 本次</span></div>' +
        '<div class="level-comment">' + esc(comment) + '</div>' +
        '<div class="rate-bar"><i style="width:' + accuracy + '%"></i></div>' +
        '<div class="rate-scale"><span>0%</span><span>50%</span><span>100%</span></div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="score-head"><span class="score-title">累计得分</span><span class="rank-chip">' + esc(rank.name) + '</span></div>' +
        '<div class="score-main"><b>' + scoreSum.total + '</b><i>分</i><span>本轮平均每题 ' + avgScore + ' 分</span></div>' +
        '<div class="rank-bar"><i style="width:' + rank.progress + '%"></i></div>' +
        '<span class="rank-tip">' + (rank.next ? '还差 ' + rank.remain + ' 分升到「' + esc(rank.next) + '」' : '已达最高段位') + '</span>' +
      '</div>' +
      '<div class="card">' +
        '<div class="today-head"><b>今日已练</b><span class="today-num">' + todayDone + ' / ' + goal + ' 题</span></div>' +
        '<div class="today-bar"><i style="width:' + goalPercent + '%"></i></div>' +
        '<span class="today-tip">' + (remain > 0 ? '再刷 ' + remain + ' 题就完成今日目标' : '今日目标已达成，可以收工了') + '</span>' +
      '</div>' +
    '</div>' +
    '<div class="result-actions">' +
      '<button class="btn" data-act="result-home">再练一组</button>' +
      '<div class="row">' +
        '<button class="btn ghost" data-act="result-wrong">错题集（' + wrongCount + '）</button>' +
        '<button class="btn ghost" data-act="result-home">返回题库</button>' +
      '</div>' +
    '</div>' +
  '</div>';
}

Object.assign(Actions, {
  'result-home'() { go('#/home'); },
  'result-wrong'() { go('#/wrong'); },
});

Views.result = { render: renderResult };
