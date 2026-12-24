/* ===== views-profile.js：我的（六维能力图谱、近 7 天、目标、备份、退出） ===== */

const RADAR_START = -90;
const RADAR_STEP = 60;
const RADAR_RINGS = 4;

function buildProfileData() {
  const Q = App.mod.Q;
  const store = App.store;
  const sum = store.getSummary();
  const stats = store.getStats().data;
  const goal = stats.dailyGoal || 20;
  const todayDone = store.getTodayDone();
  const wrongCount = store.getWrongList().data.length;
  const favCount = store.getFavoriteList().data.length;
  const todayScore = store.getScoreSummary().today;
  const radar = Q.calcAbility(sum.records);
  const scoreSum = store.getScoreSummary();
  const rank = App.mod.score.rankOf(scoreSum.total);

  // 只在该维度有足够样本时才参与「最稳 / 待补」的评选
  const MIN_SAMPLE = 3;
  const touched = radar.filter((r) => (r.done || 0) >= MIN_SAMPLE);
  let strongest = null;
  let weakest = null;
  touched.forEach((r) => {
    if (!strongest || r.value > strongest.value) strongest = r;
    if (!weakest || r.value < weakest.value) weakest = r;
  });

  return {
    sum: sum,
    total: Q.QUESTIONS.length,
    streakDays: stats.streakDays || 0,
    todayDone: todayDone,
    dailyGoal: goal,
    goalPercent: Math.min(100, Math.round((todayDone / goal) * 100)),
    wrongCount: wrongCount,
    favCount: favCount,
    todayScore: todayScore,
    radar: radar,
    scoreSum: scoreSum,
    rank: rank,
    strongest: touched.length >= 2 ? strongest : null,
    weakest: touched.length >= 2 && weakest && strongest && weakest.key !== strongest.key ? weakest : null,
    week: store.getWeekSeries(),
    scanCount: store.getScanList().data.length,
  };
}

function buildRadarLabels(radar) {
  return radar.map((axis, i) => {
    const rad = ((RADAR_START + i * RADAR_STEP) * Math.PI) / 180;
    return {
      key: axis.key,
      name: axis.name,
      text: axis.empty ? '—' : String(axis.value),
      empty: !!axis.empty,
      left: (50 + Math.cos(rad) * 43).toFixed(1),
      top: (50 + Math.sin(rad) * 43).toFixed(1),
    };
  });
}

