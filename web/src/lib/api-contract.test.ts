// 웹 클라이언트와 오픈API 대조 테스트 (지시 79 D-65).
//
// 두 검사:
//   검사 1 (실패 처리): 웹이 부르는 (메서드, 경로) 가 오픈API에 있어야 한다.
//            경로를 문자열로 못 뽑은 호출도 있으면 실패다 (해석기를 넓혀 0으로 만든다 — 예외 목록 금지).
//            반대로 오픈API에 있는데 웹이 안 부르는 연산은 실패가 아니라 목록(정보)이다.
//   검사 2 (목록만): 응답 타입과 2xx 스키마의 어긋남을 세 종류로 모은다. 이번에는 실패시키지
//            않고 건수와 전체 목록을 이 테스트 출력에 남긴다.
//
// 저장소의 openapi.json 을 파일로 읽는다 — 네트워크 없음. 경로는 상대 경로다.

// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ApiCall, OpenApiSchema, Prop } from './openapi-contract';
import {
  collectApiCalls,
  collectDirectFetchCalls,
  readOpenApi,
  stripQuery,
} from './openapi-contract';

/** 저장소 루트 — 이 파일은 web/src/lib 에 있으므로 두 단계 위가 web, 세 단계 위가 루트다. */
const REPO_ROOT = nodePath.resolve(__dirname, '..', '..', '..');
const API_TS = nodePath.join(REPO_ROOT, 'web', 'src', 'lib', 'api.ts');
const OPENAPI_JSON = nodePath.join(REPO_ROOT, 'server', 'internal', 'openapi', 'openapi.json');

/** 오픈API 대조에서 필요한 최소 문서 모양 — 가짜 문서도 같은 형태로 준다. */
type Doc = Record<string, unknown>;

/**
 * 목록을 테스트 출력에 남긴다 — 이번 지시에서는 실패시키지 않는 정보다.
 *
 * console 은 이 설정에서 통과한 테스트의 내용을 표시하지 않는다(직접 확인했다 —
 * 통과 테스트에서 console.log·console.info 를 불러도 pnpm test 출력에 안 찍힌다).
 * 그래서 표준 출력에 직접 쓴다. 산출 파일은 남기지 않는다.
 */
function emit(text: string): void {
  process.stdout.write(text.endsWith('\n') ? text : text + '\n');
}

/** 경로 자리 수를 맞춘다 — 웹의 {p} 와 스키마의 {이름} 을 같은 자릿으로 본다. */
function pathKey(path: string): string {
  const segments = path.split('/');
  return segments
    .map((s) => (s.startsWith('{') && s.endsWith('}') ? '{}' : s))
    .join('/');
}

/** 한 호출의 어긋남 종류. 속성은 중첩 경로를 담는다 (예: items[].bucketId). */
export type Mismatch =
  | { kind: 'A'; call: ApiCall; prop: string }
  | { kind: 'B'; call: ApiCall; prop: string }
  | { kind: 'C'; call: ApiCall; detail: string };

/**
 * 응답 타입과 스키마를 비교해 어긋남을 돌려준다.
 * A: 웹에 있는데 스키마에 없는 속성 (스키마가 열려 있으면 세지 않는다)
 * B: 웹에서 필수인데 스키마 required 에 없는 속성
 * C: 본문 유무가 서로 다른 경우
 *
 * 중첩도 같은 규칙으로 본다 (지시 80 (다)) — 웹 쪽이 한 단계 더 들어가 있는 속성과
 * 스키마 쪽 속성을 이름으로 맞춰 비교한다. 배열은 표기에 '[]' 를 붙인다.
 */
