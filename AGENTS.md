# 지식 스튜디오 — 프로젝트 지침 (AGENTS.md)

이 문서는 이 저장소에서 작업하는 사람과 에이전트가 따라야 할 프로젝트 로컬 규칙이다.
전역 지침(사용자 홈 `AGENTS.md`)과 함께 적용되며, 충돌 시 이 문서를 우선으로 하되
전역의 보안·깃 규칙(이메일 보호, 위험 명령어 금지)은 항상 우선한다.

## 1. 프로젝트 한 줄 정의

지식 자산화 제품. 서버형 단일 사용자(멀티 프로세스), 로컬 `127.0.0.1` 바인딩.
백엔드: Go(API 서버) + Python(인제스트 워커) + Rust(초기 제외). 프런트: Next.js + Astryx.

## 2. 문서 SSOT 계층 (변경 순서)

```
요구사항(원본) → API 명세 → DB 스키마 → 내비 모델 → 목업 SVG → 변환 HTML
```

불일치는 파생 문서가 원본에 맞춰 수정한다. 스택을 바꾸면 **API 명세 §1.2와 기술 스택 문서를 함께** 개정한다.

| 문서 | 버전 | 역할 |
|---|---|---|
| `docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md` | v1.3 | 최상위 원본 |
| `docs/KNOWLEDGE-STUDIO-API-SPEC.md` | v1.03 | 엔드포인트 87종 (표 82 + 인증 5) |
| `docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md` | v0.13 | 테이블 17개 |
| `docs/KNOWLEDGE-STUDIO-TECH-STACK.md` | v0.17 | 스택 확정 |
| `docs/KNOWLEDGE-STUDIO-SDD-SCENARIOS.md` | v0.12 | 화면 시나리오 |
| `docs/KNOWLEDGE-STUDIO-SECURITY-GUIDE.md` | v0.20 | 보안 규격 |
| `docs/KNOWLEDGE-STUDIO-PRE-IMPLEMENTATION.md` | v0.5 | 확정 결정 SSOT |
| `docs/KNOWLEDGE-STUDIO-CODING-STANDARDS.md` | v1.81 | 구현 규칙 SSOT |

## 3. 깃 규칙 (요약 — 상세는 코딩 규칙 §7)

- 브랜치 전략: **Feature → Develop → Main** 3단계 PR 머지
- 브랜치명: `feature/{오늘날짜YYYYMMDD}-{요약영문명}`
- 피처 → develop: squash merge / develop → main: merge commit
- **브랜치는 삭제하지 않는다** (로컬·원격 모두 보존)
- **위험 명령어 금지**: `branch -D`, `push --delete`, `reset --hard`, `clean -fd`, `push --force`, 재작성계 `rebase`·`filter-branch`, `checkout --`, `stash drop/clear`, `update-ref -d`, `gh pr merge --delete-branch`
- 커밋 작성자: GitHub noreply (저장소별 설정 적용됨)
- 푸시 전 `git hook list --show-scope pre-push`로 `github-email-guard` 확인
- **릴리스는 도구로만** (지시 119 D-105): `node tools/RELEASE-GATE.js` 통과(종료 0) 뒤 `node tools/RELEASE.js <태그> <제목>` 로만 릴리스한다. 손으로 `gh pr merge`·`gh pr create`·`git tag`·`git push` 를 치지 않는다

## 4. 검증 커맨드

```bash
node tools/BUILD-DOCS.js          # 문서 변환 + 무손실 검증 (9/9 기대)
node tools/BUILD-MOCKUP-HTML.js   # 목업 변환 (30/30 기대)
node tools/VERIFY-CONSUMER-LAYOUT.js  # 소비 계층 레이아웃
node tools/CHECK-LINKS.js         # 링크 그래프 (기대: 깨진 것 0건)
node tools/CHECK-DOC-VERSIONS.js  # 문서 버전 정합 (기대: 모든 문서 일치)
node tools/CHECK-DOC-CHARS.js     # 문서 문자 검사 — 한자·가나·키릴(펜스 포함)·영어 접속어(펜스 밖) (기대: 위반 0건, 지시 85·86)
node tools/CHECK-SCHEMA-DOC.js    # DB 스키마 문서 §4 DDL ↔ db/migrations 정적 대조 — 제약 본문·인라인 제약·인덱스 정의까지, DB 접속 없음 (기대: 차이 0건, 지시 85·86)
node tools/CHECK-MOCKUP-UI.js     # 목업 대조 — 내비 정합·화면별 문구 반영 기준선·셸 색 규격 (기대: 되돌림 0건·셸 색 미충족 0건, 지시 131·132)
node tools/VERIFY-SCHEMA.js       # 실행 중인 DB의 이름 붙은 CONSTRAINT 대조 — 문서에 적힌 것과 전부 일치 (DB가 떠 있을 때만 — 로컬 PG 5433, 지시 134)
pnpm --filter web lint            # 웹 린트 (오류 0 기대, 경고 수 보고)
pnpm --filter web typecheck       # 웹 타입 체크 (tsc --noEmit)
pnpm --filter web test            # 웹 테스트 (Vitest — 단위·컴포넌트, 지시 29)
cd server && go test -count=1 ./cmd/studio/ -run 'E2E|Flow'  # 조립 경로 통합 테스트 (지시 53 — 임시 폴더·httptest, 실제 포트로 띄우지 않음). 흐름 정리 단계가 2xx 응답을 openapi 스키마로 검사한다 (지시 66 H4)
node tools/RELEASE-GATE.js        # 릴리스 관문 — 위 검사 전체 + 도구 시험을 정해진 순서로 (커밋된 상태만, 지시 119)
node tools/RELEASE.js v버전 제목   # 릴리스 실행 — 관문 통과 표식이 있을 때만 진행 (지시 119)
```

