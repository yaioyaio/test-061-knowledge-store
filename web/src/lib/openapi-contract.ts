// 웹 클라이언트(api.ts)와 서버 오픈API(openapi.json)를 기계로 대조하는 분석 로직.
// 지시 79 D-65. 이 파일은 제품 코드가 import 하지 않는다 — 테스트 전용이다.
// (번들에 들어가면 안 되므로 화면·api.ts 에서 참조하지 않는다.)
//
// 두 가지를 본다.
//   검사 1: 웹이 부르는 (메서드, 경로) 가 오픈API에 있는가 — 없으면 실패.
//   검사 2: 각 호출의 응답 타입 T 와 오픈API 2xx 스키마가 어긋나는 속성 — 목록만.
//
// 분석은 TypeScript 컴파일러 API로 한다 (정규식이 아니다). 정규식으로 보면
// 제네릭 인자·템플릿 문자열·타입 에일리어스를 잘못 읽는다.
//
// 범위는 최상위 한 단계다 — 중첩 객체 안은 보지 않는다.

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
  /** 응답 타입 T 를 소스에 적힌 그대로. */
  typeText: string;
  /** T 를 푼 결과. */
  body: WebBody;
};

/** 응답 타입 T 를 푼 결과. */
export type WebBody =
  | { kind: 'none' }
  | { kind: 'unknown' }
  | { kind: 'object'; props: WebProp[] };

/** 웹 타입의 한 속성. */
export type WebProp = { name: string; optional: boolean };

/** 오픈API 스키마를 푼 한 단계. */
export type OpenApiSchema = {
  /** 스키마 이름 ($ref 의 마지막 조각). 인라인이면 빈 문자열. */
  name: string;
  props: WebProp[];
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

/** 유니언을 걷고 배열이면 원소를 따라가 최상위 속성을 얻는다. */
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

  // 배열·튜플이면 원소 타입을 본다 (배열 응답은 원소의 최상위 속성을 비교한다).
  const apparent = checker.getApparentType(type);
  const typeArgs = checker.getTypeArguments(apparent as ts.TypeReference);
  if (typeArgs && typeArgs.length > 0 && isArrayLike(apparent)) {
    return unwrapType(typeArgs[0]!, checker);
  }

  const props = checker.getPropertiesOfType(apparent);
  if (props.length === 0) return { kind: 'unknown' };

  return {
    kind: 'object',
    props: props.map((p) => ({
      name: p.getName(),
      optional: (p.flags & ts.SymbolFlags.Optional) !== 0,
    })),
  };
}

/** 배열·튜플·읽기전용 배열인지 본다. */
function isArrayLike(type: ts.Type): boolean {
  const symbol = type.getSymbol();
  if (!symbol) return false;
  const name = symbol.getName();
  return name === 'Array' || name === 'ReadonlyArray';
}

/** api.ts 의 모든 request<T>(...) 호출을 뽑는다. */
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
      const pathRead = readPath(node.arguments[0]);
      const methodRead = readMethod(node.arguments[1]);
      const ok = pathRead.ok && methodRead.ok;

      const why = [pathRead.why, methodRead.why].filter((w) => w !== '').join('; ');
      const typeArg = node.typeArguments?.[0];

      calls.push({
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        method: methodRead.method,
        rawPath: pathRead.text,
        path: pathRead.ok ? stripQuery(pathRead.text) : '',
        unparseable: !ok,
        why,
        typeText: typeArg ? typeArg.getText(source) : '(없음)',
        body: readBodyType(typeArg, checker),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return calls.sort((a, b) => a.line - b.line);
}

/** 오픈API 문서를 읽어서 연산 목록과 스키마 조회기를 만들어 돌려준다. */
export function readOpenApi(doc: Record<string, unknown>): {
  operations: OpenApiOperation[];
  /** 스키마 한 단계를 푼다 — $ref 는 한 번만 따라간다 (범위: 최상위 한 단계). */
  schemaOf: (node: unknown) => OpenApiSchema | null;
} {
  const paths = (doc['paths'] ?? {}) as Record<string, Record<string, unknown>>;
  const components = (doc['components'] ?? {}) as Record<string, unknown>;
  const schemas = (components['schemas'] ?? {}) as Record<string, Record<string, unknown>>;

  const fromObject = (obj: Record<string, unknown>, name: string): OpenApiSchema => {
    const propsObj = (obj['properties'] ?? {}) as Record<string, unknown>;
    const requiredRaw = obj['required'];
    const required = Array.isArray(requiredRaw)
      ? requiredRaw.filter((r): r is string => typeof r === 'string')
      : [];
    return {
      name,
      props: Object.keys(propsObj).map((key) => ({
        name: key,
        optional: !required.includes(key),
      })),
      required,
      open: obj['additionalProperties'] !== undefined && obj['additionalProperties'] !== false,
    };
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
      return fromObject(resolved, name);
    }
    if (obj['properties'] !== undefined || obj['type'] !== undefined) return fromObject(obj, '');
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
