'use client';

/**
 * 로그인 화면 (화면 30) — 비밀번호 입력 1개 + 로그인 버튼.
 * 규격: 목업 SCREEN-30-LOGIN, API 명세 §5 POST /auth/login.
 * 단일 사용자 — 계정 이름 없음, 비밀번호만.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { auth, ApiError } from '@/src/lib/api';

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await auth.login(password);
      router.push('/');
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