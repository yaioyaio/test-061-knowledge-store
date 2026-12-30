export type TagOriginKind = 'manual' | 'auto' | 'mixed' | 'none';
export function tagOriginKind(manualCount: number | undefined, autoCount: number | undefined): TagOriginKind {
  const m = typeof manualCount === 'number' ? manualCount : 0;
  const a = typeof autoCount === 'number' ? autoCount : 0;
  if (m <= 0 && a <= 0) return 'none';
  if (m > 0 && a > 0) return 'mixed';
  return m > 0 ? 'manual' : 'auto';
}
export function tagOriginLabel(kind: TagOriginKind, manualCount?: number, autoCount?: number): string {
  if (kind === 'manual') return '수동';
  if (kind === 'auto') return '자동';
  if (kind === 'mixed') return `수동 ${manualCount} · 자동 ${autoCount}`;
  return '';
}
