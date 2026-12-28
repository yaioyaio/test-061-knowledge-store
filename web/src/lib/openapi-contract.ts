// 웹 클라이언트(api.ts)와 서버 오픈API(openapi.json)를 기계로 대조하는 분석 로직.
// 지시 79 D-65, 지시 80 D-66에서 넓혔다. 이 파일은 제품 코드가 import 하지 않는다 — 테스트 전용이다.
// (번들에 들어가면 안 되므로 화면·api.ts 에서 참조하지 않는다.)
//
// 세 가지를 본다.
//   검사 1: 웹이 부르는 (메서드, 경로) 가 오픈API에 있는가 — 없으면 실패.
//            request 로 감싸지 않고 fetch 를 직접 부르는 호출도 포함한다 (지시 80 (라)).
//   검사 2: 각 호출의 응답 타입 T 와 오픈API 2xx 스키마가 어긋나는 속성 (지시 80 (나)에서 실패 처리).
//   깊이: 최상위 속성과 그 안 한 단계까지 본다 (지시 80 (다)) — 객체·객체 배열의 내부까지,
//            그보다 깊은 단계는 보지 않는다.
//
// 분석은 TypeScript 컴파일러 API로 한다 (정규식이 아니다). 정규식으로 보면
// 제네릭 인자·템플릿 문자열·타입 에일리어스를 잘못 읽는다.

import nodePath from 'node:path';

import ts from 'typescript';

/** 웹이 부르는 한 호출. */
export type ApiCall = {
  /** api.ts 안 줄 번호 (1부터). */
  line: number;
  /** 대문자 메서드. 소스에 없으면 GET. */
  method: string;
  /** 소스에 적힌 경로 그대로 (쿼리 포함, 템플릿은 {p} 로 치환). */
  rawPath: string;
  /** 비교용 경로 — 쿼리를 뗀 것. */
  path: string;
  /** 경로 또는 메서드를 문자열로 못 뽑았는지. */
  unparseable: boolean;
  /** 못 뽑은 이유 (unparseable 일 때만). */
  why: string;
  /** 응답 타입 T 를 소스에 적힌 그대로. 직접 fetch 는 빈 문자열. */
  typeText: string;
  /** T 를 푼 결과. 직접 fetch 는 미확정(타입을 못 얻음). */
  body: WebBody;
  /** request 를 거치지 않은 직접 fetch 호출인지 (지시 80 (라)). */
  directFetch: boolean;
};

/** 응답 타입 T 를 푼 결과. */
export type WebBody =
  | { kind: 'none' }
  | { kind: 'unknown' }
  | { kind: 'object'; props: Prop[] };

/**
 * 속성 한 개 — 웹 타입 쪽과 오픈API 스키마 쪽이 같은 모양을 쓴다 (비교를 단순하게 하려고).
 * nested 는 그 속성의 값이 객체·객체 배열일 때 그 안의 속성 목록이다 (지시 80 (다)).
 */
export type Prop = { name: string; optional: boolean; nested?: Prop[]; array?: boolean; open?: boolean };

/** 오픈API 스키마를 푼 한 단계. */
export type OpenApiSchema = {
  /** 스키마 이름 ($ref 의 마지막 조각). 인라인이면 빈 문자열. */
  name: string;
  props: Prop[];
  required: string[];
  /** additionalProperties 로 열려 있는지 (임의 키를 받아도 되는지). */
  open: boolean;
};

/** 오픈API의 한 연산. */
export type OpenApiOperation = {
  method: string;
  /** 소스의 경로 (/buckets/{bucketId} 형태). */
  path: string;
  /** 2xx 응답의 본문 스키마. 없으면 null. */
  schema: OpenApiSchema | null;
  /** 2xx 코드 목록. */
  successCodes: string[];
};

/** 중첩을 볼 깊이 한도 — 최상위(0) 그 안(1)까지. 그보다 깊이는 보지 않는다. */
const MAX_DEPTH = 1;

const HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
]);

/** 소스 파일을 컴파일러 프로그램으로 연다 — 같은 폴더의 tsconfig.json 을 쓴다. */
function makeProgram(
  filePath: string,
): { program: ts.Program; source: ts.SourceFile } {
  const dir = nodePath.dirname(filePath);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    allowJs: false,
    resolveJsonModule: true,
  };

  const configPath = ts.findConfigFile(dir, ts.sys.fileExists, 'tsconfig.json');
  let finalOptions = options;
  if (configPath) {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!read.error) {
      const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, nodePath.dirname(configPath));
      finalOptions = { ...parsed.options, noEmit: true, skipLibCheck: true };
    }
  }

  const program = ts.createProgram([filePath], finalOptions);
  const source = program.getSourceFile(filePath);
  if (!source) throw new Error('소스를 열 수 없음: ' + filePath);
  return { program, source };
}