/** 在 canvas 上画六维雷达图（与小程序 profile.js 同一套几何与配色） */
function drawRadar() {
  const wrap = document.getElementById('radar-wrap');
  const canvas = document.getElementById('radar-canvas');
  if (!wrap || !canvas || !App.mod) return;
  const w = wrap.clientWidth || 300;
  const h = w;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const radar = App.mod.Q.calcAbility(App.store.getSummary().records);
  if (!radar || !radar.length) return;
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) * 0.34;
  const n = radar.length;
  const pointAt = (index, ratio) => {
    const rad = ((RADAR_START + index * RADAR_STEP) * Math.PI) / 180;
    return { x: cx + Math.cos(rad) * R * ratio, y: cy + Math.sin(rad) * R * ratio };
  };

  ctx.clearRect(0, 0, w, h);
  for (let ring = 1; ring <= RADAR_RINGS; ring += 1) {
    const ratio = ring / RADAR_RINGS;
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
      const p = pointAt(i, ratio);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.strokeStyle = ring === RADAR_RINGS ? '#dbe1ee' : '#edf0f7';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  for (let i = 0; i < n; i += 1) {
    const p = pointAt(i, 1);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = '#eef1f7';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.beginPath();
  for (let i = 0; i < n; i += 1) {
    const ratio = Math.max(0.02, Math.min(1, (radar[i].value || 0) / 100));
    const p = pointAt(i, ratio);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(43, 74, 203, 0.16)';
  ctx.fill();
  ctx.strokeStyle = '#2b4acb';
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let i = 0; i < n; i += 1) {
    const ratio = Math.max(0.02, Math.min(1, (radar[i].value || 0) / 100));
    const p = pointAt(i, ratio);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#2b4acb';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function renderProfile() {
  const d = buildProfileData();
  const labels = buildRadarLabels(d.radar);
  const todayScoreText = formatScore(d.todayScore);

  const weekHtml = d.week.map((w) => {
    const barH = w.value > 0 ? Math.max(10, w.percent) : 3;
    return '<div class="chart-col">' +
      '<div class="chart-wrap"><div class="chart-bar' + (w.value > 0 ? ' on' : '') + '" style="height:' + barH + '%"></div></div>' +
      '<span class="chart-value">' + w.value + '</span>' +
      '<span class="chart-label">' + esc(w.label) + '</span>' +
    '</div>';
  }).join('');

  const menuBtn = (act, label, desc, extra) => (
    '<button class="menu-item" data-act="' + esc(act) + '"' + (extra || '') + '>' +
      '<span>' + esc(label) + '</span>' +
      '<span class="menu-right">' + esc(desc) + '<span class="menu-arrow">›</span></span>' +
    '</button>'
  );

  return '<div class="page">' +
    '<section class="hero">' +
      '<div class="user-row">' +
        '<div class="avatar" aria-hidden="true">∫</div>' +
        '<div class="user-info">' +
          '<div class="user-name">' + esc(App.user) + '</div>' +
          '<span class="user-desc">坚持第 ' + d.streakDays + ' 天 · 已刷 ' + d.sum.done + ' / ' + d.total + ' 题</span>' +
        '</div>' +
      '</div>' +
      '<div class="stat-row">' +
        '<div class="stat"><b>' + d.sum.done + '</b><span>已做</span></div><div class="stat-div"></div>' +
        '<div class="stat"><b>' + d.sum.rate + '%</b><span>正确率</span></div><div class="stat-div"></div>' +
        '<div class="stat"><b>' + d.wrongCount + '</b><span>错题</span></div><div class="stat-div"></div>' +
        '<div class="stat"><b>' + d.favCount + '</b><span>收藏</span></div>' +
      '</div>' +
    '</section>' +

    '<div class="profile-body">' +
      '<div class="card today-card">' +
        '<div class="today-head"><span class="today-title">今日目标</span><span class="today-num">' + d.todayDone + ' / ' + d.dailyGoal + ' 题</span></div>' +
        '<div class="today-bar"><i style="width:' + d.goalPercent + '%"></i></div>' +
        '<span class="today-tip">今日得分 ' + esc(todayScoreText) + ' 分 · 点下方「每日刷题目标」可调整</span>' +
      '</div>' +

      '<div class="card radar-card">' +
        '<div class="radar-head"><span class="radar-title">能力图谱</span><button class="radar-rule" data-act="profile-rules">算法</button></div>' +
        '<div class="radar-wrap" id="radar-wrap">' +
          '<canvas id="radar-canvas" aria-label="六维能力雷达图"></canvas>' +
          labels.map((l) => (
            '<div class="radar-label" style="left:' + l.left + '%;top:' + l.top + '%">' +
              '<span class="n">' + esc(l.name) + '</span>' +
              '<span class="v' + (l.empty ? ' empty' : '') + '">' + esc(l.text) + '</span>' +
            '</div>'
          )).join('') +
        '</div>' +
        '<div class="radar-foot">' +
          '<span class="radar-tip">' + (d.sum.done === 0 ? '先刷几道题，六个维度会跟着你的对错表现长出来' : '按刷题记录实时估算，点右上角「算法」看口径') + '</span>' +
          (d.strongest ? '<div class="radar-tags">' +
            '<span class="radar-tag best">最稳 · ' + esc(d.strongest.name) + ' ' + d.strongest.value + '</span>' +
            (d.weakest ? '<span class="radar-tag weak">待补 · ' + esc(d.weakest.name) + ' ' + d.weakest.value + '</span>' : '') +
          '</div>' : '') +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<span class="week-title">近 7 天练习</span>' +
        '<div class="chart">' + weekHtml + '</div>' +
      '</div>' +

      '<div class="menu">' +
        menuBtn('tab', '我的错题集', d.wrongCount + ' 道', ' data-href="#/wrong"') +
        menuBtn('profile-fav', '我的收藏', d.favCount + ' 道') +
        menuBtn('profile-scan', '我的扫描件', d.scanCount ? d.scanCount + ' 张' : '拍照扫题') +
        menuBtn('profile-goal', '每日刷题目标', d.dailyGoal + ' 题 / 天') +
      '</div>' +

      '<div class="menu">' +
        menuBtn('profile-export', '导出学习数据', 'JSON 备份') +
        menuBtn('profile-import', '导入学习数据', '从备份恢复') +
        menuBtn('profile-reset', '清空做题记录', '可二刷三刷') +
        menuBtn('profile-about', '关于', 'v1.0.0') +
        menuBtn('profile-logout', '退出登录', '换账号') +
      '</div>' +

      '<div class="profile-foot">数据保存在本机浏览器 · 换设备不同步（可在上方导出备份）</div>' +
    '</div>' +
  '</div>' + tabbar('profile');
}

Object.assign(Actions, {
  'profile-fav'() { go('#/favorite'); },
  'profile-scan'() { go('#/scan'); },
  async 'profile-goal'() {
    const current = String(App.store.getStats().data.dailyGoal || 20);
    const v = await optionSheet({
      title: '每日刷题目标',
      options: [10, 20, 30, 50].map((n) => ({ value: String(n), label: n + ' 题 / 天' })),
      current: current,
    });
    if (!v) return;
    const r = App.store.setDailyGoal(Number(v));
    if (r.error) { showToast('设置失败'); return; }
    showToast('已设为 ' + v + ' 题');
    renderRoute();
  },
  'profile-rules'() {
    const rules = App.mod.Q.RADAR_RULES || [];
    const body = rules.map((r, i) => '<div style="margin:5px 0">' + (i + 1) + '. ' + esc(r.name) + '：' + esc(r.desc) + '</div>').join('');
    infoModal({ title: '能力值怎么算', bodyHtml: body, buttonText: '知道了' });
  },
  async 'profile-reset'() {
    const ok = await confirmModal({
      title: '清空做题记录',
      content: '章节进度、正确率和打卡记录会归零，错题集与收藏保留。',
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    const r = App.store.clearRecords();
    if (r.error) { showToast('清空失败'); return; }
    showToast('已清空');
    renderRoute();
  },
  'profile-about'() {
    infoModal({
      title: '关于黎曼考研刷题',
      center: true,
      bodyHtml: '<div>考研数学刷题工具，覆盖高等数学、线性代数、概率统计三大科目，共 ' + App.mod.Q.QUESTIONS.length + ' 道题。</div><div style="margin-top:8px">每道题都标注与历年真题的相似度（按章节、考点和题干比对）；错题自动收，同题连答对 2 次自动移出；六维能力图谱跟着刷题记录实时更新。</div><div style="margin-top:8px;color:var(--ink3);font-size:12.5px">所有刷题数据保存在本机浏览器，不上传服务器。</div>',
      buttonText: '知道了',
    });
  },
  'profile-export'() {
    const data = App.store.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'riemann-progress-' + App.user + '-' + App.store.todayKey() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('已导出备份文件');
  },
  'profile-import'() {
    const input = document.getElementById('import-file');
    if (input) { input.value = ''; input.click(); }
  },
  async 'profile-logout'() {
    const ok = await confirmModal({ title: '退出登录', content: '退出后需要重新输入用户名和密码登录；本机进度会保留。', confirmText: '退出登录', danger: true });
    if (!ok) return;
    try {
      await api('/brush/api/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch (e) { /* 网络异常也照常回登录页 */ }
    location.href = '/brush/';
  },
});

Views.profile = {
  render: renderProfile,
  mount() {
    requestAnimationFrame(() => drawRadar());
  },
};
