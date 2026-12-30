import { describe, expect, it } from 'vitest';
import { splitUploadFiles } from './upload-filter';
const f = (name: string) => ({ name });
describe('splitUploadFiles', () => {
  it('.md·.markdown·.txt 통과', () => { expect(splitUploadFiles([f('a.md'), f('b.markdown'), f('c.txt')]).accepted).toHaveLength(3); });
  it('대문자 .MD 통과', () => { expect(splitUploadFiles([f('A.MD')]).accepted).toHaveLength(1); });
  it('.pdf·확장자 없음 거부', () => { expect(splitUploadFiles([f('a.pdf'), f('noext')]).rejected).toHaveLength(2); });
  it('섞인 목록 순서 유지', () => { const r = splitUploadFiles([f('a.md'), f('b.pdf'), f('c.txt')]); expect(r.accepted.map((x) => x.name)).toEqual(['a.md', 'c.txt']); expect(r.rejected.map((x) => x.name)).toEqual(['b.pdf']); });
  it('빈 목록', () => { expect(splitUploadFiles([])).toEqual({ accepted: [], rejected: [] }); });
});
