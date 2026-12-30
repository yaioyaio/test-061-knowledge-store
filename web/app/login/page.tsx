'use client';

/**
 * 로그인 화면 (화면 30) — 비밀번호 입력 1개 + 로그인 버튼.
 * 규격: 목업 SCREEN-30-LOGIN, API 명세 §5 POST /auth/login.
 * 단일 사용자 — 계정 이름 없음, 비밀번호만.
 * 지시 43 D-36: 로그인 성공 직후 온보딩 진입을 판정한다.
 * 지시 50 D-39: 판정 근거는 서버 설정의 onboarding.completed 와 버킷 수다 —
 * 미완료 + 버킷 0개 → '/onboarding', 그 외(완료·버킷 있음) → 홈.
 * 설정·버킷 조회가 실패하면 홈으로 보낸다 (로그인을 막지 않는다).
 * 미완료인데 버킷이 있으면(기존 사용자) 홈으로 보내고 그 자리에서 완료로 저장한다.
 * 홈에서는 자동 이동하지 않는다 — 홈의 진입 링크는 유지.
 * 브라우저 저장소(localStorage 등)에 표시를 남기지 않는다.
 * 로그인 화면에 '다음 경로' 인자(next)가 있으면 그것이 우선이다 —
 * 같은 출처의 '/'로 시작하는 경로만 허용하고 '//' 로 시작하면 거부한다
 * (열린 리다이렉트 방지). 브라우저 저장소에 남은 next 값은 쓰지 않는다.
 * 지시 100 D-86: 잠금 중 응답(429)은 Retry-After 초를 문구에 싣는다.
 */

import { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { auth, ApiError, buckets, settings } from '@/src/lib/api';
import { rateLimitedMessage, userMessage } from '@/src/lib/user-message';
import {
  SCREEN30_MOCK_TOPBAR_SUBTITLE,
  SCREEN30_MOCK_POLICY_LINES,
  SCREEN30_MOCK_FIRST_RUN,
  SCREEN30_MOCK_STATUS,
  SCREEN30_MOCK_DOC_LINK,
} from '@/src/lib/mock/screen-30';

/** 지시 43 D-36: 로그인 성공 뒤 '다음 경로'를 고른다.
 *  지시 50 D-39: 판정 근거를 '버킷 수'에서 '설정 완료 값 + 버킷 수'로 바꾼다 —
 *  온보딩을 끝냈는지의 권위는 서버 설정(onboarding.completed)이다.
 *    · 완료 + 버킷 0개 이상   → 홈
 *    · 미완료 + 버킷 0개      → 온보딩 (처음부터 하는 경우)
 *    · 미완료 + 버킷 1개 이상 → 홈 (기존 사용자 — 끌려가지 않게)
 *  설정 조회 실패(null)는 홈 — 로그인을 막지 않는다. */
export function resolvePostLoginPath(
  next: string | null,
  bucketCount: number | null,
  completed: boolean | null
): string {
  // 인자가 있으면 우선 — 같은 출처 경로만 허용 (열린 리다이렉트 방지).
  if (next !== null) {
    // '//' 로 시작하면 프로토콜 상대 주소(외부) — 거부하고 기본 판정으로 간다.
    if (next.startsWith('/') && !next.startsWith('//')) {
      return next;
    }
  }
  // 조회 실패(null)는 홈 — 로그인을 막지 않는다.
  if (bucketCount === null || completed === null) {
    return '/';
  }
  // 완료됐으면 홈. 미완료라도 버킷이 있으면 홈 (기존 사용자가 온보딩에 끌려가지 않게).
  if (completed || bucketCount > 0) {
    return '/';
  }
  return '/onboarding';
}

// 로컬 테스트용 임시 비밀번호 — 사용자 지시로 비밀번호 칸을 미리 채운다(지시 242). 운영 배포 전에 지운다.
const LOCAL_TEST_PASSWORD = 'studio-local-1229';

/** 로그인 폼 본문 — useSearchParams 는 Suspense 경계 안에서만 쓴다 (정적 프리렌더링 요구). */
function LoginForm() {
  const [password, setPassword] = useState(LOCAL_TEST_PASSWORD);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();

  // 지시 125 D-111 결정 2: 계정이 아직 없으면(setupRequired) 이 화면에 갈 길이
  // 없다 — 비밀번호를 눌러도 계정 생성을 할 수 없고 로그인만 시도한다.
  // 그래서 계정의 유무를 묻고 없으면 계정 설정 화면으로 보낸다.
  // 고치기 전에는 사용자가 주소창에 경로를 직접 쳐야만 계정 설정에 들어갈 수
  // 있었다. 조회 실패는 이동하지 않는다 — 로그인을 막지 않는 같은 원칙이다.
  useEffect(() => {
    let cancelled = false;
    auth
      .session()
      .then((s) => {
        if (!cancelled && s.setupRequired) {
          router.replace('/setup');
        }
      })
      .catch(() => {
        // 세션 조회 실패는 조용히 둔다 — 로그인 화면은 그대로 쓸 수 있다.
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await auth.login(password);
      // 지시 43 D-36·지시 50 D-39: 로그인 성공 직후에만 판정한다.
      // 조회 실패는 홈으로 (로그인 성공을 뒤집지 않는다).
      let bucketCount: number | null = null;
      let completed: boolean | null = null;
      try {
        const res = await buckets.list();
        bucketCount = res.count;
      } catch {
        bucketCount = null;
      }
      try {
        const cfg = await settings.get();
        completed = cfg.onboarding?.completed ?? null;
      } catch {
        completed = null;
      }

      const path = resolvePostLoginPath(searchParams.get('next'), bucketCount, completed);
      // 지시 50 D-39: 미완료인데 버킷이 있으면(기존 사용자) 홈으로 보내고
      // 그 자리에서 완료로 저장한다 — 다음 로그인 때 다시 물리지 않는다.
      // 저장이 실패해도 이동은 한다 (다음 로그인 때 다시 온보딩이 뜬다).
      if (path === '/' && completed === false && bucketCount !== null && bucketCount > 0) {
        try {
          await settings.update({ onboarding: { completed: true } });
        } catch {
          // 저장이 실패해도 홈으로 보낸다.
        }
      }
      router.push(path);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 401) {
        setError('비밀번호가 올바르지 않습니다.');
      } else if (
        err instanceof ApiError &&
        err.problem.status === 429
      ) {
        // 지시 100 D-86: 잠금 중에는 서버가 Retry-After 로 남은 초를 보낸다.
        // 그 값을 문구에 싣는다 — 헤더가 없으면 초 없이 문구만 (userMessage).
        setError(userMessage(err, rateLimitedMessage(err.problem.retryAfterSeconds)));
      } else if (err instanceof ApiError && err.problem.detail) {
        // 지시 65 D-51: 서버 detail 자리도 userMessage 로 합친다 —
        // 호스트 거부·스토어 잠김은 조치 문구가, 그 외는 detail 그대로.
        setError(userMessage(err, err.problem.detail));
      } else {
        setError(userMessage(err, '로그인 중 오류가 발생했습니다.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#eef1f5', display: 'flex', flexDirection: 'column' }}>
      {/* 상단 바 — 지시 295 (다): 목업 상단 바. 제목 «지식 스튜디오»는 (가) —
          카드 제목과 같은 글자가 이미 화면에 있고 «제목이 한 번만 있다» 시험
          (지시 179 AC)이 두 번째를 금지하므로 부제만 목업 모양으로 그린다. */}
      <div data-mock="true" style={{ background: '#111827', height: '48px', flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 20px' }}>
        <span aria-hidden="true" data-mock="true" style={{ color: '#ffffff', fontSize: '15px', fontWeight: 700, flex: '0 0 110px' }}>지식 스튜디오</span>
        <span data-mock="true" style={{ color: '#9ca3af', fontSize: '13px' }}>{SCREEN30_MOCK_TOPBAR_SUBTITLE}</span>
      </div>
      {/* 지시 349 화면 30 항목 1: 카드 위치 — 세로 가운데 정렬은 내용 높이에
          따라 카드가 움직인다(오류 상자 유무). 목업대로 위쪽 140px(상단 바 48
          + 92)에 고정하고 카드 높이는 최소 480px 로 한다. */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', gap: 'var(--spacing-4)', padding: '92px 16px 16px' }}>
      <Stack
        as="form"
        onSubmit={handleSubmit}
        gap={4}
        // 지시 369 화면 30: 실패 상태에서 카드 아랫변이 목업보다 약 20px 아래
        // (y≈641, 목업 620) — 아래 안쪽 여백만 20px 줄인다 (띠 자리 변경 없음).
        style={{ width: '400px', minHeight: '480px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '14px', padding: '40px 40px 20px' }}
      >
        <Heading level={1} style={{ color: '#111827', fontSize: '22px', fontWeight: 700, textAlign: 'center' }}>지식 스튜디오</Heading>
        <Text style={{ color: '#6b7280', fontSize: '13px', textAlign: 'center', marginBottom: '-4px' }}>로컬 서버에 로그인합니다</Text>
        <Stack style={{ borderTop: '1px solid #e5e7eb', marginTop: '0', marginBottom: '0' }} />
        <Text style={{ fontSize: '12px', color: '#6b7280', marginBottom: '-8px' }}>비밀번호</Text>
        <TextInput
          type="password"
          isLabelHidden
          label="비밀번호"
          value={password}
          onChange={(value) => setPassword(value)}
          hasAutoFocus
          controlStyle={{ height: '40px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px' }}
        />
        <Button
          type="submit"
          label={submitting ? '확인 중…' : '로그인'}
          isDisabled={submitting || password.length === 0}
          style={{ width: '100%', height: '40px', background: '#2563eb', color: '#ffffff', fontSize: '14px', fontWeight: 600, borderRadius: '6px', border: 'none', opacity: submitting || password.length === 0 ? 0.5 : 1, marginTop: '8px' }}
        />
        {error && (
          <Text role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '8px 12px', color: '#b91c1c', fontSize: '11px', textAlign: 'center', minHeight: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {error}
          </Text>
        )}
        <Stack gap={1} aria-label="로그인 정책 안내" style={{ marginTop: '8px' }}>
          <Text style={{ color: '#6b7280', fontSize: '11px' }}>· 서버 세션 쿠키 (HttpOnly · Secure · SameSite=Strict)</Text>
          <Text style={{ color: '#6b7280', fontSize: '11px' }}>· 미활동 30분 만료 — 설정에서 조정 (설정 · 세션)</Text>
          <Text style={{ color: '#6b7280', fontSize: '11px' }}>· 비밀번호는 사용자당 1개 — 단일 사용자 전제 (API §5)</Text>
          {/* 지시 295 (다): 목업 넷째·다섯째 줄 — 값·동작 없어 목 자료로 그린다. */}
          {SCREEN30_MOCK_POLICY_LINES.map((line) => (
            <span key={line} data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{line}</span>
          ))}
          <Text style={{ color: '#9ca3af', fontSize: '11px', textAlign: 'center', marginTop: '8px', whiteSpace: 'nowrap', letterSpacing: '-0.3px' }}>세션은 PostgreSQL app_session에 토큰 해시로만 보관됩니다 (DB §15)</Text>
        </Stack>
      </Stack>
      {/* 첫 실행 안내 — 지시 295 (다): 목업의 카드 아래 파란 상자. 값·동작 없어 목 자료. */}
      <div
        data-mock="true"
        style={{
          width: '320px',
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          borderRadius: '6px',
          padding: '0 4px',
          height: '36px',
          lineHeight: '34px',
          whiteSpace: 'nowrap',
          letterSpacing: '-0.2px',
          color: '#1d4ed8',
          fontSize: '11px',
          textAlign: 'center',
        }}
      >
        {SCREEN30_MOCK_FIRST_RUN}
      </div>
      </div>
      {/* 하단 상태 줄 — 지시 295 (다): 목업의 흰 상태 막대. «근거 문서 ↗»는
          눌러도 아무 일도 하지 않는 목 자료 단추. */}
      <div data-mock="true" style={{ background: '#ffffff', borderTop: '1px solid #d1d5db', minHeight: '32px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--spacing-2)', padding: '0 20px' }}>
        <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN30_MOCK_STATUS}</span>
        <button
          type="button"
          data-mock="true"
          style={{ background: 'none', border: 'none', color: '#1d4ed8', fontSize: '11px', cursor: 'pointer', padding: 0, flexShrink: 0, marginRight: '67px' }}
        >
          {SCREEN30_MOCK_DOC_LINK}
        </button>
      </div>
    </div>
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