'use client';
import { Card } from '@astryxdesign/core/Card';
import { Stack, Text } from '@astryxdesign/core';
import Link from 'next/link';

/** 통계 카드 (목업 02·03 공통): 폭 316 높이 120, 라벨 12px, 숫자 26px. */
export function StatCard({ label, value, caption, captionColor }: { label: string; value: string; caption: string; captionColor: string }) {
  return (
    <Card width={316} height={120} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '10px' }}>
      <Stack gap={1}>
        <Text style={{ color: '#6b7280', fontSize: '12px' }}>{label}</Text>
        <Text style={{ color: '#111827', fontSize: '26px', fontWeight: 700 }}>{value}</Text>
        <Text style={{ color: captionColor, fontSize: '11px' }}>{caption}</Text>
      </Stack>
    </Card>
  );
}

/** 소스/문서 행 (목업 02·03 공통): 높이 52, 상태 알약 100x24. */
export function SourceRow({ prefix, name, caption, stateLabel, stateBg }: { prefix: string; name: string; caption: string; stateLabel: string; stateBg: string }) {
  return (
    <Stack direction="horizontal" gap={0} style={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: '8px', height: '52px', padding: '0 24px', alignItems: 'center' }}>
      <Text style={{ color: '#6b7280', fontSize: '11px', flex: '0 0 54px' }}>{prefix}</Text>
      <Stack gap={0} style={{ flex: '1 1 auto', minWidth: 0 }}>
        <Text style={{ color: '#111827', fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</Text>
        <Text style={{ color: '#9ca3af', fontSize: '11px' }}>{caption}</Text>
      </Stack>
      <Text style={{ background: stateBg, color: '#ffffff', fontSize: '11px', width: '100px', height: '24px', borderRadius: '12px', textAlign: 'center', lineHeight: '24px', flex: '0 0 100px', marginLeft: '12px' }}>{stateLabel}</Text>
    </Stack>
  );
}

/** 칸 고정 폭 스타일 (지시 156 J-1): flex 0 0 폭, 넘침 자르기, min-width 0. */
export function colStyle(width: number): Record<string, string | number> {
  return { width: `${width}px`, flex: '0 0 ' + width + 'px', overflow: 'hidden', minWidth: 0 };
}
/** 표 머리 띠 (지시 156): 988x36, 배경 #f3f4f6. 칸 정의 배열을 받는다. */
export function TableHeaderBand({ cols }: { cols: Array<{ label: string; width: number }> }) {
  return (
    <Stack direction="horizontal" style={{ width: '988px', height: '36px', background: '#f3f4f6', borderRadius: '6px', padding: '0 24px' }}>
      {cols.map((c) => (<Text key={c.label} style={{ ...colStyle(c.width), color: '#6b7280', fontSize: '11px', fontWeight: 700, lineHeight: '36px' }}>{c.label}</Text>))}
    </Stack>
  );
}
/** 안내 상자 (목업 02·03 공통): 폭 988 높이 72, #eff6ff. tone='yellow'면 노란 계열. */
export function NoticeBox({ title, body, tone }: { title: string; body: string; tone?: 'blue' | 'yellow' }) {
  const yellow = tone === 'yellow';
  return (
    <Card width={988} height={72} padding={6} style={{ background: yellow ? '#fffbeb' : '#eff6ff', border: `1px solid ${yellow ? '#fde68a' : '#bfdbfe'}`, borderRadius: '10px', padding: '14px 24px' }}>
      <Stack gap={1}>
        <Text style={{ color: yellow ? '#b45309' : '#1d4ed8', fontSize: '12px', fontWeight: 700 }}>{title}</Text>
        <Text style={{ color: yellow ? '#b45309' : '#1e40af', fontSize: '11px' }}>{body}</Text>
      </Stack>
    </Card>
  );
}

/** 빠른 이동 링크 카드 (목업 02·03 공통): 240x44. */
export function QuickLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href}>
      <Card width={240} height={44} padding={6} style={{ background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '8px', boxSizing: 'border-box', padding: '0 0 0 24px', display: 'flex', alignItems: 'center' }}>
        <Text style={{ color: '#374151', fontSize: '13px' }}>{label}</Text>
      </Card>
    </Link>
  );
}

/** 버킷 선택 상자 (목업 02·03 공통): 폭 240 높이 30. */
export function BucketSelector({ items, selected, onChange }: { items: Array<{ id: string; name: string }>; selected: string; onChange: (id: string) => void }) {
  return (
    <select aria-label="버킷 선택" value={selected} onChange={(e) => onChange(e.target.value)} style={{ width: '240px', height: '30px', background: '#ffffff', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', color: '#374151' }}>
      {items.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  );
}

/** 화면 머리 (지시 139): 제목·부제 왼쪽, 오른쪽 요소 한 줄. 지시 346: 본문 8px 오프셋 보정. */
export function ScreenHeader({ title, subtitle, right }: { title: string; subtitle: string; right?: React.ReactNode }) {
  return (
    <Stack direction="horizontal" hAlign="between" gap={3} style={{ width: '988px', marginTop: '-8px' }}>
      <Stack gap={1}>
        <Text style={{ color: '#111827', fontSize: '20px', fontWeight: 700 }}>{title}</Text>
        <Text style={{ color: '#6b7280', fontSize: '13px' }}>{subtitle}</Text>
      </Stack>
      {right}
    </Stack>
  );
}

/** 진행 막대 (화면 05·20 공용): 폭 700 높이 8. */
export function ProgressBar({ pct, color }: { pct: number; color: string }) {
  return (
    <Stack style={{ width: '700px', height: '8px', background: '#e5e7eb', borderRadius: '4px' }}>
      <Stack style={{ width: `${pct}%`, height: '8px', background: color, borderRadius: '4px' }} />
    </Stack>
  );
}
