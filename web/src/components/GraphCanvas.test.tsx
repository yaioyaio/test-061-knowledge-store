import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GraphCanvas from './GraphCanvas';

afterEach(() => cleanup());

const nodes = [
  { gid: 'a', label: '노드 A', type: 'Concept', bucketId: 'b1', bucketName: '버킷', confidenceTag: 'EXTRACTED', confidence: 0.9, communityId: 'c1' },
  { gid: 'b', label: '노드 B', type: 'Concept', bucketId: 'b1', bucketName: '버킷', confidenceTag: 'INFERRED', confidence: 0.5 },
  { gid: 'c', label: '노드 C', type: 'Concept', bucketId: 'b1', bucketName: '버킷', confidenceTag: 'AMBIGUOUS', confidence: 0.2 },
];
const edges = [
  { gid: 'e1', sourceGid: 'a', targetGid: 'b', type: 'rel' },
  { gid: 'e2', sourceGid: 'b', targetGid: 'c', type: 'rel' },
];
const communities = [{ id: 'c1', label: '커뮤니티', color: '#2563eb', size: 1 }];

describe('GraphCanvas', () => {
  it('노드 3·엣지 2면 graph-node 3개·graph-edge 2개', () => {
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} />);
    expect(screen.getAllByTestId('graph-node')).toHaveLength(3);
    expect(screen.getAllByTestId('graph-edge')).toHaveLength(2);
  });
  it('한 끝이 없는 엣지는 그리지 않는다', () => {
    render(<GraphCanvas nodes={nodes} edges={[{ gid: 'x', sourceGid: 'a', targetGid: 'z', type: 'rel' }]} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} />);
    expect(screen.queryAllByTestId('graph-edge')).toHaveLength(0);
  });
  it('원을 누르면 onSelect가 그 gid로 불린다', () => {
    const onSelect = vi.fn();
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={onSelect} onOpen={vi.fn()} mode="force" zoom={100} />);
    fireEvent.click(screen.getByRole('button', { name: '노드 A' }));
    expect(onSelect).toHaveBeenCalledWith('a');
  });
  it('두 번 누르면 onOpen이 불린다', () => {
    const onOpen = vi.fn();
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={onOpen} mode="force" zoom={100} />);
    fireEvent.doubleClick(screen.getByRole('button', { name: '노드 A' }));
    expect(onOpen).toHaveBeenCalledWith('a');
  });
  it('selectedGid를 주면 graph-selected-ring이 1개', () => {
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid="a" onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} />);
    expect(screen.getAllByTestId('graph-selected-ring')).toHaveLength(1);
  });
  it('AMBIGUOUS 노드는 채움이 #ffffff', () => {
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} />);
    const circles = screen.getAllByTestId('graph-node');
    expect(circles[2].getAttribute('fill')).toBe('#ffffff');
  });
  it('커뮤니티 색이 채움으로 쓰인다', () => {
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} />);
    expect(screen.getAllByTestId('graph-node')[0].getAttribute('fill')).toBe('#2563eb');
  });
});

describe('지시 238 — 표시 옵션·경로 하이라이트', () => {
  it('showLabels=false면 text가 없다', () => {
    const { container } = render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} showLabels={false} />);
    expect(container.querySelectorAll('text')).toHaveLength(0);
  });
  it('highlightEdgeIds에 든 엣지만 data-highlight와 주황 stroke', () => {
    render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid="a" onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} highlightEdgeIds={new Set(['e1'])} />);
    const els = screen.getAllByTestId('graph-edge');
    expect(els[0].getAttribute('data-highlight')).toBe('true');
    expect(els[0].getAttribute('stroke')).toBe('#f97316');
    expect(els[1].getAttribute('data-highlight')).toBeNull();
  });
});

describe('지시 244 — svg xmlns', () => {
  it('svg에 xmlns 속성이 있다', () => {
    const { container } = render(<GraphCanvas nodes={nodes} edges={edges} communities={communities} selectedGid={null} onSelect={vi.fn()} onOpen={vi.fn()} mode="force" zoom={100} />);
    expect(container.querySelector('svg')?.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg');
  });
});
