'use client';

/**
 * 온보딩 마법사 화면 (화면 26의 2~5단계) — 지시 40 D-32.
 * 규격: 목업 SCREEN-26-ONBOARDING, SDD §4.2, 요구사항 R-AUTH-5·부록 C N1.
 *
 * 1단계(계정)는 기존 /setup 이 담당한다 — 서버 실측상 POST /auth/setup 은
 * 세션을 발급하지 않는다(201 {displayName} 만 반환, authhandler.go). 따라서
 * ① 성공 뒤 로그인 화면을 거친 뒤 이 화면(2~5단계)으로 이어진다.
 *
 * 단계: ② 워크스페이스(PATCH /workspace) → ③ 스토어 초기화(버킷 0이면 안내만,
 * 있으면 GET /stores 상태 표시) → ④ LLM 백엔드(PUT /settings + 연결 확인) →
 * ⑤ 첫 버킷 추가(POST /buckets).
 *
 * 첫 실행 판정: 서버가 주는 "온보딩 완료" 값이 없다(인증 응답·설정에 플래그 없음) —
 * 이 화면은 경로로 직접 열고, 홈의 버킷 0개 상태에서 진입 링크를 건다.
 *
 * 보안: ④의 주소·키 값은 React 상태에만 두고 콘솔·브라우저 저장소에 남기지 않는다.
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import { RadioIndicator } from '@astryxdesign/core/Indicator';
import { SelectableCard } from '@astryxdesign/core/SelectableCard';
import { SelectableCardGroup } from '@astryxdesign/core/SelectableCardGroup';
import {
  auth,
  buckets,
  settings,
  stores,
  workspace,
  ApiError,
} from '@/src/lib/api';
import { knownUserMessage, userMessage } from '@/src/lib/user-message';
import { asText } from '@/src/lib/text';
import { SCREEN26_MOCK_ACCOUNT_NOTE, SCREEN26_MOCK_DOC_LINK, SCREEN26_MOCK_STATUS } from '@/src/lib/mock/screen-26';
import { MockNote } from '@/src/components/mock-note';

/** 마법사 단계 — 목업의 5단계를 그대로 따른다 (1단계는 /setup). */
const STEPS = [
  { key: 'account', label: '계정' },
  { key: 'workspace', label: '워크스페이스' },
  { key: 'store', label: '스토어 초기화' },
  { key: 'llm', label: 'LLM 백엔드' },
  { key: 'bucket', label: '첫 버킷 추가' },
] as const;

type StepKey = (typeof STEPS)[number]['key'];

/** 이 화면이 다루는 단계 (1단계 계정 제외). */
const MY_STEPS: StepKey[] = ['workspace', 'store', 'llm', 'bucket'];

/** LLM 프로바이더 후보 — 서버 검증값 (settinghandler.go: none|ollama|openai-compatible). */
const PROVIDERS = ['none', 'ollama', 'openai-compatible'] as const;

/** LLM 공급자 카드 글자 (지시 173 W-6) — 글자·색은 목업 그대로. */
const PROVIDER_CARDS: Record<
  (typeof PROVIDERS)[number],
  { title: string; desc: string; pill?: string }
> = {
  ollama: {
    title: '로컬 Ollama',
    desc: '로컬 Ollama 인스턴스에 연결 — 로컬 퍼스트 원칙(P6)에 부합',
    pill: '권장 — 데이터 외부 전송 없음',
  },
  'openai-compatible': {
    title: 'API 키 (Anthropic / OpenAI / Gemini 등)',
    desc: '클라우드 모델 사용 — 시맨틱 추출 품질은 높으나 데이터가 외부로 전송됨',
  },
  none: {
    title: '사용 안 함 (코드만)',
    desc: '시맨틱 추출 비활성 — 코드 구조 그래프와 마크다운 인덱싱만 동작',
  },
};

/** 그리는 순서 (지시 173 W-6) — 목업대로 ollama → API 키 → 사용 안 함.
 *  PROVIDERS(서버 검증값)는 그대로 두고 이 순위로 정렬해서 그릴 뿐이다. */
