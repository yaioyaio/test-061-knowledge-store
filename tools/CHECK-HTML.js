/**
 * CHECK-HTML.JS — 변환 결과의 무손실 검증.
 *
 * 마크다운의 요소가 HTML로 실제로 들어갔는지 세어 대조한다.
 * "변환 완료" 메시지만 보고 통과로 단정하지 않기 위한 검사다.
 *
 * 용법: node tools/CHECK-HTML.JS <입력.md> <출력.html>
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { marked } = require('marked');

const [, , mdPath, htmlPath] = process.argv;
if (!mdPath || !htmlPath) {
  console.error('용법: node tools/CHECK-HTML.JS <입력.md> <출력.html>');
  process.exit(1);
}

const md = readFileSync(mdPath, 'utf8');
const html = readFileSync(htmlPath, 'utf8');

// 코드펜스 내부는 마크다운 구조로 세지 않는다 (펜스 안의 '|'가 표로 오인되는 것 방지)
const fence = /^```/gm;
const mdNoFence = md.replace(fence, '');

const tokens = marked.lexer(md);

const count = (t) => tokens.filter((x) => x.type === t).length;

// 표 행: 헤더 1행 + 구분행 제외 본문 행
const tableRows = tokens
  .filter((t) => t.type === 'table')
  .reduce((sum, t) => sum + t.rows.length, 0);
const tableCount = count('table');

// 코드블록과 그 안의 줄
const codeBlocks = tokens.filter((t) => t.type === 'code');
const codeLines = codeBlocks.reduce((s, c) => s + c.text.replace(/\n$/, '').split('\n').length, 0);

// 헤딩 (목차 대상 1~4단계)
const headings = tokens.filter((t) => t.type === 'heading');
const headingIds = (html.match(/<h[1-4] id="/g) || []).length;

// 리스트 항목 — 최상위만 세면 인용블록 안 목록이 빠진다.
// 인용블록(> - 항목)은 블록 단위로 중첩돼 있어 tokens 최상위에 list가 잡히지 않는다.
// 재귀적으로 전부 세야 변환 결과와 같은 수가 나온다.
// 중첩 리스트(들여쓰기 2칸의 하위 목록)도 리스트 아이템의 tokens 안에 들어므로
// 아이템 하위도 재귀로 세어야 한다 — 안 세면 변환기(marked)가 만든 중첩 li와 어긋난다.
function 리스트항목수(토큰들) {
  let 합 = 0;
  for (const t of 토큰들) {
    if (t.type === 'list') {
      합 += t.items.length;
      for (const 아이템 of t.items) {
        if (아이템.tokens) 합 += 리스트항목수(아이템.tokens);   // 중첩 리스트
      }
    }
    if (t.tokens) 합 += 리스트항목수(t.tokens);   // 인용블록 등 하위 토큰
  }
  return 합;
}
const listItems = 리스트항목수(tokens);

// 인용블록
const blockquotes = count('blockquote');

// 텍스트 무손실: 마크다운에서 구조 문법과 백틱을 벗긴 뒤 단어만 추출해 HTML 텍스트와 대조
function stripStructure(src) {
  return src
    .replace(/```[\s\S]*?```/g, ' ') // 코드펜스
    .replace(/^\s{0,3}#{1,6}\s+/gm, ' ') // 해딩 마커
    .replace(/^\s{0,3}>\s?/gm, ' ') // 인용 마커
    .replace(/^\s{0,3}[-*+]\s+/gm, ' ') // 목록 마커
    .replace(/^\s{0,3}\d+\.\s+/gm, ' ') // 순서 목록 마커
    .replace(/^\s*\|?[\s|:-]+\|[\s|:-]*$/gm, ' ') // 표 구분행
    .replace(/[*_`]/g, ' ') // 강조·코드 마커
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 링크
    .replace(/[|]/g, ' '); // 표 파이프
}

function words(s) {
  return s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);
}

const mdWords = words(stripStructure(md));
// HTML에서 태그·스타일·스크립트를 벗긴 텍스트만
const htmlText = html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ');
const htmlWords = words(htmlText);

const mdSet = new Map();
mdWords.forEach((w) => mdSet.set(w, (mdSet.get(w) || 0) + 1));
const htmlSet = new Map();
htmlWords.forEach((w) => htmlSet.set(w, (htmlSet.get(w) || 0) + 1));

const missing = [];
for (const [w, n] of mdSet) {
  if (!htmlSet.has(w)) missing.push(w);
}

// 표 본문 행: 헤더 행(표마다 1개)을 뺀 실제 본문 행만 센다.
// 이전 버전은 비교 결과를 불리언으로 출력해 "122 / true"처럼 표기했고,
// 그 결과 실제 수가 맞는지 눈으로 확인할 수 없었다.
const 헤더행수 = (html.match(/<th[\s>]/g) || []).length
  ? (html.match(/<table>[\s\S]*?<\/table>/g) || []).length  // 표마다 헤더 행 1개
  : 0;
const 본문행수 = (html.match(/<tr>/g) || []).length - 헤더행수;

// 리스트 항목: 목차 내비게이션의 li를 뺀 본문 li만 센다.
// 목차는 헤딩 수와 1:1이므로 전체 li와 비교하면 마크다운 항목 수와 다른 수가 나온다.
const 목차블록 = html.match(/<nav[\s\S]*?<\/nav>/);
const 목차li수 = 목차블록 ? (목차블록[0].match(/<li[\s>]/g) || []).length : 0;
const 본문li수 = (html.match(/<li[\s>]/g) || []).length - 목차li수;

const rows = [
  ['헤딩 (전체)', headings.length, headingIds, headings.length === headingIds],
  ['표', tableCount, (html.match(/<table>/g) || []).length, tableCount === (html.match(/<table>/g) || []).length],
  ['표 본문 행', tableRows, 본문행수, tableRows === 본문행수],
  ['코드블록', codeBlocks.length, (html.match(/<pre><code/g) || []).length, codeBlocks.length === (html.match(/<pre><code/g) || []).length],
  ['인용블록', blockquotes, (html.match(/<blockquote>/g) || []).length, blockquotes === (html.match(/<blockquote>/g) || []).length],
  ['리스트 항목', listItems, 본문li수, listItems === 본문li수],
];

let fail = 0;
console.log(`\n검증: ${mdPath} → ${htmlPath}\n`);
console.log('  항목'.padEnd(16) + '마크다운'.padStart(8) + 'HTML'.padStart(9) + '  판정');
console.log('  ' + '-'.repeat(46));
for (const [label, exp, got, ok] of rows) {
  if (!ok) fail++;
  console.log('  ' + label.padEnd(14) + String(exp).padStart(9) + String(got).padStart(10) + '  ' + (ok ? '일치' : '불일치'));
}

console.log('\n  텍스트 단어: 마크다운 ' + mdWords.length + '개 / HTML ' + htmlWords.length + '개');
if (missing.length) {
  fail++;
  console.log(`  누락 단어 ${missing.length}종: ${missing.slice(0, 25).join(', ')}${missing.length > 25 ? ' …' : ''}`);
} else {
  console.log('  누락 단어: 없음');
}

console.log(`\n코드 내용 대조: 마크다운 코드행 ${codeLines}개`);
const codeSample = codeBlocks[0]?.text.split('\n').find((l) => l.trim().length > 3);
if (codeSample) {
  const needle = codeSample.trim().slice(0, 30);
  const found = html.includes(needle.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  console.log(`  첫 코드블록 표본 "${needle}" → ${found ? 'HTML에 존재' : 'HTML에서 못 찾음'}`);
  if (!found) fail++;
}

console.log(`\n${fail === 0 ? '통과: 변환 무손실 확인' : `실패: ${fail}건 불일치`}\n`);
process.exit(fail === 0 ? 0 : 1);