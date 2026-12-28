# 지식 스튜디오 코딩 규칙 (Coding Standards)

- 문서 버전: 0.15
- 작성일: 2026-12-27
- 상위 문서: 요구사항 v1.2 · API 명세 v0.7 · 기술 스택 v0.4 · 착수 전 가이드 v0.4
- 성격: **구현 규칙 SSOT** — 모든 언어의 코드 작성 규칙과 검증 방법을 담는다. 모순 시 이 문서가 우선하고, 이 문서에 없는 규칙은 언어별 관례를 따른다.
- 규칙 표기: **MUST**(위반 시 빌드/리뷰 거부) · **SHOULD**(예외 시 PR 설명 필수) · **MAY**(선택).

## 1. 언어 공통 규칙 (어떤 언어든 위반 금지)

### 1.1 계약 우선 (Contract-First)

- **MUST** 엔드포인트·스키마·ULID·에러 형식은 문서(API 명세·DB 스키마)에서 먼저 확정하고 코드를 쓴다. 문서 없는 엔드포인트 추가 금지.
- **MUST** 세 언어가 공유하는 규격은 단일 정의를 원본으로 한다:
  - ULID — API 명세 §2.2 (접두사 + 26자 Crockford base32)
  - 에러 — RFC 9457 Problem Details, 공통 직렬화 함수를 언어별로 1개씩 두고 복붙 금지
  - 시간 — UTC 저장(`TIMESTAMPTZ`), 표기는 ISO 8601 (API §2.6)
  - 페이지네이션 — 커서 기반, `limit` 기본 50 최대 200 (API §2.3)
- **MUST** 프런트 타입은 OpenAPI JSON에서 생성한다(`openapi-typescript`). 수동 타입 정의 금지 — drift의 근원.
- **SHOULD** 계약 변경은 코드 커밋보다 먼저 문서 커밋으로 반영한다(문서→코드 순서).

### 1.2 보안 (보안 가이드 v0.4가 SSOT, 여기서는 발췌)

- **MUST** SQL은 prepared statement 전용, 문자열 결합 금지 (Go `pgx` 파라미터 바인딩 / Rust `sqlx` 매크로).
- **MUST** 해시 비교는 상수 시간 함수 (Go `crypto/subtle` · Python `hmac.compare_digest`).
- **MUST** 서브프로세스는 인자 배열 호출, 쉘 경유(`sh -c`) 금지.
- **MUST** 파일 경로는 화이트리스트 루트 아래 정규화, 심링크 거부.
- **MUST** 시크릿은 로그·에러 응답·설정 GET 응답에서 마스킹.
- **MUST** 모든 백엔드 프로세스는 `127.0.0.1` 바인딩.

### 1.3 에러 처리

- **MUST** 에러는 삼키지 않는다 — 빈 catch/`_ =`/`pass` 금지 (정적 분석으로 차단).
- **MUST** 사용자에게 보이는 에러는 전부 RFC 9457 형식. 내부 스택 트레이스는 응답에 싣지 않는다(로그에만).
- **SHOULD** 경계에서 한 번 검증 — 외부 입력(HTTP·파일·IPC)은 진입 시 스키마 검증, 내부 계층은 재검증하지 않는다.

### 1.4 주석·이름

- **MUST** 코드는 자기 설명을 우선하고, 주석은 "왜(Why)"만 쓴다. 무엇을 하는가 설명은 금지.
- **MUST** 공개 API(핸들러·서비스 메서드·공용 유틸)에는 문서 주석을 단다.
- **SHOULD** 이름은 도메인 용어를 쓴다 — 버킷은 `bucket`, 검수 큐는 `review`, 약어 남발 금지.

### 1.5 로깅 컨벤션 (구조화 로그)

세 백엔드 프로세스(Go API · Python 워커 · 차후 Rust 쿼리)의 로그를 하나의 장애로 분석하려면 필드 이름과 형식이 같아야 한다. **형식은 JSON 한 줄 1이벤트**로 통일한다.

**공통 필수 필드 (모든 이벤트):**

| 필드 | 의미 | 예시 |
|---|---|---|
| `ts` | ISO 8601 UTC 타임스탬프 (밀리초) | `2026-12-27T09:14:03.512Z` |
| `level` | `debug` \| `info` \| `warn` \| `error` | `info` |
| `svc` | 프로세스 식별자 — `api` \| `ingest` \| `query` | `api` |
| `msg` | 사람용 한 줄 요약 (변수 없음) | `bucket created` |

**요청 상관 필드 (요청을 처리하는 계층에서만):**

| 필드 | 의미 | 비고 |
|---|---|---|
| `traceId` | 요청 단위 상관 ID — API 서버가 생성해 응답 헤더와 에러 본문(`traceId`, API 명세 §2.4)에 싣는다 | 워커에 전파 시 동일 값 재사용 |
| `req` | 메서드 + 경로 | `POST /api/v1/buckets` |
| `status` | HTTP 상태 코드 | 핸들러 응답 시에만 |
| `elapsedMs` | 처리 시간 | 정수 |

