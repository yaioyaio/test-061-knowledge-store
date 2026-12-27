/**
 * MD2HTML.MJS — 마크다운 문서를 웹에서 볼 수 있는 단독 HTML로 변환한다.
 *
 * 용법:
 *   node tools/MD2HTML.MJS <입력.md> [-o 출력.html] [--title 제목] [--doc 라벨]
 *
 * 이 프로젝트의 문서 규칙에 맞춰 변환한다.
 *   - 파일명은 대문자, 확장자는 소문자
 *   - 한글 문서 (lang="ko")
 *   - 헤딩에 id를 부여해 목차 앵커로 이동 가능하게 한다
 *
 * 의존성: marked (없으면 자동 설치 안내 후 중단)
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, relative, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let marked;
try {
  ({ marked } = require('marked'));
} catch {
  console.error(
    "오류: 'marked' 모듈이 없습니다.\n" +
      '설치: cd tools && npm install marked\n' +
      '(이 저장소는 빌드 산출물이 아니라 문서 변환 도구이므로 tools/package.json 에 둔다)',
  );
  process.exit(1);
}

/* ---------------- 인자 ---------------- */

function parseArgs(argv) {
  const out = { input: null, output: null, title: null, docLabel: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--output') out.output = argv[++i];
    else if (a === '--title') out.title = argv[++i];
    else if (a === '--doc') out.docLabel = argv[++i];
    else if (!a.startsWith('-') && !out.input) out.input = a;
    else {
      console.error(`알 수 없는 인자: ${a}`);
      process.exit(1);
    }
  }
  if (!out.input) {
    console.error('용법: node tools/MD2HTML.MJS <입력.md> [-o 출력.html] [--title 제목] [--doc 라벨]');
    process.exit(1);
  }
  return out;
}

/* ---------------- 헤딩 id ---------------- */

let usedIds = new Map();

