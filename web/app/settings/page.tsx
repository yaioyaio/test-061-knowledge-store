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

/** LLM 공급자 선택지 (지시 117 D-103 결정 1) — 서버 허용 셋과 같다.
 *  지시 378 화면 15: ollama 표시 글자를 목업대로 «로컬 Ollama»로 (저장 값
 *  'ollama'은 그대로 — 서버 허용 셋 유지). */
export const LLM_PROVIDERS = [
  { value: 'none', label: '사용 안 함' },
  { value: 'ollama', label: '로컬 Ollama' },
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

/** 공급자 카드 — 지시 339 항목 1: 테두리·바탕 없음(고른 강조는 라디오 색으로만,
 *  목업 SCREEN-15 :62-64 — 라디오 지름 16 + 파란 테두리 2px + 안쪽 점 8). */
function llmProviderCardStyle(picked: boolean): React.CSSProperties {
  return {
    background: 'transparent',
    border: 'none',
    padding: 0,
    minHeight: 0,
    '--_card-ring': picked ? 'none' : '0 0 transparent',
  } as React.CSSProperties;
}

function llmProviderRadioStyle(picked: boolean): React.CSSProperties {
  return {
    width: '16px',
    height: '16px',
    backgroundColor: '#ffffff',
    borderColor: picked ? '#2563eb' : '#9ca3af',
    borderWidth: '2px',
  };
}

/** 지시 378 화면 15: 공급자 카드 한 개 렌더 — 첫 줄 «로컬 Ollama»와 아래 줄
 *  «사용 안 함»·«OpenAI 호환»이 같은 모양을 쓴다. 고른 공급자 글자 옆에
 *  상태 알약(연결됨/도달 불가)을 붙인다 (지시 339 항목 1). */
function renderLlmProviderCard(
  p: (typeof LLM_PROVIDERS)[number],
  cfg: Settings,
  llmStatus: LlmBackendStatus | null,
) {
  const picked = cfg.llmBackend.provider === p.value;
  return (
    <SelectableCard
      key={p.value}
      value={p.value}
      label={p.label}
      style={llmProviderCardStyle(picked)}
      renderIndicator={(props) => (
        <RadioIndicator {...props} style={llmProviderRadioStyle(picked)}>
          {picked && <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#2563eb' }} />}
        </RadioIndicator>
      )}
    >
      <Stack direction="horizontal" gap={1} style={{ alignItems: 'center' }}>
        <Text weight="semibold" style={{ color: picked ? '#111827' : '#374151' }}>{p.label}</Text>
        {/* 지시 339 항목 1: 고른 공급자 옆 상태 알약 — «상태: 설정됨 ·
            도달 불가» 글(구현 전 390~395행)을 이 알약으로 옮긴다. */}
        {picked && llmStatus && (
          <span
            data-testid="llm-status-pill"
            style={{
              width: '60px',
              height: '18px',
              borderRadius: '9px',
              background: llmStatus.reachable ? '#ecfdf5' : '#fef2f2',
              color: llmStatus.reachable ? '#047857' : '#b91c1c',
              fontSize: '9px',
              lineHeight: '18px',
              textAlign: 'center',
              flex: '0 0 60px',
              /* 지시 382 화면 15: 글자 뒤 간격이 아니라 줄 안 고정 위치 —
                 «로컬 Ollama» 글자 끝(약 386)에서 왼쪽 끝 x≈420 로 (+34).
                 다른 선택지를 골랐을 때 알약이 그쪽 옆으로 가는 기존
                 동작은 유지한다 (고정 간격은 그대로). */
              marginLeft: '34px',
            }}
          >
            {llmStatus.reachable ? '연결됨' : '도달 불가'}
          </span>
        )}
      </Stack>
    </SelectableCard>
  );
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
  // 지시 339 항목 2: «세션 · 계정» 카드의 «변경하기» 단추로 비밀번호 입력 2칸을
  // 카드 아래에 펼친다 (목업 SCREEN-15 :100-104 — 기본은 접힌 상태).
  const [pwOpen, setPwOpen] = useState(false);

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
      <ScreenHeader title="설정" subtitle="LLM 백엔드 · 저장소 · 에이전트(MCP) · 데이터 위치 (Q3 확정: 웹 설정 화면 필수)" right={<Stack direction="horizontal" gap={2} style={{ alignItems: 'flex-end' }}><Button label="마이그레이션" style={{ width: '96px', padding: 0, height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => router.push('/migration')} /><Button label="통합 모드 설정" style={{ width: '110px', padding: 0, height: '26px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '12px' }} clickAction={() => router.push('/integration')} /></Stack>} />
      {/* 지시 339 항목 1: LLM 카드 한 줄 구성 — 목업 SCREEN-15 :57-71.
          라디오 줄(지름 16) + 고른 공급자 옆 상태 알약(60×18) + 엔드포인트/모델
          입력 한 줄(280/200) + «연결 테스트» 단추(100×30). 카드 패딩 20px 24px.
          지시 369 화면 15 항목 1: 패딩 «14px 24px 20px» (제목 161, 부제 190 예상). */}
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '14px 24px 20px' }}>
        <Stack gap={2}>
        <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>LLM 백엔드</Text>
        <Text style={{ color: '#6b7280', fontSize: '12px' }}>문서·이미지 시맨틱 추출에만 사용 — 코드 파싱은 로컬 AST로 처리 (R-ING-2)</Text>
        {/* 공급자 선택 (지시 117 D-103 결정 1) — 지시 339 항목 1: 한 줄 낮은
            라디오 줄로 (라벨 숨김, 카드 테두리 없음 — 고른 강조는 라디오 색으로만).
            고른 공급자 글자 옆에 상태 알약(연결됨/도달 불가)을 붙인다.
            지시 378 화면 15: «로컬 Ollama» 라디오를 맨 앞(원 중심 x≈292)으로.
            지시 382 화면 15: «사용 안 함»·«OpenAI 호환»을 아래 줄이 아니라
            같은 줄 오른쪽 빈 자리(상태 알약 오른쪽, x≈500)로 — LLM 카드 높이를
            목업(190)에 가깝게 되돌린다. 선택지는 지우지 않고 동작·저장 값은
            그대로. «로컬 Ollama» 알약은 글자 뒤 간격이 아니라 줄 안 고정 위치
            (왼쪽 끝 x≈420) — marginLeft 34 (비교 문서 «약 34px» 이동분). */}
        <SelectableCardGroup
          label="LLM 공급자"
          isLabelHidden
          value={cfg.llmBackend.provider}
          onChange={(v) =>
            setCfg({
              ...cfg,
              llmBackend: { ...cfg.llmBackend, provider: v ?? 'none' },
            })
          }
          orientation="horizontal"
          controlStyle={{ gap: '24px' }}
        >
          {[...LLM_PROVIDERS.filter((p) => p.value === 'ollama'),
            ...LLM_PROVIDERS.filter((p) => p.value !== 'ollama')]
            .map((p) => renderLlmProviderCard(p, cfg, llmStatus))}
        </SelectableCardGroup>
        {/* 지시 339 항목 1: 엔드포인트·모델 입력과 «연결 테스트» 단추를 한 줄로 —
            목업 SCREEN-15 :65-69 (입력 280×30 · 200×30, 단추 100×30).
            지시 348 화면 15 항목 2: 라벨 폭(72/32)과 «모델»·단추 왼쪽 여백 16px,
            입력 글자 고정폭 12px — 목업 가로 위치 맞춤. */}
        <Stack direction="horizontal" gap={3} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '12px', width: '72px', flex: '0 0 72px' }}>엔드포인트</Text>
          <div style={{ width: '280px' }}>
            <TextInput
              controlClassName="ks-input-mono" label="엔드포인트"
              isLabelHidden
              value={cfg.llmBackend.endpoint}
              onChange={(value) =>
                setCfg({
                  ...cfg,
                  llmBackend: { ...cfg.llmBackend, endpoint: value },
                })
              }
              controlStyle={{ background: '#f9fafb', height: '30px', fontFamily: 'monospace', fontSize: '12px' }}
            />
          </div>
          <Text style={{ color: '#6b7280', fontSize: '12px', marginLeft: '16px', width: '32px', flex: '0 0 32px' }}>모델</Text>
          <div style={{ width: '200px' }}>
            {/* 모델명 — 지시 38 D-31. 안내 문구는 공급자별로 다르다 (지시 117 결정 4):
                Ollama 는 빈 값이면 기본 모델, OpenAI 호환은 모델명 필수(지시 116).
                지시 339 항목 1: 안내 글은 모델 입력의 placeholder 로 옮긴다. */}
            <TextInput
              controlClassName="ks-input-model" label="모델명"
              isLabelHidden
              placeholder={LLM_MODEL_HINTS[cfg.llmBackend.provider] ?? LLM_MODEL_HINTS.none}
              value={cfg.llmBackend.model}
              onChange={(value) =>
                setCfg({
                  ...cfg,
                  llmBackend: { ...cfg.llmBackend, model: value },
                })
              }
              controlStyle={{ background: '#f9fafb', height: '30px', fontFamily: 'monospace', fontSize: '12px' }}
            />
          </div>
          {/* 연결 테스트 (지시 39 H6) — 지시 339 항목 1: 글자를 목업대로 «연결 테스트».
              주소를 콘솔·저장소에 남기지 않는다 — 상태는 위 알약이 표시한다.
              지시 117 결정 5: 공급자가 사용 안 함이면 버튼을 누를 수 없게 한다. */}
          <Button
            label={llmTesting ? '확인 중…' : '연결 테스트'}
            isDisabled={llmTesting || cfg.llmBackend.provider === 'none'}
            style={{ marginLeft: '16px', width: '100px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', height: '30px', color: '#374151', fontSize: '12px', flex: '0 0 100px' }}
            clickAction={handleLlmTest}
          />
        </Stack>
        {llmProviderError && (
          <Text color="accent" role="alert">
            {llmProviderError}
          </Text>
        )}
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
        {/* 지시 314 (다): 목업 LLM 카드 아래 각주 (SCREEN-15 :71) — 정적 경고 문구.
            지시 369 화면 15 항목 1: 각주 위 여백 8px (목업 각주 297~306). */}
        <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px', marginTop: '8px' }}>{SCREEN15_MOCK_LLM_API_KEY_NOTE}</Text>
        </Stack>
      </Card>
      {/* 지시 314 (다): 목업 «저장소 / 데이터 위치»·«에이전트 연동 (MCP)» 행 (SCREEN-15 :73-87) —
          스토어 루트·MCP 엔드포인트는 주는 API 가 없어 목업 글자·모양 그대로. «복사» 단추는 무동작.
          지시 339 항목 5: 카드 패딩 '24px' → '20px 24px' (목업 높이 150 맞춤). */}
      <Stack direction="horizontal" gap={5}>
        <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 24px' }}>
          <Stack gap={2}>
            <Text data-mock="true" style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>{SCREEN15_MOCK_STORAGE_CARD.title}</Text>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN15_MOCK_STORAGE_CARD.rootLabel}</Text>
            <span style={{ background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', padding: '7px 14px', width: '340px' }}>
              <Text data-mock="true" style={{ color: '#111827', fontSize: '12px', fontFamily: 'monospace' }}>{SCREEN15_MOCK_STORAGE_CARD.rootValue}</Text>
            </span>
            <Text data-mock="true" style={{ color: '#9ca3af', fontSize: '11px' }}>{SCREEN15_MOCK_STORAGE_CARD.note}</Text>
          </Stack>
        </Card>
        <Card data-testid="settings-card" width={484} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 24px' }}>
          <Stack gap={2}>
            <Text data-mock="true" style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>{SCREEN15_MOCK_MCP_CARD.title}</Text>
            <Text data-mock="true" style={{ color: '#6b7280', fontSize: '12px' }}>{SCREEN15_MOCK_MCP_CARD.endpointLabel}</Text>
            {/* 지시 369 화면 15 항목 2: 안쪽 주소 상자가 36px 라 24px 로 묶으면
                각주가 딸려 올라온다 — 묶음 높이를 36px 로 (각주 468 예상). */}
            <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', height: '36px' }}>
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
      {/* 지시 339 항목 2: 셋째 줄 — 목업대로 폭 316 카드 3개 «표시»«알림»
          «세션 · 계정» (SCREEN-15 :89-118). 목업에 없는 «통합 모드» 카드는
          지웠다(오른쪽 위 «통합 모드 설정» 단추가 같은 일을 한다). 실제 기능
          카드(인제스트 제외 패턴·모호 노드 검색 제외·온보딩 다시 보기)는
          «저장» 단추 아래 «고급» 구역으로 내린다 (지시 339 본문). */}
      {/* 지시 348 화면 15 항목 1(가): 세로 정렬 — 가장 높은 카드에 맞춰 늘리지 않는다.
          지시 382 화면 15: «표시»와 «알림»은 아래 끝을 같은 줄에 맞춘다 — 두 카드만
          감싼 가로 Stack(기본 alignItems: stretch)으로 같은 높이로. «세션 · 계정»
          카드(더 높음)는 늘리지 않는다. */}
      <Stack direction="horizontal" gap={5} style={{ alignItems: 'flex-start' }}>
      <Stack direction="horizontal" gap={5} style={{ alignItems: 'stretch' }}>
      {/* 지시 314 (다): 목업 «표시» 카드 (SCREEN-15 :89-97) — 테마·검색 정렬은 주는 API 가
           없어 목업 글자·모양 그대로. «시스템 따름 ▾»·«신뢰도 순 ▾» 선택 상자는 무동작.
           지시 339 항목 2: 둘째 줄 라벨 폭 82px → 첫 줄 «테마»는 54px. */}
      <Card data-testid="settings-card" width={316} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '10px 24px' }}>
      {/* 지시 348 화면 15 항목 1(나): 카드 안 줄 간격 5px, 제목 아래 3px — 목업 높이 110. */}
      <Stack style={{ gap: '5px' }}>
        <Text data-mock="true" style={{ color: '#111827', fontSize: '13px', fontWeight: 700, marginBottom: '3px' }}>{SCREEN15_MOCK_DISPLAY_CARD.title}</Text>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text data-mock="true" style={{ color: '#6b7280', fontSize: '11px', width: '54px' }}>{SCREEN15_MOCK_DISPLAY_CARD.themeLabel}</Text>
          <button
            type="button"
            data-mock="true"
            style={{ width: '104px', height: '24px', background: '#f9fafb', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '10px', cursor: 'pointer', flex: '0 0 104px' }}
          >
            {SCREEN15_MOCK_DISPLAY_CARD.themeValue}
          </button>
        </Stack>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center', height: '24px' }}>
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
      {/* 지시 339 항목 2 ②: «알림» 카드 — 제목 «알림»(13px 700), 한 줄에
          «이력 보관 기간» 라벨 + 폭 104·높이 24 입력(값 뒤 «일»). 각주 2줄 그대로. */}
      <Card data-testid="settings-card" width={316} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '10px 24px' }}>
      {/* 지시 348 화면 15 항목 1(나): 카드 안 줄 간격 5px, 제목 아래 3px — 목업 높이 110. */}
      <Stack style={{ gap: '5px' }}>
        <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700, marginBottom: '3px' }}>알림</Text>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '11px', flex: '0 0 92px' }}>이력 보관 기간</Text>
          <div style={{ width: '104px' }}>
            <TextInput
              controlClassName="ks-input-numeric" label="보관 기간"
              isLabelHidden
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
              controlStyle={{ background: '#f9fafb', height: '24px', fontSize: '11px', padding: '0 8px' }}
            />
          </div>
          <Text style={{ color: '#374151', fontSize: '10px', flex: '0 0 auto' }}>일</Text>
        </Stack>
        {/* 지시 314 (다): 목업 알림 카드 각주 2줄 (SCREEN-15 :103-104) — 정적 문구. */}
        {SCREEN15_MOCK_NOTIFICATION_NOTES.map((note) => (
          <Text key={note} data-mock="true" style={{ color: '#9ca3af', fontSize: '9px' }}>{note}</Text>
        ))}
      </Stack>
      </Card>
      </Stack>
      {/* 지시 339 항목 2 ③: «세션 · 계정» 카드 — 기존 «세션 만료 (분)» 카드와
          «계정» 카드를 합친다 (만료 입력 + «변경하기»(비밀번호 입력 2칸 펼침) +
          «로그아웃»). 목업에 없는 안내 글(«로그인 후 이 시간…»)은 지운다. */}
      <Card data-testid="settings-card" width={316} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '12px 24px' }}>
      {/* 지시 348 화면 15 항목 1(나): 세션 카드 줄 간격 0 + 제목 아래 8px + 각주 첫 줄
          위 8px, 각주 줄 간격 18px — 목업 높이 164. */}
      <Stack style={{ gap: '0px' }}>
        <Text style={{ color: '#111827', fontSize: '13px', fontWeight: 700, marginBottom: '8px' }}>세션 · 계정</Text>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '11px', flex: '0 0 108px' }}>만료 (미활동 후)</Text>
          <div style={{ width: '104px' }}>
            {/* 지시 112 D-98 1번: 범위는 서버와 같은 1~1440 — 범위 밖 저장은
                서버가 400으로 거절하고, 저장된 이상값은 서버가 30분으로 본다. */}
            <TextInput
              controlClassName="ks-input-numeric" label="만료 시간"
              isLabelHidden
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
              controlStyle={{ background: '#f9fafb', height: '24px', fontSize: '11px', padding: '0 8px' }}
            />
          </div>
          <Text style={{ color: '#374151', fontSize: '10px', flex: '0 0 auto' }}>분</Text>
        </Stack>
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '11px', flex: '0 0 108px' }}>비밀번호 변경</Text>
          <Button
            label="변경하기"
            style={{ width: '104px', height: '24px', background: '#ffffff', border: '1px solid #2563eb', borderRadius: '6px', color: '#1d4ed8', fontSize: '10px', fontWeight: 600, flex: '0 0 104px' }}
            clickAction={() => setPwOpen((open) => !open)}
          />
        </Stack>
        {/* 지시 339 항목 2 ③: «변경하기»를 누르면 비밀번호 입력 2칸과 변경 단추를
            카드 아래에 펼친다 (목업 SCREEN-15 :100-104 — 기본은 접힘). */}
        {pwOpen && (
          <Stack gap={2} data-testid="pw-form">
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
          </Stack>
        )}
        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
          <Text style={{ color: '#6b7280', fontSize: '11px', flex: '0 0 108px' }}>로그아웃</Text>
          <Button
            label="로그아웃"
            style={{ width: '104px', height: '24px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', color: '#374151', fontSize: '10px', flex: '0 0 104px' }}
            clickAction={async () => {
              await auth.logout();
              router.push('/login');
              router.refresh();
            }}
          />
        </Stack>
        {/* 지시 314 (다): 목업 세션·계정 카드 각주 2줄 (SCREEN-15 :116-117) — 정적 문구.
            지시 348 화면 15 항목 1(나): 첫 줄 위 8px, 각주 줄 간격 18px. */}
        {SCREEN15_MOCK_ACCOUNT_NOTES.map((note, i) => (
          <Text key={note} data-mock="true" style={{ color: '#9ca3af', fontSize: '9px', lineHeight: '18px', ...(i === 0 ? { marginTop: '8px' } : {}) }}>{note}</Text>
        ))}
      </Stack>
      </Card>
      </Stack>
      {/* 지시 339 항목 3·7: «저장» 단추(100×36)를 본문 오른쪽 아래로 — 3열 카드 줄
          바로 아래, 오류·저장 알림 글은 이 단추 줄 왼쪽으로 옮긴다. */}
      <Stack direction="horizontal" hAlign="end" gap={3} style={{ width: '988px', alignItems: 'center' }} data-testid="save-row">
        {error && (<Text color="accent" role="alert">{error}</Text>)}
        {saved && <Text color="secondary">저장했습니다.</Text>}
        <Button
          label={saving ? '저장 중…' : '저장'} style={{ width: '100px', height: '36px', background: '#2563eb', borderRadius: '6px', color: '#ffffff', fontSize: '13px', flex: '0 0 100px' }}
          isDisabled={saving}
          clickAction={handleSave}
        />
      </Stack>
      {/* 지시 339: 목업에 없지만 실제 동작하는 카드들 — «저장» 단추 아래 «고급»
          구역으로 내린다 (인제스트 제외 패턴·모호 노드 검색 제외·온보딩 다시 보기). */}
      <Text style={{ color: '#111827', fontSize: '15px', fontWeight: 700 }}>고급</Text>
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 24px' }}>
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
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 24px' }}>
      <Stack gap={3}>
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
      </Stack>
      </Card>
      <Card data-testid="settings-card" width={988} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '20px 24px' }}>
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


