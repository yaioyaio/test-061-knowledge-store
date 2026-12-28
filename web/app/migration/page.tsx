'use client';

/**
 * 마이그레이션 목록 화면 (화면 19 보조) — 최근 마이그레이션 없음 안내.
 * 지시 34: 내비 모델에 따라 설정 화면에서 진입 버튼이 필요하나,
 * 서버에 마이그레이션 목록 엔드포인트가 없으므로 이 화면은 안내만 제공한다.
 * 실제 폴링은 /migration/[migrationId]에서 수행한다.
 */

import { useRouter } from 'next/navigation';
import { Button, Heading, Stack, Text } from '@astryxdesign/core';

export default function MigrationIndexPage() {
  const router = useRouter();

  return (
    <Stack gap={4} padding={4}>
      <Heading level={1}>마이그레이션 실행 + 상태</Heading>
      <Text color="secondary">
        표시할 마이그레이션이 없습니다. 통합 모드 설정에서 전환을 시작하면 이 화면에서 진행 상태를 볼 수 있습니다.
      </Text>
      <Stack direction="horizontal" gap={2}>
        <Button label="통합 모드 설정으로" clickAction={() => router.push('/integration')} />
      </Stack>
    </Stack>
  );
}
