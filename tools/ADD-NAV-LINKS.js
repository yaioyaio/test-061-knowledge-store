/**
 * 내비 항목에 클릭 링크를 부여한다.
 *
 * 배경 — 조사 결과 정적 목업의 내비 항목에 앵커가 전혀 없어 브라우저에서
 * 목업 간 이동이 안 됐다. 문서에는 이미 "내비 항목"으로 정의돼 있으므로
 * 목업도 그 정의를 따라 링크를 갖도록 맞춘다 (문서-목업 SSOT 정합).
 *
 * 방식 — 내비 항목 라벨 텍스트(x=26, 비활성 색 #374151, font-size 13)를
 * <a href="대상화면.html" target="_blank">...</a> 로 통째로 감싼다.
 * 내비 패널 배경 rect는 앵커 밖으로 두어 렌더 결과를 바꾸지 않는다.
 * 텍스트 요소의 모든 속성(x·y·색)은 원본을 그대로 유지한다.
 *
 * 매핑 규칙:
 *   - 활성 항목(파란 텍스트 #1d4ed8)에는 링크를 걸지 않는다 — 제자리 화면 링크는 무의미.
 *   - "+ 버킷 추가"는 내비 항목이 아니다 (NAV-MODEL: 버킷 관리의 추가 동작 호출, 12px) — 제외.
 *   - 버킷 항목(개요·코드/프로젝트·지식/문서)은 목업이 화면 번호별로 고정돼 있어
 *     세 항목 모두 01로, 개인 노트는 02로 매핑한다.
 *
 * 재실행 안전 — 이미 <a>로 감싸진 텍스트는 직전 문자열이 '>'라 패턴에 걸리므로,
 * 매칭 직전이 '<a ...>'로 끝나는 경우 건너뛴다. 이 도구가 만든 앵커는
 * 정확히 그 형태다. 사용자가 직접 넣은 다른 앵커와 구분하기 위해, 대상이
 * 내비 매핑 표에 있는 화면이면 앵커 내부 텍스트로 판정하지 않고
 * 원본 텍스트 매칭 후 앵커 여부를 앞뒤로 확인한다.
 *
 * 사용법: node tools/ADD-NAV-LINKS.js [--dry]
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 목업디렉토리 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS');

const 시만 = process.argv.includes('--dry');

// 내비 항목 라벨 → 대상 화면 파일. NAV-MODEL.md 내비 항목 표와 동일해야 한다.
// 2026-12-26: 버킷 전용 화면(29·30) 작성에 따라 코드/지식 항목 대상을 갱신했다.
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

// 이미 앵커로 감싸진 내비 텍스트 (재실행 안전 판정용)
const 기감싼패턴 = /<a href="SCREEN-[^"]+" target="_blank"><text x="26" /g;

let 내비화면 = 0;
let 예외화면 = 0;
let 총추가링크 = 0;
let 전체건너뜀파일 = 0;

const 파일목록 = readdirSync(목업디렉토리)
  .filter((이름) => /^SCREEN-\d\d-[A-Z-]+\.svg$/.test(이름))
  .sort();

for (const 파일이름 of 파일목록) {
  const 파일경로 = join(목업디렉토리, 파일이름);
  const 원본 = readFileSync(파일경로, 'utf8');

  // 내비 블록 유무 — 내비 라벨 좌표(x=26)의 텍스트가 있으면 내비 화면으로 간주
  if (!/<text x="26" y="\d+"[^>]*>/.test(원본)) {
    예외화면 += 1;
    continue;
  }
  내비화면 += 1;

  // 이 파일에 이미 앵커가 몇 개 걸려 있는가 — 재실행 시 중복 방지
  const 기존앵커수 = (원본.match(기감싼패턴) || []).length;

  // 자기 화면 파일명 — 제자리 링크는 생략한다.
  const 자기파일 = 파일이름.replace(/\.svg$/, '.html');

  let 이번추가 = 0;
  // 원본 라벨 텍스트를 통째로 캡처해 속성을 보존한다.
  // 앵커로 이미 감싸진 경우(직전 문자열이 이 도구가 만든 앵커 끝)는 건너뛴다.
  const 갱신본 = 원본.replace(
    /(<a href="SCREEN-[^"]+" target="_blank">)?(<text x="26" y="\d+" fill="#374151" font-size="13">([^<]+)<\/text>)/g,
    (전체, 앞앵커, 텍스트요부, 라벨) => {
      if (앞앵커) return 전체; // 이미 감쌈 — 건드리지 않음
      const 대상 = 라벨대상이미지[라벨];
      if (!대상 || 대상 === 자기파일) return 전체;
      이번추가 += 1;
      return `<a href="${대상}" target="_blank">${텍스트요부}</a>`;
    },
  );

  총추가링크 += 이번추가;

  if (시만) {
    console.log(`  시만    ${파일이름}  링크 ${이번추가}건 (기존 앵커 ${기존앵커수}개)`);
  } else {
    writeFileSync(파일경로, 갱신본, 'utf8');
    console.log(`  완료    ${파일이름}  링크 ${이번추가}건 추가`);
  }
}

console.log(
  `합계: 내비 화면 ${내비화면}건 · 내비 예외 ${예외화면}건 · 링크 추가 ${총추가링크}건` +
  (시만 ? ' (시만 — 쓰기 생략)' : ''),
);