/**
 * 첫 인자(경로)를 문자열로 읽는다.
 * 템플릿의 각 치환 자리는 {p} 하나로 바꾼다 — 오픈API 의 {이름} 과 자릿수를 맞춘다.
 * 이름까지 맞추면 웹 변수명과 스키마 자리명이 달라도 계속 어긋나므로 자릿만 본다.
 */
function readPath(node: ts.Node | undefined): { text: string; ok: boolean; why: string } {
  if (node === undefined) return { text: '', ok: false, why: '첫 인자 없음' };
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { text: node.text, ok: true, why: '' };
  }
  if (ts.isTemplateExpression(node)) {
    // 치환 자리를 무조건 {p}로 보면 조건부 쿼리가 경로로 새어 들어온다
    // (`/graph/communities${...}` 처럼 자리가 쿼리 문자열인 경우). 쿼리 자리면
    // 거기서 끊는다 — 리터럴에 이미 '?'가 있어도 같다.
    // head 에도 같은 규칙이 있다 (`/review/queue?limit=${...}` 는 head 에 '?'가 있다).
    const headCut = node.head.text.indexOf('?');
    if (headCut !== -1) return { text: node.head.text.slice(0, headCut), ok: true, why: '' };

    let out = node.head.text;
    for (const span of node.templateSpans) {
      const literal = span.literal.text;
      const cut = literal.indexOf('?');
      if (cut !== -1) {
        // 리터럴 안에 쿼리가 시작되면 앞부분까지만 경로다 (예: "/links?limit=").
        out += '{p}' + literal.slice(0, cut);
        break;
      }
      if (hasQueryLiteral(span.expression)) break;
      out += '{p}' + literal;
    }
    return { text: out, ok: true, why: '' };
  }
  return {
    text: '',
    ok: false,
    why: '경로가 문자열·템플릿이 아님: ' + node.getText().slice(0, 60),
  };
}

/** 치환 식 안에 '?'로 시작하는 쿼리 조각이 들어 있는지 본다. */
function hasQueryLiteral(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (n.text.includes('?')) {
        found = true;
        return;
      }
    }
    if (ts.isTemplateExpression(n) && n.head.text.includes('?')) found = true;
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** 첫 '?' 이후(쿼리)를 뗀다 — 템플릿 치환을 한 뒤에 부른다. */
export function stripQuery(path: string): string {
  const q = path.indexOf('?');
  return q === -1 ? path : path.slice(0, q);
}

/** 두 번째 인자에서 method 를 읽는다. 속성이 없으면 GET. */
function readMethod(node: ts.Node | undefined): { method: string; ok: boolean; why: string } {
  if (node === undefined) return { method: 'GET', ok: true, why: '' };
  if (!ts.isObjectLiteralExpression(node)) {
    return { method: 'GET', ok: false, why: '두 번째 인자가 객체 리터럴이 아님(메서드를 못 읽음)' };
  }
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    if (prop.name.getText() !== 'method') continue;
    if (
      ts.isStringLiteral(prop.initializer) ||
      ts.isNoSubstitutionTemplateLiteral(prop.initializer)
    ) {
      return { method: prop.initializer.text.toUpperCase(), ok: true, why: '' };
    }
    return { method: 'GET', ok: false, why: 'method 값이 문자열이 아님' };
  }
  return { method: 'GET', ok: true, why: '' };
}

/** 타입 기호에서 본문 모양을 푼다. */
function readBodyType(
  typeNode: ts.TypeNode | undefined,
  checker: ts.TypeChecker,
): WebBody {
  if (!typeNode) return { kind: 'unknown' };
  return unwrapType(checker.getTypeAtLocation(typeNode), checker);
}

/** 유니언을 걷고 배열이면 원소를 따라가 본문 모양을 얻는다. */
function unwrapType(type: ts.Type, checker: ts.TypeChecker): WebBody {
  if (type.isUnionOrIntersection()) {
    const members = type.isUnion() ? type.types : [type];
    const rest = members.filter(
      (t) =>
        (t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0,
    );
    if (members.length > 0 && rest.length === 0) return { kind: 'none' };
    for (const t of rest) {
      const inner = unwrapType(t, checker);
      if (inner.kind === 'object') return inner;
      if (inner.kind === 'none') return inner;
    }
    if (rest.length === 0) return { kind: 'none' };
    return { kind: 'unknown' };
  }

  if (type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never)) {
    return { kind: 'none' };
  }
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
    return { kind: 'unknown' };
  }

  // 배열·튜플이면 원소 타입을 본다 (배열 응답은 원소의 속성을 비교한다).
  const apparent = checker.getApparentType(type);
  const typeArgs = checker.getTypeArguments(apparent as ts.TypeReference);
  if (typeArgs && typeArgs.length > 0 && isArrayLike(apparent)) {
    return unwrapType(typeArgs[0]!, checker);
  }

  const props = propsOf(apparent, checker, 0, new Set());
  if (props.length === 0) return { kind: 'unknown' };

  return { kind: 'object', props };
}

