/**
 * 설정 화면(14)에 누락된 알림·세션 설정 섹션을 추가한다.
 *
 * 배경 — 문서 3종에 존재하나 화면에만 없는 설정 항목:
 *   - 알림 이력 보관 기간: 요구사항 R-NTF-4, API settings.notifications.retentionDays,
 *     DB 시드 notificationsRetentionDays — 화면 14에 없음
 *   - 세션 만료 시간: API §5 "미활동 30분(설정 가능)", DB 시드 sessionTimeoutMinutes — 없음
 *
 * 방식 — 기존 섹션 4("표시", 전폭 x=252 폭=988)를 3열로 재편:
 *   열1 표시  x=252 폭=316 (기존 내용 재배치)
 *   열2 알림  x=588 폭=316 (신규 — 보관 기간)
 *   열3 세션  x=924 폭=316 (신규 — 만료 시간)
 *   섹션 높이 110 유지 → 저장 버튼(y=660) 이하 불변.
 *
 * 사용법: node tools/ADD-SETTINGS-NOTIF-SESSION.js [--dry]
 *   재실행 안전 — 알림 열이 이미 있으면 건너뛴다.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const 현재경로 = fileURLToPath(import.meta.url);
const 파일경로 = join(dirname(현재경로), '..', 'docs', 'MOCKUPS', 'SCREEN-15-SETTINGS.svg');

const 시만 = process.argv.includes('--dry');
let 원본 = readFileSync(파일경로, 'utf8');

// 재실행 안전 — 새 섹션 제목 '표시 / 알림 / 세션'의 존재로 판정.
// 내비 항목 '알림'(x=26)과 혼동되지 않게 새 카드의 고유 문자열을 사용한다.
if (원본.includes('경과분은 DELETE /notifications/purge로 정리')) {
  console.log('  건너뜀  SCREEN-15-SETTINGS.svg  (알림·세션 열이 이미 있음)');
  process.exit(0);
}

// 기존 섹션 4 블록 교체 전후 확인용 매칭
const 섹션4regex = /  <!-- 섹션 4: 표시 -->\n(?:.*\n)*?  <!-- 저장 버튼 -->/;
const 매치전 = 원본.match(섹션4regex);
if (!매치전) {
  console.error('  실패: 섹션 4 블록을 찾지 못함');
  process.exit(1);
}

// 새 섹션 4: 표시 / 알림 / 세션 3열
// 스타일 기준 — 기존 섹션 카드: 컨테이너 fill #ffffff stroke #d1d5db, 라벨 #6b7280 12px,
// 입력 박스 fill #f9fafb stroke #d1d5db, 안내문 #9ca3af 11px
const 새섹션4 = `  <!-- 섹션 4: 표시 / 알림 / 세션 -->
  <rect x="252" y="520" width="316" height="110" rx="10" fill="#ffffff" stroke="#d1d5db"/>
  <text x="276" y="546" fill="#111827" font-size="13" font-weight="700">표시</text>
  <text x="276" y="570" fill="#6b7280" font-size="11">테마</text>
  <rect x="330" y="556" width="104" height="24" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <text x="382" y="572" fill="#374151" font-size="10" text-anchor="middle">시스템 따름 ▾</text>
  <text x="276" y="598" fill="#6b7280" font-size="11">검색 기본 정렬</text>
  <rect x="358" y="584" width="104" height="24" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <text x="410" y="600" fill="#374151" font-size="10" text-anchor="middle">신뢰도 순 ▾</text>
  <text x="276" y="620" fill="#9ca3af" font-size="9">안심 모드: AMBIGUOUS 기본 제외 (R-SEA-4)</text>
  <rect x="588" y="520" width="316" height="110" rx="10" fill="#ffffff" stroke="#d1d5db"/>
  <text x="612" y="546" fill="#111827" font-size="13" font-weight="700">알림</text>
  <text x="612" y="570" fill="#6b7280" font-size="11">이력 보관 기간</text>
  <rect x="712" y="556" width="104" height="24" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <text x="764" y="572" fill="#374151" font-size="10" text-anchor="middle">30일 ▾</text>
  <text x="612" y="598" fill="#9ca3af" font-size="9">경과분은 DELETE /notifications/purge로 정리</text>
  <text x="612" y="620" fill="#9ca3af" font-size="9">(R-NTF-4 · 알림은 파생물 — 재구축 가능 R-NTF-3)</text>
  <rect x="924" y="520" width="316" height="110" rx="10" fill="#ffffff" stroke="#d1d5db"/>
  <text x="948" y="546" fill="#111827" font-size="13" font-weight="700">세션</text>
  <text x="948" y="570" fill="#6b7280" font-size="11">만료 (미활동 후)</text>
  <rect x="1064" y="556" width="104" height="24" rx="6" fill="#f9fafb" stroke="#d1d5db"/>
  <text x="1116" y="572" fill="#374151" font-size="10" text-anchor="middle">30분 ▾</text>
  <text x="948" y="598" fill="#9ca3af" font-size="9">단일 사용자 세션 쿠키 (API §5)</text>
  <text x="948" y="620" fill="#9ca3af" font-size="9">로그인 화면은 인증 흐름의 일부 (28 참고)</text>
  <!-- 저장 버튼 -->`;

원본 = 원본.replace(섹션4regex, 새섹션4);

if (시만) {
  console.log('  시만    SCREEN-15-SETTINGS.svg  섹션 4 → 표시/알림/세션 3열 (쓰기 생략)');
} else {
  writeFileSync(파일경로, 원본, 'utf8');
  console.log('  완료    SCREEN-15-SETTINGS.svg  섹션 4 → 표시/알림/세션 3열');
}