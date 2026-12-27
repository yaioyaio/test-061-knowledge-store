'use client';

/**
 * 인제스트 화면 (화면 05) — 버킷별 인제스트 잡 상태 목록.
 * 규격: 목업 SCREEN-05-INGEST-STATUS, API 명세 §4.5.
 * 잡 실행은 Python 워커 담당 — 화면은 상태 조회와 취소만 (확정 T-6).
 * 지시 15-C: 문서 업로드 섹션 추가 (화면 21, API 명세 §4.5).
 */

import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Heading,
  Stack,
  Text,
} from '@astryxdesign/core';
import {
  buckets,
  BucketItem,
  ingest,
  IngestJob,
  UploadResponse,
} from '@/src/lib/api';

const STATE_LABEL: Record<string, string> = {
  queued: '대기',
  running: '실행 중',
  preview_ready: '미리보기 준비',
  committed: '적재 완료',
  failed: '실패',
  cancelled: '취소됨',
};

export default function IngestPage() {
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<string>('');
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 문서 업로드 상태
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    buckets
      .list()
      .then((res) => {
        setBucketList(res.items);
        if (res.items.length > 0) {
          setSelectedBucket(res.items[0].id);
        }
      })
      .catch(() => setError('버킷 목록을 불러오지 못했습니다.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedBucket) return;
    ingest
      .bucketStatus(selectedBucket)
      .then((res) => setJobs(res.items))
      .catch(() => setError('인제스트 상태를 불러오지 못했습니다.'));
  }, [selectedBucket]);

  async function handleCancel(jobId: string) {
    try {
      await ingest.cancelJob(jobId);
      setJobs((prev) =>
        prev.map((job) =>
          job.id === jobId ? { ...job, state: 'cancelled' } : job,
        ),
      );
    } catch {
      setError('잡 취소에 실패했습니다.');
    }
  }

  // 지시 15-C: 문서 업로드
  async function handleUpload() {
    if (!selectedBucket || uploadFiles.length === 0) return;
    setUploading(true);
    setUploadError(null);
    setUploadResult(null);
    try {
      const result = await ingest.uploadDocuments(selectedBucket, uploadFiles);
      setUploadResult(result);
      setUploadFiles([]);
      // 업로드 성공 후 잡 목록 새로고침
      const jobsRes = await ingest.bucketStatus(selectedBucket);
      setJobs(jobsRes.items);
    } catch (err) {
      if (err instanceof Error && err.message.includes('413')) {
        setUploadError('업로드 용량이 초과되었습니다.');
      } else if (err instanceof Error && err.message.includes('400')) {
        setUploadError('허용되지 않는 파일 형식입니다. (.md, .markdown, .txt만 허용)');
      } else if (err instanceof Error && err.message.includes('404')) {
        setUploadError('버킷을 찾을 수 없습니다.');
      } else {
        setUploadError('업로드에 실패했습니다.');
      }
    } finally {
      setUploading(false);
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    setUploadFiles(files);
    setUploadResult(null);
    setUploadError(null);
  }

  if (loading) {
    return (
      <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
        <Text color="secondary">불러오는 중…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4} style={{ padding: 'var(--spacing-4)' }}>
      <Heading level={1}>인제스트</Heading>

      {error && (
        <Text color="accent" role="alert">
          {error}
        </Text>
      )}

      {/* 버킷 선택 */}
      {bucketList.length > 0 && (
        <Stack gap={2} style={{ maxWidth: '24rem' }}>
          <Text weight="semibold">버킷</Text>
          <Stack direction="horizontal" gap={2}>
            {bucketList.map((bucket) => (
              <Button
                key={bucket.id}
                label={bucket.name}
                clickAction={() => setSelectedBucket(bucket.id)}
              />
            ))}
          </Stack>
        </Stack>
      )}

      {/* 지시 15-C: 문서 업로드 섹션 */}
      {selectedBucket && (
        <Stack gap={3} style={{ maxWidth: '32rem' }}>
          <Heading level={2}>문서 업로드</Heading>
          <Text color="secondary" size="sm">
            .md, .markdown, .txt 파일만 허용됩니다. 파일당 10MB, 요청당 20개까지 업로드할 수 있습니다.
          </Text>

          {/* 파일 입력 */}
          <Stack gap={2}>
            <label htmlFor="doc-upload-files" style={{ fontWeight: 600 }}>
              파일 선택
            </label>
            <input
              id="doc-upload-files"
              type="file"
              multiple
              accept=".md,.markdown,.txt"
              onChange={handleFileSelect}
              style={{
                padding: 'var(--spacing-2)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-2)',
              }}
            />
            {uploadFiles.length > 0 && (
              <Text color="secondary" size="sm">
                선택된 파일: {uploadFiles.length}개
              </Text>
            )}
          </Stack>

          {/* 업로드 버튼 */}
          <Button
            label={uploading ? '업로드 중…' : '업로드'}
            isDisabled={uploading || uploadFiles.length === 0}
            clickAction={handleUpload}
          />

          {/* 업로드 결과 */}
          {uploadError && (
            <Text color="accent" role="alert">
              {uploadError}
            </Text>
          )}

          {uploadResult && (
            <Stack gap={2}>
              <Text weight="semibold">업로드 결과</Text>
              <Text color="secondary" size="sm">
                잡 {uploadResult.jobs.length}개 생성
              </Text>
              {uploadResult.jobs.map((job) => (
                <Stack key={job.jobId} gap={1}>
                  <Text size="sm">{job.name}</Text>
                  <Text color="secondary" size="xsm">
                    jobId: {job.jobId}
                  </Text>
                </Stack>
              ))}
              {uploadResult.skipped.length > 0 && (
                <Stack gap={1}>
                  <Text weight="semibold" size="sm">
                    건너뛴 파일 ({uploadResult.skipped.length}개)
                  </Text>
                  {uploadResult.skipped.map((item, idx) => (
                    <Text key={idx} color="secondary" size="xsm">
                      {item.name}: {item.reason}
                    </Text>
                  ))}
                </Stack>
              )}
            </Stack>
          )}
        </Stack>
      )}

      {/* 잡 목록 */}
      {selectedBucket && jobs.length === 0 ? (
        <Text color="secondary">이 버킷에 잡이 없습니다.</Text>
      ) : (
        <Stack gap={3}>
          {jobs.map((job) => (
            <Stack key={job.id} gap={2}>
              <Stack direction="horizontal" gap={2} hAlign="end">
                <Badge label={STATE_LABEL[job.state] ?? job.state} />
                <Badge label={job.kind} />
              </Stack>
              {job.sourceRef && (
                <Text color="secondary" size="xsm">
                  {job.sourceRef}
                </Text>
              )}
              {job.errorDetail && (
                <Text color="accent" size="xsm">
                  {job.errorDetail}
                </Text>
              )}
              <Text color="secondary" size="xsm">
                생성: {new Date(job.createdAt).toLocaleString('ko-KR')}
              </Text>
              {job.state === 'queued' && (
                <Button
                  label="취소"
                  clickAction={() => handleCancel(job.id)}
                />
              )}
            </Stack>
          ))}
        </Stack>
      )}

      {bucketList.length === 0 && (
        <Text color="secondary">
          버킷이 없습니다. 버킷 관리에서 먼저 생성하세요.
        </Text>
      )}
    </Stack>
  );
}