'use client';

/**
 * 저장소 연결 + 인제스트 화면 (화면 20) — 인제스트 상태(05) 상단 진입.
 * 규격: 목업 SCREEN-20-REPO-INGEST, API 명세 §4.5.
 * 지시 42 (D-34): 저장소 인제스트 ETL 지원 — 제출 활성.
 * - 서버(POST /buckets/{bucketId}/ingest/repos)는 경로를 검증하고 잡을 만들고
 *   202를 돌려준다. 원격 주소는 계속 거부(422).
 * - 워커는 '{저장소}/graphify-out/graph.json'(Graphify 산출물)을 읽어 변환한다.
 *   Graphify 자동 실행·실시간 감시·Gortex는 미지원 — 화면 안내로 알린다.
 * - 연결된 저장소 목록은 저장소 목록 전용 API가 없어 인제스트 소스(저장소 인제스트 잡)로
 *   표시한다. 진행률·상세 세부는 API가 없어 비활성+보고.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  Card,
  Heading,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';
import {
  buckets,
  BucketItem,
  ingest,
  IngestJob,
  ApiError,
} from '@/src/lib/api';
import { formatDateTime } from '@/src/lib/datetime';
import { userMessage } from '@/src/lib/user-message';

export default function RepoIngestPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [repoPath, setRepoPath] = useState('');
  const [backend, setBackend] = useState('gortex');
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 지시 42 D-34: 연결 제출 상태.
  const [submitting, setSubmitting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    buckets
      .list()
      .then((res) => {
        setBucketList(res.items);
        if (res.items.length > 0) {
          setSelectedBucket(res.items[0].id);
        }
      })
      .catch((err) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          router.replace('/login');
        } else {
          setError(userMessage(err, '버킷 목록을 불러오지 못했습니다.'));
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  // 선택 버킷이 바뀌면 인제스트 소스를 다시 불러온다 (콜백에서만 setState).
  useEffect(() => {
    if (!selectedBucket) return;
    let cancelled = false;
    ingest
      .bucketStatus(selectedBucket)
      .then((res) => {
        if (!cancelled) setJobs(res.items);
      })
      .catch((err) => {
        if (!cancelled) setError(userMessage(err, '인제스트 소스를 불러오지 못했습니다.'));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBucket]);

  /** 지시 42 D-34: 저장소 연결 제출 — 잡 생성(202) 뒤 목록을 다시 불러온다. */
  async function handleConnect() {
    if (!selectedBucket || submitting) return;
    setSubmitting(true);
    setConnectError(null);
    try {
      await ingest.connectRepo(selectedBucket, repoPath.trim());
      setRepoPath('');
      const jobsRes = await ingest.bucketStatus(selectedBucket);
      setJobs(jobsRes.items);
    } catch (err) {
      if (err instanceof ApiError) {
        setConnectError(err.problem.detail ?? err.problem.title ?? '저장소 연결에 실패했습니다.');
      } else {
        setConnectError('저장소 연결에 실패했습니다.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  // 목업 연결된 저장소 목록 — 저장소 인제스트 잡(kind=repository)으로 표시.
  const repoJobs = jobs.filter((j) => j.kind === 'repository');

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>저장소 연결 + 인제스트</Heading>
      <Text color="secondary" size="xsm">
        코드 버킷 자동 인제스트 (R-ING-1) · 코드 전체 구조 그래프화 — 무료, 로컬 처리
      </Text>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {bucketList.length === 0 ? (
        <Text color="secondary">
          활성 버킷이 없습니다. 버킷 관리에서 먼저 생성하세요.
        </Text>
      ) : (
        <>
          {/* 버킷 선택 — 저장소 연결은 버킷 단위라 목록에서 고른다. */}
          <Stack gap={2} style={{ maxWidth: '32rem' }}>
            <Text weight="semibold">버킷</Text>
            <Stack direction="horizontal" gap={2}>
              {bucketList.map((bucket) => (
                <Button
                  key={bucket.id}
                  label={bucket.name}
                  isDisabled={selectedBucket === bucket.id}
                  clickAction={() => setSelectedBucket(bucket.id)}
                />
              ))}
            </Stack>
          </Stack>

          {/* 저장소 연결 폼 (목업 그대로) — 지시 42 D-34: 제출 활성화. */}
          <Card>
            <Stack gap={2}>
              <Text weight="semibold">저장소 연결</Text>
              <TextInput
                label="저장소 경로"
                value={repoPath}
                onChange={setRepoPath}
                placeholder="저장소 경로 입력…"
              />
              <Stack gap={1}>
                <Text size="xsm" color="secondary">
                  백엔드 선택
                </Text>
                {/* 선택형은 관행대로 네이티브 선택형 (목업 라디오와 기능 동일). */}
                <select
                  aria-label="백엔드 선택"
                  value={backend}
                  onChange={(e) => setBackend(e.target.value)}
                >
                  <option value="gortex">Gortex 실시간</option>
                  <option value="graphify">Graphify 스냅샷</option>
                </select>
              </Stack>
              <Stack direction="horizontal" gap={2}>
                <Button
                  label="저장소 연결"
                  isDisabled={submitting || repoPath.trim() === ''}
                  clickAction={() => handleConnect()}
                />
                <Text color="secondary" size="xsm">
                  연결하면 인제스트 잡이 만들어집니다 (자동 실행)
                </Text>
              </Stack>
              <Text color="secondary" size="xsm" role="status">
                로컬 저장소 폴더 안의 graphify-out/graph.json (Graphify 산출물)을 읽어
                적재합니다. 원격 주소는 지원하지 않고, 실시간 감시·Graphify 자동
                실행은 하지 않습니다 — 먼저 Graphify로 산출물을 만들어 두세요.
              </Text>
              {connectError && (
                <Text color="accent" size="xsm" role="alert">
                  {connectError}
                </Text>
              )}
            </Stack>
          </Card>

          {/* 연결된 저장소 목록 (목업) — 저장소 목록 전용 API가 없어 저장소 인제스트 잡으로 표시.
              진행률 바·상세 세부는 API가 없어 비활성+보고. */}
          <Stack gap={2}>
            <Heading level={2}>연결된 저장소 ({repoJobs.length})</Heading>
            {repoJobs.length === 0 ? (
              <Text color="secondary">연결된 저장소가 없습니다.</Text>
            ) : (
              <Stack gap={2}>
                {repoJobs.map((job) => (
                  <Stack key={job.id} gap={1}>
                    <Stack direction="horizontal" gap={2} hAlign="end">
                      <Text weight="medium">{job.sourceRef ?? job.id}</Text>
                      <Badge label={job.state} />
                      {/* 진행률·상세 세부는 API 없음 — 비활성. */}
                      <Button label="상세" isDisabled />
                      <Button label="해제" isDisabled />
                    </Stack>
                    <Text color="secondary" size="xsm">
                      저장소 인제스트 · {formatDateTime(job.createdAt)}
                    </Text>
                  </Stack>
                ))}
              </Stack>
            )}
          </Stack>

          {/* 품질 게이트 안내 (목업 문구 그대로) */}
          <Card variant="blue">
            <Stack gap={1}>
              <Text weight="semibold">인제스트 품질 게이트 (R-ING-1)</Text>
              <Text size="xsm">
                빌드 출력·반복 문서는 배제됩니다(.graphifyignore) · 시크릿 파일(.env, .pem 등)은 자동 스킵 · 미지원 언어는 .graphifyrc 매핑 또는 수동 노트화
              </Text>
            </Stack>
          </Card>
        </>
      )}
    </Stack>
  );
}
