/**
 * 把题干拆成「问题主干 + A/B/C/D 选项」。
 *
 * 题库里的选择题题干是一整行，选项挤在一起：
 *   「...则 A = ()A. P₁P₂B. P₁⁻¹P₂C. P₂P₁D. P₂P₁⁻¹」
 * 手机上不换行就没法读，所以在展示时拆开。
 *
 * 只认「A→B→C(→D) 顺序出现」的标记，避免把题干里的「设 A 为矩阵」「f(A)」误判成选项。
 * 拆不出完整序列就原样返回（head = 原文，options 为空），绝不强行切。
 */

const LETTERS = ['A', 'B', 'C', 'D'];

// 标记前允许的字符：字母/下划线后面跟左括号是函数调用（P(A)、f(A)），不是选项
const BAD_PREV = /[A-Za-z_]/;
// 单个选项不该长过这个长度，超过说明切错了
const MAX_OPTION_LEN = 240;
// 选项正文不会以这些开头（P(A) = … 被误切时正文以等号起头）
const BAD_BODY_START = /^[=＝，,、；;）)]/;
// 常见的函数名首字母（P(AB)、r(A)、f(x)、E(X)…）。只有这些字母打头的 X(...) 才可能是函数调用
const FUNC_HEAD = /^[PfgrEDFRVM]$/;
// X(...) 后面紧跟这些字符时判为算式的一部分，不是选项
const OPERATOR_AFTER = /[=＝≤≥<>+−\-×÷·,，、；;）\]]/;

/**
 * 找出所有候选标记：{ letter, start, end }
 * 支持 (A) （A） A. A． A) A） A、
 */
function findMarkers(src) {
  const out = [];
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (!LETTERS.includes(c)) continue;

    const prev = i > 0 ? src[i - 1] : '';

    // (A) / （A）：前面是字母、后面紧跟运算符或左括号的，是函数调用（P(A) ≤ …、P(A)P(B)、r(A) = 2），
    // 不是选项。其余都认 —— 「（ ）(A) x < y(B) …」里 (B) 前面是上一个选项结尾的变量，
    // 「(A) -dfrac16」「(A) (ad-bc)²」也都是正常选项。
    if (prev === '(' || prev === '（') {
      const close = src[i + 1];
      const beforeParen = i > 1 ? src[i - 2] : '';
      if (close === ')' || close === '）') {
        let k = i + 2;
        while (k < src.length && src[k] === ' ') k += 1;
        const funcCall = FUNC_HEAD.test(beforeParen) && OPERATOR_AFTER.test(src[k] || '');
        // 「P(B)B. 」：括号里的字母紧跟着同名选项标记，真正的标记是后面那个
        const doubled = (src[k] === c) && /[.．、]/.test(src[k + 1] || '');
        if (!funcCall && !doubled) {
          out.push({ letter: c, start: i - 1, end: i + 2 });
          i += 1;
        }
      }
      continue;
    }

    // 只认 X. / X. / X、。不认裸 X)：数学里 P(A∪ B)、P(AB) 这类写法太容易误判。
    // 前置字符不设限：选项之间常常没有空格（…PA = BB. 存在…）。
    const next = src[i + 1];
    if (next === '.' || next === '．' || next === '、') {
      out.push({ letter: c, start: i, end: i + 2 });
      i += 1;
    }
  }
  return out;
}

/** 在标记里找 A→B→C→D 的完整链；选项在题干末尾，取最靠后的那条 */
function findChain(markers) {
  let best = null;
  for (let i = 0; i < markers.length; i += 1) {
    if (markers[i].letter !== 'A') continue;
    const chain = [markers[i]];
    let want = 1;
    for (let j = i + 1; j < markers.length; j += 1) {
      if (markers[j].letter === LETTERS[want]) {
        chain.push(markers[j]);
        want += 1;
        if (want === LETTERS.length) break;
      }
    }
    if (want === LETTERS.length) best = chain;
  }
  return best;
}

function cleanHead(head) {
  let h = head.replace(/\s+$/, '');
  // 「（）」「( )」这类空的作答括号前面不需要额外空格
  h = h.replace(/[（(]\s*[）)]\s*$/, (m) => m.trim());
  return h.trim();
}

/**
 * @param {string} src
 * @returns {{head: string, options: Array<{key:string,text:string}>, split: boolean}}
 */
function splitStem(src) {
  const text = String(src || '');
  const result = { head: text, options: [], split: false };
  if (!text) return result;

  const chain = findChain(findMarkers(text));
  if (!chain) return result;

  const head = cleanHead(text.slice(0, chain[0].start));
  const options = [];
  for (let i = 0; i < chain.length; i += 1) {
    const from = chain[i].end;
    const to = i + 1 < chain.length ? chain[i + 1].start : text.length;
    const body = text.slice(from, to).trim();
    // 选项正文不会以等号/逗号/括号开头；出现这种说明把 P(A) = … 之类误当成选项了
    if (!body || body.length > MAX_OPTION_LEN || BAD_BODY_START.test(body)) return result;
    options.push({ key: chain[i].letter, text: body });
  }
  if (!head) return result;

  return { head, options, split: true };
}

module.exports = { splitStem, findMarkers, findChain };