export function compareBody(call: ApiCall, schema: OpenApiSchema | null): Mismatch[] {
  const out: Mismatch[] = [];

  if (call.body.kind === 'unknown') return out;

  if (call.body.kind === 'none') {
    // 웹은 본문 없다고 본다 — 스키마가 있으면 어긋남이다.
    if (schema && schema.props.length > 0) {
      out.push({ kind: 'C', call, detail: `웹 본문 없음 / 스키마 ${schema.name}` });
    }
    return out;
  }

  // 웹은 본문이 있다.
  if (!schema) {
    out.push({ kind: 'C', call, detail: '웹 본문 있음 / 오픈API 2xx 스키마 없음' });
    return out;
  }

  compareProps(call, schema, out);
  return out;
}

/** 한 단계의 속성 목록을 비교한다 — 중첩이면 compareNested 로 들어간다. */
function compareProps(call: ApiCall, schema: OpenApiSchema, out: Mismatch[]): void {
  if (call.body.kind !== 'object') return;

  const byName = new Map(schema.props.map((p) => [p.name, p]));
  const required = new Set(schema.required);

  for (const prop of call.body.props) {
    const found = byName.get(prop.name);
    const label = prop.array ? `${prop.name}[]` : prop.name;
    if (!found) {
      // 스키마가 임의 키를 받아도 되면 웹이 읽는 키가 문제일 수 없다.
      if (!schema.open) out.push({ kind: 'A', call, prop: label });
      continue;
    }
    if (!prop.optional && !required.has(prop.name)) {
      out.push({ kind: 'B', call, prop: label });
    }
    // 양쪽 다 안쪽 속성을 갖고 있으면 한 단계 더 본다.
    if (prop.nested && found.nested) compareNested(call, prop, found, label, out);
  }
}

/** 중첩 한 단계를 비교한다 — 웹의 안쪽과 스키마의 안쪽을 이름으로 맞춘다. */
function compareNested(
  call: ApiCall,
  web: Prop,
  api: Prop,
  label: string,
  out: Mismatch[],
): void {
  // 부모 라벨에 이미 배열 표시가 붙어 있다 (예: 'items[]') — 여기에 또 붙이지 않는다.
  const base = label;
  const apiNested = api.nested ?? [];
  const apiRequired = new Set(apiNested.filter((p) => !p.optional).map((p) => p.name));
  const apiByName = new Map(apiNested.map((p) => [p.name, p]));

  for (const prop of web.nested ?? []) {
    const found = apiByName.get(prop.name);
    const childLabel = prop.array ? `${base}.${prop.name}[]` : `${base}.${prop.name}`;
    if (!found) {
      // 안쪽이 열려 있는지는 그 단계의 스키마가 정한다.
      if (!api.open) out.push({ kind: 'A', call, prop: childLabel });
      continue;
    }
    if (!prop.optional && !apiRequired.has(prop.name)) {
      out.push({ kind: 'B', call, prop: childLabel });
    }
  }
}

/** 줄 모양: "메서드 경로: 종류 속성명". */
export function formatMismatch(m: Mismatch): string {
  const where = `${m.call.method} ${m.call.rawPath}`;
  if (m.kind === 'C') return `${where}: C ${m.detail}`;
  return `${where}: ${m.kind} ${m.prop}`;
}

/** 호출 목록을 줄번호로 정렬한 뒤 비교 결과를 모은다. */
export function collectMismatches(
  calls: ApiCall[],
  ops: ReturnType<typeof readOpenApi>['operations'],
): Mismatch[] {
  const byKey = new Map<string, (typeof ops)[number][]>();
  for (const op of ops) {
    const key = `${op.method} ${pathKey(op.path)}`;
    const list = byKey.get(key) ?? [];
    list.push(op);
    byKey.set(key, list);
  }

  const out: Mismatch[] = [];
  for (const call of calls) {
    if (call.unparseable) continue;
    const matches = byKey.get(`${call.method} ${pathKey(call.path)}`);
    if (!matches || matches.length === 0) continue; // 검사 1이 잡는다
    // 같은 키의 연산이 여러 개면 첫 번째 스키마를 쓴다 (경로당 메서드 1개라 실제로는 없음).
    for (const m of compareBody(call, matches[0]!.schema)) out.push(m);
  }
  return out.sort((a, b) => formatMismatch(a).localeCompare(formatMismatch(b)));
}

