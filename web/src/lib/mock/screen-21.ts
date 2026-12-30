/**
 * 화면 21 목 자료 — 목업 SCREEN-21-DOC-UPLOAD.svg 의 예시 값.
 * 서버 값이 생기면 실제 값으로 바꾼다 (지시 308).
 *
 * 쓰임: 목업에 있는데 화면에 없고 값·동작도 없는 글자만 목업 글자 그대로 그린다
 * (지시 308 (다)). 목 자료로 그린 요소에는 data-mock="true" 를 붙인다.
 * 파일 예시 행 3개(아키텍처-결정서.pdf «추출 완료»·릴리즈-가이드.docx «추출 중
 * 62%»·조직도.png «대기»)와 미리보기 예시 행(Decision/Concept/Symbol 노드, 엣지
 * «… 외 10건»)의 목업 예시 행은 실제 목록이 있는 자리를 차지하므로 섞지 않는다
 * (지시 308 규칙 6 — 실제 목록 옆 예시 행 금지, 빈 상태일 때만 예시 행).
 */

/**
 * «시맨틱 추출 실행 (선택 파일)» 단추 (목업 :80). 화면에 파일 목록 아래 자리가
 * 없고 별도 추출 실행 API 도 없어 목업 모양 그대로 무동작 단추로 그린다.
 */
export const SCREEN21_MOCK_SEMANTIC_RUN_LABEL = '시맨틱 추출 실행 (선택 파일)';

/**
 * «제외» 단추 (목업 :121 — 적재 단추 줄 첫 자리). 화면의 체크 상자로 제외를
 * 이미 하고 있어 별도 «제외» 동작은 없어 목업 모양 그대로 무동작 단추로 그린다.
 */
export const SCREEN21_MOCK_EXCLUDE_LABEL = '제외';

/**
 * 미리보기 하단 각주 (목업 :126). 정적 안내 문구라 API 가 없다.
 */
export const SCREEN21_MOCK_COMMIT_NOTE =
  '적재 시 gid 부여(F1) 후 지식 버킷 스토어에 기록 — 원본 PDF는 보존';

/** 지시 335 항목 1: 미리보기가 없을 때 그리는 목업 제목 (목업 :172). */
export const SCREEN21_MOCK_PREVIEW_TITLE = '추출 결과 미리보기 — 아키텍처-결정서.pdf';

/** 지시 335 항목 1: 미리보기 각주 문구 (목업 :194) — 실제 미리보기 카드와 같은 문구. */
export const SCREEN21_MOCK_PREVIEW_NOTE =
  '적재 전 검수 — 체크 해제 시 제외됨 · AMBIGUOUS는 검수 큐로 (R-SEA-4)';

/** 지시 335 항목 1: 미리보기 예시 노드 행 3개 (목업 :244-312) — 이름·태그·점수·체크 여부. */
export const SCREEN21_MOCK_PREVIEW_NODES: Array<{ label: string; tag: 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS'; score: string; checked: boolean }> = [
  { label: 'Decision: 스토어 분할 규칙', tag: 'EXTRACTED', score: '1.0', checked: true },
  { label: 'Concept: 통합 모드 파사드', tag: 'INFERRED', score: '0.85', checked: true },
  { label: 'Symbol: RelateStoreRule', tag: 'AMBIGUOUS', score: '0.55', checked: false },
];

/** 지시 335 항목 1: 미리보기 예시 엣지 행 2개 (목업 :388-416). */
export const SCREEN21_MOCK_PREVIEW_EDGES: Array<{ label: string; tag: 'EXTRACTED' | 'INFERRED'; score: string | null }> = [
  { label: '스토어 분할 규칙 —DECIDES→ 버킷=스토어=프로세스', tag: 'EXTRACTED', score: null },
  { label: '통합 모드 파사드 —REFERENCES→ 스토어 분할 규칙', tag: 'INFERRED', score: '0.75' },
];

/** 지시 335 항목 1: «… 외 10건 (스크롤)» (목업 :448). */
export const SCREEN21_MOCK_PREVIEW_MORE = '… 외 10건 (스크롤)';

/** 지시 335 항목 1·10: «적재 대상: 노드 8 · 엣지 12 · 검수 큐 2» (목업 :492). */
export const SCREEN21_MOCK_PREVIEW_TARGET = '적재 대상: 노드 8 · 엣지 12 · 검수 큐 2';

/** 지시 335 항목 7: «업로드 파일» 0건일 때 그리는 목업 예시 행 3개 (목업 :312-546). */
export const SCREEN21_MOCK_FILE_ROWS: Array<{
  name: string;
  state: string;
  stateBg: string;
  stateColor: string;
  stateWidth: string;
  desc?: string;
  progress?: number;
  selected?: boolean;
}> = [
  { name: '아키텍처-결정서.pdf', state: '추출 완료', stateBg: '#ecfdf5', stateColor: '#047857', stateWidth: '80px', desc: '노드 9 · 엣지 14 · 시맨틱 패스 1회', selected: true },
  { name: '릴리즈-가이드.docx', state: '추출 중 62%', stateBg: '#eff6ff', stateColor: '#1d4ed8', stateWidth: '110px', progress: 0.62 },
  { name: '조직도.png', state: '대기', stateBg: '#f3f4f6', stateColor: '#4b5563', stateWidth: '60px', desc: '이미지 — 비전 모델 필요 시 추출' },
];
