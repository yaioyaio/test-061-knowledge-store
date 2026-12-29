'use client';

/**
 * 마이그레이션 목록 화면 (화면 19 보조) — 최근 마이그레이션 없음 안내.
 * 지시 34: 내비 모델에 따라 설정 화면에서 진입 버튼이 필요하나,
 * 서버에 마이그레이션 목록 엔드포인트가 없으므로 이 화면은 안내만 제공한다.
 * 실제 폴링은 /migration/[migrationId]에서 수행한다.
 */

import { useRouter } from 'next/navigation';
import { Button, Stack, Text } from '@astryxdesign/core';
import { Card } from '@astryxdesign/core/Card';
import { ScreenHeader } from '@/src/components/bucket-screen';

export default function MigrationIndexPage() {
  const router = useRouter();

  return (
    <Stack gap={4} padding={4}>
      <ScreenHeader title="마이그레이션 실행 + 상태" subtitle="논리적 → 물리적 통합 전환 (R-MIG-1) · 스냅샷 생성 → 병합 → 검증" />
      <Card padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px', padding: '24px' }}>
        <Stack gap={2}>
          <Text style={{ color: '#6b7280', fontSize: '13px' }}>표시할 마이그레이션이 없습니다. 통합 모드 설정에서 전환을 시작하면 이 화면에서 진행 상태를 볼 수 있습니다.</Text>
          <Button label="통합 모드 설정으로" style={{ height: '34px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', color: '#374151', alignSelf: 'flex-start' }} clickAction={() => router.push('/integration')} />
        </Stack>
      </Card>
    </Stack>
  );
}
