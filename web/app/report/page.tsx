'use client';

/**
 * 리포트 화면 (화면 10) — 그래프 리포트 대시보드.
 * 규격: 목업 SCREEN-10-GRAPH-REPORT, API 명세 §4.4.
 * 핵심 개념·서브시스템·놀라운 연결·추천 질문 (R-VIS-5, 부록 C N18 선택).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Heading, Stack, Text } from '@astryxdesign/core';
import { report, ReportResponse, ApiError } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';

export default function ReportPage() {
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    report
      .get()
      .then((res) => {
        // 지시 52 — 응답이 객체가 아니면 빈 구조로 정규화돼 온다.
        // 칸이 하나도 없는 `{}` 는 '값이 없다'이므로 안내를 찍는다.
        if (!res) {
          setError('리포트를 불러오지 못했습니다.');
          return;
        }
        setData(res);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '리포트를 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>그래프 리포트</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {data && (
        <>
          <Stack gap={2}>
            <Heading level={2}>메타</Heading>
            <Text color="secondary">
              활성 버킷 {data.meta.bucketCount}개 · 위키 페이지 {data.meta.wikiCount}개
            </Text>
            <Text color="secondary" size="xsm">
              {data.meta.note}
            </Text>
          </Stack>

          <Stack gap={2}>
            <Heading level={2}>핵심 개념</Heading>
            {data.keyConcepts.length === 0 ? (
              <Text color="secondary">데이터 없음</Text>
            ) : (
              <Stack direction="horizontal" gap={2}>
                {data.keyConcepts.map((concept, idx) => (
                  <Badge key={idx} label={concept} />
                ))}
              </Stack>
            )}
          </Stack>

          <Stack gap={2}>
            <Heading level={2}>서브시스템</Heading>
            {data.subsystems.length === 0 ? (
              <Text color="secondary">데이터 없음</Text>
            ) : (
              <Stack direction="horizontal" gap={2}>
                {data.subsystems.map((sys, idx) => (
                  <Badge key={idx} label={sys} />
                ))}
              </Stack>
            )}
          </Stack>

          <Stack gap={2}>
            <Heading level={2}>놀라운 연결</Heading>
            {data.surprisingLinks.length === 0 ? (
              <Text color="secondary">데이터 없음</Text>
            ) : (
              <Stack gap={1}>
                {data.surprisingLinks.map((link, idx) => (
                  <Text key={idx}>{link}</Text>
                ))}
              </Stack>
            )}
          </Stack>

          <Stack gap={2}>
            <Heading level={2}>추천 질문</Heading>
            {data.questions.length === 0 ? (
              // 지시 38 D-30: 추천 질문은 LLM이 있어야 하므로 만들지 않았다.
              // 서버가 미지원/plaint 플래그를 주므로 '데이터 없음'보다 정확히 알린다.
              // 지어낸 질문·고정 문구 질문은 쓰지 않는다.
              <Text color="secondary">추천 질문은 아직 지원하지 않습니다</Text>
            ) : (
              <Stack gap={1}>
                {data.questions.map((q, idx) => (
                  <Text key={idx}>{q}</Text>
                ))}
              </Stack>
            )}
          </Stack>
        </>
      )}
    </Stack>
  );
}