/**
 * 타입의 속성 목록을 얻는다. 값이 객체·객체 배열이면 그 안의 속성도 한 단계 더 싣는다
 * (지시 80 (다)) — 그보다 깊은 단계는 보지 않는다.
 *
 * seen 은 순환 방지다 — 자기 자신을 가리키는 타입이 있으면 깊이 한도가 있어도
 * 같은 타입을 반복 싣지 않는다.
 */
function propsOf(
  type: ts.Type,
  checker: ts.TypeChecker,
  depth: number,
  seen: Set<ts.Type>,
): Prop[] {
  if (depth > MAX_DEPTH) return [];
  if (seen.has(type)) return [];
  const next = new Set(seen);
  next.add(type);

  const symbols = checker.getPropertiesOfType(type);
  const out: Prop[] = [];
  for (const symbol of symbols) {
    const prop: Prop = {
      name: symbol.getName(),
      optional: (symbol.flags & ts.SymbolFlags.Optional) !== 0,
    };
    if (depth < MAX_DEPTH) {
      const declared = symbol.valueDeclaration ?? symbol.declarations?.[0];
      if (declared) {
        const valueType = checker.getTypeOfSymbolAtLocation(symbol, declared);
        const nested = nestedOf(valueType, checker, depth + 1, next);
        if (nested) {
          if (nested.array) prop.array = true;
          if (nested.props.length > 0) prop.nested = nested.props;
        }
      }
    }
    out.push(prop);
  }
  return out;
}

/** 속성의 값이 객체면 그 속성 목록을, 배열이면 원소의 속성 목록을 돌려준다. */
/**
 * 스칼라인지 본다 — 원본 타입 플래그로 판정한다.
 *
 * getApparentType 을 먼저 씌우면 안 된다: 문자열 타입은 getApparentType 을 거치면
 * Object 플래그로 바뀌고 String·Number 내장 메서드가 속성처럼 보인다(직접 확인했다).
 */
function isScalar(type: ts.Type): boolean {
  return !!(
    type.flags &
    (ts.TypeFlags.Any |
      ts.TypeFlags.Unknown |
      ts.TypeFlags.String |
      ts.TypeFlags.Number |
      ts.TypeFlags.BigInt |
      ts.TypeFlags.Boolean |
      ts.TypeFlags.Void |
      ts.TypeFlags.Undefined |
      ts.TypeFlags.Null |
      ts.TypeFlags.Never)
  );
}

function nestedOf(
  type: ts.Type,
  checker: ts.TypeChecker,
  depth: number,
  seen: Set<ts.Type>,
): { props: Prop[]; array: boolean } | null {
  if (type.isUnionOrIntersection()) {
    const members = type.isUnion() ? type.types : [type];
    const rest = members.filter((t) => !isScalar(t));
    if (rest.length === 0) return null;
    // 여러 성분이면 배열인지 보고 첫 객체 성분을 쓴다.
    const isArray = rest.some((t) => isArrayLike(checker.getApparentType(t)));
    for (const t of rest) {
      const inner = nestedOf(t, checker, depth, seen);
      if (inner && inner.props.length > 0) return { props: inner.props, array: isArray };
    }
    return null;
  }

  // 스칼라는 안쪽이 없다 — 여기서 걸러야 문자열 내장 메서드가 속성으로 들어오지 않는다.
  if (isScalar(type)) return null;

  const apparent = checker.getApparentType(type);

  const typeArgs = checker.getTypeArguments(apparent as ts.TypeReference);
  if (typeArgs && typeArgs.length > 0 && isArrayLike(apparent)) {
    const inner = propsOf(typeArgs[0]!, checker, depth, seen);
    return inner.length > 0 ? { props: inner, array: true } : null;
  }

  const props = propsOf(apparent, checker, depth, seen);
  return props.length > 0 ? { props, array: false } : null;
}

