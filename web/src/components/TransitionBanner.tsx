'use client';

/**
 * 전환 중 배너 공용 컴포넌트 (화면 25) — 통합 모드 전환 중 검색 화면 등에 표시.
 * 규격: 목업 SCREEN-25-TRANSITION-BANNER, API 명세 §4.3 meta.transitioning.
 * 지시 34: 검색 응답 meta.transitioning이 true일 때 표시. 위치·문구는 목업대로.
 */

import { Stack, Text } from '@astryxdesign/core';
import Link from 'next/link';
import { SCREEN25_MOCK_PROGRESS_PILL } from '@/src/lib/mock/screen-25';

/**
 * 전환 중 배너 — transitioning이 true면 목업 문구대로 배너를 보여준다.
 * 목업: "통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)"
 *        "물리적 병합 완료 전까지 논리/물리 모드 결과를 병합하지 않습니다."
 */
export function TransitionBanner({ migrationId }: { migrationId?: string | null } = {}) {
  return (
    <Stack role="status" direction="horizontal" gap={3} style={{ background: '#fffbeb', border: '2px solid #f59e0b', borderRadius: '10px', padding: '16px 24px', alignItems: 'center', width: '988px', boxSizing: 'border-box' }}>
      <Stack aria-hidden="true" style={{ width: '28px', height: '28px', borderRadius: '50%', background: '#f59e0b', flex: '0 0 28px', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#ffffff', fontSize: '16px', fontWeight: 700, textAlign: 'center' }}>!</Text>
      </Stack>
      <Stack gap={1}>
        <Text style={{ color: '#92400e', fontSize: '14px', fontWeight: 700 }}>통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)</Text>
        <Text style={{ color: '#b45309', fontSize: '12px' }}>물리적 병합 완료 전까지 논리/물리 모드 결과를 병합하지 않습니다. 전환 완료 배너가 뜰 때까지 결과를 그대로 신뢰하지 마십시오.</Text>
      </Stack>
      {migrationId && typeof migrationId === 'string' && (<Link href={`/migration/${encodeURIComponent(migrationId)}`} data-testid="transition-progress-link" style={{ marginLeft: 'auto', flex: '0 0 auto', height: '26px', lineHeight: '24px', padding: '0 14px', borderRadius: '13px', background: '#ffffff', border: '1px solid #f59e0b', color: '#b45309', fontSize: '11px', textDecoration: 'none' }}>진행 상황 보기 →</Link>)}
      {/* 지시 327 (다): 목업 진행 알약 «진행 92% ·약 1분»(:15-16) — 전환 진행률·
          예상 시간을 주는 값이 없어 목업 글자 그대로 목 자료로 그린다. 목업 알약은
          단추 아닌 상태 표시라 무동작 글자다. 실제 «진행 상황 보기 →» 링크(지시
          286)는 별도 실제 요소라 그대로 둔다 — 링크 없으면 알약이 오른쪽 정렬. */}
      <Text data-mock="true" style={{ marginLeft: migrationId ? '8px' : 'auto', flex: '0 0 auto', height: '26px', lineHeight: '24px', padding: '0 14px', borderRadius: '13px', background: '#ffffff', border: '1px solid #f59e0b', color: '#b45309', fontSize: '11px', textAlign: 'center', minWidth: '120px' }}>{SCREEN25_MOCK_PROGRESS_PILL}</Text>
    </Stack>
  );
}
