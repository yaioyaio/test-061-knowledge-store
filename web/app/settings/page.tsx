'use client';

/**
 * 설정 화면 (화면 15) — 전체 설정 조회 + 주요 항목 편집.
 * 규격: 목업 SCREEN-15-SETTINGS, API 명세 §4.10 GET/PUT /settings.
 * 편집 가능: 알림 보관 기간, 세션 만료, 모호 노드 제외, LLM 엔드포인트.
 * 지시 39 H6: LLM 백엔드 상태 조회 + 연결 확인 추가 (목업 15의 '연결 테스트').
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Stack,
  Switch,
  Text,
  TextArea,
  TextInput,
} from '@astryxdesign/core';
import { SelectableCard } from '@astryxdesign/core/SelectableCard';
import { SelectableCardGroup } from '@astryxdesign/core/SelectableCardGroup';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';
import { RadioIndicator } from '@astryxdesign/core/Indicator';
import {
  settings,
  auth,
  Settings,
  LlmBackendStatus,
  LlmBackendTestResult,
  ApiError,
} from '@/src/lib/api';
import { knownUserMessage, rateLimitedMessage, userMessage } from '@/src/lib/user-message';
import {
  SCREEN15_MOCK_ACCOUNT_NOTES,
  SCREEN15_MOCK_DISPLAY_CARD,
  SCREEN15_MOCK_LLM_API_KEY_NOTE,
  SCREEN15_MOCK_MCP_CARD,
  SCREEN15_MOCK_NOTIFICATION_NOTES,
  SCREEN15_MOCK_STORAGE_CARD,
} from '@/src/lib/mock/screen-15';

/** 인제스트 제외 패턴 한도 (지시 114 D-100 2번) — 서버 검증(지시 113 D-99 5번)
 *  과 같은 숫자. 한 곳의 상수로 둔다: 화면도 같은 한도로 막고 같은 문구를 낸다. */
export const EXCLUDED_PATTERNS_MAX_COUNT = 50;
export const EXCLUDED_PATTERN_MAX_LEN = 200;
/** 저장 전 거절 안내 문구 — 항목 수·길이 검사를 한 곳에서 쓴다. */
export const EXCLUDED_PATTERNS_LIMIT_MESSAGE =
  '제외 패턴은 항목당 1줄, 최대 50개까지이며 각 패턴은 200자 이하여야 합니다.';

/** LLM 공급자 선택지 (지시 117 D-103 결정 1) — 서버 허용 셋과 같다. */
export const LLM_PROVIDERS = [
  { value: 'none', label: '사용 안 함' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'openai-compatible', label: 'OpenAI 호환' },
] as const;

/** 공급자별 모델명 안내 (결정 4). */
export const LLM_MODEL_HINTS: Record<string, string> = {
  none: 'LLM 추출을 쓰지 않습니다 — 문서는 추출 없이 올라갑니다',
  ollama: '비워 두면 백엔드 기본 모델을 씁니다.',
  'openai-compatible':
    '모델명을 반드시 입력하세요. API 키가 필요한 서비스는 지원하지 않습니다',
};

/** 저장 전 거절 안내 (결정 3) — 서버 Detail 과 같은 문구. */
export const LLM_PROVIDER_MODEL_REQUIRED_MESSAGE =
  '이 공급자는 모델명이 필요합니다.';

function llmProviderCardStyle(picked: boolean): React.CSSProperties {
  return {
    background: picked ? '#eff6ff' : '#ffffff',
    border: picked ? '2px solid #2563eb' : '1px solid #d1d5db',
    borderRadius: '10px',
    '--_card-ring': '0 0 transparent',
  } as React.CSSProperties;
}

function llmProviderRadioStyle(picked: boolean): React.CSSProperties {
  return {
    width: '18px',
    height: '18px',
    backgroundColor: '#ffffff',
    borderColor: picked ? '#2563eb' : '#9ca3af',
    borderWidth: '2px',
  };
}

