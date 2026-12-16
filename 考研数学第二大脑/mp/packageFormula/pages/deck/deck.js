/**
 * 公式随身看 · 翻卡（分包页面）。
 *
 * 主体是翻卡：正面只有标题，点一下 3D 翻面看到公式与注解。
 *   背记 —— 到期优先的队列，翻面后三档自评，写 ekb.formulas.v1
 *   快翻 —— 考前两小时用，不分队列、不评分、不写进度
 *   清单 —— 按章折叠 + 搜索，用于「我知道要查哪条」
 *
 * 卷别用独立键 ekb.paper（utils/formulaPaper.js），不碰 ekb.vol / ekb.syl.vol。
 * 数据与图片都在本分包内：微信不允许跨分包引用静态资源。
 */
const DATA = require('../../data/formulas.js');
const PROG = require('../../../utils/formulaProgress.js');
const PAPER = require('../../../utils/formulaPaper.js');

const PART_ORDER = ['高等数学', '线性代数', '概率论与数理统计'];
const MODES = [
  { k: 'review', n: '背记' },
  { k: 'quick', n: '快翻' },
  { k: 'list', n: '清单' },
];
const IMG_BASE = '/packageFormula/images/';

const storage = {
  get: (k) => {
    try { return wx.getStorageSync(k); } catch (e) { return ''; }
  },
  set: (k, v) => {
    try { wx.setStorageSync(k, v); } catch (e) {
      wx.showToast({ title: '保存失败', icon: 'none' });
    }
  },
};

function chapterKey(part, chapter) {
  return `${part}::${chapter}`;
}

function decorate(entry) {
  return {
    id: entry.id,
    title: entry.title,
    note: entry.note,
    latex: entry.latex,
    papers: entry.papers,
    kps: entry.kps,
    kp: entry.kps && entry.kps.length ? entry.kps[0] : '',
    img: IMG_BASE + entry.id + '.png',
    paperLabel: '',
  };
}

/** 有卷别标记的条目（仅在「看其它卷」时用） */
function decorateLabelled(entry, current) {
  const item = decorate(entry);
  item.paperLabel = entry.papers.includes(current)
    ? ''
    : entry.papers.map((n) => n.replace('数学', '数')).join('/');
  return item;
}

function matches(item, kw) {
  if (!kw) return true;
  return item.title.includes(kw) || item.note.includes(kw) || item.latex.includes(kw);
}

/**
 * 章节顺序。不能按 chapters 数组顺序：跨卷章号会撞车，
 * 数学三概率的「三、多维随机变量的分布」在数据里排在数组末尾。
 */
function orderedChapters(data, paperName, showOther) {
  const all = new Map();
  for (const ch of data.chapters) all.set(chapterKey(ch.part, ch.chapter), ch);

  const keys = [];
  const seen = new Set();
  const push = (k) => {
    if (all.has(k) && !seen.has(k)) { seen.add(k); keys.push(k); }
  };

  if (!showOther && paperName && data.paperChapters[paperName]) {
    for (const c of data.paperChapters[paperName]) push(chapterKey(c.part, c.chapter));
  } else {
    for (const paper of ['数学一', '数学三', '数学二']) {
      for (const c of (data.paperChapters[paper] || [])) push(chapterKey(c.part, c.chapter));
    }
    for (const ch of data.chapters) push(chapterKey(ch.part, ch.chapter));
  }

  return keys.map((k) => all.get(k));
}