describe('오픈API 대조 — 검사 1 경로', () => {
  const doc = JSON.parse(readFileSync(OPENAPI_JSON, 'utf8')) as Doc;
  const { operations } = readOpenApi(doc);
  const calls = collectApiCalls(API_TS);
  const direct = collectDirectFetchCalls(API_TS);
  const fetches = direct.calls;

  it('호출을 모두 뽑는다 (해석 못 한 것이 없어야 한다)', () => {
    const bad = calls.filter((c) => c.unparseable);
    // 해석 못 한 호출은 대조에서 빠지므로 0 이어야 한다 — 예외 목록으로 덮지 않는다.
    expect(
      bad.map((c) => `${c.line}행: ${c.why}`),
      `해석 못 한 request 호출 ${bad.length}건`,
    ).toEqual([]);
    const badFetch = fetches.filter((c) => c.unparseable);
    expect(
      badFetch.map((c) => `${c.line}행: ${c.why}`),
      `해석 못 한 직접 fetch 호출 ${badFetch.length}건`,
    ).toEqual([]);
    expect(calls.length).toBeGreaterThan(0);
    emit(
      `[개수] api.ts 의 request 호출 ${calls.length}건(해석 못 한 ${bad.length}건), ` +
        `직접 fetch 호출 ${fetches.length}건(해석 못 한 ${badFetch.length}건), ` +
        `경로를 인자에서 못 얻은 직접 fetch ${direct.skipped.length}건` +
        (direct.skipped.length > 0 ? `(${direct.skipped.join(', ')}행 — 공통 래퍼)` : ''),
    );
  });

  it('웹이 부르는 (메서드, 경로) 는 오픈API에 있다', () => {
    const known = new Set(operations.map((op) => `${op.method} ${pathKey(op.path)}`));
    // request 로 감싼 호출과 직접 fetch 호출을 함께 본다 (지시 80 (라)).
    const every = [...calls, ...fetches];
    const missing = every
      .filter((c) => !c.unparseable)
      .filter((c) => !known.has(`${c.method} ${pathKey(c.path)}`));

    expect(
      missing.map((c) => `${c.method} ${c.path} (api.ts ${c.line}행)`),
      `오픈API에 없는 경로를 부르는 호출 ${missing.length}건`,
    ).toEqual([]);
  });

  it('오픈API에 있는데 웹이 안 부르는 연산은 목록으로 남긴다 (정보 — 실패 아님)', () => {
    const used = new Set(
      [...calls, ...fetches].filter((c) => !c.unparseable).map((c) => `${c.method} ${pathKey(c.path)}`),
    );
    const unused = operations.filter((op) => !used.has(`${op.method} ${pathKey(op.path)}`));

    // 실패시키지 않는다 — 개수와 목록을 출력에 남긴다.
    emit(
      `[정보] 오픈API 연산 ${operations.length}개 중 웹이 부르지 않는 연산 ${unused.length}개:\n` +
        unused.map((op) => `  ${op.method} ${op.path}`).sort().join('\n'),
    );
    expect(unused.length).toBeGreaterThanOrEqual(0);
  });
});

describe('오픈API 대조 — 검사 2 응답 필드 (실패 처리)', () => {
  const doc = JSON.parse(readFileSync(OPENAPI_JSON, 'utf8')) as Doc;
  const { operations } = readOpenApi(doc);
  const calls = collectApiCalls(API_TS);
  const mismatches = collectMismatches(calls, operations);

  it('응답 타입의 필드는 오픈API 스키마에 있어야 한다 (A·B·C 0건)', () => {
    const a = mismatches.filter((m) => m.kind === 'A');
    const b = mismatches.filter((m) => m.kind === 'B');
    const c = mismatches.filter((m) => m.kind === 'C');

    // 어긋남이 있으면 실패다 — 예외·허용 목록을 두지 않는다. 목록은 실패 메시지에 싣는다.
    emit(
      `[목록] 응답 필드 어긋남 총 ${mismatches.length}건 — ` +
        `A(웹에만 있음) ${a.length}건, B(웹 필수·스키마 선택) ${b.length}건, C(본문 유무) ${c.length}건` +
        (mismatches.length > 0 ? '\n' + mismatches.map(formatMismatch).join('\n') : ''),
    );

    expect(mismatches.map(formatMismatch)).toEqual([]);
  });
});

