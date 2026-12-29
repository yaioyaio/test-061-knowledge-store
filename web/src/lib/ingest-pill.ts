/** 인제스트 모드 알약 — 개요·버킷 관리에서 공용 (지시 135 D-120). */
export const INGEST_LABEL: Record<string, string> = {
  manual: '수동',
  semi_auto: '반자동',
  auto: '자동 인제스트',
};

/** 알약 색: 자동 #ecfdf5/#047857, 반자동 #fffbeb/#b45309, 그 밖 #f3f4f6/#4b5563. */
export function ingestPillStyle(mode: string): Record<string, string | number> {
  const base = { display: 'inline-block', width: 'fit-content', height: '22px', borderRadius: '11px', fontSize: '11px', padding: '0 12px', lineHeight: '22px', textAlign: 'center' };
  if (mode === 'auto') return { ...base, background: '#ecfdf5', color: '#047857' };
  if (mode === 'semi_auto') return { ...base, background: '#fffbeb', color: '#b45309' };
  return { ...base, background: '#f3f4f6', color: '#4b5563' };
}
