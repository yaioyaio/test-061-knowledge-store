/**
 * 내비에서 도달 불가하던 화면의 진입 버튼을 상위 화면에 넣는다.
 *
 * 검토에서 확인된 문제 — 내비 16개 항목 중 아래 화면으로 가는 경로가 없었다.
 *   화면 02 노트 편집      → 내비 "개인 노트"가 이 화면을 가리킨다 (내비로 해소)
 *   화면 09 저장소 인제스트 → 인제스트 상태 화면(03)에 진입 버튼 추가
 *   화면 12 문서 업로드     → 인제스트 상태 화면(03)에 진입 버튼 추가
 *   화면 06 통합 모드 설정  → 설정 화면(14)에 진입 버튼 추가
 *   화면 07 마이그레이션    → 설정 화면(14)에 진입 버튼 추가
 *   화면 17 수동 링크 생성   → 노드 상세 화면(05)에 진입 버튼 추가
 *   화면 21 데이터 브라우저  → 그래프 탐색기(20) 상단 툴바에 진입 버튼 추가
 *   화면 23 코드 그래프      → 그래프 탐색기(20) 상단 툴바에 진입 버튼 추가
 *
 * 사용법: node tools/ADD-ENTRY-BUTTONS.js [--dry]
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const MOCKUP_DIR = join(현재경로, '..', '..', 'docs', 'MOCKUPS');

// 본문 상단 여백 규격 (목업 공통): 제목 y=92, 본문 첫 카드 y=140
const 본문시작 = 140;
const 버튼높이 = 26;
const 버튼여백 = 8;
const 버튼세로 = 본문시작 - 버튼여백 - 버튼높이; // y=106 — 제목 아래, 본문 카드 위

/** 라벨 길이에 따른 버튼 폭. 한글 기준 글자당 약 12px + 좌우 여백 24. */
function 버튼폭(라벨) {
  let 폭 = 0;
  for (const 글자 of 라벨) 폭 += 글자.charCodeAt(0) > 127 ? 12 : 7;
  return 폭 + 24;
}

/** 우측 정렬로 버튼들을 배치한다. 우측 끝은 본문 카드 우변(1240)에 맞춘다. */
function 버튼조각목록(버튼들, 우측끝) {
  const 조각 = [];
  let x = 우측끝;
  for (let i = 버튼들.length - 1; i >= 0; i--) {
    const 버튼 = 버튼들[i];
    const 폭 = 버튼.폭 ?? 버튼폭(버튼.라벨);
    x -= 폭;
    const 주버튼 = 버튼.주 === true;
    조각.push(
      `<rect x="${x}" y="${버튼세로}" width="${폭}" height="${버튼높이}" rx="6" fill="${주버튼 ? '#2563eb' : '#ffffff'}"${주버튼 ? '' : ' stroke="#d1d5db"'} data-goto="${버튼.화면}"/>`
    );
    조각.push(
      `<text x="${x + 폭 / 2}" y="${버튼세로 + 버튼높이 / 2 + 4}" fill="${주버튼 ? '#ffffff' : '#374151'}" font-size="12" text-anchor="middle">${버튼.라벨}</text>`
    );
    x -= 버튼여백;
  }
  return 조각.join('\n');
}

// 화면별 진입 버튼. 우측 끝 1240은 본문 카드(252+988) 우변과 일치한다.
const 진입버튼 = {
  'SCREEN-05-INGEST-STATUS': {
    우측끝: 1240,
    버튼: [
      { 라벨: '문서 업로드', 화면: '12' },
      { 라벨: '저장소 연결', 화면: '09' },
    ],
  },
  'SCREEN-15-SETTINGS': {
    우측끝: 1240,
    버튼: [
      { 라벨: '마이그레이션', 화면: '07' },
      { 라벨: '통합 모드 설정', 화면: '06' },
    ],
  },
  'SCREEN-17-NODE-DETAIL': {
    // 좌측 카드 우변(712)이 아니라 본문 우변(1240)에 맞춘다.
    // 서브텍스트가 x=252에서 x≈705까지 이르므로 좌측 카드 위에 버튼을 두면 겹친다.
    우측끝: 1240,
    버튼: [{ 라벨: '수동 링크 생성', 화면: '17', 주: true }],
  },
};

/** 화면 20은 상단 툴바(y=80, 높이 24)에 뷰 전환 버튼을 넣는다. 기존 툴바 규격에 맞춘다. */
function 그래프툴버튼() {
  const 조각 = [];
  // 기존 툴바 마지막 버튼 "내보내기"는 x=1168 폭 76 (우변 1244).
  // 그 왼쪽 빈자리(x≈680~1080)에 두 버튼을 넣는다.
  const 툴버튼 = [
    { 라벨: '코드 그래프', 화면: '23', x: 900 },
    { 라벨: '데이터 브라우저', 화면: '21', x: 756 },
  ];
  for (const 버튼 of 툴버튼) {
    const 폭 = 버튼폭(버튼.라벨);
    조각.push(
      `<rect x="${버튼.x}" y="80" width="${폭}" height="24" rx="6" fill="#f9fafb" stroke="#d1d5db" data-goto="${버튼.화면}"/>`
    );
    조각.push(
      `<text x="${버튼.x + 폭 / 2}" y="96" fill="#374151" font-size="11" text-anchor="middle">${버튼.라벨}</text>`
    );
  }
  return 조각.join('\n');
}

function 실행() {
  const 시만 = process.argv.includes('--dry');
  let 처리 = 0;

  for (const [이름, 설정] of Object.entries(진입버튼)) {
    const 파일경로 = join(MOCKUP_DIR, `${이름}.svg`);
    const 원본 = readFileSync(파일경로, 'utf8');
    const 도형 = 버튼조각목록(설정.버튼, 설정.우측끝);
    // 상단 배지(통합 모드 표시) 직전, 즉 본문 최상단 그룹 뒤에 삽입한다.
    const 기준 = 원본.match(/(<text[^>]*x="1174"[^>]*>[^<]*<\/text>)/);
    if (!기준) {
      console.log(`  실패   ${이름}  (삽입 기준 텍스트를 찾지 못함)`);
      continue;
    }
    const 최종 = 원본.replace(기준[0], 기준[0] + '\n' + 도형);
    if (시만) {
      console.log(`  시만   ${이름}  (버튼 ${설정.버튼.length}개, y=${버튼세로})`);
    } else {
      writeFileSync(파일경로, 최종, 'utf8');
      console.log(`  완료   ${이름}  (버튼 ${설정.버튼.length}개)`);
    }
    처리++;
  }

  // 화면 20 — 툴바 버튼
  {
    const 파일경로 = join(MOCKUP_DIR, 'SCREEN-08-GRAPH-EXPLORER.svg');
    const 원본 = readFileSync(파일경로, 'utf8');
    const 도형 = 그래프툴버튼();
    const 기준 = 원본.match(/(<text[^>]*x="1174"[^>]*>[^<]*<\/text>)/);
    const 최종 = 원본.replace(기준[0], 기준[0] + '\n' + 도형);
    if (시만) {
      console.log('  시만   SCREEN-08-GRAPH-EXPLORER  (툴바 버튼 2개, y=80)');
    } else {
      writeFileSync(파일경로, 최종, 'utf8');
      console.log('  완료   SCREEN-08-GRAPH-EXPLORER  (툴바 버튼 2개)');
    }
    처리++;
  }

  console.log(`\n처리 ${처리}건${시만 ? '  (시만 실행 — 파일 변경 없음)' : ''}`);
}

실행();