import { describe, expect, it } from 'vitest';
import { tagOriginKind, tagOriginLabel } from './tag-origin';
describe('tagOrigin', () => {
  it('값 없음·0/0 → none', () => { expect(tagOriginKind(undefined, undefined)).toBe('none'); expect(tagOriginKind(0, 0)).toBe('none'); expect(tagOriginLabel('none')).toBe(''); });
  it('2/0 → manual, 0/3 → auto', () => { expect(tagOriginKind(2, 0)).toBe('manual'); expect(tagOriginLabel('manual')).toBe('수동'); expect(tagOriginKind(0, 3)).toBe('auto'); expect(tagOriginLabel('auto')).toBe('자동'); });
  it('2/3 → mixed', () => { expect(tagOriginKind(2, 3)).toBe('mixed'); expect(tagOriginLabel('mixed', 2, 3)).toBe('수동 2 · 자동 3'); });
});
