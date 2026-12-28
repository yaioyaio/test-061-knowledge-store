'use client';

/**
 * 로그인 화면 (화면 30) — 비밀번호 입력 1개 + 로그인 버튼.
 * 규격: 목업 SCREEN-30-LOGIN, API 명세 §5 POST /auth/login.
 * 단일 사용자 — 계정 이름 없음, 비밀번호만.
 * 지시 43 D-36: 로그인 성공 직후 버킷 수로 온보딩 진입을 판정한다 —
 * GET /buckets 결과가 0개면 '/onboarding', 1개 이상이면 홈으로 보낸다.
 * 버킷 조회가 실패하면 홈으로 보낸다 (로그인을 막지 않는다).
 * 홈에서는 자동 이동하지 않는다 — 홈의 진입 링크는 유지.
 * 브라우저 저장소(localStorage 등)에 표시를 남기지 않는다.
 * 로그인 화면에 '다음 경로' 인자(next)가 있으면 그것이 우선이다 —
 * 같은 출처의 '/'로 시작하는 경로만 허용하고 '//' 로 시작하면 거부한다
 * (열린 리다이렉트 방지). 브라우저 저장소에 남은 next 값은 쓰지 않는다.
 */

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { auth, ApiError, buckets } from '@/src/lib/api';

/** 지시 43 D-36: 로그인 성공 뒤 '다음 경로'를 고른다. */
export function resolvePostLoginPath(
  next: string | null,
  bucketCount: number | null
): string {
  // 인자가 있으면 우선 — 같은 출처 경로만 허용 (열린 리다이렉트 방지).
  if (next !== null) {
    // '//' 로 시작하면 프로토콜 상대 주소(외부) — 거부하고 기본 판정으로 간다.
    if (next.startsWith('/') && !next.startsWith('//')) {
      return next;
    }
  }
  // 버킷 조회 실패(null)면 홈 — 로그인을 막지 않는다.
  if (bucketCount === null) {
    return '/';
  }
  return bucketCount === 0 ? '/onboarding' : '/';
}

/** 로그인 폼 본문 — useSearchParams 는 Suspense 경계 안에서만 쓴다 (정적 프리렌더링 요구). */
function LoginForm() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await auth.login(password);
      // 지시 43 D-36: 로그인 성공 직후에만 버킷 수로 판정한다.
      // 조회 실패는 홈으로 (로그인 성공을 뒤집지 않는다).
      let bucketCount: number | null = null;
      try {
        const res = await buckets.list();
        bucketCount = res.count;
      } catch {
        bucketCount = null;
      }
      router.push(
        resolvePostLoginPath(searchParams.get('next'), bucketCount)
      );
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        setError('비밀번호가 올바르지 않습니다.');
      } else {
        setError('로그인 중 오류가 발생했습니다.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Stack
      gap={4}
      vAlign="center"
      hAlign="center"
      style={{
        minHeight: '100vh',
        padding: 'var(--spacing-4)',
      }}
    >
      <Stack
        as="form"
        onSubmit={handleSubmit}
        gap={4}
        style={{ width: '20rem' }}
      >
        <Heading level={1}>지식 스튜디오</Heading>
        <Text color="secondary">비밀번호를 입력하세요.</Text>

        <TextInput
          type="password"
          label="비밀번호"
          value={password}
          onChange={(value) => setPassword(value)}
          hasAutoFocus
        />

        {error && (
          <Text color="accent" role="alert">
            {error}
          </Text>
        )}

        <Button
          type="submit"
          label={submitting ? '확인 중…' : '로그인'}
          isDisabled={submitting || password.length === 0}
        />
      </Stack>
    </Stack>
  );
}

export default function LoginPage() {
  // 지시 43 C4: useSearchParams 는 정적 프리렌더링에서 Suspense 경계
  // 안으로 해야 한다 (next build 오류 방지) — 동작은 그대로다.
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}