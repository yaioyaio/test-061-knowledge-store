'use client';

/**
 * 온보딩 화면 (화면 26) — 최초 계정 생성.
 * 규격: 목업 SCREEN-26-ONBOARDING, API 명세 §5 (R-AUTH-5).
 * 계정(비밀번호 해시)은 app_user 테이블 행 1개 — 토큰과 같은 해시-전용 원칙.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { auth, ApiError, type Problem } from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';

/** 지시 125 결정 3: 서버 검사와 같은 최소 길이 — 화면 검사는 보조다. */
const MIN_PASSWORD = 8;

export default function OnboardingPage() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  // 지시 125 결정 2: 이미 계정이 있으면(setupRequired=false) 이 화면은 자리가
  // 아니다 — 로그인으로 보낸다. 계정이 없으면(true) 여기 남는다.
  // 조회 실패는 이동하지 않는다 — 계정 설정을 막지 않는 같은 원칙이다.
  useEffect(() => {
    let cancelled = false;
    auth
      .session()
      .then((s) => {
        if (!cancelled && !s.setupRequired) {
          router.replace('/login');
        }
      })
      .catch(() => {
        // 세션 조회 실패는 조용히 둔다 — 이 화면은 그대로 쓸 수 있다.
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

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
        // 지시 125 결정 3: 서버가 보낸 사유를 보여 준다. 고치기 전에는
        // '비밀번호는 8자 이상이어야 합니다.' 같은 detail 이 화면에 안 나오고
        // 일반 문구만 떴다 — 사용자가 뭘 고쳐야 하는지 알 수 없었다.
        // detail 이 없을 때만 기존 일반 문구를 쓴다.
        setError(await setupFailureMessage(res));
      }
    } catch (err) {
      setError(userMessage(err, '계정 설정에 실패했습니다.'));
    } finally {
      setLoading(false);
    }
  }

  const tooShort = password.trim().length < MIN_PASSWORD;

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
        {/* 지시 125 결정 3: 최소 길이 안내 — 서버 검사와 같은 8자. */}
        <Text color="secondary" size="xsm">
          비밀번호는 {MIN_PASSWORD}자 이상이어야 합니다.
        </Text>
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
            // 지시 125 결정 3: 8자 미만이면 누를 수 없다. 서버 검사는 그대로다 —
            // 화면 검사는 보조이고, 서버가 다른 사유로 거부하면 그 사유가 보인다.
            tooShort ||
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

/** 계정 설정 실패 시 보여 줄 문구를 고른다 (지시 125 결정 3).
 *
 *  서버 문제 응답의 detail 을 그대로 싣는다 — '비밀번호는 8자 이상이어야
 *  합니다.' 처럼 사용자가 뭘 고쳐야 하는지가 들어 있다. 저장소에 있는
 *  userMessage 방식을 쓴다(호스트 거부·스토어 잠김처럼 조치 문구가 있는
 *  코드는 그쪽이 이긴다). detail 이 없으면 기존 일반 문구를 쓴다.
 *
 *  본문을 읽으므로 한 번만 부른다 — 호출자가 본문을 이미 읽었으면
 *  비어 있는 응답이 오므로 그 경우에도 일반 문구가 나온다. */
async function setupFailureMessage(res: Response): Promise<string> {
  const fallback = '계정 설정에 실패했습니다.';
  try {
    const body = (await res.json()) as Problem;
    if (!body || typeof body !== 'object') {
      return fallback;
    }
    return userMessage(new ApiError(body), body.detail ?? fallback);
  } catch {
    // 본문이 JSON 이 아니거나 읽을 수 없으면 일반 문구.
    return fallback;
  }
}