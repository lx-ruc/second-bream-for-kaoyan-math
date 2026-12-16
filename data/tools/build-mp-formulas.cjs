/**
 * 从正典 formulas.json 生成小程序公式子包所需的产物。
 *
 *   node data/tools/build-mp-formulas.cjs            # 数据 + 公式图片
 *   node data/tools/build-mp-formulas.cjs --data     # 只重建数据模块
 *   node data/tools/build-mp-formulas.cjs --images   # 只重建图片
 *
 * 产出：
 *   mp/packageFormula/data/formulas.js   章节 + 条目（含 id、纯文本标题/注解）
 *   mp/packageFormula/images/<id>.png    每条公式一张 4 色 PNG
 *
 * 正典：仓库顶层 data/external/formulas.json（唯一一份，仓库内无镜像副本）。
 * 图片渲染依赖 mathjax-full + sharp（devDependencies），只在构建期需要。
 */
const fs = require('node:fs');
const path = require('node:path');

const { stableId } = require('./add-formula-ids.cjs');
const { latexText } = require('./lib/latex-to-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const CANON = path.join(ROOT, 'data/external/formulas.json');
const MP_ROOT = path.join(ROOT, '考研数学第二大脑/mp/packageFormula');
const DATA_OUT = path.join(MP_ROOT, 'data/formulas.js');
const IMAGE_DIR = path.join(MP_ROOT, 'images');

// 图片渲染参数：144dpi（2x），4 色调色板，宽度上限 1200px
const DENSITY = 144;
const MAX_WIDTH = 1200;
const FOREGROUND = '#211f1c';

const SAFE_ID_RE = /^f_[a-f0-9]{10}$/;
function safeId(id) {
  if (!SAFE_ID_RE.test(id)) {
    fail(`非法公式 id: ${JSON.stringify(id)}（应为 f_ + 10 位十六进制）`);
  }
  const resolved = path.resolve(IMAGE_DIR, `${id}.png`);
  if (!resolved.startsWith(path.resolve(IMAGE_DIR) + path.sep)) {
    fail(`公式 id 越界: ${id}`);
  }
  return id;
}

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function buildData(data) {
  const seen = new Set();
  const chapters = data.chapters.map((ch) => ({
    part: ch.part,
    chapter: ch.chapter,
    papers: ch.papers,
    entries: ch.entries.map((e) => {
      const id = safeId(e.id || stableId(ch.part, ch.chapter, e.title));
      if (seen.has(id)) fail(`公式 id 重复: ${id}`);
      seen.add(id);
      return {
        id,
        title: latexText(e.title),
        latex: e.latex,
        note: latexText(e.note),
        papers: e.papers,
        kps: e.kps || [],
      };
    }),
  }));

  return { chapters, paperChapters: data.paperChapters };
}

function writeDataModule(payload) {
  fs.mkdirSync(path.dirname(DATA_OUT), { recursive: true });
  const header = [
    '/**',
    ' * 自动生成，勿手改。',
    ' * 来源：data/external/formulas.json',
    ' * 生成：node data/tools/build-mp-formulas.cjs --data',
    ' */',
    '',
  ].join('\n');
  const body = `module.exports=${JSON.stringify(payload)};\n`;
  fs.writeFileSync(DATA_OUT, header + body, 'utf8');

  const bytes = Buffer.byteLength(header + body);
  const entries = payload.chapters.reduce((n, c) => n + c.entries.length, 0);
  console.log(`✓ ${path.relative(ROOT, DATA_OUT)}  ${entries} 条 / ${(bytes / 1024).toFixed(0)} KB`);
}

async function buildImages(data) {
  const sharp = require('sharp');
  const { mathjax } = await import('mathjax-full/js/mathjax.js');
  const { TeX } = await import('mathjax-full/js/input/tex.js');
  const { SVG } = await import('mathjax-full/js/output/svg.js');
  const { liteAdaptor } = await import('mathjax-full/js/adaptors/liteAdaptor.js');
  const { RegisterHTMLHandler } = await import('mathjax-full/js/handlers/html.js');
  const { AllPackages } = await import('mathjax-full/js/input/tex/AllPackages.js');

  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({ packages: AllPackages });
  const svg = new SVG({ fontCache: 'local' });
  const doc = mathjax.document('', { InputJax: tex, OutputJax: svg });

  fs.mkdirSync(IMAGE_DIR, { recursive: true });

  let total = 0;
  let count = 0;
  let shrunk = 0;
  const failures = [];

  for (const ch of data.chapters) {
    for (const e of ch.entries) {
      const id = safeId(e.id || stableId(ch.part, ch.chapter, e.title));
      let markup;
      try {
        markup = adaptor.innerHTML(doc.convert(e.latex, { display: true }));
      } catch (err) {
        failures.push(`${e.title}: ${err.message}`);
        continue;
      }
      markup = markup.replace(/currentColor/g, FOREGROUND);

      let img = sharp(Buffer.from(markup), { density: DENSITY });
      const meta = await img.metadata();
      if (meta.width > MAX_WIDTH) {
        img = img.resize({ width: MAX_WIDTH });
        shrunk += 1;
      }
      const png = await img.png({ compressionLevel: 9, palette: true, colors: 4, dither: 0 }).toBuffer();
      fs.writeFileSync(path.join(IMAGE_DIR, `${id}.png`), png);
      total += png.length;
      count += 1;
    }
  }

  if (failures.length) {
    for (const f of failures.slice(0, 10)) console.error(`  ✗ ${f}`);
    fail(`${failures.length} 条公式渲染失败`);
  }

  console.log(
    `✓ ${path.relative(ROOT, IMAGE_DIR)}  ${count} 张 / ${(total / 1024 / 1024).toFixed(2)} MB` +
      `（超宽缩放到 ${MAX_WIDTH}px 的 ${shrunk} 张）`,
  );
}

async function main() {
  const args = process.argv.slice(2);
  const onlyData = args.includes('--data');
  const onlyImages = args.includes('--images');
  const doData = !onlyImages;
  const doImages = !onlyData;

  if (!fs.existsSync(CANON)) fail(`缺正典 ${path.relative(ROOT, CANON)}`);
  const data = JSON.parse(fs.readFileSync(CANON, 'utf8'));

  const missing = data.chapters.flatMap((c) => c.entries).filter((e) => !e.id);
  if (missing.length) fail(`还有 ${missing.length} 条没有 id，先跑 node scripts/add-formula-ids.cjs`);

  if (doData) writeDataModule(buildData(data));
  if (doImages) await buildImages(data);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
