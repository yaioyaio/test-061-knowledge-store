/**
 * 목록 끝까지 받기(fetchAllPages) 단위 테스트 (지시 97 D-83 (다)①).
 *
 * 왜 별도 파일인가: 여섯 목록 연산의 동작을 지킨다. 서버가 한 쪽만 내보내도
 * 화면은 예전처럼 전부 받아야 하므로, 쪽을 이어 붙이는 이 도우미가 깨지면
 * 여러 화면이 조용히 잘린다. 실제 서버·네트워크는 부르지 않는다 — 쪽마다
 * 돌려줄 응답을 함수로 정한다.
 *
 * 확인하는 여섯:
 *   ① 한 쪽으로 끝남
 *   ② 세 쪽을 이어 붙임 (순서·건수)
 *   ③ hasMore가 참인데 nextCursor가 null — 오류를 던짐
 *   ④ 같은 커서가 되돌아오면 오류를 던짐
 *   ⑤ 쪽 수 상한(안전장치)
 *   ⑥ 중간 쪽에서 오류가 나면 그대로 던짐 (반쯤 받은 목록을 성공처럼 안 함)
 */

import { describe, expect, it } from 'vitest';

import { fetchAllPages, maxPages, PagingError, type PagingFields } from './api';

type Item = { id: string };
type Page = { items: Item[]; count: number } & PagingFields;

/** 한 쪽을 만드는 도우미. */
function page(ids: string[], more: boolean, cursor?: string): Page {
  return {
    items: ids.map((id) => ({ id })),
    count: ids.length,
    hasMore: more,
    nextCursor: more ? (cursor ?? `c-${ids[ids.length - 1]}`) : null,
  };
}

describe('fetchAllPages', () => {
  it('한 쪽으로 끝난다 — 두 번째 쪽은 부르지 않는다', async () => {
    let calls = 0;
    const out = await fetchAllPages<Item>(async () => {
      calls += 1;
      return page(['a', 'b'], false);
    });
    expect(calls).toBe(1);
    expect(out.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(out.count).toBe(2);
  });

  it('세 쪽을 순서대로 이어 붙인다', async () => {
    const seen: (string | undefined)[] = [];
    const out = await fetchAllPages<Item>(async ({ cursor }) => {
      seen.push(cursor);
      if (!cursor) return page(['a', 'b', 'c'], true);
      if (cursor === 'c-c') return page(['d', 'e', 'f'], true);
      return page(['g'], false);
    });
    // 첫 쪽에는 커서가 없다.
    expect(seen[0]).toBeUndefined();
    expect(seen.length).toBe(3);
    expect(out.items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(out.count).toBe(7);
    expect(out.hasMore).toBe(false);
  });

  it('hasMore가 참인데 nextCursor가 null이면 오류를 던진다', async () => {
    let calls = 0;
    // 잘못된 응답: 더 있다고 우기면서 커서는 없다 — 이어받을 길이 없다.
    // 여기서 멈추고 받은 만큼을 내보내면 목록이 잘린 채로 성공처럼 나가므로
    // 던진다 (지시 97 D-83 (다)①).
    await expect(
      fetchAllPages<Item>(async () => {
        calls += 1;
        return { items: [{ id: 'a' }], count: 1, hasMore: true, nextCursor: null };
      }),
    ).rejects.toThrow(PagingError);
    expect(calls).toBe(1);
  });

  it('같은 커서가 되돌아오면 오류를 던진다', async () => {
    let calls = 0;
    await expect(
      fetchAllPages<Item>(async () => {
        calls += 1;
        // 서버가 앞쪽을 계속 내보내는 고장 — 같은 커서로 같은 쪽이 온다.
        return page(['a', 'b'], true, 'same');
      }),
    ).rejects.toThrow(PagingError);
    expect(calls).toBe(2); // 첫 쪽 + 같은 커서가 온 쪽
  });

  it('쪽 수 상한에 닿으면 멈추고 오류를 던진다', async () => {
    let calls = 0;
    await expect(
      fetchAllPages<Item>(async () => {
        calls += 1;
        return page(['a'], true, `c${calls}`);
      }),
    ).rejects.toThrow(PagingError);
    expect(calls).toBe(maxPages);
  });

  it('중간 쪽에서 오류가 나면 그대로 던진다 — 반쯤 받은 목록을 내보내지 않는다', async () => {
    let calls = 0;
    await expect(
      fetchAllPages<Item>(async ({ cursor }) => {
        calls += 1;
        if (cursor) throw new Error('두 번째 쪽 실패');
        return page(['a'], true);
      }),
    ).rejects.toThrow('두 번째 쪽 실패');
    expect(calls).toBe(2);
  });
});