/** 배열·튜플·읽기전용 배열인지 본다. */
function isArrayLike(type: ts.Type): boolean {
  const symbol = type.getSymbol();
  if (!symbol) return false;
  const name = symbol.getName();
  return name === 'Array' || name === 'ReadonlyArray';
}

/** 한 호출을 만들어 돌려준다 — request 와 직접 fetch 가 같이 쓴다. */
function makeCall(
  node: ts.CallExpression,
  source: ts.SourceFile,
  checker: ts.TypeChecker,
  directFetch: boolean,
): ApiCall {
  const pathRead = readPath(node.arguments[0]);
  const methodRead = readMethod(node.arguments[1]);
  const ok = pathRead.ok && methodRead.ok;
  const why = [pathRead.why, methodRead.why].filter((w) => w !== '').join('; ');
  const typeArg = directFetch ? undefined : node.typeArguments?.[0];

  let text = pathRead.text;
  if (directFetch && text !== '') {
    // 직접 fetch 는 `${BASE}/...` 처럼 베이스 치환이 앞에 붙는다 — 첫 '/' 부터가 경로다.
    const slash = text.indexOf('/');
    text = slash === -1 ? text : text.slice(slash);
  }

  return {
    line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    method: methodRead.method,
    rawPath: text,
    path: ok ? stripQuery(text) : '',
    unparseable: !ok,
    why,
    typeText: typeArg ? typeArg.getText(source) : directFetch ? '(직접 fetch — 타입 인자 없음)' : '(없음)',
    body: readBodyType(typeArg, checker),
    directFetch,
  };
}