Page({
  data: {
    papers: PAPER.PAPERS,
    modes: MODES,
    paper: '',
    paperName: '',
    picking: false,
    mode: 'review',
    showOther: false,
    kw: '',
    groups: [],
    openKeys: {},
    total: 0,

    // 翻卡（背记与快翻共用）
    current: null,
    flipped: false,
    qIndex: 0,
    queue: [],
    emptyText: '',
    stats: null,
    quickOrder: [],
    quickIndex: 0,
    shuffle: false,
  },

  onLoad() {
    const { paper } = PAPER.read(storage);
    if (!paper) {
      this.setData({ picking: true, paper: '', paperName: '' });
      return;
    }
    this.setData({ paper });
  },

  onShow() {
    if (!this.data.paper) return;
    this.refresh();
  },

  /* ---------------- 卷别 ---------------- */

  pickPaper(e) {
    const paper = e.currentTarget.dataset.k;
    PAPER.write(storage, paper);
    this.setData({ paper, picking: false, mode: 'review', showOther: false, flipped: false });
    this.refresh();
  },

  changePaper() {
    this.setData({ picking: true });
  },

  /* ---------------- 模式 / 过滤 ---------------- */

  setMode(e) {
    const mode = e.currentTarget.dataset.m;
    if (mode === this.data.mode) return;
    this.setData({ mode, flipped: false });
    if (mode === 'review') this.buildQueue();
    if (mode === 'quick') this.buildQuick();
  },

  toggleOther() {
    this.setData({ showOther: !this.data.showOther, flipped: false });
    this.refresh();
  },

  toggleChapter(e) {
    const key = e.currentTarget.dataset.k;
    const openKeys = Object.assign({}, this.data.openKeys);
    openKeys[key] = !openKeys[key];
    this.setData({ openKeys });
    this.refresh();
  },

  onKw(e) {
    this.setData({ kw: String(e.detail.value || '').trim() });
    this.refresh();
  },

  clearKw() {
    this.setData({ kw: '' });
    this.refresh();
  },

  /* ---------------- 数据 ---------------- */

  records() {
    return PROG.sanitize(storage.get(PROG.KEY));
  },

  saveRecords(records) {
    storage.set(PROG.KEY, records);
  },

  visibleEntries() {
    const paperName = PAPER.nameOf(this.data.paper);
    const chapters = orderedChapters(DATA, paperName, this.data.showOther);
    const out = [];
    for (const ch of chapters) {
      for (const e of ch.entries) {
        if (!this.data.showOther && !e.papers.includes(paperName)) continue;
        out.push(e);
      }
    }
    return out;
  },

  refresh() {
    const paperName = PAPER.nameOf(this.data.paper);
    const kw = this.data.kw;
    const showOther = this.data.showOther;
    const chapters = orderedChapters(DATA, paperName, showOther);

    const groups = [];
    let total = 0;

    for (const part of PART_ORDER) {
      const chaps = [];
      for (const ch of chapters) {
        if (ch.part !== part) continue;
        const entries = [];
        for (const e of ch.entries) {
          const inPaper = e.papers.includes(paperName);
          if (!showOther && !inPaper) continue;
          const item = showOther ? decorateLabelled(e, paperName) : decorate(e);
          if (!matches(item, kw)) continue;
          entries.push(item);
        }
        if (!entries.length && kw) continue;
        chaps.push({
          key: chapterKey(ch.part, ch.chapter),
          chapter: ch.chapter,
          count: entries.length,
          open: Boolean(kw) || Boolean(this.data.openKeys[chapterKey(ch.part, ch.chapter)]),
          entries,
        });
        total += entries.length;
      }
      if (chaps.length) groups.push({ part, chapters: chaps });
    }

    this.setData({ groups, total, paperName });
    if (this.data.mode === 'review') this.buildQueue();
    if (this.data.mode === 'quick') this.buildQuick();
  },

  /* ---------------- 翻卡 ---------------- */

  toggleFlip() {
    if (!this.data.current) return;
    this.setData({ flipped: !this.data.flipped });
  },

  buildQueue() {
    const today = PROG.dateStr();
    const entries = this.visibleEntries();
    const records = this.records();
    const q = PROG.buildQueue(entries, records, today);
    const stats = PROG.summarize(entries, records, today);

    let emptyText = '';
    if (!q.list.length) {
      emptyText = q.nextDue
        ? `今天没有到期的公式。下一批在 ${q.nextDue}`
        : '这一卷已经全部背过一轮了';
    }

    this.setData({
      queue: q.list.map(decorate),
      qIndex: 0,
      current: q.list.length ? decorate(q.list[0]) : null,
      flipped: false,
      emptyText,
      stats,
    });
  },

  grade(e) {
    const choice = e.currentTarget.dataset.k;
    const cur = this.data.current;
    if (!cur) return;

    const today = PROG.dateStr();
    this.saveRecords(PROG.applyGrade(this.records(), cur.id, choice, today));

    const next = this.data.qIndex + 1;
    const queue = this.data.queue;
    this.setData({
      qIndex: next,
      current: next < queue.length ? queue[next] : null,
      flipped: false,
      emptyText: next >= queue.length ? '这一轮背完了，明天见' : this.data.emptyText,
    });
  },

  /* ---------------- 快翻 ---------------- */

  buildQuick() {
    const list = this.visibleEntries().map(decorate);
    const order = this.data.shuffle ? shuffle(list, Date.now()) : list;
    const idx = Math.min(this.data.quickIndex, Math.max(order.length - 1, 0));
    this.setData({
      quickOrder: order,
      quickIndex: idx,
      current: order.length ? order[idx] : null,
      flipped: false,
    });
  },

  quickPrev() {
    if (this.data.quickIndex <= 0) return;
    const i = this.data.quickIndex - 1;
    this.setData({ quickIndex: i, current: this.data.quickOrder[i], flipped: false });
  },

  quickNext() {
    const last = this.data.quickOrder.length - 1;
    if (this.data.quickIndex >= last) return;
    const i = this.data.quickIndex + 1;
    this.setData({ quickIndex: i, current: this.data.quickOrder[i], flipped: false });
  },

  toggleShuffle() {
    this.setData({ shuffle: !this.data.shuffle, quickIndex: 0 });
    this.buildQuick();
  },

  /** 左右滑动翻页：阈值 60px，纵向滑动不触发 */
  onTouchStart(e) {
    const t = e.touches && e.touches[0];
    this._touchX = t ? t.clientX : 0;
    this._touchY = t ? t.clientY : 0;
  },

  onTouchEnd(e) {
    const t = e.changedTouches && e.changedTouches[0];
    if (!t || typeof this._touchX !== 'number') return;
    const dx = t.clientX - this._touchX;
    const dy = t.clientY - this._touchY;
    this._touchX = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) <= Math.abs(dy)) return;
    if (this.data.mode !== 'quick') return;
    if (dx < 0) this.quickNext();
    else this.quickPrev();
  },
});

/** 洗牌（Fisher-Yates），种子只为可复现的测试留口子 */
function shuffle(list, seed) {
  const a = list.slice();
  let s = seed % 2147483647;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