**잡 상관 필드 (인제스트·재구축 등 장시간 작업):**

| 필드 | 의미 | 비고 |
|---|---|---|
| `jobId` | 잡 식별자 — 인제스트 잡 모델 공용 (확정 D8) | 잡 시작·진전·종료 이벤트에 동일 값 |
| `bucketId` | 대상 버킷 ULID | 없으면 생략 |

**규칙:**

- **MUST** 로그 값은 JSON 문자열로 직렬화한다 — 문자열 결합·`printf` 형식 로그 금지.
- **MUST** 세션 토큰·비밀번호·API 키는 어떤 필드에도 싣지 않는다. 마스킹 대상은 §1.2를 따른다.
- **MUST** `error` 레벨에는 스택 트레이스 또는 원인을 담는다(`err` 필드) — 응답에는 싣지 않는다(§1.3).
- **MUST** 필드 이름은 위 표를 그대로 쓴다 — 언어별 약어·대소문자 변형 금지.
- **SHOULD** 워커는 잡 단위 요약 이벤트를 최소 1개 남긴다(시작·종료, 실패 시 `err`).
- **SHOULD** 로그 출력은 stdout으로만 한다 — 파일 직접 쓰기는 프로세스 관리자에게 맡긴다.

**언어별 구현 위치:**

| 언어 | 위치 |
|---|---|
| Go | `log/slog` JSON 핸들러 — `svc=api` 고정, 미들웨어가 `traceId`·`req`·`status`·`elapsedMs` 주입 |
| Python | `logging` + `python-json-logger` 포매터 — `svc=ingest` 고정 |
| Rust (도입 시) | `tracing` + `tracing-subscriber` JSON 레이어 — `svc=query` 고정 |

## 2. Go 규칙 (API 서버)

- **MUST** 프레임워크는 **Chi** (확정 T-5). 미들웨어는 표준 `net/http` 호환 체인으로 조립.
- **MUST** 레이어드: `handler`(HTTP) → `service`(도메인) → `store`(pgx). 계층 건너 호출 금지, handler에서 SQL 금지.
- **MUST** 에러는 `fmt.Errorf("...: %w", err)`로 래핑해 컨텍스트를 보존하고, 삼킴 금지.
- **MUST** context는 첫 인자로 전달 (`ctx context.Context`).goroutine에 context 없는 작업 금지.
- **SHOULD** 인터페이스는 소비자 측에서 정의 — `store` 인터페이스를 `service`가 선언.
- **SHOULD** `go vet` + `staticcheck` + `golangci-lint`를 CI 게이트로.
- 릴리스 빌드는 정적 링크 단일 바이너리: `CGO_ENABLED=0 go build`.

## 3. Python 규칙 (인제스트 워커)

- **MUST** 실행 형상은 **잡 구동형 워커** (확정 T-6) — 상시 서버 아님. 잡 상태 보고는 DB 또는 stdout.
- **MUST** 타입 힌트 전수 작성 + `mypy --strict` CI 게이트.
- **MUST** 입력 검증은 Pydantic 모델 전용. 원시 dict 통과 금지.
- **MUST** `eval`/`exec`/`pickle`/`yaml.load`(non-safe) 사용 금지 (`bandit`으로 차단).
- **SHOULD** 포매터·린터는 `ruff`(포매터+린터 통합) 단일 도구.
- **SHOULD** 인제스트 대상은 `ingestExcludedPatterns` + 시크릿 패턴 자동 스킵 (보안 가이드 §4.4).

## 4. Rust 규칙 (고성능 쿼리 — T-7: 병목 확인 후 도입)

- **MUST** 도입 시점에 도달하기 전에는 코드를 쓰지 않는다 — 착수 전 가이드 §1.1 T-7 확정 참조.
- **MUST** 도입 시 `sqlx` 매크로(`query!`/`query_as!`) 전용 — 런타임 문자열 SQL 금지.
- **MUST** 라이브러리 경로에서 `unwrap()`/`expect()` 금지 (clippy `unwrap_used` deny). 에러는 `Response`로 변환.
- **MUST** `unsafe`는 최소화 + 사유 주석 + 2인 리뷰(에이전트 환경에서는 사용자 보고).
- **SHOULD** 에러 타입은 `thiserror`, 런타임은 tokio 단일화.

## 5. Next.js 규칙 (프런트엔드) ★ 공식 문서 준수

> 근거: nextjs.org 공식 문서(llms-full.txt, 2026-12 기준)의 최신 권고. 이 절이 공식 문서와 다르면 **공식 문서가 우선**하고 이 문서를 개정한다.

### 5.1 구조

- **MUST** App Router 전용 — Pages Router 신규 파일 금지 (레거시 아키텍처).
- **MUST** 서버 컴포넌트(RSC) 기본 — 클라이언트 컴포넌트는 상태·효과·이벤트가 필요할 때만 `"use client"`. `"use client"`는 리프(가장 아래)에 가깝게 두고 트리를 통째로 클라이언트화하지 않는다.
- **MUST** API는 브라우저가 직접 부르지 않고 서버 컴포넌트/서버 액션에서 `fetch` (기술 스택 §7.1).
- **MUST** 라우트 그룹·세그먼트 이름은 화면 번호 체계를 따른다(화면 01~30 ↔ 라우트 매핑은 SDD 시나리오 기준).
- **MUST** 파일 규칙 파일(`page.tsx`/`layout.tsx`/`loading.tsx`/`error.tsx`/`not-found.tsx`)은 관례대로만 — 임의 이름 변형 금지.

