/**
 * «예시» 표시 공통 부품 시험 (지시 403).
 * 규격: 알약 모양(글 11px·배경 #f3f4f6·글 #6b7280·테두리 #e5e7eb·둥근 모서리),
 * data-mock-note="true", title·aria-label «실제 값이 아닌 예시입니다».
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MockNote } from './mock-note';

describe('«예시» 표시 부품 (지시 403)', () => {
  afterEach(() => cleanup());

  it('«예시» 글자와 data-mock-note 속성이 있다', () => {
    render(<MockNote />);
    const note = screen.getByText('예시');
    expect(note).toBeInTheDocument();
    expect(note.getAttribute('data-mock-note')).toBe('true');
  });

  it('title·aria-label 이 «실제 값이 아닌 예시입니다» 다', () => {
    render(<MockNote />);
    const note = screen.getByText('예시');
    expect(note).toHaveAttribute('title', '실제 값이 아닌 예시입니다');
    expect(note).toHaveAttribute('aria-label', '실제 값이 아닌 예시입니다');
  });

  it('알약 모양 — 글 11px·배경 #f3f4f6·글 #6b7280·테두리 #e5e7EB·둥근 모서리', () => {
    render(<MockNote />);
    const note = screen.getByText('예시');
    expect(note).toHaveStyle({
      'font-size': '11px',
      background: '#f3f4f6',
      color: '#6b7280',
      border: '1px solid #e5e7eb',
      'border-radius': '10px',
    });
  });
});
