# 지식 스튜디오 목업 2판 — 만드는 규칙

2027-01-01 사용자 지시로 새로 만든 목업이다. 기준은 요구사항 원본(`docs/KNOWLEDGE-STUDIO-REQUIREMENTS.md`)이고, 옛 목업(`docs/MOCKUPS/`)의 모양과 화면 나눔은 따르지 않는다.

## 구성

화면은 다섯 묶음과 홈으로 나눈다. 상단 바가 묶음을, 왼쪽 줄이 버킷을, 본문 위 탭이 묶음 안 화면을 맡는다.

| 묶음 | 파일 | 화면 | 맡는 요구 |
|---|---|---|---|
| 오늘 | `home.html` | 지식이 흐르는 길, 할 일 | 목표 1~5 한눈에 |
| 넣기 | `add.html` | 넣는 길 세 가지와 넣기 기록 | §5.3, R-ING-1 |
| 넣기 | `repo.html` | 코드 저장소 연결 | §5.3 코드 행, Graphify·Gortex |
| 넣기 | `docs.html` | 문서·링크 넣기와 추출 미리 보기 | §5.3 지식 행, §3.3, R-ING-1·2 |
| 넣기 | `note.html` | 노트 쓰기 | §5.3 노트 행, P1 |
| 넣기 | `review.html` | 검수 | R-SEA-4, F6 |
| 찾기 | `search.html` | 통합 검색 | R-SEA-1·2·4·5, R-TAG-4 |
| 보기 | `graph.html` | 그래프 탐색기 | R-VIS-1 |
| 보기 | `code.html` | 코드 그래프 | R-VIS-4 |
| 보기 | `wiki.html` | 위키 | R-VIS-3 |
| 보기 | `data.html` | 데이터 표와 질의 | R-VIS-2 |
| 보기 | `report.html` | 리포트 | R-VIS-5 |
| 에이전트 | `agents.html` | 에이전트 연결 | 목표 4, R-SEA-3·4 |
| 관리 | `buckets.html` | 버킷과 통합 방식 | R-CONF, R-BKT-1~5, R-INT-1~4, R-MIG-1 |
| 관리 | `stores.html` | 스토어 프로세스와 백업 | P2, F5, R-BKT-4 |
| 관리 | `tags.html` | 태그 | R-TAG-1~5 |
| 관리 | `alerts.html` | 알림 | R-NTF-1~4 |
| 관리 | `settings.html` | 설정과 계정 | R-AUTH-2·6·7, R-ING-2 |
| 첫 실행 | `start.html` | 로그인과 첫 실행 안내 | R-AUTH-1·5, N1 |

## 화면 파일 쓰는 법

`home.html` 이 본보기다. 그대로 따른다.

- `<head>` 에는 `ks.css` 하나만 건다. 화면에만 필요한 스타일은 `<style>` 로 조금만 쓴다. 바깥 글꼴·라이브러리·그림 파일을 부르지 않는다.
- `<body data-verb="묶음 이름" data-page="파일 이름">` 과 `<main>…</main>`, 끝에 `<script src="ks.js"></script>`. 상단 바·버킷 줄·탭은 `ks.js` 가 그린다. 화면이 직접 그리지 않는다.
- `start.html` 만 `<body data-shell="none">` 으로 셸 없이 쓴다.
- 부품은 `ks.css` 에 있는 것을 쓴다: `.page-head`, `.panel`(`.flush`, `.panel-head`), `.grid.cols-2/3/4`, `.split`(`.wide-side`, `.left-side`), `.stack`, `.btn`(`.primary`, `.danger`, `.quiet`, `.small`), `.conf.sure/.guess/.vague`, `.chip`(`.on`, `.tool`), `.kind`, `table.tbl`, `.kv`, `.list`, `.field`, `.seg`, `.switch`, `.meter`, `.stat`, `.note`(`.warn`, `.danger`), `.empty`, `.code`, `.canvas`, `.legend`, `.steps`, `.dot`(`.idle`, `.warn`, `.down`).
- 작은 상호작용은 속성으로 한다: `data-toast="글"`(누르면 아래에 글이 뜬다), `.switch[aria-checked]`, `.seg button[aria-pressed]`, `data-show="id" data-group="묶음"`(같은 `data-pane="묶음"` 을 숨기고 그 id 만 보인다). 그 밖의 동작이 꼭 필요하면 화면 안 `<script>` 에 짧게 쓴다.
- 그래프 그림은 화면 안 `<svg>` 로 직접 그린다.
- 화면 너비 1440 기준으로 짜고, 1000 이하에서 한 줄로 접히게 둔다(공용 스타일이 처리한다).

## 보이는 것의 규칙

- 색과 모양은 `ks.css` 의 변수만 쓴다. 새 색을 만들지 않는다.
- 신뢰도는 세 가지뿐이다: `확정`(코드·원문에서 그대로 읽음, EXTRACTED), `추론`(도구가 짐작함, INFERRED), `모호`(사람이 확인해야 함, AMBIGUOUS). 화면 글자는 한글 이름을 쓰고 `.conf` 부품으로 그린다.
- 어느 도구가 한 일인지는 `.chip.tool` 로 밝힌다: Graphify, Gortex, Relate, Ollama.
- 한 화면에 눈에 띄는 것은 하나만 둔다. 같은 크기의 카드를 줄줄이 늘어놓지 않는다. 표로 볼 것은 표로, 그림으로 볼 것은 그림으로 둔다.
- 그림자, 그라데이션 장식, 모두 대문자인 라벨, 제목 위의 작은 라벨, 글 끝의 화살표를 쓰지 않는다.

## 글의 규칙

- 쓰는 사람의 말로 쓴다. 「스토어 프로세스 기동」보다 「버킷 켜기」. 단추는 누르면 일어나는 일을 그대로 적는다.
- 빈 화면과 실패는 무슨 일이 있었고 다음에 무엇을 누르면 되는지 적는다.
- 문장은 짧게, 「~합니다」체. 괄호 속 요구 번호(R-…)나 내부 용어를 화면에 적지 않는다.
- 한자·일본어 글자를 쓰지 않는다.

## 예시 자료의 세계

모든 화면이 같은 이야기를 쓴다. 지어낸 다른 이름을 섞지 않는다.

- 쓰는 사람: 결제 서비스를 맡은 개발자 한 명. 이 기기 한 대에서만 쓴다.
- 버킷 넷: 「결제 서비스 코드」(코드, 노드 12,480), 「설계 문서」(지식, 3,112), 「내 노트」(개인, 894), 「옛 모바일 앱」(코드, 5,207, 보관됨).
- 저장소: `~/work/payments-service`(Go). 심볼: `RefundService.Issue`, `RefundService.Validate`, `LedgerRepo.Append`, `SettlementBatch.Run`, `IdempotencyKey.Check`, `PaymentGateway.Capture`.
- 문서: 「환불 정책 개정안.docx」, 「2027 결제 장애 회고.pdf」, 「정산 배치 설계서.md」, 「멱등성 키 결정 기록.md」.
- 개념: 환불 중복 지급, 멱등성 키, 정산 배치, 원장, 부분 환불, 장애 회고.
- 자주 쓰는 질문: 「환불이 두 번 나가는 경우」, 「RefundService.Issue 를 부르는 곳」, 「멱등성 키를 왜 쓰기로 했나」.
- 식별자 꼴: `ws:payments-code:RefundService.Issue`.
