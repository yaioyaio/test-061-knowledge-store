'use client';

/**
 * 전환 중 배너 공용 컴포넌트 (화면 25) — 통합 모드 전환 중 검색 화면 등에 표시.
 * 규격: 목업 SCREEN-25-TRANSITION-BANNER, API 명세 §4.3 meta.transitioning.
 * 지시 34: 검색 응답 meta.transitioning이 true일 때 표시. 위치·문구는 목업대로.
 */

import { Badge, Stack, Text } from '@astryxdesign/core';

/**
 * 전환 중 배너 — transitioning이 true면 목업 문구대로 배너를 보여준다.
 * 목업: "통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)"
 *        "물리적 병합 완료 전까지 논리/물리 모드 결과를 병합하지 않습니다."
 */
export function TransitionBanner() {
  return (
    <Stack
      gap={1}
      style={{
        border: '2px solid var(--color-warning)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--spacing-3)',
        backgroundColor: 'var(--color-warning-subtle)',
      }}
    >
      <Stack direction="horizontal" gap={2}>
        <Badge label="!" variant="warning" />
        <Text weight="semibold">
          통합 모드 전환 진행 중 — 검색 결과가 부분적일 수 있습니다 (R-INT-4)
        </Text>
      </Stack>
      <Text color="secondary" size="xsm">
        물리적 병합 완료 전까지 논리/물리 모드 결과를 병합하지 않습니다. 전환 완료 배너가 뜰 때까지 결과를 그대로 신뢰하지 마십시오.
      </Text>
    </Stack>
  );
}
