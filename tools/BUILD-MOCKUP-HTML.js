/**
 * 목업 SVG 27종을 그대로 볼 수 있는 단독 HTML 문서로 만든다.
 *
 * 배경 — 기존에는 목업을 열면 SVG 파일 자체가 열려서 브라우저 기본 배경 위에
 *만 놓였고 문서로의 왕복 수단이 화면 하단 링크 하나뿐이었다. 각 화면에
 * 상단 바(갤러리·내비 모델·요구사항 복귀 링크)를 붙인 HTML 문서를 만든다.
 *
 * SVG는 인라인으로 삽입한다 — <img>로 넣으면 화면 안의 근거 문서 링크
 * (<a data-doc-link>)가 클릭되지 않는다. 인라인이어야 링크가 살아 있다.
 *
 * 사용법: node tools/BUILD-MOCKUP-HTML.js
 *   재실행 안전 — 같은 내용으로 덮어쓴다.
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');
const 요구사항 = '../KNOWLEDGE-STUDIO-REQUIREMENTS.html';

// 화면 번호 → 근거 앵커 (ADD-SCREEN-LINKS.js 와 동일 기준)
const 근거 = {
  '01': `${요구사항}#5.6-버킷-관리-및-삭제-정책-q1-확정`,
  '02': `${요구사항}#c.5-버킷-대시보드-누락건-4차-점검-사용자-지적-반영-2026-12-26`,
  '03': `${요구사항}#c.5-버킷-대시보드-누락건-4차-점검-사용자-지적-반영-2026-12-26`,
  '04': `${요구사항}#5.3-인제스트-파이프라인`,
  '05': `${요구사항}#5.3-인제스트-파이프라인`,
  '06': `${요구사항}#5.4-검색-응답-계층`,
  '07': `${요구사항}#5.4-검색-응답-계층`,
  '08': `${요구사항}#c.3-소비-계층-화면-누락건-2차-점검-사용자-지적-반영`,
  '09': `${요구사항}#c.3-소비-계층-화면-누락건-2차-점검-사용자-지적-반영`,
  '10': `${요구사항}#c.3-소비-계층-화면-누락건-2차-점검-사용자-지적-반영`,
  '11': `${요구사항}#5.8-분류-태그-버킷과-별축`,
  '12': `${요구사항}#c.1-화면-누락건`,
  '13': `${요구사항}#c.1-화면-누락건`,
  '14': `${요구사항}#c.1-화면-누락건`,
  '15': `${요구사항}#c.6-계정-관리-누락건-5차-점검-사용자-지적-반영-2026-12-26`,
  '16': `${요구사항}#5.9-알림`,
  '17': `${요구사항}#5.7-지식-열람-탐색-소비-계층-누락-보완-2026-12-25`,
  '18': `${요구사항}#5.1-통합-모드-사용자-선택형-핵심-차별화`,
  '19': `${요구사항}#5.1-통합-모드-사용자-선택형-핵심-차별화`,
  '20': `${요구사항}#5.3-인제스트-파이프라인`,
  '21': `${요구사항}#c.1-화면-누락건`,
  '22': `${요구사항}#c.1-화면-누락건`,
  '23': `${요구사항}#c.1-화면-누락건`,
  '24': `${요구사항}#c.3-소비-계층-화면-누락건-2차-점검-사용자-지적-반영`,
  '25': `${요구사항}#5.1-통합-모드-사용자-선택형-핵심-차별화`,
  '26': `${요구사항}#c.6-계정-관리-누락건-5차-점검-사용자-지적-반영-2026-12-26`,
  '27': `${요구사항}#c.1-화면-누락건`,
  '28': `${요구사항}#c.3-소비-계층-화면-누락건-2차-점검-사용자-지적-반영`,
  '29': `${요구사항}#5.10-모바일-앱-범위와-전제조건-q2-근거`,
  '30': `${요구사항}#5.12-인증-세션-단일-사용자-누락-보완-2026-12-26`,
};

// 화면 이름 — 목업 갤러리 카드의 제목과 정확히 같은 표기를 쓴다.
// 표기를 임의로 줄이면 카드와 달라 보여서, 카드 제목을 그대로 복사한다.
const 이름 = {
  '01': '버킷 개요',
  '02': '코드 / 프로젝트 버킷',
  '03': '지식 / 문서 버킷',
  '04': '노트 목록 + 편집',
  '05': '인제스트 / 인덱싱 상태',
  '06': '검수 큐',
  '07': '통합 검색',
  '08': '그래프 탐색기',
  '09': '위키 뷰 (LLM Wiki)',
  '10': '그래프 리포트 대시보드',
  '11': '태그 관리',
  '12': '버킷 관리',
  '13': '스토어 관리',
  '14': '백업 / 복원',
  '15': '설정',
  '16': '알림',
  '17': '노드 상세 + 링크',
  '18': '통합 모드 설정',
  '19': '마이그레이션 실행 + 상태',
  '20': '저장소 연결 + 인제스트',
  '21': '문서 업로드 + 시맨틱 추출 미리보기',
  '22': '노드 맥락 뷰 (검수 컨텍스트)',
  '23': '수동 링크 생성',
  '24': '데이터 브라우저',
  '25': '전환 중 상태 배너',
  '26': '온보딩 / 첫 실행',
  '27': '역링크 / 백링크 뷰',
  '28': '코드 그래프 뷰',
  '29': '모바일 앱 화면',
  '30': '로그인',
};

const 화면목록 = readdirSync(목업디렉토리)
  .filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름))
  .sort();

let 생성 = 0;

for (const 파일이름 of 화면목록) {
  const 번호 = 파일이름.slice(7, 9);
  const 목적지 = 근거[번호];
  if (!목적지) {
    console.log(`  건너뜀  ${파일이름}  (근거 매핑 없음)`);
    continue;
  }

  let svg원본 = readFileSync(join(목업디렉토리, 파일이름), 'utf8');
  // 인라인 삽입용: <?xml?> 선언이 있으면 제거 (HTML 본문에는 불필요)
  svg원본 = svg원본.replace(/^<\?xml[^?]*\?>\s*/, '');

  // 근거 라벨 — 앵커에서 마지막 - 구간 전까지를 사람이 읽을 수 있게 축약
  const 라벨 = `요구사항 ${decodeURIComponent(목적지.split('#')[1] ?? '').slice(0, 24)}`;

  // 마지막 번호는 화면 목록에서 동적으로 계산한다 — 화면이 추가될 때
  // 경계가 하드코딩된 번호에 묶이면 새 화면의 이전/다음이 어긋난다.
  const 전체번호 = 화면목록.map((f) => f.slice(7, 9));
  const 마지막번호 = 전체번호[전체번호.length - 1];
  const 이전번호 = 번호 === '01' ? 마지막번호 : String(Number(번호) - 1).padStart(2, '0');
  const 다음번호 = 번호 === 마지막번호 ? '01' : String(Number(번호) + 1).padStart(2, '0');
  const 이전파일 = 화면목록.find((f) => f.slice(7, 9) === 이전번호);
  const 다음파일 = 화면목록.find((f) => f.slice(7, 9) === 다음번호);
  const 이전HTML = 이전파일 ? 이전파일.replace(/\.svg$/, '.html') : '';
  const 다음HTML = 다음파일 ? 다음파일.replace(/\.svg$/, '.html') : '';

  const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>화면 ${번호} · ${이름[번호]} — 지식 스튜디오 목업</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #1f2937;
         font-family: -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; }
  .bar { position: sticky; top: 0; z-index: 10;
         display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
         padding: 10px 16px; background: #111827; color: #e5e7eb; font-size: 13px; }
  .bar a { color: #93c5fd; text-decoration: none; }
  .bar a:hover { text-decoration: underline; }
  .bar .화면명 { color: #ffffff; font-weight: 700; font-size: 14px; }
  .bar .spacer { flex: 1; }
  .stage { display: flex; justify-content: center; padding: 16px; }
  .stage svg { max-width: 1280px; width: 100%; height: auto;
               box-shadow: 0 4px 24px rgba(0,0,0,.4); background: #ffffff; }
</style>
</head>
<body>
<div class="bar">
  <a href="INDEX.html">← 갤러리</a>
  <a href="NAV-MODEL.html">내비 모델</a>
  <a href="${목적지}" target="_blank">근거 문서 열기 ↗</a>
  <span class="spacer"></span>
  <span class="화면명">화면 ${번호} · ${이름[번호]}</span>
  <span class="spacer"></span>
  ${이전HTML ? `<a href="${이전HTML}">← 화면 ${이전번호}</a>` : ''}
  ${다음HTML ? `<a href="${다음HTML}">화면 ${다음번호} →</a>` : ''}
</div>
<div class="stage">
${svg원본}
</div>
</body>
</html>
`;

  const 출력파일 = 파일이름.replace(/\.svg$/, '.html');
  writeFileSync(join(목업디렉토리, 출력파일), html, 'utf8');
  console.log(`  완료   ${출력파일}`);
  생성++;
}

console.log(`\n생성 ${생성}건 / 전체 ${화면목록.length}종`);