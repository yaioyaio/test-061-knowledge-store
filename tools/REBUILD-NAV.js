/**
 * 목업 SVG의 전역 내비(좌측 220px)를 새 구조로 다시 그린다.
 *
 * 재편 근거 — 첫 사용자 흐름(생산 → 소비 → 관리):
 *   기존: 버킷 / 작업(통합 검색·검수 큐·그래프·위키·리포트·태그) / 관리(인제스트·…)
 *   문제: 인제스트가 최하단 "관리"에 있어 첫 사용자가 할 일이 묻히고,
 *         검수 큐가 인제스트보다 위에 있어 후속 작업이 선행 작업보다 앞선다.
 *   새:   버킷 / 넣기(인제스트·검수 큐) / 찾기(통합 검색·그래프·위키·리포트·태그) / 관리 / 알림
 *
 * 사용법: node tools/REBUILD-NAV.js [--dry] [파일...]
 *   인자 없으면 내비가 적용된 19종을 모두 처리한다.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 도구디렉토리 = join(현재경로, '..');
const MOCKUP_DIR = join(도구디렉토리, '..', 'docs', 'MOCKUPS');

// 내비 구조 — 그룹은 순서대로, 각 그룹의 항목은 표시 순서
// 카운트가 있는 항목은 우측 정렬 숫자를, 배지가 있는 항목은 붉은 배지를 그린다.
const 내비구조 = [
  {
    라벨: '버킷',
    항목: [
      { 키: '개요', 라벨: '개요' },
      { 키: '코드', 라벨: '코드 / 프로젝트', 카운트: '1,204' },
      { 키: '지식', 라벨: '지식 / 문서', 카운트: '356' },
      { 키: '개인', 라벨: '개인 노트', 카운트: '89' },
      { 키: '버킷추가', 라벨: '+ 버킷 추가', 추가행: true },
    ],
  },
  {
    라벨: '넣기',
    항목: [
      { 키: '인제스트', 라벨: '인제스트' },
      { 키: '검수큐', 라벨: '검수 큐', 배지: '12' },
    ],
  },
  {
    라벨: '찾기',
    항목: [
      { 키: '통합검색', 라벨: '통합 검색' },
      { 키: '그래프', 라벨: '그래프' },
      { 키: '위키', 라벨: '위키' },
      { 키: '리포트', 라벨: '리포트' },
      { 키: '태그', 라벨: '태그' },
    ],
  },
  {
    라벨: '관리',
    항목: [
      { 키: '버킷관리', 라벨: '버킷 관리' },
      { 키: '스토어', 라벨: '스토어' },
      { 키: '백업', 라벨: '백업 / 복원' },
      { 키: '설정', 라벨: '설정' },
    ],
  },
];

// 알림은 그룹 구분 없이 내비 최하단에 둔다 (요구사항 R-NAV-2: 알림은 별도 항목)
const 알림항목 = { 키: '알림', 라벨: '알림', 배지: '3' };

// 화면별 활성 항목 키. 내비가 없는 화면(예외)은 여기서 제외된다.
const 화면별활성 = {
  'SCREEN-01-WORKSPACE-OVERVIEW': '개요',
  'SCREEN-04-NOTE-EDITOR': '개인',
  'SCREEN-05-INGEST-STATUS': '인제스트',
  'SCREEN-07-UNIFIED-SEARCH': '통합검색',
  'SCREEN-17-NODE-DETAIL': '통합검색',
  'SCREEN-18-INTEGRATION-SETTINGS': '설정',
  'SCREEN-19-MIGRATION-STATUS': '설정',
  'SCREEN-20-REPO-INGEST': '인제스트',
  'SCREEN-06-REVIEW-QUEUE': '검수큐',
  'SCREEN-21-DOC-UPLOAD': '인제스트',
  'SCREEN-12-BUCKET-MANAGE': '버킷관리',
  'SCREEN-15-SETTINGS': '설정',
  'SCREEN-22-NODE-CONTEXT': '검수큐',
  'SCREEN-23-LINK-CREATE': '통합검색',
  'SCREEN-13-STORE-MANAGE': '스토어',
  'SCREEN-14-BACKUP-RESTORE': '백업',
  'SCREEN-08-GRAPH-EXPLORER': '그래프',
  'SCREEN-24-DATA-BROWSER': '그래프',
  'SCREEN-09-WIKI-VIEW': '위키',
  'SCREEN-10-GRAPH-REPORT': '리포트',
  'SCREEN-16-NOTIFICATIONS': '알림',
  'SCREEN-11-TAG-MANAGE': '태그',
};

// 내비 예외 — 열거된 화면만 내비가 없다 (요구사항 R-NAV-4)
const 내비예외 = [
  'SCREEN-25-TRANSITION-BANNER',  // 전환 배너 — 상태 오버레이
  'SCREEN-26-ONBOARDING',         // 온보딩 — 첫 실행 1회
  'SCREEN-27-BACKLINKS',          // 역링크 — 개체 상세 전폭
  'SCREEN-28-CODE-GRAPH',         // 코드 그래프 — 개체 상세 전폭
  'SCREEN-29-MOBILE-APP',         // 모바일 앱 — 하단 탭 대체
  'SCREEN-30-LOGIN',              // 로그인 — 인증 전 자동 표시 (§5.12)
];

// ── 좌표 계산 ────────────────────────────────────────────────────────────
// 헤더 아래부터 시작한다. 그룹 라벨과 항목 간격은 기존 목업 규격을 유지한다.
const 레이아웃 = {
  헤더끝: 48,
  첫라벨: 84,
  라벨후여백: 27,     // 그룹 라벨 → 첫 항목
  행간격: 30,
  추가행여백: 24,     // 일반 행 → "+ 버킷 추가"
  그룹전선여백: 15,   // 마지막 행 → 그룹 구분선
  선후라벨여백: 30,   // 구분선 → 다음 그룹 라벨
  알림전선여백: 17,
};

function 항목위치계산() {
  const 위치 = [];
  let y = 첫라벨시작;
  내비구조.forEach((그룹, 그룹인덱스) => {
    위치.push({ 유형: '라벨', 텍스트: 그룹.라벨, y });
    y += 라벨후여백;
    그룹.항목.forEach((항목, 항목인덱스) => {
      위치.push({ 유형: '항목', 항목, y });
      y += 항목.추가행 ? 라벨후여백 + 추가행여백 : 행간격;
    });
    // 마지막 그룹이 아니면 구분선
    if (그룹인덱스 < 내비구조.length - 1) {
      y += 그룹전선여백 - 행간격;
      위치.push({ 유형: '선', y });
      y += 선후라벨여백;
    }
  });
  위치.push({ 유형: '선', y: y + 알림전선여백 - 행간격 });
  위치.push({ 유형: '항목', 항목: 알림항목, y: y + 알림전선여백 - 행간격 + 행간격 });
  return 위치;
}

const 첫라벨시작 = 레이아웃.첫라벨;
const 라벨후여백 = 레이아웃.라벨후여백;
const 행간격 = 레이아웃.행간격;
const 추가행여백 = 레이아웃.추가행여백;
const 그룹전선여백 = 레이아웃.그룹전선여백;
const 선후라벨여백 = 레이아웃.선후라벨여백;
const 알림전선여백 = 레이아웃.알림전선여백;

// ── 내비 도형 생성 ───────────────────────────────────────────────────────
function 내비도형생성(활성키) {
  const 조각 = [];
  const 위치 = 항목위치계산();

  // 헤더(검은 배경 + 타이틀 2줄)는 원본을 유지한다.
  // 원본 헤더는 한 줄(y=30)에 "지식 스튜디오"와 워크스페이스명이 나란히 있는데,
  // 여기에 새 헤더를 또 그리면 텍스트가 중복되고 세로 위치도 어긋난다.
  // 따라서 헤더는 건드리지 않고 항목 영역만 다시 그린다.

  // 내비 패널 배경. 원본 19종에는 있으나 그래프·데이터·위키(20~22) 등 8종에는 없다.
  // 화면마다 보유 여부가 다르면 내비 재구성 후 패널 색이 달라지므로,
  // 기존 것을 지우고 이쪽에서 항상 그린다 (결정론적 출력).
  조각.push(`<rect x="0" y="48" width="220" height="752" fill="#ffffff"/>`);

  // 사이드바 오른쪽 경계선
  조각.push(`<line x1="220" y1="48" x2="220" y2="800" stroke="#d1d5db"/>`);

  for (const 의도된위치 of 위치) {
    if (의도된위치.유형 === '라벨') {
      조각.push(`<text x="20" y="${의도된위치.y}" fill="#9ca3af" font-size="11" font-weight="700">${의도된위치.텍스트}</text>`);
    } else if (의도된위치.유형 === '선') {
      조각.push(`<line x1="12" y1="${의도된위치.y}" x2="208" y2="${의도된위치.y}" stroke="#e5e7eb"/>`);
    } else {
      const 항목 = 의도된위치.항목;
      const 행y = 의도된위치.항목.추가행 ? 의도된위치.y - 4 : 의도된위치.y - 19;
      const 활성 = 항목.키 === 활성키;

      if (항목.추가행) {
        조각.push(`<text x="26" y="${의도된위치.y}" fill="#2563eb" font-size="12">${항목.라벨}</text>`);
        continue;
      }

      if (항목.키 === '개요') {
        // 개요는 버킷 그룹 첫 행 — 활성 배경은 행 높이에 맞춰 위에 그린다
      }

      // 활성 배경 + 좌측 막대 (요구사항 R-NAV-5 규격)
      if (활성) {
        조각.push(`<rect x="12" y="${행y}" width="196" height="28" rx="6" fill="#eff6ff"/>`);
        조각.push(`<rect x="12" y="${행y}" width="3" height="28" rx="1.5" fill="#2563eb"/>`);
      }

      const 텍스트색 = 활성 ? '#1d4ed8' : '#374151';
      const 글자굵기 = 활성 ? ' font-weight="600"' : '';
      조각.push(`<text x="26" y="${의도된위치.y}" fill="${텍스트색}" font-size="13"${글자굵기}>${항목.라벨}</text>`);

      if (항목.카운트) {
        조각.push(`<text x="200" y="${의도된위치.y}" fill="#9ca3af" font-size="11" text-anchor="end">${항목.카운트}</text>`);
      }
      if (항목.배지) {
        조각.push(`<rect x="176" y="${의도된위치.y - 13}" width="28" height="16" rx="8" fill="#fef2f2"/>`);
        조각.push(`<text x="190" y="${의도된위치.y - 1}" fill="#b91c1c" font-size="10" text-anchor="middle">${항목.배지}</text>`);
      }
    }
  }
  return 조각.join('\n');
}

// ── 기존 내비 영역 제거 ──────────────────────────────────────────────────
// 내비 요소는 x < 220 영역의 특정 패턴으로 식별한다. 본문은 x=252부터 시작하므로 겹치지 않는다.
function 기존내비제거(원본) {
  let 결과 = 원본;
  // 헤더 도형(검은 배경, 타이틀 2줄)은 제거 대상이 아니다 — 원본을 유지한다.
  const 제거패턴 = [
    /<line x1="220" y1="48" x2="220" y2="800"[^>]*\/>\n?/g,
    /<text x="20" y="\d+" fill="#9ca3af" font-size="11" font-weight="700">[^<]*<\/text>\n?/g,
    /<text x="26" y="\d+" fill="#374151" font-size="13"[^>]*>[^<]*<\/text>\n?/g,
    /<text x="26" y="\d+" fill="#1d4ed8" font-size="13"[^>]*>[^<]*<\/text>\n?/g,
    /<text x="26" y="\d+" fill="#2563eb" font-size="12"[^>]*>[^<]*<\/text>\n?/g,
    /<text x="200" y="\d+" fill="#9ca3af" font-size="11" text-anchor="end">[^<]*<\/text>\n?/g,
    /<rect x="176" y="\d+" width="28" height="16" rx="8" fill="#fef2f2"\/>\n?/g,
    /<text x="190" y="\d+" fill="#b91c1c" font-size="10" text-anchor="middle">[^<]*<\/text>\n?/g,
    /<rect x="12" y="\d+" width="196" height="28" rx="6" fill="#eff6ff"\/>\n?/g,
    /<rect x="12" y="\d+" width="3" height="28" rx="1.5" fill="#2563eb"\/>\n?/g,
    /<line x1="12" y1="\d+" x2="208" y2="\d+" stroke="#e5e7eb"\/>\n?/g,
    // 내비 패널 배경 — 내비도형생성에서 항상 다시 그린다 (원본 보유 여부 무관)
    /<rect y="48" width="220" height="\d+" fill="#ffffff"\/>\n?/g,
    /<rect x="0" y="48" width="220" height="\d+" fill="#ffffff"\/>\n?/g,
  ];
  for (const 패턴 of 제거패턴) 결과 = 결과.replace(패턴, '');
  return 결과;
}

// ── 새 내비 삽입 지점 ────────────────────────────────────────────────────
// SVG는 나중에 그린 요소가 위에 얹힌다. 내비를 <svg ...> 직후에 넣으면
// 전폭 본문 배경(<rect width="1280" height="800" fill="#eef1f5"/>)이 그 위에 그려져
// 내비가 통째로 가려진다 — 실제로 이 결함으로 내비가 화면에서 사라진 적이 있다.
// 따라서 내비는 전폭 배경과 상단바가 그려진 **뒤**, 본문 카드가 그려지기 **앞**에 넣는다.
// 본문은 항상 x=252에서 시작하므로, 첫 본문 요소를 기준으로 삼는다.
function 내비삽입(원본, 도형) {
  // 본문 첫 요소: x=252 또는 x=252 이후 좌표를 갖는 최초기 도형
  const 본문매치 = 원본.match(/<(rect|text|line|g|circle|path)[^>]*\bx="(?:2[5-9][0-9]|[3-9][0-9]{2}|[0-9]{4,})"/);
  if (!본문매치) throw new Error('본문 시작 요소를 찾지 못함');
  const 지점 = 본문매치.index;
  return 원본.slice(0, 지점) + 도형 + '\n' + 원본.slice(지점);
}

// ── 실행 ─────────────────────────────────────────────────────────────────
function 실행() {
  const 인자들 = process.argv.slice(2).filter((a) => a !== '--dry');
  const 시만 = process.argv.includes('--dry');

  let 대상 = 인자들.length
    ? 인자들.map((f) => resolve(f))
    : Object.keys(화면별활성).map((키) => join(MOCKUP_DIR, 키 + '.svg'));

  let 처리 = 0, 건너뜀 = 0;
  for (const 파일경로 of 대상) {
    const 이름 = basename(파일경로, '.svg');
    if (내비예외.includes(이름)) {
      console.log(`  건너뜀  ${이름}  (내비 예외 — R-NAV-4 열거)`);
      건너뜀++;
      continue;
    }
    const 활성키 = 화면별활성[이름];
    if (!활성키) {
      console.log(`  건너뜀  ${이름}  (활성 항목 미정의)`);
      건너뜀++;
      continue;
    }
    const 원본 = readFileSync(파일경로, 'utf8');
    const 정리된 = 기존내비제거(원본);
    const 도형 = 내비도형생성(활성키);
    const 최종 = 내비삽입(정리된, 도형);

    if (시만) {
      console.log(`  시만   ${이름}  (활성: ${활성키})`);
    } else {
      writeFileSync(파일경로, 최종, 'utf8');
      console.log(`  완료   ${이름}  (활성: ${활성키})`);
    }
    처리++;
  }

  console.log(`\n처리 ${처리}건, 건너뜀 ${건너뜀}건${시만 ? '  (시만 실행 — 파일 변경 없음)' : ''}`);
}

실행();
