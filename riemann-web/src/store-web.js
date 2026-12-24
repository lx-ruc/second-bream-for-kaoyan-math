/* ===== store-web.js：浏览器本地数据层（store.js 的 web 版） =====
 * 与小程序 utils/store.js 同语义：作答记录、错题本（连对 2 次自动移出）、收藏、计分、打卡。
 * 存储用 localStorage，并按登录用户名分命名空间（同一浏览器切账号互不串数据）。
 * 所有方法返回 { data, error }，不会 reject。
 */
function createWebStore(ns) {
  const K = {
    records: ns + 'records.v1',
    wrong: ns + 'wrong.v1',
    favorite: ns + 'favorite.v1',
    stats: ns + 'stats.v1',
    scans: ns + 'scans.v1',
  };
  const OK = (data) => ({ data: data, error: null });
  const FAIL = (error) => ({ data: null, error: error });

  function read(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === undefined || raw === '') return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function dateKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayKey() { return dateKey(new Date()); }

  /* ---------- 作答记录 ---------- */

  function getRecords() {
    const map = read(K.records, {});
    if (!map || typeof map !== 'object' || Array.isArray(map)) return OK({});
    return OK(map);
  }

  function getRecord(id) {
    const res = getRecords();
    if (res.error) return null;
    return res.data[id] || null;
  }

  /** 记录一次作答；同一道题连续答对 2 次，从错题本移出。 */
  function markAnswered(questionId, correct) {
    if (!questionId) return FAIL('INVALID_ID');
    const res = getRecords();
    if (res.error) return FAIL('CLIENT_EXCEPTION');
    const map = Object.assign({}, res.data);
    const prev = map[questionId] || { n: 0, sr: 0 };
    const streakRight = correct ? (prev.sr || 0) + 1 : 0;
    map[questionId] = {
      r: correct ? 1 : 0,
      t: Date.now(),
      n: (prev.n || 0) + 1,
      sr: streakRight,
    };
    if (!write(K.records, map)) return FAIL('CLIENT_EXCEPTION');

    if (streakRight >= 2) {
      const wrong = read(K.wrong, []);
      if (Array.isArray(wrong) && wrong.some((it) => it.id === questionId)) {
        write(K.wrong, wrong.filter((it) => it.id !== questionId));
      }
    }
    return OK(map[questionId]);
  }

  /* ---------- 错题本 ---------- */

  function getWrongList() {
    const list = read(K.wrong, []);
    if (!Array.isArray(list)) return OK([]);
    return OK(list);
  }

  function addWrong(questionId, meta) {
    if (!questionId) return FAIL('INVALID_ID');
    const list = getWrongList();
    const arr = (list.data || []).slice();
    const idx = arr.findIndex((it) => it.id === questionId);
    const now = Date.now();
    if (idx >= 0) {
      arr[idx] = Object.assign({}, arr[idx], {
        count: (arr[idx].count || 1) + 1,
        lastAt: now,
        chapter: (meta && meta.chapter) || arr[idx].chapter,
        subject: (meta && meta.subject) || arr[idx].subject,
      });
    } else {
      arr.unshift({
        id: questionId,
        subject: (meta && meta.subject) || '',
        chapter: (meta && meta.chapter) || '',
        count: 1,
        createdAt: now,
        lastAt: now,
      });
    }
    if (!write(K.wrong, arr)) return FAIL('CLIENT_EXCEPTION');
    return OK(arr);
  }

  function removeWrong(questionId) {
    if (!questionId) return FAIL('INVALID_ID');
    const list = getWrongList();
    const arr = list.data || [];
    const next = arr.filter((it) => it.id !== questionId);
    if (next.length === arr.length) return FAIL('NOT_FOUND_OR_FORBIDDEN');
    if (!write(K.wrong, next)) return FAIL('CLIENT_EXCEPTION');
    return OK(next);
  }

  function clearWrong() {
    if (!write(K.wrong, [])) return FAIL('CLIENT_EXCEPTION');
    return OK([]);
  }

  /* ---------- 收藏 ---------- */

  function getFavoriteList() {
    const list = read(K.favorite, []);
    if (!Array.isArray(list)) return OK([]);
    return OK(list);
  }

  function isFavorite(questionId) {
    return (getFavoriteList().data || []).some((it) => it.id === questionId);
  }

  function toggleFavorite(questionId, meta) {
    if (!questionId) return FAIL('INVALID_ID');
    const arr = (getFavoriteList().data || []).slice();
    const idx = arr.findIndex((it) => it.id === questionId);
    let added = false;
    if (idx >= 0) {
      arr.splice(idx, 1);
    } else {
      arr.unshift({
        id: questionId,
        subject: (meta && meta.subject) || '',
        chapter: (meta && meta.chapter) || '',
        createdAt: Date.now(),
      });
      added = true;
    }
    if (!write(K.favorite, arr)) return FAIL('CLIENT_EXCEPTION');
    return OK({ added: added, list: arr });
  }

  /* ---------- 统计与计分 ---------- */

  function defaultStats() {
    return { streakDays: 0, lastDay: '', dailyGoal: 20, dailyMap: {}, totalScore: 0, scoreMap: {} };
  }

  function getStats() {
    const s = read(K.stats, null);
    if (!s || typeof s !== 'object') return OK(defaultStats());
    const merged = Object.assign(defaultStats(), s);
    if (!merged.dailyMap || typeof merged.dailyMap !== 'object') merged.dailyMap = {};
    if (!merged.scoreMap || typeof merged.scoreMap !== 'object') merged.scoreMap = {};
    if (typeof merged.totalScore !== 'number') merged.totalScore = 0;
    return OK(merged);
  }

  function addScore(delta) {
    const d = Number(delta) || 0;
    const res = getStats();
    if (res.error) return FAIL('CLIENT_EXCEPTION');
    const stats = res.data;
    const today = todayKey();
    stats.totalScore = Math.max(0, (stats.totalScore || 0) + d);
    stats.scoreMap[today] = (stats.scoreMap[today] || 0) + d;
    if (!write(K.stats, stats)) return FAIL('CLIENT_EXCEPTION');
    return OK({ total: stats.totalScore, today: stats.scoreMap[today], delta: d });
  }

  function getScoreSummary() {
    const res = getStats();
    if (res.error) return { total: 0, today: 0 };
    const stats = res.data;
    return { total: stats.totalScore || 0, today: stats.scoreMap[todayKey()] || 0 };
  }

  /** 每日打卡计数（每次提交 +1；首次当天提交时更新连续坚持天数） */
  function touchToday() {
    const stats = getStats().data;
    const today = todayKey();
    stats.dailyMap[today] = (stats.dailyMap[today] || 0) + 1;
    if (stats.lastDay !== today) {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      stats.streakDays = stats.lastDay === dateKey(y) ? (stats.streakDays || 0) + 1 : 1;
      stats.lastDay = today;
    }
    write(K.stats, stats);
    return OK(stats);
  }

  function setDailyGoal(goal) {
    const g = Number(goal);
    if (!g || g <= 0 || g > 500) return FAIL('INVALID_PAYLOAD');
    const stats = getStats().data;
    stats.dailyGoal = g;
    if (!write(K.stats, stats)) return FAIL('CLIENT_EXCEPTION');
    return OK(stats);
  }

  function getTodayDone() {
    const res = getStats();
    return res.error ? 0 : (res.data.dailyMap[todayKey()] || 0);
  }

  function getSummary() {
    const map = getRecords().data || {};
    const ids = Object.keys(map);
    let right = 0;
    ids.forEach((id) => { if (map[id] && map[id].r) right += 1; });
    const done = ids.length;
    return { done: done, right: right, rate: done ? Math.round((right / done) * 100) : 0, records: map };
  }

  function getWeekSeries() {
    const map = getStats().data.dailyMap || {};
    const out = [];
    const names = ['日', '一', '二', '三', '四', '五', '六'];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = dateKey(d);
      out.push({ key: key, label: names[d.getDay()], value: map[key] || 0 });
    }
    let max = 1;
    out.forEach((o) => { if (o.value > max) max = o.value; });
    return out.map((o) => ({ key: o.key, label: o.label, value: o.value, percent: Math.round((o.value / max) * 100) }));
  }

  function clearRecords() {
    if (!write(K.records, {})) return FAIL('CLIENT_EXCEPTION');
    const keep = getStats().data;
    keep.streakDays = 0;
    keep.lastDay = '';
    keep.dailyMap = {};
    keep.totalScore = 0;
    keep.scoreMap = {};
    if (!write(K.stats, keep)) return FAIL('CLIENT_EXCEPTION');
    return OK(true);
  }

  /* ---------- 扫描件（图片以 dataURL 存在本机浏览器） ---------- */

  function getScanList() {
    const list = read(K.scans, []);
    if (!Array.isArray(list)) return OK([]);
    return OK(list);
  }

  function addScan(item) {
    if (!item || !item.dataUrl) return FAIL('INVALID_PAYLOAD');
    const arr = (getScanList().data || []).slice();
    const record = {
      id: 'scan_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      dataUrl: item.dataUrl,
      mode: item.mode || 'enhance',
      width: item.width || 0,
      height: item.height || 0,
      note: item.note || '',
      createdAt: Date.now(),
    };
    arr.unshift(record);
    if (!write(K.scans, arr)) return FAIL('STORAGE_FULL');
    return OK(record);
  }

  function removeScan(id) {
    if (!id) return FAIL('INVALID_ID');
    const arr = getScanList().data || [];
    const next = arr.filter((it) => it.id !== id);
    if (next.length === arr.length) return FAIL('NOT_FOUND_OR_FORBIDDEN');
    if (!write(K.scans, next)) return FAIL('CLIENT_EXCEPTION');
    return OK(next);
  }

  /* ---------- 备份导出 / 导入 ---------- */

  function exportAll() {
    return {
      app: 'riemann-brush-web',
      version: 1,
      exportedAt: new Date().toISOString(),
      user: decodeURIComponent(ns),
      records: getRecords().data,
      wrong: getWrongList().data,
      favorite: getFavoriteList().data,
      stats: getStats().data,
    };
  }

  /** 校验并导入备份：只保留合法字段，非法条目直接丢弃，整体结构不对则拒绝。 */
  function importAll(raw, validIds) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return FAIL('INVALID_BACKUP');
    if (raw.app !== 'riemann-brush-web') return FAIL('INVALID_BACKUP');
    const has = (id) => validIds.has(id);
    const records = {};
    const srcRecords = raw.records && typeof raw.records === 'object' && !Array.isArray(raw.records) ? raw.records : {};
    Object.keys(srcRecords).forEach((id) => {
      const r = srcRecords[id];
      if (!has(id) || !r || typeof r !== 'object') return;
      records[id] = {
        r: r.r ? 1 : 0,
        t: Number.isFinite(Number(r.t)) ? Number(r.t) : Date.now(),
        n: Number.isFinite(Number(r.n)) ? Math.max(1, Math.floor(Number(r.n))) : 1,
        sr: Number.isFinite(Number(r.sr)) ? Math.max(0, Math.floor(Number(r.sr))) : 0,
      };
    });
    const wrong = [];
    (Array.isArray(raw.wrong) ? raw.wrong : []).forEach((it) => {
      if (!it || !has(it.id) || wrong.some((w) => w.id === it.id)) return;
      wrong.push({
        id: it.id,
        subject: typeof it.subject === 'string' ? it.subject : '',
        chapter: typeof it.chapter === 'string' ? it.chapter : '',
        count: Number.isFinite(Number(it.count)) ? Math.max(1, Math.floor(Number(it.count))) : 1,
        createdAt: Number.isFinite(Number(it.createdAt)) ? Number(it.createdAt) : Date.now(),
        lastAt: Number.isFinite(Number(it.lastAt)) ? Number(it.lastAt) : Date.now(),
      });
    });
    const favorite = [];
    (Array.isArray(raw.favorite) ? raw.favorite : []).forEach((it) => {
      if (!it || !has(it.id) || favorite.some((f) => f.id === it.id)) return;
      favorite.push({
        id: it.id,
        subject: typeof it.subject === 'string' ? it.subject : '',
        chapter: typeof it.chapter === 'string' ? it.chapter : '',
        createdAt: Number.isFinite(Number(it.createdAt)) ? Number(it.createdAt) : Date.now(),
      });
    });
    const s = raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats) ? raw.stats : {};
    const cleanMap = (m) => {
      const out = {};
      if (m && typeof m === 'object' && !Array.isArray(m)) {
        Object.keys(m).forEach((k) => {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(m[k]))) out[k] = Number(m[k]);
        });
      }
      return out;
    };
    const goal = Number(s.dailyGoal);
    const stats = {
      streakDays: Number.isFinite(Number(s.streakDays)) ? Math.max(0, Math.floor(Number(s.streakDays))) : 0,
      lastDay: typeof s.lastDay === 'string' ? s.lastDay : '',
      dailyGoal: goal >= 1 && goal <= 500 ? Math.floor(goal) : 20,
      dailyMap: cleanMap(s.dailyMap),
      totalScore: Math.max(0, Number(s.totalScore) || 0),
      scoreMap: cleanMap(s.scoreMap),
    };
    const n = Object.keys(records).length + wrong.length + favorite.length;
    if (n === 0 && raw.records === undefined && raw.stats === undefined) return FAIL('INVALID_BACKUP');
    write(K.records, records);
    write(K.wrong, wrong);
    write(K.favorite, favorite);
    write(K.stats, stats);
    return OK({ records: Object.keys(records).length, wrong: wrong.length, favorite: favorite.length });
  }

  return {
    getRecords: getRecords,
    getRecord: getRecord,
    markAnswered: markAnswered,
    getWrongList: getWrongList,
    addWrong: addWrong,
    removeWrong: removeWrong,
    clearWrong: clearWrong,
    getFavoriteList: getFavoriteList,
    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    getStats: getStats,
    touchToday: touchToday,
    setDailyGoal: setDailyGoal,
    getTodayDone: getTodayDone,
    getSummary: getSummary,
    addScore: addScore,
    getScoreSummary: getScoreSummary,
    getWeekSeries: getWeekSeries,
    clearRecords: clearRecords,
    getScanList: getScanList,
    addScan: addScan,
    removeScan: removeScan,
    exportAll: exportAll,
    importAll: importAll,
    todayKey: todayKey,
  };
}