### 5.2 데이터·캐시 (최신 트렌드 — Cache Components)

- **MUST** 검색·그래프 응답은 캐시하지 않는다(`cache: 'no-store'`) — 인제스트 즉시 바뀌는 데이터 (기존 확정 유지).
- **MUST** 통계·설정만 재검증 대상 — 최신 API는 `cacheLife()`(캐시 수명) + `cacheTag()`(태그) + `updateTag()`(온요구 무효화) 조합. 구식 `revalidatePath` 남용 금지.
- **MUST** 정적 셸 + 동적 스트리밍은 `loading.tsx`(Suspense 경계)로 구성 — Partial Prerendering 방향.
- **SHOULD** 데이터 페칭 중복은 `fetch` 메모이제이션에 맡기고, non-fetch는 React `cache()` 사용.

### 5.3 라우팅·내비게이션

- **MUST** 내부 이동은 `<Link>` — `<a>`로 앱 내부 URL 이동 금지.
- **MUST** 미들웨어 자리는 공식 명칭 **Proxy**(`proxy.ts`, 구 middleware) — 신규 코드는 Proxy로 작성.
- **MUST** URL 데이터(`params`/`searchParams`)는 최신 시그니처(Promise 기반)를 따른다.
- **SHOULD** 모달성 화면(예: 버킷 선택)은 가로채기 라우트(Intercepting Routes)로 URL 공유성을 유지.

### 5.4 타입·빌드

- **MUST** TypeScript strict — `ignoreBuildErrors: true` 금지 (공식 문서가 "dangerous"로 명기).
- **MUST** 타입은 생성물(`schema.d.ts`)만 신뢰 — 수동 재정의 금지.
- **MUST** 서버 응답은 `web/src/lib/api.ts` 의 정규화 함수를 거쳐 화면에 준다 (지시 52). 서버는 빈 값 칸을 생략하므로 화면이 `응답.a.b` 를 바로 읽으면 칸 하나가 빠질 때 화면 전체가 죽는다(`TypeError: Cannot read properties of undefined`). 정규화 함수는 없는 객체는 빈 객체, 없는 숫자는 0, 없는 문자열은 빈 문자열, 없는 배열은 빈 배열, 불리언은 false 로 바꾸고 **응답 객체 자체가 없으면 `null`** 을 돌려준다 — 통계처럼 숫자가 의미를 갖는 자리는 없는 값을 0 으로 우기지 않고 화면이 '불러오지 못했습니다' 를 찍게 한다. 새 의존성(zod 등)은 쓰지 않는다.
- **MUST** 화면 catch 블록의 오류 문구는 고정 문구 하나만 쓰지 않고 `web/src/lib/user-message.ts` 의 `userMessage(error, fallback)` 을 거친다 (지시 65 D-51). 이 함수는 순수 함수로, 문제 코드가 `host-not-allowed`(호스트 가드 거부)면 지시 63 의 조치 안내 문구를(`api.ts` 의 `HOST_NOT_ALLOWED_MESSAGE` 상수 재사용 — 문구를 두 곳에 쓰지 않는다), `store-busy`(스토어 잠김)면 '그래프 스토어가 다른 작업을 처리 중입니다. 잠시 뒤 다시 시도하세요.'를 돌려준다. 그 밖의 오류는 fallback 그대로다. 서버 detail 을 그대로 화면에 싣는 범위는 넓히지 않는다 — 이미 detail 을 보여 주는 화면(로그인·홈 등 지시 63 분기)은 이 함수로 합쳐 중복을 없앤다. 서버·워커 코드는 변경하지 않고 엔드포인트·필드를 추가하지 않는다.
- **SHOULD** 번들러는 Turbopack 기본값 유지. 수동 webpack 설정은 공식이 "semver 미보장"이라 회피.
- **SHOULD** 이미지는 `next/image`, 폰트는 `next/font` — 원시 `<img>`/`@font-face` 금지.

### 5.5 보안 연동

- **MUST** 세션 쿠키는 서버 측에서만 판정 — 라우트 접근 제어는 Proxy/서버 컴포넌트에서, 클라이언트 컴포넌트에서 판정하지 않는다.
- **MUST** 환경 변수는 `NEXT_PUBLIC_` 접두사 노출 규칙 준수 — 시크릿은 접두사 없이 서버 전용.

### 5.6 패키지 관리 (pnpm 워크스페이스)

