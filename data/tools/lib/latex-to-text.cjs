/**
 * LaTeX → 纯文本（Unicode）转换，供小程序里「注解」这类长文本中的行内公式使用。
 *
 * 只求可读，不求排版：主公式永远是构建期渲染的图片，这里处理的是注解里
 * `$x\to0$` 这种行内片段。复杂结构（嵌套分式、矩阵）会降级成线性写法。
 */

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

const SYMBOLS = {
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  leftrightarrow: '↔', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓', longrightarrow: '⟶', Longrightarrow: '⟹',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  sim: '∼', simeq: '≃', cong: '≅', equiv: '≡', propto: '∝', ll: '≪', gg: '≫',
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', coprod: '∐',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮', lim: 'lim',
  times: '×', div: '÷', cdot: '·', pm: '±', mp: '∓', ast: '∗', star: '⋆',
  circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗', odot: '⊙',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃',
  supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅',
  varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  perp: '⊥', parallel: '∥', angle: '∠', triangle: '△', square: '□',
  blacksquare: '■', blkbox: '■', Box: '□',
  prime: '′', ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  therefore: '∴', because: '∵', degree: '°', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ',
  langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  vert: '|', Vert: '‖', mid: '|',
  quad: '  ', qquad: '    ', space: ' ', hspace: ' ',
};

// 只取名字、不带参数的命令
const FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos',
  'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'log', 'lg', 'exp', 'max', 'min',
  'sup', 'inf', 'det', 'dim', 'gcd', 'deg', 'arg', 'ker', 'limsup', 'liminf'];

// 只透传内容、丢掉自身
const PASSTHROUGH = ['mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal',
  'mathbb', 'mathfrak', 'boldsymbol', 'bm', 'text', 'textrm', 'textbf', 'textit',
  'operatorname', 'mbox', 'hbox', 'textstyle', 'displaystyle', 'scriptstyle',
  'overline', 'underline', 'widehat', 'widetilde', 'hat', 'tilde', 'dot', 'ddot',
  'bar', 'vec', 'overrightarrow', 'prescript', 'phantom', 'vphantom', 'hphantom'];

const DROP = ['limits', 'nolimits', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr',
  'Bigl', 'Bigr', 'left', 'right', 'middle', 'nonumber', 'notag', 'strut'];

const SPACE_CMDS = { ',': ' ', ';': ' ', ':': ' ', '>': ' ', ' ': ' ', '!': '', '\\': ' ; ' };

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷',
  8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ',
  j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ',
  t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ', '′': '′', T: 'ᵀ' };

const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇',
  8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ',
  s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };

const COMBINING = { vec: '⃗', bar: '̄', hat: '̂', tilde: '̃',
  overline: '̅', dot: '̇', ddot: '̈', underline: '̲' };

function mapAll(text, table) {
  let out = '';
  for (const ch of text) {
    if (!(ch in table)) return null;
    out += table[ch];
  }
  return out;
}

function readGroup(src, i) {
  // src[i] === '{'，返回 [内容, 下一个位置]
  let depth = 0;
  let start = -1;
  for (let k = i; k < src.length; k += 1) {
    const c = src[k];
    if (c === '\\') { k += 1; continue; }
    if (c === '{') {
      depth += 1;
      if (depth === 1) start = k + 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0) return [src.slice(start, k), k + 1];
    }
  }
  return [src.slice(start < 0 ? i : start), src.length];
}

function readOptional(src, i) {
  if (src[i] !== '[') return [null, i];
  const end = src.indexOf(']', i);
  if (end < 0) return [null, i];
  return [src.slice(i + 1, end), end + 1];
}

function readArg(src, i) {
  // 参数可以是 {组} 或单个 token（命令或字符）
  if (src[i] === '{') return readGroup(src, i);
  if (src[i] === '\\') {
    let k = i + 1;
    if (!/[a-zA-Z]/.test(src[k] || '')) return [src.slice(i, k + 1), k + 1];
    while (k < src.length && /[a-zA-Z]/.test(src[k])) k += 1;
    return [src.slice(i, k), k];
  }
  if (i < src.length) return [src[i], i + 1];
  return ['', i];
}

function simpleEnough(text) {
  return /^[\wͰ-Ͽ₀-ₜ⁰-ₜ]+$/u.test(text);
}

function toMath(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];

    if (c === '\\') {
      const next = src[i + 1];
      if (next === undefined) { i += 1; continue; }

      if (!/[a-zA-Z]/.test(next)) {
        const mapped = SPACE_CMDS[next];
        out += mapped === undefined ? next : mapped;
        i += 2;
        continue;
      }

      let k = i + 1;
      while (k < src.length && /[a-zA-Z]/.test(src[k])) k += 1;
      const name = src.slice(i + 1, k);
      i = k;

      if (GREEK[name]) { out += GREEK[name]; continue; }
      if (SYMBOLS[name]) { out += SYMBOLS[name]; continue; }
      if (FUNCS.includes(name)) { out += name; continue; }
      if (DROP.includes(name)) continue;

      if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
        const [na, p1] = readArg(src, i);
        const [da, p2] = readArg(src, p1);
        const n = toMath(na);
        const d = toMath(da);
        out += `${simpleEnough(n) ? n : `(${n})`}/${simpleEnough(d) ? d : `(${d})`}`;
        i = p2;
        continue;
      }

      if (name === 'binom') {
        const [na, p1] = readArg(src, i);
        const [da, p2] = readArg(src, p1);
        out += `C(${toMath(na)},${toMath(da)})`;
        i = p2;
        continue;
      }

      if (name === 'sqrt') {
        const [order, p1] = readOptional(src, i);
        const [arg, p2] = readArg(src, p1);
        const inner = toMath(arg);
        const prefix = order ? (mapAll(toMath(order), SUP) || `^(${toMath(order)})`) : '';
        out += `${prefix}√${simpleEnough(inner) ? inner : `(${inner})`}`;
        i = p2;
        continue;
      }

      if (name === 'begin' || name === 'end') {
        const [, p1] = readArg(src, i);
        i = p1;
        continue;
      }

      if (COMBINING[name]) {
        const [arg, p1] = readArg(src, i);
        const inner = toMath(arg).trim();
        out += inner ? inner[0] + COMBINING[name] + inner.slice(1) : '';
        i = p1;
        continue;
      }

      if (PASSTHROUGH.includes(name)) {
        const [arg, p1] = readArg(src, i);
        out += toMath(arg);
        i = p1;
        continue;
      }

      // 未知命令：丢掉反斜杠，保留名字（比原样输出反斜杠可读）
      out += name;
      continue;
    }

    if (c === '^' || c === '_') {
      const [arg, p1] = readArg(src, i + 1);
      const inner = toMath(arg);
      const table = c === '^' ? SUP : SUB;
      const mapped = mapAll(inner.trim(), table);
      out += mapped || `${c === '^' ? '^' : '_'}(${inner})`;
      i = p1;
      continue;
    }

    if (c === '{' || c === '}') { i += 1; continue; }
    if (c === '&') { out += '  '; i += 1; continue; }
    if (c === '~') { out += ' '; i += 1; continue; }
    if (c === '-') { out += '−'; i += 1; continue; }

    out += c;
    i += 1;
  }
  return out;
}

const INLINE_MATH = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g;

/** 把一段含行内公式的文本转成可读纯文本。 */
function latexText(text) {
  if (!text) return '';
  return text
    .replace(INLINE_MATH, (_, display, inline) => toMath(display !== undefined ? display : inline))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

module.exports = { latexText, toMath };
