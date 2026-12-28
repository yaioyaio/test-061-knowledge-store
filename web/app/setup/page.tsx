'use client';

/**
 * 온보딩 화면 (화면 26) — 최초 계정 생성.
 * 규격: 목업 SCREEN-26-ONBOARDING, API 명세 §5 (R-AUTH-5).
 * 계정(비밀번호 해시)은 app_user 테이블 행 1개 — 토큰과 같은 해시-전용 원칙.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { userMessage } from '@/src/lib/user-message';

export default function OnboardingPage() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function handleSetup() {
    if (!password.trim() || password !== confirm) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: password.trim() }),
      });

      if (res.ok) {
        router.replace('/login');
      } else if (res.status === 409) {
        setError('계정이 이미 설정되어 있습니다. 로그인하세요.');
      } else {
        setError('계정 설정에 실패했습니다.');
      }
    } catch (err) {
      setError(userMessage(err, '계정 설정에 실패했습니다.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)', maxWidth: '28rem' }}>
      <Heading level={1}>지식 스튜디오 시작하기</Heading>

      <Text color="secondary">
        최초 1회 비밀번호를 설정합니다. 이 비밀번호로 로그인합니다.
      </Text>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      <Stack gap={3}>
        <TextInput
          label="비밀번호"
          type="password"
          value={password}
          onChange={setPassword}
          placeholder="비밀번호 입력"
        />
        <TextInput
          label="비밀번호 확인"
          type="password"
          value={confirm}
          onChange={setConfirm}
          placeholder="비밀번호 재입력"
        />
        <Button
          label={loading ? '설정 중…' : '계정 설정'}
          isDisabled={
            loading ||
            password.trim().length === 0 ||
            password !== confirm
          }
          clickAction={handleSetup}
        />
      </Stack>

      <Text color="secondary" size="xsm">
        계정은 로컬 저장소에 해시로 보관됩니다 (R-AUTH-3). 다른 기기에 노출되지 않습니다.
      </Text>
    </Stack>
  );
}