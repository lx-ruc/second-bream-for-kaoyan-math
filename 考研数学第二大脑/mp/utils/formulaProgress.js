/**
 * 公式背记进度 · 纯逻辑层（不碰 wx，存储由调用方注入）。
 *
 * 边界：
 *  1. 三档自评，不引入星级或二值对错。
 *  2. 进度以公式 id 为键，与当前卷别无关 —— 切卷不会丢任何一张卡。
 *  3. 间隔沿用 cards.js 的 level 语义（0 = 新卡，1..5 索引间隔表），
 *     但表更短：公式卡的价值在考前反复过，60 天档对这批受众没有意义。
 *  4. 所有函数返回新对象，不改传入的 records。
 */

const KEY = 'ekb.formulas.v1';
const INTERVALS = [1, 3, 7, 15, 30];
const MAX_LEVEL = INTERVALS.length;

const CHOICES = [
  { k: 'forgot', n: '忘了', hint: '完全想不起来' },
  { k: 'vague', n: '模糊', hint: '想得起一半，写出来有错' },
  { k: 'known', n: '记得', hint: '一次写对' },
];

const CHOICE_KEYS = CHOICES.map((c) => c.k);

function pad(n) {
  return n < 10 ? `0${n}` : String(n);
}

/** 本地日期字符串 YYYY-MM-DD。传入 Date 便于测试。 */
function dateStr(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' 加 n 天。 */
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return dateStr(t);
}

function levelOf(record) {
  const v = record && Number(record.level);
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.min(Math.floor(v), MAX_LEVEL);
}

function intervalOf(level) {
  const i = Math.min(Math.max(level, 1), MAX_LEVEL);
  return INTERVALS[i - 1];
}

/**
 * 自评推进。返回新的单条记录。
 * @param {{level?:number,due?:string,last?:string,lastChoice?:string}|undefined} record
 * @param {'forgot'|'vague'|'known'} choice
 * @param {string} today YYYY-MM-DD
 */
function grade(record, choice, today) {
  if (!CHOICE_KEYS.includes(choice)) {
    throw new Error(`未知自评档位: ${choice}`);
  }
  const prev = levelOf(record);
  let next;
  if (choice === 'known') next = Math.min(prev + 1, MAX_LEVEL);
  else if (choice === 'vague') next = Math.max(prev, 1);
  else next = 1;

  return {
    level: next,
    due: addDays(today, intervalOf(next)),
    last: today,
    lastChoice: choice,
  };
}

/** 把一次自评结果并入 records，返回新 records。 */
function applyGrade(records, id, choice, today) {
  return Object.assign({}, records, { [id]: grade(records[id], choice, today) });
}

function isValidRecord(record) {
  return Boolean(record) && typeof record === 'object' &&
    Number.isFinite(Number(record.level)) && typeof record.due === 'string';
}

/**
 * 把存储内容收敛成 records。结构损坏时按「全是新卡」处理，不抛错。
 * @param {unknown} raw
 * @returns {Object<string, {level:number,due:string,last:string,lastChoice:string}>}
 */
function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const id of Object.keys(raw)) {
    if (isValidRecord(raw[id])) out[id] = raw[id];
  }
  return out;
}

/**
 * 生成背记队列：今日到期在前，其后是没评价过的新卡。
 * @param {Array<{id:string}>} entries 已按当前卷过滤、按章节顺序排好的条目
 * @param {Object<string, Object>} records
 * @param {string} today
 */
function buildQueue(entries, records, today) {
  const due = [];
  const fresh = [];
  const later = [];

  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    const rec = records[e.id];
    if (!rec) {
      fresh.push(e);
    } else if (rec.due <= today) {
      due.push({ entry: e, due: rec.due, order: i });
    } else {
      later.push(e);
    }
  }

  due.sort((a, b) => (a.due === b.due ? a.order - b.order : a.due < b.due ? -1 : 1));

  return {
    list: due.map((d) => d.entry).concat(fresh),
    dueCount: due.length,
    freshCount: fresh.length,
    laterCount: later.length,
    nextDue: later.length ? minDue(later, records) : '',
  };
}

function minDue(entries, records) {
  let min = '';
  for (const e of entries) {
    const due = records[e.id] && records[e.id].due;
    if (due && (!min || due < min)) min = due;
  }
  return min;
}

/** 概览统计：总卡数、各档数量、今日应背数。 */
function summarize(entries, records, today) {
  let graded = 0;
  let dueToday = 0;
  let fresh = 0;
  const byLevel = new Array(MAX_LEVEL + 1).fill(0);

  for (const e of entries) {
    const rec = records[e.id];
    if (!rec) { fresh += 1; continue; }
    graded += 1;
    byLevel[levelOf(rec)] += 1;
    if (rec.due <= today) dueToday += 1;
  }

  return { total: entries.length, graded: graded, dueToday: dueToday, fresh: fresh, byLevel: byLevel };
}

module.exports = {
  KEY,
  INTERVALS,
  MAX_LEVEL,
  CHOICES,
  CHOICE_KEYS,
  dateStr,
  addDays,
  intervalOf,
  levelOf,
  grade,
  applyGrade,
  sanitize,
  buildQueue,
  summarize,
};
