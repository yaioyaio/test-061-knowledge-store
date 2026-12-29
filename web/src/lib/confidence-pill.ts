/** 신뢰도 알약 색 (화면 06·07·21 공용). */
export function confidencePillColors(tag: string): { bg: string; color: string } {
  if (tag === 'EXTRACTED') return { bg: '#ecfdf5', color: '#047857' };
  if (tag === 'INFERRED') return { bg: '#fffbeb', color: '#b45309' };
  if (tag === 'AMBIGUOUS') return { bg: '#fef2f2', color: '#b91c1c' };
  return { bg: '#f3f4f6', color: '#4b5563' };
}
export function confidencePillStyle(tag: string): Record<string, string | number> {
  const { bg, color } = confidencePillColors(tag);
  return { background: bg, color, fontSize: '10px', height: '20px', borderRadius: '10px', padding: '0 12px', lineHeight: '20px', textAlign: 'center', display: 'inline-block' };
}