- **MUST** 의존성 설치는 pnpm만 사용 — npm/yarn 혼용 금지. 전역 콘텐츠-addressable 스토어를 공유한다(기술 스택 §2.1.2).
- **MUST** 워크스페이스 선언은 모노레포 루트 `pnpm-workspace.yaml`이 소유 — 패키지별 개별 설정 금지.
- **MUST** lockfile은 모노레포 루트 단일 `pnpm-lock.yaml` 커밋 — 패키지별 분산·삭제 금지. 설치 후 lockfile 변경이 없으면 커밋에 포함.
- **MUST** 프로젝트별 `.npmrc`를 두지 않는다 — 레지스트리·토큰은 전역 설정이 소유. 저장소에 토큰을 커밋하지 않는다.
- **MUST** `packageManager` 필드로 pnpm 버전을 고정(현재 10.34.7) — 전역 스토어 v10과 짝.
- **SHOULD** 설치 전 감사는 `pnpm audit`, 전 언어 감사 규칙은 보안 가이드 §4.5가 기준.

### 5.7 디자인 시스템 (Astryx) ★ UI/UX 작업 전용

> 근거: [github.com/meta/astryx](https://github.com/meta/astryx) (Meta, MIT, Beta). UI/UX 작업은 이 시스템을 적용한다 (사용자 확정 2026-12-27). 상세는 기술 스택 §2.1.1.

- **MUST** UI 컴포넌트는 Astryx 컴포넌트(`@astryxdesign/core`)를 우선 사용 — 같은 역할을 자체 구현하지 않는다. 목업의 내비·배지·카드 규격은 Astryx 컴포넌트로 매핑한다.
- **MUST** 초기화는 `pnpm exec astryx init`으로 한다 — 이 명령이 Astryx 가이드를 `AGENTS.md`/`CLAUDE.md`에 써 넣으므로, 프로젝트 지침 파일에 이 가이드가 포함되도록 유지한다.
- **MUST** 테마는 CSS 커스텀 프로퍼티 오버라이드로 커스터마이즈 — 컴포넌트 포크·래핑 금지. 브랜드가 필요하면 테마 패키지(`@astryxdesign/theme-*`)에서 시작한다.
- **MUST** 스타일 오버라이드는 `className`(Tailwind·CSS 모듈·일반 CSS)로 한다 — StyleX를 직접 쓰지 않는다(소비자에게 안 보이는 것이 전제).
- **MUST** 접근성은 Astryx 내장 값에 의존 — 수동 ARIA 재구현으로 접근성 속성을 덮어쓰지 않는다.
- **MUST** 차트 컴포넌트(`@astryxdesign/vega`·`charts`)는 `@canary`뿐이라 이 프로젝트 범위에서 제외한다.
- **SHOULD** 컴포넌트 동작이 불명확하면 `astryx docs <주제>`로 확인하고, 더 깊으면 `swizzle`로 소스를 프로젝트로 eject해 소유한다.
- **SHOULD** Astryx가 Beta이므로 버전은 lockfile로 고정 — 마이너 업데이트는 변경 로그 확인 후 반영.

## 6. 테스트 규칙

상세 전략은 착수 전 가이드 §4가 기준이고, 여기서는 작성 규칙을 고정한다.

- **MUST** 테스트 없는 기능 커밋 금지 — 버그 수정은 재현 테스트 먼저.
- **MUST** 테스트 이름은 행위를 서술 (`TestSessionExpiresAfter30MinIdle` 등) — `Test1` 금지.
- **MUST** 테스트는 격리 — 외부 공유 상태 금지, 각 테스트는 독립 실행·역순 실행 가능해야 함.
- **MUST** 테스트 격리 세칙 (지시 55 D-41) — 공유 DB를 쓰는 테스트는 다음을 지킨다.
  ① 식별자·이름은 실행마다 새로 만든다. ULID 앞 8자(`[4:12]`)는 하위 4바이트 = 밀리초 타임스탬프라 **같은 밀리초에 만든 식별자는 앞 8자가 전부 같고**, 그 접미사를 이름에 쓰면 `bucket_name_active` 같은 고유 제약에 충돌한다. 이름에는 **식별자 전체**를 쓴다.
  ② 전체를 훑어 세는 단언은 자기가 심은 행만 기준으로 한다 — 다른 테스트의 잔여물이 있어도 성립해야 한다.
  ③ 정리는 자기가 만든 행만 지운다. 와일드카드(`LIKE '테스트%'`) DELETE 금지. 버킷을 가리키는 외래 키가 `ON DELETE RESTRICT`이므로 자식 표(`bucket_store`·`document`·`ingest_job`·`review_item`)를 먼저 지워야 부모가 지워진다.
  ④ 조회는 남의 스토어 파일을 만들지 않는다 — `relate`는 없는 경로를 주면 새로 만들고 종결시킨다. 조회 전용 코드는 파일이 없으면 중간에 멈춘다. 없던 파일이 남으면 그 폴더를 정리하는 테스트가 실패한다.
- **SHOULD** 단위(순수 함수·유틸) → 통합(PG·세션 수명주기) → 계약(OpenAPI ↔ 응답) → E2E(스모크 1경로) 순서로 비용을 둔다.
- **MUST** 조립 경로 통합 테스트가 있다 — `server/cmd/studio/`의 `buildApp`으로 실제 라우터를 띄우는 `e2e_harness_test.go`·`e2e_flow_a_test.go`(문서 인제스트 흐름)·`e2e_flow_b_test.go`(저장소 인제스트 흐름)·`e2e_flow_c_test.go`(노트 재색인 흐름 — 지시 58 신설, 지시 59에서 C-1 가짜 실행기·C-2 실제 워커 2종으로 구성). 새 기능은 이 흐름에 한 단계를 더한다. 경로는 임시 폴더만, 워커는 흐름 A·흐름 C-1은 가짜 실행기·흐름 B·C-2는 실제 실행기를 쓴다.
- **SHOULD** 픽스처는 목업 값(검수 큐 12건 등)을 **테스트 픽스처로만** 사용 — 프로덕션 코드에 상수 하드코딩 금지.
- **MUST** 응답 필드를 추가·삭제하면 `openapi.json` 스키마를 함께 고친다 (지시 66 D-52).
  핸들러의 응답 구조체를 바꾼 커밋은 그 커밋 안에 `server/internal/openapi/openapi.json`의
  해당 연산 2xx 스키마(없으면 `components.schemas`) 수정을 담는다.
  어기면 통합 테스트의 계약 검사(`e2e_contract_test.go`)가 잡는다 —
  스키마에 없는 필드를 내보내거나, 스키마가 요구하는 필드를 빼면 실패한다.
  스키마를 느슨하게 만들어 통과시키거나 서버 응답을 스키마에 맞춰 되돌리지 않는다.
- **MUST** 스키마는 추측으로 쓰지 않는다 — 근거는 핸들러 응답 구조체(JSON 태그)와 실제 응답 본문이다.
  nullable 필드는 `nullable: true`로 표시한다(검사기가 이 형태를 읽는다).
  본문을 내보내지 않는 `204`는 스키마 대상이 아니다.

## 7. 저장소 · 브랜치 전략 · 커밋 규칙

### 7.1 저장소

- **MUST** 원격은 `https://github.com/yaioyaio/test-061-knowledge-store.git` 단일 저장소다 (모노레포). 기본 브랜치는 `main`.
- **MUST** 커밋 작성자 이메일은 **GitHub noreply**를 쓴다 — 이 저장소의 로컬 설정은 `yaioyaio <468112+yaioyaio@users.noreply.github.com>`. 전역 기본값(개인 이메일)을 그대로 쓰지 않는다.
- **MUST** 푸시 전 `git hook list --show-scope pre-push`로 `github-email-guard` 적용 여부를 확인한다(전역 규칙). 차단 시 커밋 해시와 불일치 항목만 표시된다.
- **MUST** 공개 이메일·토큰·`.env`·스토어 파일을 커밋하지 않는다. `.gitignore`에 포함(착수 전 가이드 §2.2).

### 7.2 브랜치 전략

**3단계 브랜치 전략 (사용자 확정 2026-12-27): Feature → Develop → Main.** 모든 변경은 PR로만 반영하고, 직접 커밋·직접 푸시는 금지다.

| 브랜치 | 용도 | 수명 | 규칙 |
|---|---|---|---|
| `main` | 릴리스 진실 — 항상 동작 | 영구 | `develop` PR로만 반영. 태깅·배포 기준 |
| `develop` | 통합 브랜치 — 다음 릴리스 조립 | 영구 | `feature/*` PR로만 반영. 직접 커밋 금지 |
| `feature/*` | 기능·문서·수정 작업 | 유지 | `develop`에서 분기 → 커밋 → PR → `develop` 머지. **브랜치는 삭제하지 않고 보존** |

**브랜치 이름 규칙 (사용자 확정):** `feature/{오늘날짜}-{기능|요약영문명}`
- 날짜는 `YYYYMMDD` (예: `20261227`)
- 설명은 케밥 케이스 영문 요약 (예: `argon2id-hash`, `chi-api-server`, `astryx-init`)
- 예: `feature/20261227-argon2id-hash`, `feature/20261227-chi-api-server`

**작업 흐름 (PR 2단계 머지):**

```
main      ────────────●───────────────  (릴리스, develop PR로만 갱신)
                       \             /
develop  ────●──────●───\─────────/──   (통합, feature PR로만 갱신)
              \    /                  \
feature/…      ●──●                    ●  (작업 커밋, 테스트 포함)
```

1. `develop`에서 최신화 (`git switch develop && git pull`)
2. `feature/{오늘날짜}-{요약}` 분기 (`git switch -c feature/20261227-이름`)
3. 커밋 — 의도 1개, 테스트 포함 (§7.3)
4. 푸시 → PR → 체크 통과(빌드·테스트·정적 분석) → **`develop`에 PR 머지**
5. 릴리스 시점에 `develop` → `main` PR을 열어 머지 (체크 통과 후)

**브랜치 보존 원칙 (사용자 확정 2026-12-27):** 피처 브랜치는 머지 후에도 **삭제하지 않는다**. 브랜치는 작업 이력의 보존 단위이며, 삭제는 되돌릴 수 없는 작업이므로 금지한다. 로컬·원격 모두 동일하다.

**위험 명령어 금지 (사용자 확정 2026-12-27):** 아래 명령은 이 저장소에서 **어떤 경우에도 실행하지 않는다** — 사용자 지시가 있어도 먼저 확인하고 진행한다:

| 금지 명령 | 이유 |
|---|---|
| `git branch -D` / `git push origin --delete` | 브랜치 삭제 — 이력 소실 |
| `git reset --hard` | 워킹 트리·커밋 소실 |
| `git clean -fd` / `-fdx` | 추적 안 되는 파일 소실 |
| `git push --force` / `--force-with-lease` | 원격 이력 덮어쓰기 |
| `git rebase` (이미 푸시한 브랜치) | 공개 이력 재작성 |
| `git filter-branch` / `git filter-repo` | 전체 이력 재작성 |
| `git checkout -- <파일>` (되돌릴 수 없는 변경) | 로컬 변경 소실 |
| `git stash drop` / `git stash clear` | 스태시 소실 |
| `git update-ref -d` | 참조 삭제 |
| `gh pr merge --delete-branch` | PR 도구가 브랜치를 함께 삭제 |

**허용 명령:** `git switch` / `git switch -c` / `git pull` / `git fetch` / `git add` / `git commit` / `git push` (일반) / `gh pr create` / `gh pr merge` (`--delete-branch` 없이) / `git log` / `git diff` / `git status` / `git branch` (조회) 등.

**머지 방식:**
- 피처 → develop: **squash merge** — 피처 안의 WIP 커밋을 단일 커밋으로 정리해 `develop` 히스토리를 "의도 1커밋 = 1변경"으로 유지
- develop → main: **merge commit** — 릴리스 단위 이력을 보존 (태깅 기준점)

**예외 — 초기 부트스트랩:** 저장소 최초 설정처럼 `develop`이 아직 없는 시점에는 `main`에서 직접 부트스트랩 커밋을 허용한다(이 저장소의 초기 커밋이 해당). `develop`이 생긴 뒤에는 예외 없이 PR 경로만 쓴다.

### 7.3 커밋 규칙

- **MUST** 커밋 1개 = 의도 1개 — 포맷팅과 로직 변경 혼합 금지.
- **MUST** 커밋 메시지는 명령형 제목(50자 내외) + 본문에 "왜". 이슈 참조는 문서 ID(R-xxx, D-x, T-x, B-x, F-기능)로.
- **MUST** 문서 개정과 코드 개정이 같은 계약이면 같은 커밋 체인에서 함께 (문서→코드 순서).
- **MUST** 커밋 작성자 이메일은 §7.1의 noreply — 푸시 전 `github-email-guard` 통과 확인.
- **SHOULD** 커밋 본문은 변경 이유·영향 범위·검증 방법(어떤 테스트로 증명했는지)을 적는다.
- **SHOULD** PR 체크리스트: 보안 가이드 §6 체크리스트 해당 항목 + 이 문서 위반 0건.

## 8. 구현 검증 방법 (구현 내용 ↔ 문서 대조)

문서 SSOT 체인(요구사항→API→DB→내비→목업)을 코드에도 적용한다. 각 구현 단계의 완료 기준:

| 계층 | 검증 방법 | 통과 기준 |
|---|---|---|
| 스키마 | `golang-migrate` 적용 후 DB 스키마 v0.4의 제약 대조 스크립트 재실행 | 제약 49건 + 개정분 전부 일치 |
| 엔드포인트 | OpenAPI 스캐폴드 ↔ 실제 핸들러 계약 테스트(스냅샷) | 77종 엔드포인트의 경로·메서드·응답 형식 일치 (API 명세 §4 실측 72종 + §5 인증 5종) |
| 화면 | SDD 시나리오의 행동 단위를 API 호출로 대조 | 시나리오의 각 동작이 실제 엔드포인트 시퀀스로 재현 |
| 목업 대조 | 화면 요소 ↔ 렌더 결과 구조 대조(기존 목업 검증 관례 재사용) | 카드·배지·내비 규격 일치 |
| 보안 | 보안 가이드 §6 체크리스트 항목별 테스트 | 세션 3속성·해시 저장·상수 시간 비교 등 전부 테스트로 증명 |
| 문서 무손실 | 기존 `node tools/BUILD-DOCS.js` | 8/8 변환 + 링크 그래프 0건 |

**증명 원칙:** 검증하지 않은 것을 "통과"라고 보고하지 않는다 — 구조 검증과 시각(런타임) 검증의 범위를 매번 명시한다(기존 프로젝트 관례 유지).

## 부록. 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| 0.1 | 2026-12-27 | 최초 작성 — 언어 공통(계약 우선·보안·에러·주석) + Go(Chi·레이어드) + Python(워커·mypy strict·bandit) + Rust(sqlx·unwrap 금지, T-7 조건부) + Next.js(공식 문서 준수: App Router·RSC 기본·Cache Components·Proxy·strict TS) 규칙을 MUST/SHOULD/MAY로 명문화. 테스트 규칙 5건, 커밋·리뷰 규칙 4건, 구현 검증 방법 6계층 대조표 |
| 0.2 | 2026-12-27 | **pnpm 스토어 규칙 반영 (사용자 확정 2026-12-27)** — §5.6 패키지 관리(pnpm 워크스페이스) 신설: 전역 콘텐츠-addressable 스토어 공유, 루트 단일 lockfile 커밋, 프로젝트 `.npmrc` 금지, `packageManager` 버전 고정(10.34.7), 전역 스토어 v10 대응. 상세는 기술 스택 v0.3 §2.1.1 |
| 0.3 | 2026-12-27 | **디자인 시스템 Astryx 반영 (사용자 확정 2026-12-27)** — §5.7 디자인 시스템(Astryx) 신설: UI/UX 작업은 `@astryxdesign/core` 우선 사용, 초기화 `astryx init`(AGENTS.md 가이드 저장), 테마는 CSS 커스텀 프로퍼티 오버라이드(포크·래핑 금지), 스타일 오버라이드는 `className`, 접근성 내장 의존, 차트 컴포넌트(canary) 제외, Beta 버전 고정. 기술 스택 §2.1.1 참조 |
| 0.4 | 2026-12-27 | **저장소 연동 + 브랜치 전략·깃 작업 규칙 반영 (사용자 확정 2026-12-27)** — 원격 저장소 `yaioyaio/test-061-knowledge-store` 연동 확인. §7을 "저장소·브랜치 전략·커밋 규칙"으로 확장: §7.1 저장소(단일 원격·기본 브랜치 main·GitHub noreply 이메일·github-email-guard 확인), §7.2 브랜치 전략(경량 GitHub Flow — main + feat/fix/docs/chore, squash merge, 브랜치 이름 규칙), §7.3 커밋 규칙(기존 + noreply·검증 방법 본문). 상위 문서 참조를 기술 스택 v0.4·착수 전 가이드 v0.4로 갱신 |
| 0.5 | 2026-12-27 | **브랜치 전략을 3단계로 전환 + .gitignore 보강 (사용자 확정 2026-12-27)** — §7.2를 경량 GitHub Flow에서 **Feature → Develop → Main 3단계 PR 머지**로 재작성: `feature/{오늘날짜}-{기능\|요약영문명}` 네이밍(날짜 YYYYMMDD), 피처→develop squash·develop→main merge commit, 초기 부트스트랩 예외 명기. `.gitignore`를 시크릿(환경·키·토큰·자격증명·.npmrc)·의존성·빌드 산출물·임시·데이터·OS·테스트 캐시 7분류로 보강하고 인라인 주석으로 매칭이 깨지던 버그를 수정(주석을 별도 줄로 분리) |
| 0.6 | 2026-12-27 | **브랜치 삭제 금지 + 위험 명령어 금지 반영 (사용자 확정 2026-12-27)** — 피처 브랜치는 머지 후 삭제하지 않고 보존(로컬·원격 동일). 금지 명령어 10종 명문화: 브랜치 삭제(`branch -D`·`push --delete`), 이력 소실(`reset --hard`·`clean -fd`), 강제 푸시(`--force`), 공개 이력 재작성(`rebase`·`filter-branch`), 로컬 변경 소실(`checkout --`), 스태시 소실, 참조 삭제, PR 도구 브랜치 삭제(`--delete-branch`). 허용 명령 목록 명기 |
| 0.7 | 2026-12-27 | **로깅 컨벤션 §1.5 신설** — 선행 산출물이나 문서 공백이던 구조화 로그 규격을 명문화: 공통 필수 필드 4종(`ts`·`level`·`svc`·`msg`), 요청 상관 4종(`traceId`·`req`·`status`·`elapsedMs` — `traceId`는 API 명세 §2.4 에러 본문과 동일 값), 잡 상관 3종(`jobId`·`bucketId` — 확정 D8 인제스트 잡 모델 공용). JSON 한 줄 1이벤트 강제, 필드 이름 변형 금지, 시크릿 금지. 언어별 구현 위치(Go `log/slog`·Python `python-json-logger`·Rust `tracing`) 명기 |
| 0.8 | 2026-12-27 | **엔드포인트 수 정정 (72종 → 77종)** — §8 검증 계층 표의 계약 테스트 행을 실측에 맞게 정정: API 명세 §4(72종) + §5 인증(5종) = 총 77종. OpenAPI 스캐폴드가 이 기준으로 생성됨(`server/internal/openapi`, 오퍼레이션 77개). 이전 정정(73→72)은 §4만 세고 §5 인증표를 제외한 것으로 확인됨 |
| 0.9 | 2026-12-28 | **서버 응답 정규화 규칙 §5.4 신설** (지시 52) — 서버 응답은 `web/src/lib/api.ts` 의 정규화 함수를 거쳐 화면에 준다. 서버는 빈 값 칸을 생략하므로 화면이 중첩 칸을 바로 읽으면 칸 하나가 빠질 때 화면 전체가 죽는다(`TypeError: Cannot read properties of undefined`). 정규화 규칙: 없는 객체→빈 객체, 없는 숫자→0, 없는 문자열→빈 문자열, 없는 배열→빈 배열, 불리언→false. **응답 객체 자체가 없으면 `null`** — 통계처럼 숫자가 의미를 갖는 자리는 없는 값을 0 으로 우기지 않고 화면이 '불러오지 못했습니다' 를 찍게 한다. 새 의존성 금지(손으로 쓴 작은 함수). |
| 0.10 | 2026-12-28 | **조립 경로 통합 테스트 규칙 §6 신설** (지시 53) — 핸들러를 하나씩 노드를 심어 검증하는 방식만으로는 '테스트는 통과하는데 실제 흐름이 틀린' 결함이 뒤늦게 나왔다. 실제 서버 조립(`buildApp`)을 임시 폴더로 띄워 사용자 흐름을 HTTP로 밟는 통합 테스트를 규칙으로 못 박았다: `server/cmd/studio/`의 `e2e_harness_test.go`(조립·세션·정리) + `e2e_flow_a_test.go`(문서 인제스트 23단계) + `e2e_flow_b_test.go`(저장소 인제스트 5단계, 실제 워커 실행기). 새 기능은 이 흐름에 한 단계를 더한다. 경로는 임시 폴더만, 실제 작업 폴더·실제 포트를 쓰지 않는다(httptest만). 이 테스트가 실제 결함 8건을 찾아 냈다(스토어 생성 트랜잭션·경로 주입 3건·스토어 잠김 재시도 2건·파일명 확장자·워커 환경변수·미리보기 간선). |
| 0.11 | 2026-12-28 | **테스트 격리 세칙 §6 추가** (지시 55 D-41) — 공유 DB 테스트의 간헐 실패를 고치며 규칙을 명문화: ① 식별자·이름은 실행마다 새로 만들고 이름에는 식별자 전체를 쓴다(ULID 앞 8자는 밀리초 타임스탬프라 같은 밀리초에 만든 식별자의 접미사가 전부 같아져 고유 제약에 충돌) ② 전체를 훑어 세는 단언은 자기가 심은 행 기준 ③ 정리는 자기가 만든 행만, 와일드카드 금지, RESTRICT 자식 표를 먼저 삭제 ④ 조회는 없는 스토어 파일을 만들지 않는다(`relate`는 없는 경로를 주면 새로 만든다 — 조회 전용 코드는 중간에 멈춘다). |
| 0.12 | 2026-12-28 | **통합 테스트 목록에 흐름 C 추가 (지시 58)** — 노트 재색인 흐름(`e2e_flow_c_test.go`, 실제 워커 실행기)을 §6 조립 경로 통합 테스트 목록에 넣었다. 조립이 정한 노트 루트를 실행기가 워커에 `NOTES_ROOT`로 항상 넘기는 동작(D-44)을 흐름으로 검증한다. |
| 0.13 | 2026-12-28 | **통합 테스트 목록의 흐름 C를 2종으로 (지시 59)** — 흐름 C가 C-1(가짜 실행기 — 재색인→미리보기→커밋→검색→본문 변경 재재색인)과 C-2(실제 워커 — 실행기가 실제로 불리고 잡이 끝 상태에 이르는지)로 나뉨을 반영. 재색인이 워커를 바로 띄우는 동작(D-45)을 C-2가 검증한다. |
| 0.14 | 2026-12-29 | **화면 오류 문구 공통화 규칙 §5.4 추가 (지시 65 D-51)** — 화면 catch 블록은 고정 문구 하나만 쓰지 않고 `web/src/lib/user-message.ts` 의 `userMessage(error, fallback)` 을 거친다. 문제 코드 `host-not-allowed`면 지시 63 조치 안내 문구(`HOST_NOT_ALLOWED_MESSAGE` 상수 재사용), `store-busy`면 스토어 잠김 안내 문구를 돌려주고 그 밖은 fallback. 서버 detail 을 싣는 범위 넓히지 않음, 서버·워커 미변경, 엔드포인트·필드 추가 없음. 로그인·홈의 지시 63 분기도 이 함수로 합침. 단위 테스트 10건 + 화면 테스트 6건 추가. |
| 0.15 | 2026-12-29 | **응답 필드와 OpenAPI 스키마를 함께 고치는 규칙 §6 추가 (지시 66 D-52)** — 응답 필드를 추가·삭제하는 커밋은 그 커밋 안에 `server/internal/openapi/openapi.json`의 해당 연산 2xx 스키마 수정을 담는다. 어기면 통합 테스트의 계약 검사(`cmd/studio/e2e_contract_test.go`)가 잡는다 — 스키마에 없는 필드·필수 누락·타입 불일치는 실패, 스키마가 없는 연산을 부르는 것도 실패다. 스키마는 추측이 아니라 핸들러 응답 구조체와 실제 응답 본문으로 쓴고, nullable 필드는 `nullable: true`로 표시하며 본문 없는 `204`는 대상이 아니다. 스키마를 느슨하게 만들어 통과시키거나 서버 응답을 되돌려 맞추는 것은 금지다. |