const PROVIDER_RENDER_RANK: Record<(typeof PROVIDERS)[number], number> = {
  ollama: 0,
  'openai-compatible': 1,
  none: 2,
};

/** LLM 선택지 카드 (지시 173 W-6): 폭 카드 안쪽 전체 · 반지름 10 · 안쪽 여백 12 20.
 *  고른 카드: 바탕 #eff6ff · 테두리 2px #2563eb. 고른 링(--_card-ring)은 투명 (지시 171 방식). */
function providerCardStyle(picked: boolean): React.CSSProperties {
  return {
    width: '100%',
    background: picked ? '#eff6ff' : '#ffffff',
    border: picked ? '2px solid #2563eb' : '1px solid #d1d5db',
    borderRadius: '10px',
    padding: picked ? '9px 20px' : '6px 20px',
    '--_card-ring': '0 0 transparent',
  } as React.CSSProperties;
}

/** 선택지 라디오 (지시 173 W-6): 지름 18. 고르면 테두리 2px #2563eb · 흰 바탕,
 *  아니면 테두리 #9ca3af. 안쪽 점은 고른 경우만 children 으로 파란 점(지름 10)을
 *  그린다 (기본 검정 점 대체).
 *  지시 181 AD-2: 컴포넌트의 고른 상태는 테두리뿐 아니라 바탕도 테마 악센트로
 *  칠는다(RadioIndicator checked — 이 테마선 #1b1b1b 검정). 목업은 «흰 바탕 +
 *  테두리 2px 파랑 + 안쪽 파란 점» 이므로 고른 때 backgroundColor 를 흰색으로
 *  덮는다 (인라인이 컴포넌트 스타일을 이김). 고르지 않은 때는 건드리지 않는다. */
function providerRadioStyle(picked: boolean): React.CSSProperties {
  return {
    width: '18px',
    height: '18px',
    borderColor: picked ? '#2563eb' : '#9ca3af',
    borderWidth: picked ? '2px' : undefined,
    backgroundColor: picked ? '#ffffff' : undefined,
  };
}

/** 보조 버튼 (지시 173 W-8): 흰 바탕 · 테두리 #d1d5db · 반지름 6 · 높이 34 · 글자 13 #374151. */
const ghostButtonStyle: React.CSSProperties = {
  background: '#ffffff',
  border: '1px solid #d1d5db',
  borderRadius: '6px',
  height: '34px',
  color: '#374151',
  fontSize: '13px',
  minWidth: '100px',
};

/** 주 버튼 (지시 173 W-8): 바탕 #2563eb · 흰 글자 13 · 반지름 6 · 높이 34 · 테두리 없음. */
const primaryButtonStyle: React.CSSProperties = {
  background: '#2563eb',
  border: 'none',
  borderRadius: '6px',
  height: '34px',
  color: '#ffffff',
  fontSize: '13px',
  minWidth: '126px',
};

