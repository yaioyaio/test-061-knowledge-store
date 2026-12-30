import { describe, expect, it } from 'vitest';
import { bucketsArg, sortBucketEntries } from './browser-buckets';
describe('browser-buckets', () => {
  it('이름순·같은 이름은 id 순·빈 맵', () => {
    expect(sortBucketEntries({ b2: '나', b1: '가', a1: '나' })).toEqual([{ id: 'b1', name: '가' }, { id: 'a1', name: '나' }, { id: 'b2', name: '나' }]);
    expect(sortBucketEntries({})).toEqual([]);
  });
  it('bucketsArg', () => { expect(bucketsArg(null)).toBeUndefined(); expect(bucketsArg('b1')).toEqual(['b1']); });
});
