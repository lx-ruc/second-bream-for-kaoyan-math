/* ===== app.js：启动、路由、备份导入 ===== */

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const qIdx = raw.indexOf('?');
  const name = (qIdx >= 0 ? raw.slice(0, qIdx) : raw) || 'home';
  const params = {};
  if (qIdx >= 0) {
    new URLSearchParams(raw.slice(qIdx + 1)).forEach((v, k) => { params[k] = v; });
  }
  return {
    name: Object.prototype.hasOwnProperty.call(Views, name) ? name : 'home',
    params: params,
  };
}

function renderRoute() {
  const r = App.route;
  if (r.name === 'practice' && !Ui.practice) {
    location.hash = '#/home';
    return;
  }
  const view = Views[r.name] || Views.home;
  const root = document.getElementById('app');
  root.innerHTML = view.render(r.params);
  if (view.mount) view.mount(r.params);
}

function onRouteChange() {
  App.route = parseHash();
  renderRoute();
  window.scrollTo(0, 0);
}

async function onImportFile(ev) {
  const input = ev.target;
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    showToast('备份文件过大');
    return;
  }
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    showToast('备份文件不是有效的 JSON');
    return;
  }
  if (!data || data.app !== 'riemann-brush-web') {
    showToast('这不是黎曼刷题的备份文件');
    return;
  }
  const ok = await confirmModal({
    title: '导入学习数据',
    content: '导入会用备份内容覆盖当前浏览器里的做题记录、错题、收藏与得分，确定继续吗？',
    confirmText: '覆盖导入',
    danger: true,
  });
  if (!ok) return;
  const validIds = new Set(App.mod.Q.QUESTIONS.map((q) => q.id));
  const res = App.store.importAll(data, validIds);
  if (res.error) {
    showToast('备份文件内容无效');
    return;
  }
  showToast('已导入：' + res.data.records + ' 题记录、' + res.data.wrong + ' 道错题');
  renderRoute();
}

function showBootError(msg) {
  const root = document.getElementById('app');
  root.innerHTML = '<div class="boot-err">' + esc(msg) + '</div>';
}

async function boot() {
  try {
    const me = await api('/brush/api/me');
    if (!me || !me.username) throw new Error('未登录');
    App.user = me.username;
  } catch (e) {
    if (e && e.status === 401) {
      location.href = '/brush/';
      return;
    }
    showBootError('网络异常，请刷新页面重试。');
    return;
  }

  try {
    App.store = createWebStore('rw:' + encodeURIComponent(App.user) + ':');
  } catch (e) {
    showBootError('当前浏览器无法保存本地数据（可能处于无痕模式），请关闭无痕模式后重试。');
    return;
  }

  try {
    App.mod = {
      Q: __require('utils/questions'),
      bank: __require('utils/exam-bank'),
      sim: __require('utils/similarity'),
      score: __require('utils/score'),
      img: __require('utils/image-proc'),
    };
  } catch (e) {
    showBootError('题库加载失败，请刷新页面重试。');
    return;
  }

  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('resize', () => {
    if (App.route.name === 'profile') drawRadar();
  });
  const scanInput = document.getElementById('scan-file');
  if (scanInput) scanInput.addEventListener('change', onScanFile);
  const importInput = document.getElementById('import-file');
  if (importInput) importInput.addEventListener('change', onImportFile);

  if (!location.hash) history.replaceState(null, '', '#/home');
  onRouteChange();
}

boot();
