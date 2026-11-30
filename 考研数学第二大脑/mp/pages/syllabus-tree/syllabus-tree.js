/**
 * 大纲四层考点树页：科目 → 章 → 原子考点 → 标准思路 / 对应真题。
 *
 * 主轴是官方大纲（data/syllabus.js 2027 版原文转录），「考试内容」条目按「；」拆成
 * 原子考点；真题挂在哪个原子考点下由 data/syllabus-kp-map.js 人工映射表决定。
 * 全部结构来自 utils/syllabus-tree.js 纯函数，本页只管折叠 / 搜索 / 跳转。
 *
 * 硬约束（与数据层一致）：
 *  - 没映射就显示「暂无」，不猜、不补；
 *  - 「标准思路」层来自真题树（fam），不是官方知识点，标题不写「知识点」；
 *  - 不做任何热度 / 重要性判断，两棵树不互校。
 *
 * 卷别用独立 key `ekb.syltree.vol`，不碰 `ekb.syl.vol`（大纲页）与 `ekb.vol`（考点页）。
 */
const ST = require('../../utils/syllabus-tree.js');

const VOLS = [
  { k: '1', n: '数一' },
  { k: '2', n: '数二' },
  { k: '3', n: '数三' },
];

// 页脚常驻口径：六条，原样常驻。
const NOTES = [
  '① 大纲为 2027 版原文转录。',
  '② 考点为大纲「考试内容」条目按「；」拆分。',
  '③「标准思路」层来自真题树，非官方知识点。',
  '④ 映射为人工建表，暂无即真题库无对应题。',
  '⑤ 同一道题可在多个考点下出现，汇总题数按去重计。',
  '⑥ 两棵树不互校，本页不做热度判断。',
];

const STORAGE_VOL = 'ekb.syltree.vol';

Page({
  data: {
    vols: VOLS,
    vol: '1',
    exam: '数一',
    kw: '',
    subjects: [],
    summary: null,
    hitCount: 0,
    searching: false,
    hitIds: null,
    openChapter: {},
    openAtom: {},
    notes: NOTES,
  },

  onLoad(query) {
    // 供考点页反向跳转：?vol=1&atom=H2-9 → 切卷并展开到该原子考点
    this.pendingAtom = (query && query.atom) ? String(query.atom) : '';
    const qv = query && query.vol;
    this.pendingVol = (qv && ST.VOL_EXAM[qv]) ? String(qv) : '';
  },

  onShow() {
    const saved = wx.getStorageSync(STORAGE_VOL) || '1';
    // URL 参数优先于本地保存：反向跳转必须落到目标卷
    const vol = this.pendingVol || (ST.VOL_EXAM[saved] ? saved : '1');
    const tree = ST.buildTree(vol);
    if (!tree) return;
    const openChapter = {};
    const openAtom = {};
    // 反向跳转：只展开目标考点所在的章与该考点本身，其余章保持折叠，不进搜索态
    if (this.pendingAtom) {
      const code = this.chapterCodeOf(tree, this.pendingAtom);
      if (code) {
        openChapter[code] = 1;
        openAtom[this.pendingAtom] = 1;
      }
      this.pendingAtom = '';
    }
    this.pendingVol = '';
    // 单次 setData：树按整棵提交（首次加载 / 切卷时不可避免，之后全部走路径更新）
    this.setData({
      vol: vol,
      exam: tree.exam,
      kw: '',
      subjects: tree.subjects,
      summary: tree.summary,
      hitCount: tree.summary.atomCount,
      searching: false,
      hitIds: null,
      openChapter: openChapter,
      openAtom: openAtom,
    });
  },

  /** 原子考点 id → 所在章 code（找不到返回 ''） */
  chapterCodeOf(tree, atomId) {
    let code = '';
    (tree.subjects || []).forEach(function (s) {
      (s.chapters || []).forEach(function (c) {
        if (c.atoms.some(function (a) { return a.id === atomId; })) code = c.code;
      });
    });
    return code;
  },

  onVol(e) {
    const v = e.currentTarget.dataset.v;
    if (v === this.data.vol) return;
    wx.setStorageSync(STORAGE_VOL, v); // 只写自己的 key
    const tree = ST.buildTree(v);
    if (!tree) return;
    this.setData({
      vol: v,
      exam: tree.exam,
      kw: '',
      subjects: tree.subjects,
      summary: tree.summary,
      hitCount: tree.summary.atomCount,
      searching: false,
      hitIds: null,
      openChapter: {},
      openAtom: {},
    });
  },

  /**
   * 搜索：visibleAtomIds 只决定「显示哪些」，不改变树内顺序；命中的考点自动展开，
   * 让用户直接看到思路与题目。每敲一键一次 setData，不整包重传。
   */
  onKwInput(e) {
    const kw = e.detail.value;
    const tree = { subjects: this.data.subjects };
    const ids = ST.visibleAtomIds(tree, kw);
    const searching = !!String(kw || '').trim();
    const openAtom = {};
    if (searching) ids.forEach(function (id) { openAtom[id] = 1; });
    const hitIds = {};
    ids.forEach(function (id) { hitIds[id] = 1; });
    // 给 wxml 一个「是否显示」的查表对象，wxml 里 O(1) 判断，不在模板做数组查找
    this.setData({
      kw: kw,
      searching: searching,
      hitCount: ids.length,
      hitIds: hitIds,
      openChapter: searching ? this.openAllChapters() : {},
      openAtom: openAtom,
    });
  },

  onClearKw() {
    this.setData({
      kw: '', searching: false, hitIds: null,
      hitCount: this.data.summary.atomCount,
      openChapter: {}, openAtom: {},
    });
  },

  openAllChapters() {
    const out = {};
    (this.data.subjects || []).forEach(function (s) {
      (s.chapters || []).forEach(function (c) { out[c.code] = 1; });
    });
    return out;
  },

  toggleChapter(e) {
    const code = e.currentTarget.dataset.code;
    // 搜索态下章全部强制展开，不可收起（否则命中考点会被藏起来）
    if (this.data.searching) return;
    this.setData({ ['openChapter.' + code]: this.data.openChapter[code] ? 0 : 1 });
  },

  toggleAtom(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ ['openAtom.' + id]: this.data.openAtom[id] ? 0 : 1 });
  },

  /** 点真题 → 分包真题页。has=false 只有坐标没有题干，不进，如实提示 */
  goExam(e) {
    const d = e.currentTarget.dataset;
    if (!d.has) {
      wx.showToast({ title: '该题暂无题干', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: '/packageExam/pages/exam/exam?vol=' + this.data.vol +
        '&y=' + d.y + '&o=' + d.o +
        '&kpName=' + encodeURIComponent(d.kp || ''),
    });
  },
});