검증하지 않은 것을 "통과"라고 보고하지 않는다. 구조 검증과 시각 검증 범위를 명시한다.

## 5. 로깅 (코딩 규칙 §1.5)

JSON 한 줄 1이벤트. 공통 필수: `ts`·`level`·`svc`(`api`|`ingest`|`query`)·`msg`.
요청 상관: `traceId`·`req`·`status`·`elapsedMs`. 잡 상관: `jobId`·`bucketId`.
시크릿은 어떤 필드에도 싣지 않는다.

## 6. 데이터베이스

- 로컬 개발: PostgreSQL 18.7, 포트 **5433** (`.pgdata/`, gitignore됨)
- 기존 시스템 PG 17은 5432 — 건드리지 않는다
- 마이그레이션: `golang-migrate` (확정 D4), `db/migrations/`
- 스키마 원본: `docs/KNOWLEDGE-STUDIO-DB-SCHEMA.md` §4 DDL

## 7. 금지

- `open` 명령 (이 Mac은 Parallels가 Windows 앱을 라우팅할 수 있음)
- 시크릿·토큰·`.env` 커밋
- 문서 없는 엔드포인트 추가
- 검증 없이 "완료" 보고

## 8. 오케스트레이션 · 서브에이전트 (2027-01-01 사용자 지시)

작업은 지휘 세션 하나가 이끌고, 나머지 모델은 서브에이전트로 쓴다. 저장소에 쓰는 주체는 한 번에 하나다.

| 모델 | 추론 수준 | 맡기는 일 |
|---|---|---|
| Codex `gpt-6.2-sol` | xhigh | 설계 검토, 요구사항 대조, 원인 분석, 위험이 큰 변경의 독립 검토 |
| Codex `gpt-6.3-astra` | high | 구현 검토, 시험 보강 검토, 범위가 정해진 구현 |
| Claude Opus 5.6 | 작업 난도에 맞춰 | 여러 제약을 함께 판단하는 구현과 설계 산출물 |
| Claude Sonnet 5.6 | 작업 난도에 맞춰 | 범위가 좁은 구현, 조사, 문서 정리 |

- **지휘 세션의 일**: 요구사항 대조, 작업 나누기, 지시서 작성, 결과 검증, 완료 판정. 병합·푸시·릴리스·삭제처럼 되돌리기 어려운 일과 마지막 확인은 지휘 세션이 직접 한다.
- **지시서에 꼭 넣는 것**: 목표, 이미 배제한 것, 읽을 파일, 고칠 수 있는 경로와 고치면 안 되는 경로, 기준 브랜치, 확인 방법, 보고 형식, 아래 「서브에이전트가 지킬 것」.
- **결과는 지휘 세션이 검증한 뒤에만 쓴다.** 서브에이전트의 「통과」 보고를 완료 근거로 삼지 않는다. 같은 일을 지휘 세션이 다시 하지 않는다.
- **같은 폴더에서 두 서브에이전트가 같은 파일을 쓰지 않는다.** 함께 쓰는 일은 파일 단위로 담당을 나누고, 나눌 수 없으면 차례로 한다. 읽기 전용 조사는 함께 돌려도 된다.
- **완료 판정 기준은 요구사항 원본이다** (`docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md`). 엔드포인트 수와 시험 통과만으로 완료라고 하지 않는다. 요구가 줄거나 빠지는 결정은 사용자 확인을 받고 문서에 누가·언제·왜를 적는다.

서브에이전트가 지킬 것:

- 브랜치 전략과 깃 규칙은 §3 과 코딩 규칙 §7 그대로다. main·develop 에서 직접 작업하지 않고, 브랜치를 지우지 않으며, 위험 명령어를 쓰지 않는다. 지시서가 시키지 않은 커밋·푸시·릴리스를 하지 않는다.
- `.env` 와 비밀 값이 든 파일을 열지 않고, 접속 문자열·계정 이름·토큰을 출력·보고·커밋에 싣지 않는다. 일을 다시 맡길 때도 이 규칙을 그대로 넘긴다.
- 지시서가 정한 경로 밖을 고치지 않는다. 시험 기대값을 느슨하게 하거나 시험을 지우지 않는다.
- 확인하지 않은 것을 확인했다고 적지 않는다. 하지 못한 일과 지시와 다르게 한 일을 보고에 적는다.
