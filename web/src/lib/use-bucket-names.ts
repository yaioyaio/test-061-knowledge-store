// 버킷 ID → 이름 매핑 훅 (지시 81 D-67). 노드 상세·데이터 브라우저 화면이 같이 쓴다.
// 노드 상세 응답(GET /nodes/{gid})에는 버킷 이름이 없다 — 버킷 목록 조회로 푼다.
// 목록 조회는 best-effort: 실패해도 화면 표시는 계속되고, 목록에 없는 버킷은
// 화면에서 식별자로 대체한다(폴백은 호출하는 화면의 몫).

import { useEffect, useState } from 'react';

import { buckets } from './api';

export function useBucketNames(): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    buckets
      .list()
      .then((res) => {
        if (!active) return;
        const map: Record<string, string> = {};
        for (const b of res.items) map[b.id] = b.name;
        setNames(map);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return names;
}