/** api.ts 의 모든 request<T>(...) 호출을 뽑는다 (직접 fetch 는 포함하지 않는다). */
export function collectApiCalls(apiPath: string): ApiCall[] {
  const { program, source } = makeProgram(apiPath);
  const checker = program.getTypeChecker();
  const calls: ApiCall[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'request'
    ) {
      calls.push(makeCall(node, source, checker, false));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return calls.sort((a, b) => a.line - b.line);
}

/**
 * api.ts 안의 직접 fetch 호출을 뽑는다 (지시 80 (라)).
 *
 * request 를 거치지 않는 호출(멀티파트 업로드 등)은 검사 1 사각지대였다 —
 * 실제로 업로드 경로가 '웹이 안 부르는 연산' 목록에 떴다. 경로만 대조한다.
 * 응답 타입은 이 호출 형태에서 얻지 못하므로(반환 타입은 감싸는 함수의 몫) 검사 2 대상이 아니다.
 */
export function collectDirectFetchCalls(apiPath: string): {
  /** 경로까지 뽑힌 직접 fetch 호출. */
  calls: ApiCall[];
  /** 경로를 인자에서 못 얻은 호출의 줄 번호 — 공통 래퍼처럼 경로가 변수에서 오는 경우. 숨기지 않고 세어 보고한다. */
  skipped: number[];
} {
  const { program, source } = makeProgram(apiPath);
  const checker = program.getTypeChecker();
  const calls: ApiCall[] = [];
  const skipped: number[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'fetch'
    ) {
      const first = node.arguments[0];
      // 공통 래퍼는 경로가 인자가 아니라 변수에서 온다 (`` `${BASE}${path}` ``).
      // 리터럴 조각에 '/' 가 하나도 없으면 그 종류다 — 대조 대상이 아니라 건너뛴다.
      if (first === undefined || !hasPathLiteral(first)) {
        skipped.push(lineOf(node, source));
        ts.forEachChild(node, visit);
        return;
      }
      calls.push(makeCall(node, source, checker, true));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return { calls: calls.sort((a, b) => a.line - b.line), skipped };
}

/**
 * 첫 인자에 경로 리터럴이 있는지 본다.
 *
 * 소스 텍스트에 '/' 가 있으면 경로가 인자에 적혀 있는 것이고, 없으면 경로가 변수에서
 * 온다 (공통 래퍼의 `` `${BASE}${path}` `` 처럼). 템플릿 조각을 하나씩 훑는 것보다
 * 이 파일에서 정확하고 단순하다 — 조각 노드는 별도 구문 노드라 순회가 어긋나기 쉽다.
 */
function hasPathLiteral(node: ts.Node): boolean {
  return node.getText().includes('/');
}

/** 노드의 줄 번호 (1부터). */
function lineOf(node: ts.Node, source: ts.SourceFile): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

/** 오픈API 문서를 읽어서 연산 목록과 스키마 조회기를 만들어 돌려준다. */
export function readOpenApi(doc: Record<string, unknown>): {
  operations: OpenApiOperation[];
  /** 스키마를 푼다 — $ref 는 따라가고 값이 객체·객체 배열이면 그 안도 한 단계 푼다 (지시 80 (다)). */
  schemaOf: (node: unknown) => OpenApiSchema | null;
} {
  const paths = (doc['paths'] ?? {}) as Record<string, Record<string, unknown>>;
  const components = (doc['components'] ?? {}) as Record<string, unknown>;
  const schemas = (components['schemas'] ?? {}) as Record<string, Record<string, unknown>>;

  /** 한 스키마 객체를 푼다. seen 은 순환($ref 가 자기 자신을 가리키는 경우) 방지. */
  const fromObject = (obj: Record<string, unknown>, name: string, depth: number, seen: Set<string>): OpenApiSchema => {
    const propsObj = (obj['properties'] ?? {}) as Record<string, unknown>;
    const requiredRaw = obj['required'];
    const required = Array.isArray(requiredRaw)
      ? requiredRaw.filter((r): r is string => typeof r === 'string')
      : [];
    const nested = depth < MAX_DEPTH;
    const props: Prop[] = Object.keys(propsObj).map((key) => {
      const prop: Prop = { name: key, optional: !required.includes(key) };
      if (nested) {
        const inner = nestedOfSchema(propsObj[key], depth + 1, new Set(seen));
        if (inner) {
          if (inner.array) prop.array = true;
          // 안쪽 스키마가 열려 있으면 그 단계의 비교가 이 플래그를 본다.
          prop.open = inner.open;
          if (inner.props.length > 0) prop.nested = inner.props;
        }
      }
      return prop;
    });
    return {
      name,
      props,
      required,
      open: obj['additionalProperties'] !== undefined && obj['additionalProperties'] !== false,
    };
  };

  /** 속성 값의 스키마에서 안쪽 속성을 얻는다 — 배열이면 원소의 속성. */
  const nestedOfSchema = (
    node: unknown,
    depth: number,
    seen: Set<string>,
  ): { props: Prop[]; array: boolean; open: boolean } | null => {
    if (!node || typeof node !== 'object') return null;
    const obj = node as Record<string, unknown>;
    const isOpen = (o: Record<string, unknown>) =>
      o['additionalProperties'] !== undefined && o['additionalProperties'] !== false;
    const ref = obj['$ref'];
    if (typeof ref === 'string') {
      const name = ref.split('/').pop() ?? '';
      if (seen.has(name)) return null;
      const resolved = schemas[name];
      if (!resolved) return null;
      const inner = new Set(seen);
      inner.add(name);
      const schema = fromObject(resolved, name, depth, inner);
      return schema.props.length > 0
        ? { props: schema.props, array: false, open: schema.open }
        : null;
    }
    if (obj['type'] === 'array') {
      const items = obj['items'];
      const inner = nestedOfSchema(items, depth, seen);
      return inner ? { props: inner.props, array: true, open: inner.open } : null;
    }
    if (obj['properties'] !== undefined) {
      const schema = fromObject(obj, '', depth, seen);
      return schema.props.length > 0
        ? { props: schema.props, array: false, open: isOpen(obj) }
        : null;
    }
    return null;
  };

  const schemaOf = (node: unknown): OpenApiSchema | null => {
    if (!node || typeof node !== 'object') return null;
    const obj = node as Record<string, unknown>;
    const ref = obj['$ref'];
    if (typeof ref === 'string') {
      const parts = ref.split('/');
      const name = parts[parts.length - 1] ?? '';
      const resolved = schemas[name];
      if (!resolved) return { name, props: [], required: [], open: false };
      return fromObject(resolved, name, 0, new Set([name]));
    }
    if (obj['properties'] !== undefined || obj['type'] !== undefined)
      return fromObject(obj, '', 0, new Set());
    return null;
  };

  const operations: OpenApiOperation[] = [];
  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (!HTTP_METHODS.has(method)) continue;
      const responses = (op as Record<string, unknown>)['responses'] as
        | Record<string, unknown>
        | undefined;
      const successCodes = responses ? Object.keys(responses).filter((c) => c.startsWith('2')) : [];

      let schema: OpenApiSchema | null = null;
      for (const code of successCodes) {
        const content = (responses?.[code] as Record<string, unknown> | undefined)?.['content'] as
          | Record<string, unknown>
          | undefined;
        if (!content) continue;
        for (const media of Object.values(content)) {
          const s = schemaOf((media as Record<string, unknown> | undefined)?.['schema']);
          if (s) {
            schema = s;
            break;
          }
        }
        if (schema) break;
      }

      operations.push({ method: method.toUpperCase(), path, schema, successCodes });
    }
  }

  return { operations, schemaOf };
}