function slugify(text) {
  return (
    String(text)
      // 공백·구두류를 하이픈으로, 그 외 제어문자 제거. 한글은 보존한다.
      .replace(/[^\p{L}\p{N}.]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'sec'
  );
}

function uniqueId(base) {
  const n = usedIds.get(base) ?? 0;
  usedIds.set(base, n + 1);
  return n === 0 ? base : `${base}-${n}`;
}

/* ---------------- 목차 수집 ---------------- */

let toc = [];

function makeRenderer() {
  const r = new marked.Renderer();

  r.heading = function (tok) {
    // tok.text 는 마크다운 마커(#)가 제거된 순수 텍스트, tok.raw 는 마커가 포함된 원문이다.
    // 목차 라벨과 앵커 id 는 둘 다 순수 텍스트에서 만든다 — 마커가 목차에 노출되지 않게 한다.
    const plain = String(tok.text ?? tok.raw ?? '').trim();
    const depth = tok.depth;
    const inline = tok.tokens ? this.parser.parseInline(tok.tokens) : escapeHtml(plain);
    const id = uniqueId(slugify(plain));
    if (depth >= 1 && depth <= 4) toc.push({ depth, id, text: plain });
    return `<h${depth} id="${id}">${inline}</h${depth}>\n`;
  };

  // 표에 클래스를 붙여 스타일 대상이 좁아지도록 한다
  r.table = function (tok) {
    const header = tok.header
      .map((c) => `<th${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</th>`)
      .join('');
    const body = tok.rows
      .map((row) => `<tr>${row.map((c) => `<td${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`)
      .join('');
    return `<div class="tbl-wrap"><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>\n`;
  };

  return r;
}

/* ---------------- 스타일 ---------------- */

const CSS = `
  :root {
    --fg: #111827; --fg-dim: #6b7280; --fg-faint: #9ca3af;
    --bg: #f7f8fa; --surface: #ffffff; --line: #e5e7eb; --line-strong: #d1d5db;
    --accent: #2563eb; --accent-soft: #eff6ff;
    --code-bg: #f6f8fa; --code-fg: #24292f;
    --warn-bg: #fffbeb; --warn-line: #fbbf24;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --fg: #e5e7eb; --fg-dim: #9ca3af; --fg-faint: #6b7280;
      --bg: #0f1115; --surface: #171a21; --line: #262b36; --line-strong: #343b49;
      --accent: #60a5fa; --accent-soft: #1e293b;
      --code-bg: #1e222b; --code-fg: #d7dde6;
      --warn-bg: #2a2313; --warn-line: #92600a;
    }
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    font-family: -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif;
    background: var(--bg); color: var(--fg);
    line-height: 1.7; font-size: 15px;
    -webkit-font-smoothing: antialiased;
  }

  /* ---- 상단 바 ---- */
  .topbar {
    position: sticky; top: 0; z-index: 50;
    background: var(--surface); border-bottom: 1px solid var(--line);
    display: flex; align-items: center; gap: 12px;
    padding: 10px 20px;
  }
  .topbar a.home {
    font-size: 12px; color: var(--accent); text-decoration: none;
    border: 1px solid var(--line-strong); border-radius: 8px; padding: 4px 10px;
    white-space: nowrap;
  }
  .topbar a.home:hover { background: var(--accent-soft); }
  .topbar .doc-label { font-size: 12px; color: var(--fg-faint); font-weight: 600; white-space: nowrap; }
  .topbar .title { font-size: 14px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .topbar .spacer { flex: 1; }
  .topbar button#tocToggle {
    font: inherit; font-size: 12px; cursor: pointer;
    background: var(--surface); color: var(--fg-dim);
    border: 1px solid var(--line-strong); border-radius: 8px; padding: 4px 10px;
  }
  .topbar button#tocToggle:hover { background: var(--accent-soft); color: var(--accent); }

  /* ---- 레이아웃 ---- */
  .layout { display: flex; align-items: flex-start; gap: 28px; max-width: 1400px; margin: 0 auto; padding: 24px 20px 96px; }

  /* ---- 목차 ---- */
  nav#toc {
    position: sticky; top: 60px; flex: 0 0 268px;
    max-height: calc(100vh - 88px); overflow-y: auto;
    background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
    padding: 14px 6px 14px 14px;
  }
  nav#toc .toc-head { font-size: 11px; font-weight: 700; color: var(--fg-faint); letter-spacing: .06em; text-transform: uppercase; margin-bottom: 8px; }
  nav#toc ul { list-style: none; }
  nav#toc li { margin: 0; }
  nav#toc a {
    display: block; text-decoration: none; color: var(--fg-dim);
    font-size: 12.5px; line-height: 1.5; padding: 4px 10px 4px 8px;
    border-left: 2px solid transparent; border-radius: 0 6px 6px 0;
  }
  nav#toc a:hover { color: var(--accent); background: var(--accent-soft); }
  nav#toc a.active { color: var(--accent); border-left-color: var(--accent); font-weight: 700; background: var(--accent-soft); }
  nav#toc a.d1 { font-weight: 700; color: var(--fg); margin-top: 6px; }
  nav#toc a.d2 { padding-left: 16px; }
  nav#toc a.d3 { padding-left: 28px; font-size: 12px; }
  nav#toc a.d4 { padding-left: 40px; font-size: 11.5px; color: var(--fg-faint); }
  nav#toc.hidden { display: none; }

  /* ---- 본문 ---- */
  main {
    flex: 1 1 auto; min-width: 0;
    background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
    padding: 36px 44px 56px;
  }
  @media (max-width: 1000px) {
    .layout { display: block; padding: 16px 12px 72px; }
    nav#toc { position: static; max-height: none; width: 100%; flex: none; margin-bottom: 16px; }
    main { padding: 24px 18px 40px; }
  }

  /* ---- 타이포 ---- */
  main h1 { font-size: 27px; font-weight: 800; line-height: 1.35; letter-spacing: -.01em; padding-bottom: 12px; border-bottom: 2px solid var(--line-strong); margin-bottom: 20px; }
  main h2 { font-size: 21px; font-weight: 700; margin: 40px 0 14px; padding-bottom: 8px; border-bottom: 1px solid var(--line); scroll-margin-top: 72px; }
  main h3 { font-size: 17px; font-weight: 700; margin: 28px 0 10px; scroll-margin-top: 72px; }
  main h4 { font-size: 15px; font-weight: 700; margin: 20px 0 8px; color: var(--fg-dim); scroll-margin-top: 72px; }
  main h1:first-child { margin-top: -8px; }
  main p { margin: 12px 0; }
  main a { color: var(--accent); }
  main ul, main ol { margin: 12px 0 12px 22px; }
  main li { margin: 5px 0; }
  main li > ul, main li > ol { margin: 5px 0 5px 20px; }
  main hr { border: 0; border-top: 1px solid var(--line); margin: 32px 0; }
  main strong { font-weight: 700; }

  /* 인용 */
  main blockquote {
    margin: 16px 0; padding: 12px 16px;
    background: var(--warn-bg); border-left: 3px solid var(--warn-line);
    border-radius: 0 8px 8px 0; color: var(--fg);
    font-size: 14px;
  }
  main blockquote p { margin: 6px 0; }
  main blockquote p:first-child { margin-top: 0; }
  main blockquote p:last-child { margin-bottom: 0; }

  /* 인라인 코드 */
  main code {
    font-family: 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
    font-size: 12.8px; background: var(--code-bg); color: var(--code-fg);
    padding: 2px 6px; border-radius: 5px; border: 1px solid var(--line);
    word-break: break-word;
  }
  main pre { margin: 16px 0; }
  main pre code {
    display: block; padding: 14px 16px; overflow-x: auto;
    line-height: 1.6; border-radius: 10px; word-break: normal;
  }

  /* 표 */
  .tbl-wrap { margin: 16px 0; overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; }
  main table { border-collapse: collapse; width: 100%; font-size: 13.5px; }
  main thead th {
    background: var(--accent-soft); color: var(--fg);
    font-weight: 700; text-align: left; white-space: nowrap;
    padding: 9px 12px; border-bottom: 1px solid var(--line-strong);
  }
  main tbody td { padding: 9px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
  main tbody tr:last-child td { border-bottom: 0; }
  main tbody tr:hover td { background: var(--accent-soft); }
  /* 표 셀의 코드는 줄바꿈을 허용한다.
     nowrap을 주면 USES·DECIDES·… 처럼 공백 없는 긴 열거형이 한 줄로 뻗쳐
     표 전체가 가로로 넘친다. 표는 .tbl-wrap의 가로 스크롤로 감싼다. */
  main td code { white-space: normal; overflow-wrap: anywhere; }
  /* 표 밖 인라인 코드는 식별자가 중간에 끊기지 않게 유지한다. */
  main p code, main li code, main h2 code, main h3 code { white-space: nowrap; }

  /* 체크리스트 */
  main li input[type="checkbox"] { margin-right: 6px; }

  /* ---- 인쇄 ---- */
  @media print {
    body { background: #fff; }
    .topbar, nav#toc { display: none !important; }
    .layout { display: block; padding: 0; max-width: none; }
    main { border: 0; padding: 0; }
    main pre, .tbl-wrap { break-inside: avoid; }
    main h2, main h3 { break-after: avoid; }
  }
`;

/* ---- 스크립트: 목차 활성 추적 + 목차 토글 ---- */

const JS = `
(function () {
  var links = Array.prototype.slice.call(document.querySelectorAll('#toc a[href^="#"]'));
  var targets = links
    .map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); })
    .filter(Boolean);

  function setActive() {
    if (!targets.length) return;
    var best = targets[0], bestTop = -Infinity;
    for (var i = 0; i < targets.length; i++) {
      var top = targets[i].getBoundingClientRect().top;
      if (top <= 90 && top > bestTop) { bestTop = top; best = targets[i]; }
    }
    links.forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('href') === '#' + best.id);
    });
  }

  var ticking = false;
  window.addEventListener('scroll', function () {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { setActive(); ticking = false; });
  }, { passive: true });
  setActive();

  var btn = document.getElementById('tocToggle');
  var toc = document.getElementById('toc');
  if (btn && toc) {
    btn.addEventListener('click', function () {
      var hidden = toc.classList.toggle('hidden');
      btn.textContent = hidden ? '목차 보기' : '목차 숨기기';
    });
  }
})();
`;

/* ---------------- 변환 ---------------- */

function convert(inputPath, opts) {
  const src = readFileSync(inputPath, 'utf8');
  usedIds = new Map();
  toc.length = 0;

  const renderer = makeRenderer();
  const body = marked.parse(src, { renderer, gfm: true, breaks: false });

  const name = basename(inputPath);
  const title = opts.title ?? name.replace(/\.md$/i, '').replace(/[-_]/g, ' ');

  const tocHtml = toc.length
    ? toc
        .map(
          (t) =>
            `<li><a class="d${t.depth}" href="#${t.id}">${escapeHtml(t.text)}</a></li>`,
        )
        .join('\n        ')
    : '';

  const docLabel = opts.docLabel ?? (dirname(inputPath).replace(/^\.\//, '') || '.');

  // 상단 링크의 상대 경로는 문서 위치마다 다르다.
  // 고정 경로("../MOCKUPS/INDEX.html")를 쓰면 docs/ 하위 문서에서
  // 한 단계 더 위로 나가 존재하지 않는 경로를 가리켰다.
  // 문서가 있는 디렉토리를 기준으로 목업 갤러리·문서 허브까지의 경로를 계산한다.
  //   docs/            → 목업 MOCKUPS/INDEX.html, 허브 INDEX.html
  //   docs/MOCKUPS/    → 목업 INDEX.html,        허브 ../INDEX.html
  const 문서디렉토리 = dirname(inputPath);
  const 목업폴더가현재 = basename(문서디렉토리) === 'MOCKUPS';
  const 목업파일 = 목업폴더가현재
    ? join(문서디렉토리, 'INDEX.html')
    : join(문서디렉토리, 'MOCKUPS', 'INDEX.html');
  const 허브파일 = join(문서디렉토리, 'INDEX.html');
  const 슬래시 = (경로) => relative(문서디렉토리, 경로).split(sep).join('/');
  const 목업상대경로 = existsSync(목업파일) ? 슬래시(목업파일) : '../MOCKUPS/INDEX.html';
  const 허브상대경로 = 목업폴더가현재 ? '../INDEX.html' : 'INDEX.html';

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(title)} — 지식 스튜디오 문서">
<style>${CSS}</style>
</head>
<body>
<div class="topbar">
  <a class="home" href="${목업상대경로}">&larr; 갤러리</a>
  <a class="home" href="${허브상대경로}">&larr; 문서 허브</a>
  <span class="doc-label">${escapeHtml(docLabel)}</span>
  <span class="title">${escapeHtml(title)}</span>
  <span class="spacer"></span>
  <button id="tocToggle" type="button" aria-label="목차 토글">목차 숨기기</button>
</div>
<div class="layout">
  <nav id="toc" aria-label="문서 목차">
    <div class="toc-head">목차</div>
    <ul>
        ${tocHtml}
    </ul>
  </nav>
  <main>
${body}
  </main>
</div>
<script>${JS}</script>
</body>
</html>
`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------------- 실행 ---------------- */

const args = parseArgs(process.argv.slice(2));
const inputAbs = resolve(args.input);
if (!existsSync(inputAbs)) {
  console.error(`오류: 파일을 찾을 수 없습니다: ${inputAbs}`);
  process.exit(1);
}

const outputAbs = args.output
  ? resolve(args.output)
  : join(dirname(inputAbs), `${basename(inputAbs, extname(inputAbs))}.html`);
mkdirSync(dirname(outputAbs), { recursive: true });

const html = convert(inputAbs, args);
writeFileSync(outputAbs, html, 'utf8');

console.log(`변환 완료`);
console.log(`  입력: ${inputAbs}`);
console.log(`  출력: ${outputAbs}`);
console.log(`  헤딩: ${toc.length}개 (목차 앵커 부여됨)`);