export default function OnboardingWizardPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  // 현재 단계는 이 화면의 4단계 중 인덱스 (0=워크스페이스 … 3=첫 버킷).
  const [stepIndex, setStepIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // ② 워크스페이스 이름
  const [wsName, setWsName] = useState('');
  const [wsSaving, setWsSaving] = useState(false);
  // ③ 스토어 초기화 — 버킷·스토어 상태
  const [bucketCount, setBucketCount] = useState<number | null>(null);
  const [storeState, setStoreState] = useState<string | null>(null);
  // ④ LLM 백엔드 — 주소는 상태에만 두고 저장하지 않는다.
  const [provider, setProvider] = useState<string>('ollama');
  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [llmSaving, setLlmSaving] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<string | null>(null);
  // ⑤ 첫 버킷
  const [bucketName, setBucketName] = useState('');
  const [bucketSaving, setBucketSaving] = useState(false);

  // 미로그인 상태에서는 로그인으로 보낸다 (②~⑤는 로그인된 상태에서만 동작).
  useEffect(() => {
    auth
      .session()
      .then((s) => {
        if (!s.authenticated) {
          router.replace('/login');
        }
      })
      .catch(() => router.replace('/login'))
      .finally(() => setChecking(false));
  }, [router]);

  // ② 진입 시 현재 워크스페이스 이름을 읽어 온다 (지어내지 않음).
  useEffect(() => {
    if (checking || MY_STEPS[stepIndex] !== 'workspace') return;
    workspace
      .get()
      .then((info) => setWsName(asText(info.name)))
      .catch(() => {
        // 조회 실패는 빈 칸으로 둔다 — 저장 시 서버가 검증한다.
      });
  }, [checking, stepIndex]);

  // 지시 403 ④: 진입 시 기존 LLM 설정을 읽어와 안 건드린 칸만 채운다.
  // 사용자가 onChange 한 칸(touched)은 그대로 두고, 안 건드린 칸만 서버 값으로
  // 채운다. 조회 실패는 조용히 빈 칸 유지 (지시 403 — 기존 설정 불러오기).
  // 초기값과 같으면('' 등) 건드리지 않는다.
  const llmTouchedRef = useRef({ provider: false, endpoint: false, model: false });
  useEffect(() => {
    if (checking || MY_STEPS[stepIndex] !== 'llm') return;
    settings
      .get()
      .then((s) => {
        if (!s) return; // 빈 응답은 채울 값이 없다.
        const llm = s.llmBackend;
        if (!llmTouchedRef.current.provider && llm?.provider) {
          setProvider(llm.provider);
        }
        if (!llmTouchedRef.current.endpoint && llm?.endpoint) {
          setEndpoint(llm.endpoint);
        }
        if (!llmTouchedRef.current.model && llm?.model) {
          setModel(llm.model);
        }
      })
      .catch(() => {
        // 조회 실패는 조용히 빈 칸 유지 — 사용자가 입력하면 된다.
      });
  }, [checking, stepIndex]);

  // ③ 진입 시 버킷·스토어 상태를 읽는다 — 서버에 없는 '초기화 실행'은 만들지 않는다.
  useEffect(() => {
    if (checking || MY_STEPS[stepIndex] !== 'store') return;
    buckets
      .list()
      .then((res) => {
        setBucketCount(res.count);
        if (res.count > 0 && res.items.length > 0) {
          // 버킷이 있으면 스토어 상태만 표시한다.
          return stores.list().then((st) => {
            const mine = st.items.find((s) => s.bucketId === res.items[0].id);
            setStoreState(mine?.state ?? null);
          });
        }
      })
      .catch(() => {
        // 실패는 안내만 — 이 단계는 건너뛸 수 있다.
      });
  }, [checking, stepIndex]);

  const currentStep: StepKey = MY_STEPS[stepIndex];
  const isLast = stepIndex === MY_STEPS.length - 1;

  function goNext() {
    setError(null);
    setStepIndex((i) => Math.min(i + 1, MY_STEPS.length - 1));
  }

  /** 단계 저장 + 이동 — 각 단계의 '다음' 동작. */
  async function nextWorkspace() {
    if (!wsName.trim()) {
      setError('워크스페이스 이름을 입력하거나 건너뛰세요.');
      return;
    }
    setWsSaving(true);
    setError(null);
    try {
      await workspace.update(wsName.trim());
      goNext();
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 186: 서버가 사유(detail)를 싣지 않은 store-busy · host-not-allowed 는
        // 한국어 안내로, 그 밖은 서버 detail 을 그대로 보여 준다 (인제스트 화면과 같은 식).
        setError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '이름을 저장하지 못했습니다.'),
        );
      } else {
        setError(userMessage(err, '이름을 저장하지 못했습니다.'));
      }
    } finally {
      setWsSaving(false);
    }
  }

  /** ④ 저장 — 기존 설정 엔드포인트만 쓴다 (새 키·열 없음). */
  async function saveLlmAndNext() {
    setLlmSaving(true);
    setError(null);
    try {
      await settings.update({
        llmBackend: { provider, endpoint: endpoint.trim(), model: model.trim() },
      });
      goNext();
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 186: 인제스트 화면과 같은 식 — detail 없으면 한국어 안내.
        setError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? 'LLM 설정을 저장하지 못했습니다.'),
        );
      } else {
        setError(userMessage(err, 'LLM 설정을 저장하지 못했습니다.'));
      }
    } finally {
      setLlmSaving(false);
    }
  }

  /** ④ 연결 확인 — 결과를 문구로만 보여 준다. 주소 값은 화면에도 남기지 않는다. */
  async function testLlm() {
    setError(null);
    setLlmTestResult(null);
    try {
      // 저장하지 않고 시험하려면 서버가 읽은 현재 설정으로 시험된다.
      const res = await settings.llmBackendTest();
      setLlmTestResult(res.reachable ? '연결됩니다.' : '연결되지 않습니다.');
    } catch (err) {
      if (err instanceof ApiError) {
        setLlmTestResult('연결 확인 실패');
        // 지시 186: 인제스트 화면과 같은 식 — detail 없으면 한국어 안내.
        setError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '연결 확인에 실패했습니다.'),
        );
      } else {
        setLlmTestResult('연결 확인 실패');
        setError(userMessage(err, '연결 확인에 실패했습니다.'));
      }
    }
  }

  /** 지시 50 D-39: 온보딩 완료로 저장한다.
   *  저장이 실패해도 이동을 막지 않는다 — 다음 로그인 때 다시 온보딩이 뜬다. */
  async function markCompleted() {
    try {
      await settings.update({ onboarding: { completed: true } });
    } catch {
      // 실패는 조용히 둔다 — 이동은 한다.
    }
  }

  /** 마지막 단계(⑤ 첫 버킷)를 끝낸다 — 완료 저장 뒤 홈으로. */
  async function finishOnboarding() {
    await markCompleted();
    router.replace('/');
    router.refresh();
  }

  /** ⑤ 첫 버킷 추가 — 성공 뒤 완료로 저장하고 홈으로 이동. */
  async function createBucketAndFinish() {
    if (!bucketName.trim()) {
      setError('버킷 이름을 입력하거나 건너뛰세요.');
      return;
    }
    setBucketSaving(true);
    setError(null);
    try {
      await buckets.create(bucketName.trim());
      // 지시 50 D-39: 버킷 생성에 성공했으니 온보딩을 끝낸 것으로 저장한다.
      await markCompleted();
      router.replace('/');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        // 지시 186: 인제스트 화면과 같은 식 — detail 없으면 한국어 안내.
        // 버킷 생성은 스토어 초기화와 함께 도므로 store-busy 가 날 수 있는 자리다.
        setError(
          knownUserMessage(err) ??
            (err.problem.detail ?? err.problem.title ?? '버킷을 만들지 못했습니다.'),
        );
      } else {
        setError(userMessage(err, '버킷을 만들지 못했습니다.'));
      }
    } finally {
      setBucketSaving(false);
    }
  }

  if (checking) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">확인 중…</Text>
      </Stack>
    );
  }

  const globalIndex = STEPS.findIndex((s) => s.key === currentStep);

  return (
    /* 바깥 (지시 173 W-1): 바탕 #eef1f5 · 최소 높이 100vh · 카드를 가로 가운데(위 여백 48). */
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', background: '#eef1f5' }}>
      <div data-mock="true" style={{ background: '#111827', height: '48px', flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 20px' }}>
        <span data-mock="true" style={{ color: '#ffffff', fontSize: '15px', fontWeight: 700, width: '110px' }}>지식 스튜디오</span>
        <span data-mock="true" style={{ color: '#9ca3af', fontSize: '13px' }}>첫 실행 — 워크스페이스 설정</span>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '48px', paddingBottom: 'var(--spacing-4)', paddingInline: 'var(--spacing-4)' }}>

      {/* 마법사 카드 (지시 173 W-2): 폭 900(maxWidth 100%) · 흰 바탕 · 테두리 #d1d5db · 반지름 14 · 안쪽 40. */}
      <Stack
        style={{
          width: '900px',
          maxWidth: '100%',
          background: '#ffffff',
          border: '1px solid #d1d5db',
          borderRadius: '14px',
          padding: '40px',
          gap: '20px',
        }}
      >
        {/* 제목 (지시 173 W-3): 22·700·#111827 */}
        <Heading level={1} style={{ fontSize: '22px', fontWeight: 700, color: '#111827', marginBottom: '-10px', lineHeight: '22px' }}>
          지식 스튜디오 시작하기
        </Heading>
        {/* 부제 (지시 173 W-3): 13·#6b7280 */}
        <Text style={{ fontSize: '13px', color: '#6b7280' }}>
          계정 생성부터 첫 버킷 추가까지 5단계
        </Text>

        {/* 단계 표시 (지시 173 W-4) — 원·잇는 선, 가로 한 줄. Badge 는 쓰지 않는다.
            원 중심 간격 160(원 32 + 선 128). 잇는 선은 이 원의 상태 색을 따른다. */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start', paddingLeft: '4px', marginTop: '12px' }}>
          {STEPS.map((s, i) => {
            const done = i < globalIndex;
            const active = i === globalIndex;
            const state = done ? 'done' : active ? 'active' : 'todo';
            const lineColor =
              state === 'done' ? '#10b981' : state === 'active' ? '#2563eb' : '#d1d5db';
            return (
              <div key={s.key} style={{ display: 'flex', alignItems: 'flex-start' }}>
                {i > 0 && (
                  <div
                    style={{
                      width: '128px',
                      height: '2px',
                      background: lineColor,
                      marginTop: '15px',
                    }}
                  />
                )}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    width: '32px',
                  }}
                >
                  <div
                    aria-current={active ? 'step' : undefined}
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      boxSizing: 'border-box',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background:
                        state === 'done'
                          ? '#10b981'
                          : state === 'active'
                            ? '#2563eb'
                            : '#ffffff',
                      border: state === 'todo' ? '2px solid #9ca3af' : undefined,
                      color: state === 'todo' ? '#9ca3af' : '#ffffff',
                      fontSize: state === 'done' ? '14px' : '13px',
                      fontWeight: state === 'todo' ? 400 : 700,
                    }}
                  >
                    {done ? '✓' : String(i + 1)}
                  </div>
                  <div
                    style={{
                      marginTop: '8px',
                      fontSize: '12px',
                      whiteSpace: 'nowrap',
                      textAlign: 'center',
                      color:
                        state === 'done'
                          ? '#047857'
                          : state === 'active'
                            ? '#1d4ed8'
                            : '#9ca3af',
                      fontWeight: state === 'done' ? 600 : state === 'active' ? 700 : 400,
                    }}
                  >
                    {s.label}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 단계 표시 아래 가로 구분선 (지시 173 W-4): #e5e7eb, 위아래 여백 24 (카드 간격 20 + 4). */}
        <div style={{ height: '1px', background: '#e5e7eb', margin: '4px 0' }} />

        {/* 오류 글자 (지시 173 W-10): 구분선 아래·단계 본문 위. */}
        {error && (
          <Text color="accent" role="alert">
            {error}
          </Text>
        )}

        {/* ② 워크스페이스 */}
        {currentStep === 'workspace' && (
          <Stack gap={3}>
            <Heading level={2} style={{ fontSize: '16px', fontWeight: 700, color: '#111827', lineHeight: '20px' }}>
              워크스페이스
            </Heading>
            <Text style={{ fontSize: '12px', color: '#6b7280' }}>
              워크스페이스 이름을 정합니다. 통합 모드는 설정 화면에서 바꿉니다.
            </Text>
            <TextInput
              label="워크스페이스 이름"
              value={wsName}
              onChange={setWsName}
              placeholder="예: 내 워크스페이스"
            />
          </Stack>
        )}

        {/* ③ 스토어 초기화 — 버킷이 없으면 안내만, 있으면 상태 표시.
            서버에 '초기화 실행' 동작이 없으므로 만들지 않는다 (버킷 생성 시 스토어가 함께 생긴다). */}
        {currentStep === 'store' && (
          <Stack gap={3}>
            <Heading level={2} style={{ fontSize: '16px', fontWeight: 700, color: '#111827', lineHeight: '20px' }}>
              스토어 초기화
            </Heading>
            {bucketCount === null ? (
              <Text style={{ fontSize: '12px', color: '#6b7280' }}>확인 중…</Text>
            ) : bucketCount === 0 ? (
              <Text style={{ fontSize: '12px', color: '#6b7280' }}>
                첫 버킷을 만들면 스토어가 함께 만들어집니다. 별도 초기화 작업은 없습니다.
              </Text>
            ) : (
              <Text style={{ fontSize: '12px', color: '#6b7280' }}>
                버킷 {bucketCount}개가 있습니다. 스토어 상태:{' '}
                {storeState ? storeState : '조회됨'} — 이미 초기화되어 있습니다.
              </Text>
            )}
          </Stack>
        )}

        {/* ④ LLM 백엔드 — 주소·키는 상태에만 두고 저장하지 않는다. */}
        {currentStep === 'llm' && (
          <Stack style={{ gap: '8px' }}>
            <Heading level={2} style={{ fontSize: '16px', fontWeight: 700, color: '#111827', lineHeight: '20px' }}>
              LLM 백엔드 설정
            </Heading>
            <Text style={{ fontSize: '12px', color: '#6b7280', lineHeight: '16px', marginBottom: '8px' }}>
              문서·이미지 시맨틱 추출에만 사용됩니다. 코드 파싱은 로컬 AST(tree-sitter)로 처리되며 외부로 전송되지 않습니다 (R-ING-2).
            </Text>
            {/* LLM 선택지 (지시 173 W-6) — 세로 카드 셋. 그리는 순서만 목업대로(PROVIDERS 는 그대로). */}
            <SelectableCardGroup
              label="LLM 공급자"
              isLabelHidden
              value={provider}
              onChange={(v) => {
                // 지시 403 ④: 사용자가 고른 칸은 서버 값으로 덮어쓰지 않는다.
                llmTouchedRef.current.provider = true;
                setProvider(v);
              }}
              orientation="vertical"
              controlStyle={{ gap: '12px' }}
            >
              {[...PROVIDERS]
                .sort((a, b) => PROVIDER_RENDER_RANK[a] - PROVIDER_RENDER_RANK[b])
                .map((p) => {
                  const picked = provider === p;
                  const card = PROVIDER_CARDS[p];
                  return (
                    <SelectableCard
                      key={p}
                      value={p}
                      label={card.title}
                      renderIndicator={(props) => (
                        <RadioIndicator {...props} style={providerRadioStyle(picked)}>
                          {props.state !== 'unchecked' && (
                            <span
                              style={{
                                width: '10px',
                                height: '10px',
                                borderRadius: '50%',
                                background: '#2563eb',
                              }}
                            />
                          )}
                        </RadioIndicator>
                      )}
                      style={providerCardStyle(picked)}
                    >
                      <Stack style={{ gap: '4px' }}>
                        <Stack direction="horizontal" gap={2} style={{ alignItems: 'center' }}>
                          <Text
                            style={{
                              fontSize: '14px',
                              fontWeight: picked ? 700 : 600,
                              color: picked ? '#111827' : '#374151',
                              minWidth: '110px',
                            }}
                          >
                            {card.title}
                          </Text>
                          {card.pill && (
                            <span
                              style={{
                                background: '#dbeafe',
                                color: '#1d4ed8',
                                fontSize: '10px',
                                height: '20px',
                                borderRadius: '10px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                padding: '0 8px',
                                whiteSpace: 'nowrap',
                                minWidth: '150px',
                                justifyContent: 'center',
                              }}
                            >
                              {card.pill}
                            </span>
                          )}
                        </Stack>
                        <Text
                          style={{
                            fontSize: '12px',
                            color: picked ? '#6b7280' : '#9ca3af',
                          }}
                        >
                          {card.desc}
                        </Text>
                      </Stack>
                    </SelectableCard>
                  );
                })}
            </SelectableCardGroup>
          </Stack>
        )}

        {/* ⑤ 첫 버킷 추가 */}
        {currentStep === 'bucket' && (
          <Stack gap={3}>
            <Heading level={2} style={{ fontSize: '16px', fontWeight: 700, color: '#111827', lineHeight: '20px' }}>
              첫 버킷 추가
            </Heading>
            <Text style={{ fontSize: '12px', color: '#6b7280' }}>
              버킷 = 스토어 = 프로세스 (1:1:1). 버킷을 만들면 스토어도 함께 만들어집니다.
            </Text>
            <TextInput
              label="버킷 이름"
              value={bucketName}
              onChange={setBucketName}
              placeholder="예: 코드 / 프로젝트"
            />
          </Stack>
        )}

        {/* 버튼 줄 (지시 173 W-8): 한 줄·오른쪽 정렬(간격 12).
            순서: 연결 확인(LLM 전용) → 건너뛰기 → 다음…/버킷 만들기. 결과 글자는 왼쪽 끝.
            label·isDisabled·clickAction·단계별 조건은 그대로. */}
        <Stack direction="horizontal" style={{ gap: '12px', alignItems: 'center' }}>
          {currentStep === 'llm' && provider !== 'none' && (
            <Stack direction="horizontal" style={{ alignItems: 'center', gap: '8px', flex: '0 0 auto' }}>
              <Text style={{ fontSize: '12px', color: '#6b7280', flex: '0 0 32px' }}>모델</Text>
              <span style={{ width: '280px', flex: '0 0 280px' }}><TextInput controlClassName="ks-input-model-onboarding" label="모델" isLabelHidden value={model} onChange={(v) => { llmTouchedRef.current.model = true; setModel(v); }} placeholder="빈 값이면 백엔드 기본 모델" controlStyle={{ height: '34px', background: '#f9fafb', borderRadius: '6px' }} /></span>
            </Stack>
          )}
          {currentStep === 'llm' && llmTestResult && (
            <Text style={{ fontSize: '12px', color: '#6b7280' }}>{llmTestResult}</Text>
          )}
          <Stack
            direction="horizontal"
            style={{ gap: '12px', alignItems: 'center', marginLeft: 'auto' }}
          >
            {/* 지시 403 ④: 2단계 이후 «이전» 단추 — 다음 왼쪽, 같은 높이(34)·
                흰 배경·테두리(ghostButtonStyle). 마지막 단계가 아니면 건너뛰기
                와 나란히, 마지막 단계여도 왼쪽 자리는 그대로 둔다. */}
            {stepIndex > 0 && (
              <Button
                label="이전"
                clickAction={() => { setError(null); setStepIndex((i) => Math.max(i - 1, 0)); }}
                style={ghostButtonStyle}
              />
            )}
            {currentStep === 'llm' && (
              <Button label="연결 테스트" clickAction={testLlm} style={ghostButtonStyle} />
            )}
            {!isLast ? (
              <Button label="건너뛰기" clickAction={goNext} style={ghostButtonStyle} />
            ) : (
              // 지시 50 D-39: 마지막 단계의 건너뛰기도 온보딩을 끝낸 것으로 저장한다.
              // 중간 단계의 건너뛰기는 다음 단계로 갈 뿐 완료로 치지 않는다.
              <Button label="건너뛰기" clickAction={finishOnboarding} style={ghostButtonStyle} />
            )}
            {currentStep === 'workspace' && (
              <Button
                label={wsSaving ? '저장 중…' : '다음 — 스토어 초기화'}
                isDisabled={wsSaving}
                clickAction={nextWorkspace}
                style={primaryButtonStyle}
              />
            )}
            {currentStep === 'store' && (
              <Button label="다음 — LLM 백엔드" clickAction={goNext} style={primaryButtonStyle} />
            )}
            {currentStep === 'llm' && (
              <Button
                label={llmSaving ? '저장 중…' : '다음 — 첫 버킷'}
                isDisabled={llmSaving}
                clickAction={saveLlmAndNext}
                style={primaryButtonStyle}
              />
            )}
            {currentStep === 'bucket' && isLast && (
              <Button
                label={bucketSaving ? '만드는 중…' : '버킷 만들기'}
                isDisabled={bucketSaving}
                clickAction={createBucketAndFinish}
                style={primaryButtonStyle}
              />
            )}
          </Stack>
        </Stack>

        {/* 맨 아래 (지시 173 W-9): 11·#9ca3af. 지시 321 (다): 목업 둘째 줄
            (SCREEN-26 :694, 1단계 계정 안내) 도 목 자료로 그린다 — 예전 주석의
            «그리지 않는다» 는 지시 321 방침(목업 전부 복제)이 대신한다. */}
        <Stack style={{ gap: '4px' }}>
          <Text style={{ fontSize: '11px', color: '#9ca3af' }}>
            설정은 이 후 [설정] 화면(N4)에서 언제든 변경할 수 있습니다.
          </Text>
          <Text data-mock="true" style={{ fontSize: '11px', color: '#9ca3af' }}>
            {SCREEN26_MOCK_ACCOUNT_NOTE}
          </Text>
        </Stack>
        {currentStep === 'llm' && provider !== 'none' && (
          // 지시 361 화면 26: 위 여백 -12px — «엔드포인트» 입력 아랫변이 상태 줄
          // 윗선(768)에 맞닿던 것(0px 간격)을 12px 간격으로 뗀다 (문서 계산값:
          // 라벨 y≈705~715, 입력 y≈725~755). LLM 단계에서만 그리는 조건은 그대로.
          <Stack direction="horizontal" style={{ gap: '12px', marginTop: '-12px' }}>
            <Stack style={{ flex: 1, minWidth: 0 }}>
              <TextInput
                label="엔드포인트"
                value={endpoint}
                onChange={(v) => { llmTouchedRef.current.endpoint = true; setEndpoint(v); }}
                placeholder="예: 로컬 Ollama 주소"
              />
            </Stack>
          </Stack>
        )}
      </Stack>
      </div>
      <div data-mock="true" style={{ background: '#ffffff', borderTop: '1px solid #d1d5db', minHeight: '32px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--spacing-2)', padding: '0 20px', position: 'sticky', bottom: 0 }}>
        {/* 지시 424: 상태 줄은 목 상수로만 그려지는 예시 묶음 — «예시» 표시를 붙인다. */}
        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span data-mock="true" style={{ color: '#6b7280', fontSize: '11px' }}>{SCREEN26_MOCK_STATUS}</span>
          <MockNote />
        </span>
        {/* 지시 374 화면 26: «근거 문서 ↗»가 오른쪽 끝(1260)에 붙어 목업(1141)보다
            약 67px 오른쪽이었다 — 공통 틀 상태 줄과 같은 자리(x≈1140)로 옮긴다.
            지시 425 (다): 예시 묶음 안 단추 — 비활성 + title «예시 화면의 단추입니다». */}
        <button type="button" disabled aria-disabled="true" title="예시 화면의 단추입니다" data-mock="true" style={{ background: 'none', border: 'none', color: '#1d4ed8', fontSize: '11px', cursor: 'default', padding: 0, flexShrink: 0, marginRight: '67px' }}>{SCREEN26_MOCK_DOC_LINK}</button>
      </div>
    </div>
  );
}
