/**
 * 버킷별 전용 화면 2종(29 코드/프로젝트, 30 지식/문서)을 작성한다.
 *
 * 배경 — 내비 버킷 항목 3종(개요·코드/프로젝트·지식/문서)이 모두 SCREEN-01을
 * 가리키는 목업 한계로 인해 전용 페이지가 없어 사용자가 못 보는 상태였다.
 * 사용자 결정(2026-12-26): 버킷별 전용 화면 2종 작성.
 *
 * 방식 — 화면 01에서 내비 블록을 그대로 추출해 재사용하고,
 *   - 내비 활성 항목을 버킷 항목으로 교체 (개요 활성 → 코드/지식 활성)
 *   - 본문(버킷 카드 3종)을 버킷 대시보드 본문으로 교체
 *   - 기존 내비 링크 매핑(ADD-NAV-LINKS 규격)에 맞춰 재작성
 * 본문의 수치는 목업 데이터로 채운 정적 값이다.
 *
 * 사용법: node tools/BUILD-BUCKET-SCREENS.js [--dry]
 *   재실행 안전 — 대상 파일이 이미 있으면 건너뛴다.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');

const 시만 = process.argv.includes('--dry');

// ── 공통 내비 블록 재사용 — 화면 01에서 추출 ──────────────────────────────
const 화면01경로 = join(목업디렉토리, 'SCREEN-01-WORKSPACE-OVERVIEW.svg');
const 화면01 = readFileSync(화면01경로, 'utf8');
const 내비끝매치 = 화면01.indexOf('<!-- 본문 -->');
if (내비끝매치 < 0) {
  console.error('  실패: 화면 01에서 본문 주석을 찾지 못함');
  process.exit(1);
}
let 내비블록 = 화면01.slice(0, 내비끝매치);

// 내비 링크 매핑 — ADD-NAV-LINKS.js의 라벨대상이미지와 동일하되,
// 이번 화면들에서는 코드/지식 버킷 항목이 새 화면으로 향한다.
// 단, 내비 블록 안에서의 자기 화면 링크 판정은 각 파일 생성 후 보정한다.
const 라벨대상이미지 = {
  '개요': 'SCREEN-01-WORKSPACE-OVERVIEW.html',
  '코드 / 프로젝트': 'SCREEN-02-CODE-BUCKET.html',
  '지식 / 문서': 'SCREEN-03-KNOWLEDGE-BUCKET.html',
  '개인 노트': 'SCREEN-04-NOTE-EDITOR.html',
  '인제스트': 'SCREEN-05-INGEST-STATUS.html',
  '검수 큐': 'SCREEN-06-REVIEW-QUEUE.html',
  '통합 검색': 'SCREEN-07-UNIFIED-SEARCH.html',
  '그래프': 'SCREEN-08-GRAPH-EXPLORER.html',
  '위키': 'SCREEN-09-WIKI-VIEW.html',
  '리포트': 'SCREEN-10-GRAPH-REPORT.html',
  '태그': 'SCREEN-11-TAG-MANAGE.html',
  '버킷 관리': 'SCREEN-12-BUCKET-MANAGE.html',
  '스토어': 'SCREEN-13-STORE-MANAGE.html',
  '백업 / 복원': 'SCREEN-14-BACKUP-RESTORE.html',
  '설정': 'SCREEN-15-SETTINGS.html',
  '알림': 'SCREEN-16-NOTIFICATIONS.html',
};

// 활성 항목을 버킷 항목으로 전환 — 화면 01의 내비는 '개요'가 활성이다.
// 새 화면에서는 각 버킷 항목이 활성(배경+막대+파란 텍스트)이 되고 개요는 평문이 된다.
function 활성전환(내비, 활성키, 활성라벨) {
  let 결과 = 내비;
  // 1) 기존 개요 활성 해제 — 배경·막대 제거, 텍스트를 평문 색으로
  결과 = 결과.replace(
    /<rect x="12" y="92" width="196" height="28" rx="6" fill="#eff6ff"\/>\n/,
    '',
  );
  결과 = 결과.replace(
    /<rect x="12" y="92" width="3" height="28" rx="1\.5" fill="#2563eb"\/>\n/,
    '',
  );
  결과 = 결과.replace(
    /<text x="26" y="111" fill="#1d4ed8" font-size="13" font-weight="600">개요<\/text>/,
    '<text x="26" y="111" fill="#374151" font-size="13">개요</text>',
  );
  // 2) 개요에 링크 부여 (평문화됐으므로 일반 항목 처리)
  결과 = 결과.replace(
    /<text x="26" y="111" fill="#374151" font-size="13">개요<\/text>/,
    `<a href="${라벨대상이미지['개요']}" target="_blank"><rect x="12" y="92" width="196" height="28" fill="transparent"/><text x="26" y="111" fill="#374151" font-size="13">개요</text></a>`,
  );
  // 3) 새 활성 항목 — 배경+막대 삽입, 텍스트 파란색
  // 활성 라벨의 y는 기존 텍스트 위치를 그대로 사용한다 (행 간격 유지).
  const 라벨매치 = 결과.match(new RegExp(`<text x="26" y="(\\d+)" fill="#374151" font-size="13">${활성라벨}</text>`));
  if (!라벨매치) {
    console.error(`  실패: 활성 라벨을 찾지 못함 — ${활성라벨}`);
    process.exit(1);
  }
  const 기준y = 라벨매치[1];
  const 배경y = Number(기준y) - 19;
  결과 = 결과.replace(
    라벨매치[0],
    `<rect x="12" y="${배경y}" width="196" height="28" rx="6" fill="#eff6ff"/>\n<rect x="12" y="${배경y}" width="3" height="28" rx="1.5" fill="#2563eb"/>\n<text x="26" y="${기준y}" fill="#1d4ed8" font-size="13" font-weight="600">${활성라벨}</text>`,
  );
  // 활성 항목에는 링크를 달지 않는다 (NAV-MODEL.md 활성 상태 규칙).
  // 화면 01 원본 내비에서 추출한 항목은 앵커로 감싸져 있으므로 잔여 앵커를 푼다.
  결과 = 결과.replace(
    new RegExp(`<a href="[^"]+" target="_blank">(<rect x="12" y="${배경y}" width="196" height="28" fill="transparent"/>\\n?)?<rect x="12" y="${배경y}" width="196" height="28" rx="6" fill="#eff6ff"/>\\n<rect x="12" y="${배경y}" width="3" height="28" rx="1\\.5" fill="#2563eb"/>\\n<text x="26" y="${기준y}" fill="#1d4ed8" font-size="13" font-weight="600">${활성라벨}</text></a>`),
    `<rect x="12" y="${배경y}" width="196" height="28" rx="6" fill="#eff6ff"/>\n<rect x="12" y="${배경y}" width="3" height="28" rx="1.5" fill="#2563eb"/>\n<text x="26" y="${기준y}" fill="#1d4ed8" font-size="13" font-weight="600">${활성라벨}</text>`,
  );
  return 결과;
}

// 내비 블록 안의 평문 항목 텍스트에 링크+히트 영역 부여 (자기 화면 제외).
// 이미 앵커로 감싸진 항목(화면 01 원본에서 추출한 내비에는 링크가 이미 있다)은
// 건너뛴다. 판별은 앞문자가 '>'인 경우뿐 아니라, 라인이 공백으로 시작하는
// 경우(활성전환이 만든 활성 블록)도 포함해 명시적으로 처리한다.
function 링크부여(내비, 자기파일) {
  return 내비.replace(
    /(^|[^>])<text x="26" y="\d+" fill="#374151" font-size="13">([^<]+)<\/text>/g,
    (전체, 앞문자, 라벨) => {
      // 앞문자가 '>'이면 앵커 안의 텍스트 — 이미 링크된 항목이므로 건너뜀
      if (앞문자 === '>') return 전체;
      const 대상 = 라벨대상이미지[라벨];
      if (!대상 || 대상 === 자기파일) return 전체;
      // 활성 전환이 만든 활성 블록 안 텍스트(파란 직전 평문 잔여)도 제외 —
      // 활성 라벨은 이미 파란 텍스트로 바뀌어 이 패턴에 안 잡히므로
      // 실제로는 도달하지 않지만, 안전을 위해 자기 화면 링크만 이중 확인한다.
      const y매치 = 전체.match(/y="(\d+)"/);
      const 히트y = Number(y매치[1]) - 19;
      return `${앞문자}<a href="${대상}" target="_blank"><rect x="12" y="${히트y}" width="196" height="28" fill="transparent"/><text x="26" y="${y매치[1]}" fill="#374151" font-size="13">${라벨}</text></a>`;
    },
  );
}

// 하단 상태바 + 문서 링크 (화면 01 원본에서 추출)
const 상태바매치 = 화면01.indexOf('  <!-- 하단 상태바 -->');
if (상태바매치 < 0) {
  console.error('  실패: 화면 01에서 하단 상태바를 찾지 못함');
  process.exit(1);
}
const 상태바원본 = 화면01.slice(상태바매치);

// 화면별 근거 앵커 — BUILD-MOCKUP-HTML.js 근거 표와 동일 기준 (2026-12-27 실측 정합)
const 화면근거앵커 = {
  '01': '5.6-버킷-관리-및-삭제-정책-q1-확정',
  '02': 'c.5-버킷-대시보드-누락건-4차-점검-사용자-지적-반영-2026-12-26',
  '03': 'c.5-버킷-대시보드-누락건-4차-점검-사용자-지적-반영-2026-12-26',
};

// 문서 링크 앵커를 새 화면 기준으로 교체 (data-doc-link 번호 + 근거 앵커)
function 상태바재작성(상태바, 화면번호) {
  상태바 = 상태바.replace(/data-doc-link="\d+"/, `data-doc-link="${화면번호}"`);
  const 앵커 = 화면근거앵커[화면번호];
  if (앵커) {
    상태바 = 상태바.replace(
      /href="\.\.\/KNOWLEDGE-STUDIO-REQUIREMENTS\.html#[^"]+"/,
      `href="../KNOWLEDGE-STUDIO-REQUIREMENTS.html#${앵커}"`,
    );
  }
  return 상태바;
}

// ── 본문: 버킷 대시보드 ─────────────────────────────────────────────────
// 통계 카드 + 최근 작업 목록 구성. 수치는 목업 데이터(화면 01의 버킷 카드와 정합).

function 통계카드(x, 제목, 값, 부가, 색) {
  return `  <rect x="${x}" y="140" width="316" height="120" rx="10" fill="#ffffff" stroke="#d1d5db"/>
  <text x="${x + 24}" y="172" fill="#6b7280" font-size="12">${제목}</text>
  <text x="${x + 24}" y="208" fill="#111827" font-size="26" font-weight="700">${값}</text>
  <text x="${x + 24}" y="238" fill="${색}" font-size="11">${부가}</text>`;
}

function 작업행(y, 번호, 내용, 상태, 상태색) {
  return `  <rect x="252" y="${y}" width="988" height="52" rx="8" fill="#ffffff" stroke="#e5e7eb"/>
  <text x="276" y="${y + 22}" fill="#6b7280" font-size="11">${번호}</text>
  <text x="330" y="${y + 22}" fill="#111827" font-size="13">${내용}</text>
  <text x="330" y="${y + 40}" fill="#9ca3af" font-size="11">1:1:1 격리 · 스토어 재구축 없음 (R-BKT-1)</text>
  <rect x="1120" y="${y + 12}" width="100" height="24" rx="12" fill="${상태색}"/>
  <text x="1170" y="${y + 28}" fill="#ffffff" font-size="11" text-anchor="middle">${상태}</text>`;
}

const 본문29 = `  <!-- 본문 -->
  <text x="252" y="92" fill="#111827" font-size="20" font-weight="700">코드 / 프로젝트 버킷</text>
  <text x="252" y="116" fill="#6b7280" font-size="13">스토어: ws-local/code.rl · 자동 인제스트 · 코드 데이터 외부 전송 없음</text>
  <!-- 통계 카드 3종 -->
${통계카드(252, '노드', '1,204', '심볼 · 계약 · 리포지토리', '#047857')}
${통계카드(588, '엣지', '3,871', '호출 · 참조 · 계약 매칭', '#047857')}
${통계카드(924, '최종 인제스트', '2시간 전', '전체 성공 · 0건 경고', '#6b7280')}
  <!-- 인제스트 소스 -->
  <rect x="252" y="284" width="988" height="150" rx="10" fill="#ffffff" stroke="#d1d5db"/>
  <text x="276" y="316" fill="#111827" font-size="15" font-weight="700">연결 소스 (3)</text>
${작업행(330, '저장소 1', 'knowledge-store (이 저장소)', '동기화됨', '#059669')}
${작업행(388, '저장소 2', 'relate (외부 오픈소스)', '대기', '#6b7280')}
  <!-- 품질 게이트 안내 -->
  <rect x="252" y="458" width="988" height="72" rx="10" fill="#eff6ff" stroke="#bfdbfe"/>
  <text x="276" y="486" fill="#1d4ed8" font-size="12" font-weight="600">인제스트 품질 게이트 (R-ING-1)</text>
  <text x="276" y="506" fill="#1e40af" font-size="11">빌드 출력·반복 문서는 배제됩니다(.graphifyignore) · 시크릿 파일은 자동 스킵 · 코드 구조 그래프화는 자동·무료</text>
  <!-- 빠른 이동 -->
  <text x="252" y="570" fill="#111827" font-size="15" font-weight="700">이 버킷에서 자주 가는 곳</text>
  <rect x="252" y="586" width="240" height="44" rx="8" fill="#ffffff" stroke="#d1d5db"/>
  <text x="276" y="613" fill="#374151" font-size="13">그래프 탐색기 (코드 그래프 뷰)</text>
  <rect x="508" y="586" width="240" height="44" rx="8" fill="#ffffff" stroke="#d1d5db"/>
  <text x="532" y="613" fill="#374151" font-size="13">검수 큐 — 이 버킷 필터</text>
  <rect x="764" y="586" width="240" height="44" rx="8" fill="#ffffff" stroke="#d1d5db"/>
  <text x="788" y="613" fill="#374151" font-size="13">인제스트 상태 (03에서 소스 관리)</text>
`;

const 본문30 = `  <!-- 본문 -->
  <text x="252" y="92" fill="#111827" font-size="20" font-weight="700">지식 / 문서 버킷</text>
  <text x="252" y="116" fill="#6b7280" font-size="13">스토어: ws-local/knowledge.rl · 반자동 인제스트 · 시맨틱 추출 (로컬 Ollama)</text>
  <!-- 통계 카드 3종 -->
${통계카드(252, '노드', '356', '개념 · 결정 · 문서', '#047857')}
${통계카드(588, '엣지', '912', 'REFERENCES · DECIDES 등', '#047857')}
${통계카드(924, '최종 업로드', '어제', '문서 2건 · 이미지 1건 대기', '#6b7280')}
  <!-- 최근 업로드 -->
  <rect x="252" y="284" width="988" height="150" rx="10" fill="#ffffff" stroke="#d1d5db"/>
  <text x="276" y="316" fill="#111827" font-size="15" font-weight="700">최근 문서 (3)</text>
${작업행(330, '문서 1', '아키텍처-결정서.pdf', '추출 완료', '#059669')}
${작업행(388, '문서 2', '릴리즈-가이드.docx', '추출 중', '#2563eb')}
  <!-- 선별 인제스트 안내 -->
  <rect x="252" y="458" width="988" height="72" rx="10" fill="#eff6ff" stroke="#bfdbfe"/>
  <text x="276" y="486" fill="#1d4ed8" font-size="12" font-weight="600">선별적 시맨틱 추출 (R-ING-1)</text>
  <text x="276" y="506" fill="#1e40af" font-size="11">문서는 선별 업로드 · 추출 결과는 적재 전 미리보기로 검수 · AMBIGUOUS는 검수 큐로 (R-SEA-4)</text>
  <!-- 빠른 이동 -->
  <text x="252" y="570" fill="#111827" font-size="15" font-weight="700">이 버킷에서 자주 가는 곳</text>
  <rect x="252" y="586" width="240" height="44" rx="8" fill="#ffffff" stroke="#d1d5db"/>
  <text x="276" y="613" fill="#374151" font-size="13">노트 편집기 (개인 노트와 동일 규격)</text>
  <rect x="508" y="586" width="240" height="44" rx="8" fill="#ffffff" stroke="#d1d5db"/>
  <text x="532" y="613" fill="#374151" font-size="13">위키 뷰 (문서 개념 페이지)</text>
  <rect x="764" y="586" width="240" height="44" rx="8" fill="#ffffff" stroke="#d1d5db"/>
  <text x="788" y="613" fill="#374151" font-size="13">문서 업로드 (12에서 업로드)</text>
`;

const 상단바문구 = {
  '02': '코드 / 프로젝트 버킷',
  '03': '지식 / 문서 버킷',
};

const 신규화면 = [
  {
    파일: 'SCREEN-02-CODE-BUCKET.svg',
    번호: '02',
    활성키: '코드',
    활성라벨: '코드 / 프로젝트',
    본문: 본문29,
    상태바텍스트: '코드 / 프로젝트 버킷 (N22) · 스토어: ws-local/code.rl · 자동 인제스트',
  },
  {
    파일: 'SCREEN-03-KNOWLEDGE-BUCKET.svg',
    번호: '03',
    활성키: '지식',
    활성라벨: '지식 / 문서',
    본문: 본문30,
    상태바텍스트: '지식 / 문서 버킷 (N23) · 스토어: ws-local/knowledge.rl · 반자동 인제스트',
  },
];

for (const 화면 of 신규화면) {
  const 목적지 = join(목업디렉토리, 화면.파일);
  if (existsSync(목적지)) {
    console.log(`  건너뜀  ${화면.파일}  (이미 존재)`);
    continue;
  }

  // 내비 블록: 활성 전환 → 자기 화면 링크 제외용 임시 라벨로 링크 부여
  let 내비 = 활성전환(내비블록, 화면.활성키, 화면.활성라벨);
  내비 = 링크부여(내비, 화면.파일.replace(/\.svg$/, '.html'));

  // 상단 바 문구 교체 — 화면 01의 "워크스페이스: 내 워크스페이스" 자리
  내비 = 내비.replace(
    '<text x="130" y="30" fill="#9ca3af" font-size="13">워크스페이스: 내 워크스페이스</text>',
    `<text x="130" y="30" fill="#9ca3af" font-size="13">${상단바문구[화면.번호]}</text>`,
  );

  // 하단 상태바 — 원본에서 추출 후 상태 텍스트를 새 화면 것으로 교체
  let 상태바 = 상태바재작성(상태바원본, 화면.번호);
  상태바 = 상태바.replace(
    /<text x="20" y="788"[^>]*>[^<]*<\/text>/,
    `<text x="20" y="788" fill="#6b7280" font-size="11">${화면.상태바텍스트}</text>`,
  );

  const 전체 = 내비 + 화면.본문 + '\n' + 상태바;

  if (시만) {
    console.log(`  시만    ${화면.파일}  (쓰기 생략)`);
  } else {
    writeFileSync(목적지, 전체, 'utf8');
    console.log(`  완료    ${화면.파일}`);
  }
}