export default function SettingsPage() {
  const [cfg, setCfg] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 비밀번호 변경 상태 (화면 15 계정 카드 — SDD §2.14)
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState(false);

  // LLM 백엔드 연결 확인 상태 (지시 39 H6).
  // 주소를 콘솔·저장소에 남기지 않는다 — 상태 불리언만 화면에 표시한다.
  const [llmStatus, setLlmStatus] = useState<LlmBackendStatus | null>(null);
  const [llmTesting, setLlmTesting] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<LlmBackendTestResult | null>(null);
  const [llmError, setLlmError] = useState<string | null>(null);

  // 인제스트 제외 패턴 편집 (지시 114 D-100 2번) — 여러 줄 입력, 한 줄에 하나.
  const [patternsText, setPatternsText] = useState<string | null>(null);
  const [patternsError, setPatternsError] = useState<string | null>(null);

  // LLM 공급자 선택 저장 전 거절 안내 (지시 117 D-103 결정 3).
  const [llmProviderError, setLlmProviderError] = useState<string | null>(null);

  const router = useRouter();

  useEffect(() => {
    settings
      .get()
      .then((loaded) => {
        setCfg(loaded);
        // 지시 114 D-100 2번: 저장된 패턴을 여러 줄 텍스트로 불러온다.
        setPatternsText((loaded['ingest.excludedPatterns'] ?? []).join('\n'));
      })
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '설정을 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));

    // 백엔드 상태는 설정 로드와 별개로 읽는다 — 실패해도 화면은 쓸 수 있다.
    settings
      .llmBackend()
      .then(setLlmStatus)
      .catch(() => {
        // 상태 조회 실패는 조용히 둔다 (연결 확인 버튼으로 재시도 가능).
      });
  }, [router]);

  /** 연결 확인 (지시 39 H6) — 결과를 상태 문구로만 보여 준다. */
  async function handleLlmTest() {
    setLlmTesting(true);
    setLlmError(null);
    setLlmTestResult(null);
    try {
      const res = await settings.llmBackendTest();
      setLlmTestResult(res);
      setLlmStatus((prev) =>
        prev ? { ...prev, reachable: res.reachable } : prev,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 186: 인제스트 화면과 같은 식 — detail 없으면 한국어 안내.
        setLlmError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '연결 확인에 실패했습니다.'),
        );
      } else {
        setLlmError(userMessage(err, '연결 확인에 실패했습니다.'));
      }
    } finally {
      setLlmTesting(false);
    }
  }

  /** 저장할 제외 패턴을 정리한다 (지시 114 D-100 2번): 빈 줄은 버리고
   *  앞뒤 공백을 뗀다. 한도(개수·길이)를 넘으면 null — 저장 전에 화면이 막는다. */
  function parsePatterns(): string[] | null {
    const lines = (patternsText ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    if (lines.length > EXCLUDED_PATTERNS_MAX_COUNT) return null;
    if (lines.some((line) => line.length > EXCLUDED_PATTERN_MAX_LEN)) return null;
    return lines;
  }

  async function handleSave() {
    if (!cfg) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    setPatternsError(null);
    setLlmProviderError(null);
    // 지시 117 D-103 결정 3: 공급자가 OpenAI 호환이고 모델명이 비어 있으면
    // 저장 전에 화면에서 막는다 — 서버도 같은 규칙으로 400 을 내지만
    // (결정 6), 화면에서 먼저 막아 불필요한 요청을 보내지 않는다.
    if (
      cfg.llmBackend.provider === 'openai-compatible' &&
      cfg.llmBackend.model.trim() === ''
    ) {
      setLlmProviderError(LLM_PROVIDER_MODEL_REQUIRED_MESSAGE);
      setSaving(false);
      return;
    }
    // 지시 114 D-100 2번: 한도를 넘으면 PUT 이 나가지 않고 안내 문구를 낸다.
    const patterns = parsePatterns();
    if (patterns === null) {
      setPatternsError(EXCLUDED_PATTERNS_LIMIT_MESSAGE);
      setSaving(false);
      return;
    }
    try {
      await settings.update({
        notifications: { retentionDays: cfg.notifications.retentionDays },
        search: { excludeAmbiguous: cfg.search.excludeAmbiguous },
        session: { timeoutMinutes: cfg.session.timeoutMinutes },
        llmBackend: cfg.llmBackend,
        'ingest.excludedPatterns': patterns,
      });
      setSaved(true);
    } catch (err) {
      // 서버 400 은 기존 설정 화면의 오류 표시 방식 그대로 (화면 상단 오류).
      setError(userMessage(err, '저장에 실패했습니다.'));
    } finally {
      setSaving(false);
    }
  }

  // 비밀번호 변경 (R-AUTH-6 — 성공 시 세션 만료, 재로그인 필요)
  // 지시 50 D-39: 온보딩 다시 보기 — 값을 false로 바꾸고 마법사로 간다.
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);

  /** 온보딩 다시 보기 (지시 50 D-39 — 한계 L9 해소).
   *  완료 값을 false로 되돌린 뒤 /onboarding 으로 이동한다.
   *  저장이 실패하면 이동하지 않고 알린다 (이동만 하면 다음에 또 끝난 것으로 보인다). */
  async function replayOnboarding() {
    setReplayBusy(true);
    setReplayError(null);
    try {
      await settings.update({ onboarding: { completed: false } });
      router.push('/onboarding');
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 186: 인제스트 화면과 같은 식 — detail 없으면 한국어 안내.
        setReplayError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '온보딩을 열지 못했습니다.'),
        );
      } else {
        setReplayError(userMessage(err, '온보딩을 열지 못했습니다.'));
      }
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleChangePassword() {
    if (!currentPw || !newPw) {
      setPwError('모든 필드를 입력하세요.');
      return;
    }
    if (newPw.length < 8) {
      setPwError('새 비밀번호는 8자 이상이어야 합니다.');
      return;
    }
    setPwSaving(true);
    setPwError(null);
    setPwSuccess(false);
    try {
      await auth.changePassword(currentPw, newPw);
      // 성공: 입력 칸 비우고, 성공 메시지 표시, 잠시 후 로그인으로
      setCurrentPw('');
      setNewPw('');
      setPwSuccess(true);
      setTimeout(() => router.push('/login'), 1500);
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 429) {
        // 지시 111 D-97: 비밀번호 변경의 현재 비밀번호 대조 실패도 로그인과
        // 같은 잠금 대상이 된다 — 로그인 화면과 같은 문구(남은 초)를 쓴다.
        setPwError(userMessage(err, rateLimitedMessage(err.problem.retryAfterSeconds)));
      } else if (err instanceof ApiError && err.problem.status === 401) {
        setPwError('현재 비밀번호가 올바르지 않습니다.');
      } else {
        setPwError(userMessage(err, '비밀번호 변경에 실패했습니다.'));
      }
      // 실패 시에도 새 비밀번호 칸 비우기 (보안)
      setNewPw('');
    } finally {
      setPwSaving(false);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  if (!cfg) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="accent" role="alert">
          {error ?? '설정을 불러오지 못했습니다.'}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap={5} style={{ padding: 'var(--spacing-4)' }}>
      <ScreenHeader title="설정" subtitle="LLM 백엔드 · 저장소 · 에이전트(MCP) · 데이터 위치 (Q3 확정: 웹 설정 화면 필수)" right={<Stack direction="horizontal" gap={2}><Button label="마이그레이션" style={{ height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => router.push('/migration')} /><Button label="통합 모드 설정" style={{ height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 12px' }} clickAction={() => router.push('/integration')} /></Stack>} />
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={3}>
        <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>LLM 백엔드</Text>
        <Text style={{ color: '#6b7280', fontSize: '12px' }}>문서·이미지 시맨틱 추출에만 사용 — 코드 파싱은 로컬 AST로 처리 (R-ING-2)</Text>
        {/* 공급자 선택 (지시 117 D-103 결정 1) — 목업 SCREEN-15 의 LLM 백엔드
            묶음에서 공급자 표시 자리(섹션 첫 줄의 '로컬 Ollama' 표시)에 둔다.
            선택 컴포넌트는 통합 화면(integration/page.tsx)이 쓰는 것과 같다. */}
        <SelectableCardGroup
          label="LLM 공급자"
          value={cfg.llmBackend.provider}
          onChange={(v) =>
            setCfg({
              ...cfg,
              llmBackend: { ...cfg.llmBackend, provider: v ?? 'none' },
            })
          }
          orientation="horizontal"
        >
          {LLM_PROVIDERS.map((p) => {
            const picked = cfg.llmBackend.provider === p.value;
            return (
              <SelectableCard
                key={p.value}
                value={p.value}
                label={p.label}
                style={llmProviderCardStyle(picked)}
                renderIndicator={(props) => (
                  <RadioIndicator {...props} style={llmProviderRadioStyle(picked)}>
                    {picked && <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#2563eb' }} />}
                  </RadioIndicator>
                )}
              >
                <Text weight="semibold" style={{ color: picked ? '#111827' : '#374151' }}>{p.label}</Text>
              </SelectableCard>
            );
          })}
        </SelectableCardGroup>
        <TextInput
          label="엔드포인트"
          value={cfg.llmBackend.endpoint}
          onChange={(value) =>
            setCfg({
              ...cfg,
              llmBackend: { ...cfg.llmBackend, endpoint: value },
            })
          }
        />
        {/* 모델명 — 지시 38 D-31. 안내 문구는 공급자별로 다르다 (지시 117 결정 4):
            Ollama 는 빈 값이면 기본 모델, OpenAI 호환은 모델명 필수(지시 116). */}
        <TextInput
          label="모델명"
          value={cfg.llmBackend.model}
          onChange={(value) =>
            setCfg({
              ...cfg,
              llmBackend: { ...cfg.llmBackend, model: value },
            })
          }
        />
        <Text color="secondary" size="xsm">
          {LLM_MODEL_HINTS[cfg.llmBackend.provider] ?? LLM_MODEL_HINTS.none}
        </Text>
        {llmProviderError && (
          <Text color="accent" role="alert">
            {llmProviderError}
          </Text>
        )}

        {/* LLM 백엔드 연결 확인 (지시 39 H6) — 목업 15의 '연결 테스트' 자리.
            주소를 콘솔·저장소에 남기지 않는다 — 상태만 표시한다.
            지시 117 결정 5: 공급자가 사용 안 함이면 확인할 대상이 없어
            버튼을 누를 수 없게 한다. */}
        <Stack direction="horizontal" gap={2}>
          <Button
            label={llmTesting ? '확인 중…' : '연결 확인'}
            isDisabled={llmTesting || cfg.llmBackend.provider === 'none'}
            style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', height: '30px', color: '#374151', fontSize: '12px' }}
            clickAction={handleLlmTest}
          />
          {llmStatus && (
            <Text color="secondary" size="xsm">
              상태: {llmStatus.configured ? '설정됨' : '미설정'} ·{' '}
              {llmStatus.reachable ? '연결됨' : '도달 불가'}
            </Text>
          )}
        </Stack>
        {llmTestResult && (
          <Text color="secondary" size="xsm">
            {llmTestResult.reachable
              ? '연결됩니다.'
              : '연결되지 않습니다. 엔드포인트와 프로바이더 설정을 확인하세요.'}
          </Text>
        )}
        {llmError && (
          <Text color="accent" role="alert">
            {llmError}
          </Text>
        )}
        {/* 지시 314 (다): 목업 LLM 카드 아래 각주 (SCREEN-15 :71) — 정적 경고 문구. */}
        <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN15_MOCK_LLM_API_KEY_NOTE}</Text>
        </Stack>
      </Card>
      {/* 지시 314 (다): 목업 «저장소 / 데이터 위치»·«에이전트 연동 (MCP)» 행 (SCREEN-15 :73-87) —
          스토어 루트·MCP 엔드포인트는 주는 API 가 없어 목업 글자·모양 그대로. «복사» 단추는 무동작. */}
      <Stack direction="horizontal" gap={5}>
        <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
          <Stack gap={2}>
            <Text data-mock="true" style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>{SCREEN15_MOCK_STORAGE_CARD.title}</Text>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN15_MOCK_STORAGE_CARD.rootLabel}</Text>
            <span style={{ background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', padding: '7px 14px', width: '340px' }}>
              <Text data-mock="true" style={{ color: '#111827', fontSize: '12px', fontFamily: 'monospace' }}>{SCREEN15_MOCK_STORAGE_CARD.rootValue}</Text>
            </span>
            <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN15_MOCK_STORAGE_CARD.note}</Text>
          </Stack>
        </Card>
        <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
          <Stack gap={2}>
            <Text data-mock="true" style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>{SCREEN15_MOCK_MCP_CARD.title}</Text>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN15_MOCK_MCP_CARD.endpointLabel}</Text>
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
              <span style={{ background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', padding: '7px 14px', width: '340px' }}>
                <Text data-mock="true" style={{ color: '#111827', fontSize: '12px', fontFamily: 'monospace' }}>{SCREEN15_MOCK_MCP_CARD.endpointValue}</Text>
              </span>
              <button
                type="button"
                data-mock="true"
                style={{ width: '60px', height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', cursor: 'pointer', flex: '0 0 60px' }}
              >
                {SCREEN15_MOCK_MCP_CARD.copyButton}
              </button>
            </Stack>
            <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN15_MOCK_MCP_CARD.note}</Text>
          </Stack>
        </Card>
      </Stack>
      {error && (<Text color="accent" role="alert">{error}</Text>)}
      {saved && <Text color="secondary">저장했습니다.</Text>}
      <Stack direction="horizontal" gap={5}>
      <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={2}>
        <Text weight="semibold">통합 모드</Text>
        <Text color="secondary">{cfg.integrationMode}</Text>
      </Stack>
      </Card>
      <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={3}>
        <Text weight="semibold">알림 보관 기간 (일)</Text>
        <TextInput
          label="보관 기간"
          value={String(cfg.notifications.retentionDays)}
          onChange={(value) => {
            const n = parseInt(value, 10);
            if (!Number.isNaN(n)) {
              setCfg({
                ...cfg,
                notifications: { retentionDays: n },
              });
            }
          }}
        />
        {/* 지시 314 (다): 목업 알림 카드 각주 2줄 (SCREEN-15 :103-104) — 정적 문구. */}
        {SCREEN15_MOCK_NOTIFICATION_NOTES.map((note) => (
          <Text key={note} data-mock="true" style={{ color: '#9ca3af', fontSize: '9px' }}>{note}</Text>
        ))}
      </Stack>
      </Card>
      </Stack>
      <Stack direction="horizontal" gap={5}>
      {/* 지시 314 (다): 목업 «표시» 카드 (SCREEN-15 :89-97) — 테마·검색 정렬은 주는 API 가
          없어 목업 글자·모양 그대로. «시스템 따름 ▾»·«신뢰도 순 ▾» 선택 상자는 무동작.
          목업 순서는 표시→알림→세션이지만 화면 알림 카드가 위 행 있어 표시를 세션 만료 행 앞에 둔다. */}
      <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={2}>
        <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', fontWeight: 700 }}>{SCREEN15_MOCK_DISPLAY_CARD.title}</Text>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', width: '82px' }}>{SCREEN15_MOCK_DISPLAY_CARD.themeLabel}</Text>
          <button
            type="button"
            data-mock="true"
            style={{ width: '104px', height: '24px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '10px', cursor: 'pointer', flex: '0 0 104px' }}
          >
            {SCREEN15_MOCK_DISPLAY_CARD.themeValue}
          </button>
        </Stack>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', width: '82px' }}>{SCREEN15_MOCK_DISPLAY_CARD.sortLabel}</Text>
          <button
            type="button"
            data-mock="true"
            style={{ width: '104px', height: '24px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '10px', cursor: 'pointer', flex: '0 0 104px' }}
          >
            {SCREEN15_MOCK_DISPLAY_CARD.sortValue}
          </button>
        </Stack>
        <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '9px' }}>{SCREEN15_MOCK_DISPLAY_CARD.note}</Text>
      </Stack>
      </Card>
      <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={3}>
        <Text weight="semibold">세션 만료 (분)</Text>
        {/* 지시 112 D-98 1번: 범위는 서버와 같은 1~1440 — 범위 밖 저장은
            서버가 400으로 거절하고, 저장된 이상값은 서버가 30분으로 본다. */}
        <TextInput
          label="만료 시간"
          value={String(cfg.session.timeoutMinutes)}
          onChange={(value) => {
            const n = parseInt(value, 10);
            if (!Number.isNaN(n)) {
              setCfg({
                ...cfg,
                session: { timeoutMinutes: n },
              });
            }
          }}
          status={
            cfg.session.timeoutMinutes < 1 || cfg.session.timeoutMinutes > 1440
              ? { type: 'error', message: '미활동 만료 한도는 1~1440분 사이여야 합니다.' }
              : undefined
          }
        />
        <Text color="secondary">
          로그인 후 이 시간 동안 활동이 없으면 세션이 만료됩니다.
        </Text>
      </Stack>
      </Card>
      </Stack>
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={3}>
        <Text weight="semibold">인제스트 제외 패턴</Text>
        <TextArea
          label="제외 패턴 (한 줄에 하나)"
          value={patternsText ?? ''}
          onChange={(value) => setPatternsText(value)}
          rows={5}
          placeholder={'예: dist\n*.min.js\ndraft-*'}
        />
        {patternsError && (
          <Text color="accent" role="alert">
            {patternsError}
          </Text>
        )}
        <Text color="secondary" size="xsm">
          .env, *.pem, *.key 등 시크릿 파일은 이 목록과 상관없이 항상 제외됩니다
        </Text>
      </Stack>
      </Card>
      <Stack direction="horizontal" gap={5}>
      <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Switch
        label="모호(AMBIGUOUS) 노드 검색 제외"
        value={cfg.search.excludeAmbiguous}
        onChange={(checked) =>
          setCfg({
            ...cfg,
            search: { excludeAmbiguous: checked },
          })
        }
      />

      <Button
        label={saving ? '저장 중…' : '저장'} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }}
        isDisabled={saving}
        clickAction={handleSave}
      />
      </Card>
      <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={3}>
        <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>계정</Text>
        {pwError && <Text color="accent" role="alert">{pwError}</Text>}
        {pwSuccess && <Text>비밀번호가 변경되었습니다. 잠시 후 로그인 화면으로 이동합니다.</Text>}
        <TextInput
          label="현재 비밀번호"
          type="password"
          value={currentPw}
          onChange={setCurrentPw}
        />
        <TextInput
          label="새 비밀번호 (8자 이상)"
          type="password"
          value={newPw}
          onChange={setNewPw}
        />
        <Button
          label={pwSaving ? '변경 중…' : '비밀번호 변경'} style={{ height: '30px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '12px', padding: '0 16px' }}
          isDisabled={pwSaving || !currentPw || !newPw}
          clickAction={handleChangePassword}
        />
        <Stack direction="horizontal" hAlign="between" style={{ borderTop: '1px solid #e5e7eb', paddingTop: '12px' }}>
          <Text style={{ color: '#6b7280', fontSize: '12px' }}>로그아웃</Text>
          <Button
            label="로그아웃"
            style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }}
            clickAction={async () => {
              await auth.logout();
              router.push('/login');
              router.refresh();
            }}
          />
        </Stack>
        {/* 지시 314 (다): 목업 세션·계정 카드 각주 2줄 (SCREEN-15 :116-117) — 정적 문구. */}
        {SCREEN15_MOCK_ACCOUNT_NOTES.map((note) => (
          <Text key={note} data-mock="true" style={{ color: '#9ca3af', fontSize: '9px' }}>{note}</Text>
        ))}
      </Stack>
      </Card>
      </Stack>
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
      <Stack gap={3}>
        <Text style={{ color: '#111827', fontSize: '14px', fontWeight: 700 }}>온보딩</Text>
        <Text color="secondary" size="sm">
          처음 사용될 때의 안내(온보딩 마법사)를 다시 볼 수 있습니다.
        </Text>
        {replayError && <Text color="accent" role="alert">{replayError}</Text>}
        <Button
          label={replayBusy ? '여는 중…' : '온보딩 다시 보기'} style={{ height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px', padding: '0 16px' }}
          isDisabled={replayBusy}
          clickAction={replayOnboarding}
        />
      </Stack>
      </Card>
    </Stack>
  );
}


