'use client';

/**
 * «예시» 표시 공통 부품 (지시 403).
 *
 * 쓰임: 서버에 값이 없어 예시가 남는 자리에 붙인다 — 그 자리가 실제 값이
 * 아님을 사용자에게 알린다. 배치·크기·색(목업 모양)은 불변이고, 표시는
 * 알약 모양(글 11px, 배경 #f3f4f6, 글 #6b7280, 테두리 #e5e7eb, 둥근 모서리)으로
 * 붙이며 title·aria-label 로 «실제 값이 아닌 예시입니다» 를 알린다.
 *
 * 새 요청·새 엔드포인트는 만들지 않는다 — 표시만 한다.
 */

/** 예시 알약 한 개 — 예시가 있는 자리 바로 옆에 붙여 쓴다. */
export function MockNote() {
  return (
    <span
      data-mock-note="true"
      title="실제 값이 아닌 예시입니다"
      aria-label="실제 값이 아닌 예시입니다"
      style={{
        display: 'inline-block',
        fontSize: '11px',
        lineHeight: '16px',
        padding: '1px 8px',
        background: '#f3f4f6',
        color: '#6b7280',
        border: '1px solid #e5e7eb',
        borderRadius: '10px',
        verticalAlign: 'middle',
      }}
    >
      예시
    </span>
  );
}