describe('오픈API 대조 — 검사기가 실제로 잡는지 (지시 79 (라))', () => {
  // 가짜 소스·가짜 오픈API로 네 종류가 잡히고 일치하면 0건인지 본다.
  // 여기서는 문자열 분석 대신 같은 비교 함수를 직접 써서 판정을 확인한다.

  const fakeDoc = {
    paths: {
      '/things/{id}': {
        get: {
          responses: {
            '200': {
              description: 'ok',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Thing' },
                },
              },
            },
          },
        },
      },
      '/empty': {
        delete: {
          responses: { '204': { description: '없음' } },
        },
      },
    },
    components: {
      schemas: {
        Thing: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string' }, name: { type: 'string' } },
        },
      },
    },
  } as Doc;

  const { operations, schemaOf } = readOpenApi(fakeDoc);

  const call = (over: Partial<ApiCall>): ApiCall => ({
    line: 1,
    method: 'GET',
    rawPath: '/things/{p}',
    path: '/things/{p}',
    unparseable: false,
    why: '',
    typeText: 'T',
    body: { kind: 'object', props: [] },
    directFetch: false,
    ...over,
  });

  it('경로 자리 수를 맞춰 비교한다', () => {
    expect(pathKey('/things/{p}')).toBe(pathKey('/things/{id}'));
    expect(pathKey('/a/{p}/b')).not.toBe(pathKey('/a/{p}/c'));
    expect(stripQuery('/x?limit={p}')).toBe('/x');
  });

  it('오픈API에 없는 경로는 목록에서 잡힌다', () => {
    const known = new Set(operations.map((op) => `${op.method} ${pathKey(op.path)}`));
    expect(known.has('GET /things/{}')).toBe(true);
    expect(known.has('GET /nowhere/{}')).toBe(false);
  });

  it('A — 웹에만 있는 속성을 잡는다', () => {
    const schema = schemaOf({ $ref: '#/components/schemas/Thing' })!;
    const found = collectMismatches(
      [call({ body: { kind: 'object', props: [{ name: 'id', optional: false }, { name: 'ghost', optional: false }] } })],
      operations,
    );
    expect(found.map(formatMismatch)).toEqual(['GET /things/{p}: A ghost']);
    expect(schema.props.map((p) => p.name)).toEqual(['id', 'name']);
  });

  it('B — 웹 필수·스키마 선택 속성을 잡는다', () => {
    const found = collectMismatches(
      [call({ body: { kind: 'object', props: [{ name: 'id', optional: false }, { name: 'name', optional: false }] } })],
      operations,
    );
    // 스키마에서 name 은 선택(required 에 없음) — 웹이 필수로 적었으면 B 다.
    expect(found.map(formatMismatch)).toEqual(['GET /things/{p}: B name']);
  });

  it('C — 본문 유무 불일치를 잡는다 (양방향)', () => {
    const noBody = collectMismatches(
      [call({ method: 'DELETE', rawPath: '/empty', path: '/empty', body: { kind: 'none' } })],
      operations,
    );
    expect(noBody).toEqual([]); // 스키마가 없으므로 C 아님

    // 스키마 있는 연산에 '본문 없음'을 적으면 C 다.
    const withSchema = collectMismatches(
      [call({ body: { kind: 'none' } })],
      operations,
    );
    expect(withSchema.map(formatMismatch)).toEqual([
      'GET /things/{p}: C 웹 본문 없음 / 스키마 Thing',
    ]);

    // 스키마 없는 경로에 본문을 적으면 C 다 — 오픈API에 있는 204 전용 경로는 스키마가 없다.
    const extra = collectMismatches(
      [
        call({
          method: 'DELETE',
          rawPath: '/empty',
          path: '/empty',
          body: { kind: 'object', props: [{ name: 'x', optional: false }] },
        }),
      ],
      operations,
    );
    expect(extra.map(formatMismatch)).toEqual(['DELETE /empty: C 웹 본문 있음 / 오픈API 2xx 스키마 없음']);
  });

  it('일치하면 0건이다', () => {
    const found = collectMismatches(
      [call({ body: { kind: 'object', props: [{ name: 'id', optional: false }, { name: 'name', optional: true }] } })],
      operations,
    );
    expect(found).toEqual([]);
  });

  it('스키마가 열려 있으면 A 를 세지 않는다', () => {
    const openDoc = {
      paths: {
        '/open': {
          get: {
            responses: {
              '200': {
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/Open' } },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: { Open: { type: 'object', additionalProperties: true, properties: { id: { type: 'string' } } } },
      },
    } as Doc;
    const ops = readOpenApi(openDoc).operations;
    const found = collectMismatches(
      [call({ rawPath: '/open', path: '/open', body: { kind: 'object', props: [{ name: 'id', optional: true }, { name: 'whatever', optional: true }] } })],
      ops,
    );
    // 열려 있으므로 웹이 읽는 'whatever'는 세지 않는다 (A 없음).
    expect(found.map(formatMismatch)).toEqual([]);
  });

  it('미확정(unknown) 본문은 어긋남을 만들지 않는다', () => {
    const found = collectMismatches([call({ body: { kind: 'unknown' } })], operations);
    expect(found).toEqual([]);
  });

  // ── 아래는 실제 분석 함수(파일 → 호출)를 가짜 소스로 검증한다 ──────────
  // 메모리에 있는 소스 문자열을 저장소 밖 임시 폴더에 써서 분석하고 바로 지운다.
  // 저장소에는 아무것도 남지 않는다(패키지 폴더 검사 대상이 아니다).

  it('가짜 소스에서 없는 경로를 뽑는다', () => {
    const calls = analyzeFakeSource(
      "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
        "const a = request<void>('/nowhere');\n" +
        "const b = request<void>(`/things/${'x'}`, { method: 'DELETE' });\n",
    );

    expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual([
      'DELETE /things/{p}',
      'GET /nowhere',
    ]);
    const known = new Set(operations.map((op) => `${op.method} ${pathKey(op.path)}`));
    expect(known.has('GET /nowhere')).toBe(false);
    expect(calls.every((c) => !c.unparseable)).toBe(true);
  });

  it('가짜 소스에서 응답 타입의 속성과 선택 여부를 푼다', () => {
    const calls = analyzeFakeSource(
      "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
        "type Thing = { id: string; name?: string };\n" +
        "request<Thing>('/things/{id}');\n" +
        "request<Thing[]>('/things');\n",
    );

    const one = calls.find((c) => c.path === '/things/{id}')!;
    expect(one.body).toEqual({
      kind: 'object',
      props: [
        { name: 'id', optional: false },
        { name: 'name', optional: true },
      ],
    });

    // 배열이면 원소 타입의 최상위 속성을 본다.
    const many = calls.find((c) => c.path === '/things')!;
    expect(many.body.kind).toBe('object');
    expect((many.body as { kind: 'object'; props: { name: string }[] }).props.map((p) => p.name)).toEqual(['id', 'name']);
  });

  it('가짜 소스에서 조건부 쿼리와 본문 없음·미확정을 가른다', () => {
    const calls = analyzeFakeSource(
      "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
        "type Thing = { id: string };\n" +
        "declare const id: string;\n" +
        "declare const flag: boolean;\n" +
        "request<void>('/things/' + id);\n" + // 경로가 문자열·템플릿이 아님
        "request<void>(`/things${flag ? '?q=1' : ''}`);\n" + // 조건부 쿼리
        "request<void>('/empty');\n" + // 본문 없음
        "request<unknown>('/unknown');\n" + // 미확정
        "request<Thing | null>('/maybe');\n", // 유니언
    );
    const byLine = [...calls].sort((a, b) => a.line - b.line);

    // 소스 순서 그대로 확인한다 — 해석 못 한 호출은 rawPath 가 빈 값이라 경로로 조회할 수 없다.
    // ① 경로가 문자열·템플릿이 아니면 해석 못 함으로 잡혀야 한다 (실제 파일에서 0 이어야
    //    하므로 해석기를 넓혀야 한다 — 예외 목록으로 덮지 않는다).
    expect(byLine[0]!.unparseable).toBe(true);
    expect(byLine[0]!.why).toContain('문자열·템플릿이 아님');

    // ② 조건부 쿼리는 경로에서 떨어진다.
    expect(byLine[1]!.path).toBe('/things');
    expect(byLine[1]!.unparseable).toBe(false);

    expect(byLine[2]!.body.kind).toBe('none');
    expect(byLine[3]!.body.kind).toBe('unknown');
    expect(byLine[4]!.body.kind).toBe('object');
  });

  it('가짜 소스·가짜 오픈API로 A·B·C 가 잡히고 일치하면 0건이다', () => {
    // 소스까지 통째로 바꿔 가며 본다 — 타입 선언만 바꾸면 어긋남이 바뀐다.
    const run = (typeDecl: string, typeArg: string) =>
      collectMismatches(
        analyzeFakeSource(
          "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
            typeDecl +
            `request<${typeArg}>('/things/{id}');\n`,
        ),
        operations,
      ).map(formatMismatch);

    // 일치 — 0건
    expect(run('type Thing = { id: string; name?: string };', 'Thing')).toEqual([]);

    // A — 스키마에 없는 속성
    expect(run('type Ghost = { id: string; extra: string };', 'Ghost')).toEqual([
      'GET /things/{id}: A extra',
    ]);

    // B — 웹 필수·스키마 선택
    expect(run('type Loose = { id: string; name: string };', 'Loose')).toEqual([
      'GET /things/{id}: B name',
    ]);

    // C — 웹은 본문 없음인데 스키마가 있다
    expect(run('type Unused = {};', 'void')).toEqual([
      'GET /things/{id}: C 웹 본문 없음 / 스키마 Thing',
    ]);
  });

  // ── 깊이 확장 (지시 80 (다)) — 최상위 안 한 단계까지 같은 규칙으로 본다 ──────────

  it('목록 항목(배열 원소) 안의 속성도 A·B 로 본다', () => {
    // 가짜 오픈API: 목록 응답의 원소에 id(필수)·score(선택)가 있다.
    const listDoc = {
      paths: {
        '/list': {
          get: {
            responses: {
              '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/List' } } } },
            },
          },
        },
      },
      components: {
        schemas: {
          List: {
            type: 'object',
            required: ['items'],
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/Item' } },
            },
          },
          Item: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string' }, score: { type: 'number' } },
          },
        },
      },
    } as Doc;
    const ops = readOpenApi(listDoc).operations;

    const run = (typeDecl: string, typeArg: string) =>
      collectMismatches(
        analyzeFakeSource(
          "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
            typeDecl +
            `request<${typeArg}>('/list');\n`,
        ),
        ops,
      ).map(formatMismatch);

    // 일치 — 0건
    expect(
      run('type R = { items: { id: string; score?: number }[] };', 'R'),
    ).toEqual([]);

    // A — 원소 안에 스키마에 없는 속성
    expect(
      run('type A1 = { items: { id: string; ghost: string }[] };', 'A1'),
    ).toEqual(['GET /list: A items[].ghost']);

    // B — 원소 안에서 웹 필수·스키마 선택
    expect(
      run('type A2 = { items: { id: string; score: number }[] };', 'A2'),
    ).toEqual(['GET /list: B items[].score']);
  });

  it('중첩 객체 안의 속성도 같은 규칙으로 본다', () => {
    const metaDoc = {
      paths: {
        '/with-meta': {
          get: {
            responses: {
              '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/WithMeta' } } } },
            },
          },
        },
      },
      components: {
        schemas: {
          WithMeta: {
            type: 'object',
            required: ['meta'],
            properties: {
              // 안쪽도 필수·선택을 갈라서 본다 (웹이 필수로 적었는데 스키마가 선택이면 B 다).
              meta: {
                type: 'object',
                required: ['tookMs'],
                properties: { tookMs: { type: 'number' }, opt: { type: 'number' } },
              },
            },
          },
        },
      },
    } as Doc;
    const ops = readOpenApi(metaDoc).operations;

    const run = (typeDecl: string, typeArg: string) =>
      collectMismatches(
        analyzeFakeSource(
          "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
            typeDecl +
            `request<${typeArg}>('/with-meta');\n`,
        ),
        ops,
      ).map(formatMismatch);

    expect(run('type M = { meta: { tookMs: number; opt?: number } };', 'M')).toEqual([]);
    // 웹이 필수로 적었는데 스키마의 안쪽 required 에 없으면 B 다.
    expect(run('type M2 = { meta: { tookMs: number; opt: number } };', 'M2')).toEqual([
      'GET /with-meta: B meta.opt',
    ]);
    // 안쪽에 스키마에 없는 속성(닫힌 스키마)은 A 다.
    expect(run('type M3 = { meta: { tookMs: number; ghost: string } };', 'M3')).toEqual([
      'GET /with-meta: A meta.ghost',
    ]);
  });

  it('두 단계보다 deeper 는 보지 않는다', () => {
    const deepDoc = {
      paths: {
        '/deep': {
          get: {
            responses: {
              '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Deep' } } } },
            },
          },
        },
      },
      components: {
        schemas: {
          Deep: {
            type: 'object',
            required: ['a'],
            properties: {
              // 세 단계까지 있는 스키마 — 검사 한도는 두 단계다.
              a: {
                type: 'object',
                required: ['b'],
                properties: {
                  b: { type: 'object', properties: { c: { type: 'string' } } },
                },
              },
            },
          },
        },
      },
    } as Doc;
    const ops = readOpenApi(deepDoc).operations;

    // 웹의 세 번째 단계 속성(deeper)은 스키마에 없어도 검사 한도(두 단계) 밖이라 잡히지 않는다.
    const found = collectMismatches(
      analyzeFakeSource(
        "async function request<T>(_p: string): Promise<T> { return null as T; }\n" +
          "type D = { a: { b: { c: string; deeper: string } } };\n" +
          "request<D>('/deep');\n",
      ),
      ops,
    ).map(formatMismatch);
    expect(found).toEqual([]);
  });

  it('직접 fetch 도 경로 대조에 들어간다', () => {
    const { calls, skipped } = collectDirectFetchCalls(API_TS);

    // 업로드처럼 직접 부르는 호출이 잡혀야 한다 (지시 80 (라)).
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.directFetch)).toBe(true);
    expect(calls.some((c) => c.path.includes('/ingest/documents'))).toBe(true);

    // 경로를 인자에서 못 얻은 호출(공통 래퍼)은 숨기지 않고 세어 있다.
    expect(skipped.length).toBeGreaterThan(0);
  });
});

/** 저장소 밖 임시 폴더에 가짜 소스를 써서 분석한 뒤 지운다. */
function analyzeFakeSource(source: string): ApiCall[] {
  const dir = mkdtempSync(nodePath.join(tmpdir(), 'api-contract-'));
  const file = nodePath.join(dir, 'api.ts');
  try {
    writeFileSync(file, source, 'utf8');
    return collectApiCalls(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
