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

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Heading, Stack, Text, TextInput } from '@astryxdesign/core';
import {
  auth,
  buckets,
  settings,
  stores,
  workspace,
  ApiError,
} from '@/src/lib/api';
import { userMessage } from '@/src/lib/user-message';
import { asText } from '@/src/lib/text';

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
        setError(err.problem.detail ?? err.problem.title ?? '이름을 저장하지 못했습니다.');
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
        setError(err.problem.detail ?? err.problem.title ?? 'LLM 설정을 저장하지 못했습니다.');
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
        setError(err.problem.detail ?? err.problem.title ?? '연결 확인에 실패했습니다.');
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
        setError(err.problem.detail ?? err.problem.title ?? '버킷을 만들지 못했습니다.');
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
    <Stack gap={4} style={{ padding: 'var(--spacing-4)', maxWidth: '32rem' }}>
      <Heading level={1}>지식 스튜디오 시작하기</Heading>
      <Text color="secondary">계정 생성부터 첫 버킷 추가까지 5단계</Text>

      {/* 단계 표시 — 목업 모양(원형 번호 + 라벨)을 따른다. 1단계는 완료로 표시. */}
      <Stack direction="horizontal" gap={3}>
        {STEPS.map((s, i) => {
          const done = i < globalIndex;
          const active = i === globalIndex;
          return (
            <Stack key={s.key} gap={1} hAlign="center">
              <Badge label={done ? '✓' : String(i + 1)} />
              <Text size="xsm" color={active ? 'primary' : 'secondary'}>
                {s.label}
              </Text>
            </Stack>
          );
        })}
      </Stack>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* ② 워크스페이스 */}
      {currentStep === 'workspace' && (
        <Stack gap={3}>
          <Heading level={2}>워크스페이스</Heading>
          <Text color="secondary" size="sm">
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
          <Heading level={2}>스토어 초기화</Heading>
          {bucketCount === null ? (
            <Text color="secondary" size="sm">확인 중…</Text>
          ) : bucketCount === 0 ? (
            <Text size="sm">
              첫 버킷을 만들면 스토어가 함께 만들어집니다. 별도 초기화 작업은 없습니다.
            </Text>
          ) : (
            <Text size="sm">
              버킷 {bucketCount}개가 있습니다. 스토어 상태:{' '}
              {storeState ? storeState : '조회됨'} — 이미 초기화되어 있습니다.
            </Text>
          )}
        </Stack>
      )}

      {/* ④ LLM 백엔드 — 주소·키는 상태에만 두고 저장하지 않는다. */}
      {currentStep === 'llm' && (
        <Stack gap={3}>
          <Heading level={2}>LLM 백엔드 설정</Heading>
          <Text color="secondary" size="sm">
            문서·이미지 시맨틱 추출에만 사용됩니다. 코드 파싱은 로컬 AST로 처리됩니다
            (R-ING-2). 건너뛰면 나중에 설정 화면에서 정할 수 있습니다.
          </Text>
          <Stack direction="horizontal" gap={2}>
            {PROVIDERS.map((p) => (
              <Button
                key={p}
                label={p === 'none' ? '사용 안 함' : p === 'ollama' ? '로컬 Ollama' : '클라우드 (API 키)'}
                clickAction={() => setProvider(p)}
              />
            ))}
          </Stack>
          {provider !== 'none' && (
            <>
              <TextInput
                label="엔드포인트"
                value={endpoint}
                onChange={setEndpoint}
                placeholder="예: 로컬 Ollama 주소"
              />
              <TextInput
                label="모델"
                value={model}
                onChange={setModel}
                placeholder="빈 값이면 백엔드 기본 모델"
              />
            </>
          )}
          <Stack direction="horizontal" gap={2}>
            <Button label="연결 확인" clickAction={testLlm} />
            {llmTestResult && (
              <Text color="secondary" size="sm">{llmTestResult}</Text>
            )}
          </Stack>
        </Stack>
      )}

      {/* ⑤ 첫 버킷 추가 */}
      {currentStep === 'bucket' && (
        <Stack gap={3}>
          <Heading level={2}>첫 버킷 추가</Heading>
          <Text color="secondary" size="sm">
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

      {/* 단계 버튼 — '건너뛰기'는 목업 문구를 따른다. */}
      <Stack direction="horizontal" gap={2}>
        {currentStep === 'workspace' && (
          <Button
            label={wsSaving ? '저장 중…' : '다음 — 스토어 초기화'}
            isDisabled={wsSaving}
            clickAction={nextWorkspace}
          />
        )}
        {currentStep === 'store' && (
          <Button label="다음 — LLM 백엔드" clickAction={goNext} />
        )}
        {currentStep === 'llm' && (
          <Button
            label={llmSaving ? '저장 중…' : '다음 — 첫 버킷'}
            isDisabled={llmSaving}
            clickAction={saveLlmAndNext}
          />
        )}
        {currentStep === 'bucket' && !isLast && null}
        {currentStep === 'bucket' && isLast && (
          <Button
            label={bucketSaving ? '만드는 중…' : '버킷 만들기'}
            isDisabled={bucketSaving}
            clickAction={createBucketAndFinish}
          />
        )}
        {!isLast && (
          <Button label="건너뛰기" clickAction={goNext} />
        )}
        {isLast && currentStep === 'bucket' && (
          // 지시 50 D-39: 마지막 단계의 건너뛰기도 온보딩을 끝낸 것으로 저장한다.
          // 중간 단계의 건너뛰기는 다음 단계로 갈 뿐 완료로 치지 않는다.
          <Button label="건너뛰기" clickAction={finishOnboarding} />
        )}
      </Stack>

      <Text color="secondary" size="xsm">
        설정은 이 후 [설정] 화면에서 언제든 변경할 수 있습니다.
      </Text>
    </Stack>
  );
}