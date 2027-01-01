window.PLAN = {
 "policy": [
  {
   "title": "그대로 두는 바탕",
   "body": "Go 서버, Python 워커, Next.js 웹, PostgreSQL 은 그대로 쓴다. 인증과 작업 관리처럼 이미 도는 부분도 이어 쓴다.",
   "agree": [
    "sol",
    "astra",
    "opus"
   ],
   "split": []
  },
  {
   "title": "버킷마다 늘 켜진 Relate",
   "body": "질의할 때마다 relate 를 한 번씩 부르던 방식을 버리고, 버킷마다 relate serve 프로세스를 하나씩 띄운다. 모든 읽기와 쓰기는 Go 서버를 거친다.",
   "agree": [
    "sol",
    "astra",
    "opus"
   ],
   "split": [
    {
     "who": "sol",
     "says": "버킷별 상주 relate serve --bolt 로 바꾼다."
    },
    {
     "who": "astra",
     "says": "relate serve --http --mcp 를 쓴다. 단발 명령은 오프라인 관리에만 남긴다."
    },
    {
     "who": "opus",
     "says": "relate serve 를 HTTP 로 연결한다. 스토어도 .rl 한 파일에서 디렉터리 형식으로 옮긴다."
    }
   ]
  },
  {
   "title": "의미 색인은 각 스토어 안에",
   "body": "전문 색인과 벡터 색인을 버킷의 Relate 스토어 안에 둔다. 임베딩은 Ollama 의 bge-m3 로 만들고, 관계와 의미의 결과는 Go 서버가 합친다.",
   "agree": [
    "sol",
    "astra",
    "opus"
   ],
   "split": [
    {
     "who": "sol",
     "says": "임베딩 생성과 모델, 차원, 본문 버전 관리를 워커가 맡는다."
    },
    {
     "who": "astra",
     "says": "워커가 bge-m3 로 문서 조각, 노트, 심볼 설명을 임베딩한다."
    },
    {
     "who": "opus",
     "says": "임베딩은 Go 서버 한 곳에서 만든다. 질의와 색인이 같은 코드를 써야 어긋나지 않는다."
    }
   ]
  },
  {
   "title": "Gortex 는 직접 묻고, 필요한 만큼만 옮긴다",
   "body": "지금 코드의 영향 범위와 경로는 Gortex 에 바로 묻는다. 찾기와 연결에 필요한 심볼, 호출, 계약만 Relate 에 바뀐 만큼 반영한다.",
   "agree": [
    "sol",
    "astra",
    "opus"
   ],
   "split": []
  },
  {
   "title": "노드와 관계의 저장 모양부터 고친다",
   "body": "관계에도 바뀌지 않는 gid 를 주고 실제 유형, 방향, 신뢰도, 출처를 함께 담는다. 지금은 모든 관계가 RELATED 로 들어가고 속성이 버려진다.",
   "agree": [
    "sol",
    "astra",
    "opus"
   ],
   "split": [
    {
     "who": "sol",
     "says": "기존 RELATED 간선은 속성, 미리보기, 수동 링크 기록으로 복구하고 근거가 사라진 것은 검수에 남긴다."
    },
    {
     "who": "astra",
     "says": "기존 간선은 edgeType 을 먼저 해석하고, 잃은 정보는 원본에서 복구한다."
    },
    {
     "who": "opus",
     "says": "기존 스토어를 고쳐 쓰지 않는다. 원본과 잡 기록에서 새로 만든 뒤 건수를 맞추고 바꿔 끼운다."
    }
   ]
  },
  {
   "title": "만들기 전에 실제 자료로 재 본다",
   "body": "실제 질문 20~30개와 기대하는 답을 먼저 모아 도구의 답을 비교한다. 요구사항 7절의 「평가 전에 파이프라인 코드를 쓰지 않는다」를 따른다.",
   "agree": [
    "sol",
    "astra"
   ],
   "split": [
    {
     "who": "opus",
     "says": "첫 단계 머리에는 도구 확인 실험을 두고, 실제 질문 20~30개는 찾기(K06) 검증에서 먼저 모은다고 적었다."
    }
   ]
  },
  {
   "title": "화면은 목업 2판에 맞춰 다시 짠다",
   "body": "상단 묶음, 버킷 줄, 본문 탭을 새 뼈대로 삼고 이미 움직이는 화면 부품은 이어 쓴다. 요구사항의 내비 규정과 어긋나므로 사용자가 먼저 정해야 한다.",
   "agree": [
    "sol",
    "astra",
    "opus"
   ],
   "split": [
    {
     "who": "sol",
     "says": "새 뼈대를 첫 실행과 설정(K15) 작업에서 잇는다."
    },
    {
     "who": "astra",
     "says": "공통 셸 개편을 K15 에 두고, 내비 차이를 먼저 확정한다."
    },
    {
     "who": "opus",
     "says": "새 셸을 첫 단계의 스토어 작업(K12)에서 함께 만든다. 개정 승인이 첫 단계 시작 조건이다."
    }
   ]
  }
 ],
 "phases": [
  {
   "id": "P0",
   "name": "실제 자료 평가와 계약 확정",
   "units": [
    "K16",
    "K01",
    "K02",
    "K06",
    "K11",
    "K12",
    "K13"
   ],
   "userSees": "실제 질문마다 도구가 낸 답과 근거를 나란히 놓은 비교표, 설치하고 연결할 수 있는 범위, 기존 자료 가운데 되살릴 수 있는 것의 목록을 본다.",
   "verify": "실제 질문 20~30개에 기대하는 답이 붙어 있고, 확신이 낮은 곳의 도구 확인 결과가 적혀 있다. 노드와 관계가 꼭 가질 속성이 문서로 정해져 있다.",
   "from": {
    "sol": "1단계 「실제 자료 평가와 계약 확정」",
    "astra": "0단계 「실제 자료 평가와 계약 확정」",
    "opus": "1단계 「바닥」 가운데 K16 앞부분과 4절의 확인 실험"
   }
  },
  {
   "id": "P1",
   "name": "스토어 상주화와 노트 한 버킷 끝까지",
   "units": [
    "K12",
    "K04",
    "K13",
    "K05",
    "K15",
    "K16"
   ],
   "userSees": "첫 버킷을 만들면 진짜 프로세스가 돌고, 노트를 저장하면 저절로 색인된다. 프로세스를 끄면 상태가 바뀌고 다시 살아나는 것이 보인다.",
   "verify": "버킷마다 서로 다른 Relate 프로세스 번호를 확인하고 하나를 강제로 끝내 복구를 본다. Ollama 를 끈 채 노트를 저장해 링크와 태그가 나타나는지 본다.",
   "from": {
    "sol": "2단계 「노트 한 버킷에서 끝까지 확인」",
    "astra": "1단계 「스토어와 노트 핵심 흐름」",
    "opus": "1단계 「바닥」과 2단계 「핵심 고리」의 K05 앞부분, K04"
   }
  },
  {
   "id": "P2",
   "name": "찾기와 보기",
   "units": [
    "K06",
    "K07",
    "K10",
    "K14",
    "K16"
   ],
   "userSees": "다른 말로 물어도 찾아지고 왜 이 순서인지 보인다. 버킷과 태그를 바꾸면 결과가 바뀌고, 그래프와 데이터 표에서 같은 지식을 확인한다.",
   "verify": "실제 질문 20~30개로 지금 방식과 새 방식의 상위 결과를 비교한다. 같은 검색어에서 버킷만 바꿔 결과 목록이 달라지는지 본다.",
   "from": {
    "sol": "2단계의 K06, K07, K10 과 3단계 「여러 버킷과 통합」의 K14",
    "astra": "2단계 「통합 검색과 열람」",
    "opus": "2단계의 K06, 4단계의 K14, 5단계 「보기」의 K07 과 K10"
   }
  },
  {
   "id": "P3",
   "name": "여러 버킷 통합, 백업, 복원",
   "units": [
    "K13",
    "K12",
    "K14",
    "K16"
   ],
   "userSees": "버킷을 따로 둔 채 함께 찾거나 하나로 합칠 수 있고, 관계와 출처를 지킨 채 되돌릴 수 있다.",
   "verify": "유형이 여러 가지인 실제 버킷 둘을 합쳤다 되돌리며 관계의 유형별 건수, 신뢰도, 출처를 앞뒤로 비교한다.",
   "from": {
    "sol": "3단계 「여러 버킷과 통합」",
    "astra": "3단계 「통합, 백업, 복원」",
    "opus": "6단계 「마무리」의 K13 통합. 백업은 1단계의 K12 에 있다"
   }
  },
  {
   "id": "P4",
   "name": "코드 연결과 변경 감시",
   "units": [
    "K01",
    "K02",
    "K08",
    "K05",
    "K16"
   ],
   "userSees": "저장소를 연결하면 함수와 호출 관계가 저절로 담긴다. 코드를 고쳐 저장하면 부르는 곳과 영향 범위가 따라 바뀐다.",
   "verify": "실제 저장소에서 호출을 더하고 지우며 원본 코드, Gortex 의 답, Relate 에 담긴 관계를 맞춰 본다.",
   "from": {
    "sol": "4단계 「코드 연결과 변경 감시」",
    "astra": "4단계 「코드와 문서 수집 확장」의 K01, K02, K08",
    "opus": "3단계 「코드와 에이전트」의 K01, K02, K08"
   }
  },
  {
   "id": "P5",
   "name": "문서, 검수, 위키, 리포트",
   "units": [
    "K03",
    "K05",
    "K09",
    "K06",
    "K14",
    "K16"
   ],
   "userSees": "PDF 와 오피스 문서, 링크에서 개념과 관계를 골라 담고, 애매한 것을 원문과 대조해 판정한다. 근거가 달린 위키와 리포트를 읽는다.",
   "verify": "실제 문서로 뽑은 관계를 원문과 대조하고, 거부한 관계가 다시 넣은 뒤에도 찾기와 위키에 나오지 않는지 본다.",
   "from": {
    "sol": "5단계 「문서, 검수, 위키, 리포트」",
    "astra": "4단계의 K03, 1단계의 K05, 5단계의 K09",
    "opus": "4단계 「문서와 정리」의 K03 과 K05 검수, 5단계의 K09"
   }
  },
  {
   "id": "P6",
   "name": "에이전트, 설정, 전체 인수",
   "units": [
    "K11",
    "K15",
    "K16"
   ],
   "userSees": "허용한 버킷에만 에이전트가 묻고 웹과 같은 근거를 받는다. 처음 쓰는 사람이 혼자 첫 찾기까지 가며, 요구마다 무엇이 남았는지 숫자로 보인다.",
   "verify": "실제 에이전트로 세 종류의 질문을 던진다. 새 환경에서 첫 실행부터 첫 찾기까지 가 보고, 요구 추적표의 미충족 항목을 센다.",
   "from": {
    "sol": "6단계 「에이전트와 전체 검증」",
    "astra": "5단계 「지식 활용과 전체 인수」의 K11, K15, K16",
    "opus": "3단계의 K11 과 6단계 「마무리」의 K15, K16"
   }
  }
 ],
 "units": [
  {
   "id": "K01",
   "name": "코드 저장소 자동 그래프화(Graphify 실행)",
   "phase": "P4",
   "screens": [
    "repo.html"
   ],
   "req": [
    {
     "id": "R-ING-1",
     "text": "온보딩 필터로 품질 게이트: 코드 전체는 구조 그래프화(자동·무료)"
    },
    {
     "id": "§5.3 코드 행",
     "text": "저장소 연결 → 자동 인제스트 + 변경 감시"
    },
    {
     "id": "F1",
     "text": "인제스트 ETL 변환기 (Graphify `graph.json` / Gortex → Relate 노드·엣지 + gid 부여)"
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "워커는 Graphify 를 실행하지 않고 사용자가 미리 만든 graphify-out/graph.json 만 읽는다 (ingest/studio_ingest/worker.py:428-462).",
     "이 기기에 Graphify 가 설치돼 있지 않아 실제 산출물의 형식은 확인하지 못했다. 변환기의 형식은 가정이다 (repo_etl.py:7).",
     "진행률은 실제 값이 아니라 상태별 고정값 50과 100이다 (web/app/repo-ingest/page.tsx:282).",
     "빌드 출력 제외의 기본값이 글자 그대로 「빌드 출력」이라 어떤 경로에도 맞지 않는다 (000001_initial_schema.up.sql:454)."
    ]
   },
   "steps": [
    {
     "do": "버전을 고정한 Graphify 를 설치해 작은 저장소로 돌려 보고 실제 산출물의 칸 이름과 관계 이름을 확인한다.",
     "where": "P0 확인 실험, docs 의 기술 스택과 API 명세",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "걸러낸 파일만 따로 둔 작업 공간에서 구조 분석을 실행한다. 사용자 저장소는 고치지 않는다.",
     "where": "ingest/studio_ingest/worker.py",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실제 산출물을 검증하고 관계 이름, 신뢰도, 출처를 공통 형식으로 바꾼다.",
     "where": "ingest/studio_ingest/repo_etl.py",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "다시 읽을 때 이전 결과와의 차이를 셈해 사라진 심볼과 관계도 지운다.",
     "where": "ingest/studio_ingest/repo_etl.py",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "저장소 등록, 미리 보기, 실제 진행률, 전체 다시 읽기를 서버에 더한다.",
     "where": "server/internal/ingesthandler, server/internal/ingestrunner",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실행에 시간 상한을 둔다.",
     "where": "ingest/studio_ingest/worker.py",
     "who": [
      "sol",
      "opus"
     ]
    },
    {
     "do": "돌고 있는 읽기를 도중에 그만둘 수 있게 한다.",
     "where": "server/internal/ingestrunner",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "폴더 고르기, 언어별 파일 수, 빠지는 이유, 버킷과 갱신 방식 고르기를 화면에 잇는다.",
     "where": "web/app/repo-ingest",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "읽은 코드를 확인 없이 바로 담을지",
     "sol": "검증된 스냅숏을 자동으로 반영한다.",
     "astra": "말하지 않음",
     "opus": "미리 보기 뒤 확정 없이 바로 담기를 권하되 사용자에게 묻는다.",
     "merged": "검증을 통과하면 자동으로 담는다. 사용자 확인을 받는다.",
     "why": "요구사항이 코드를 자동으로 담으라고 했고, 말한 두 안의 방향이 같다."
    },
    {
     "topic": "저장소 정보를 어디에 둘지",
     "sol": "인제스트 처리기에 연결 정보를 둔다.",
     "astra": "인제스트 처리기에 저장소 등록을 더한다.",
     "opus": "저장소를 작업 기록이 아닌 repository 테이블로 관리한다.",
     "merged": "저장소 테이블을 둔다.",
     "why": "목업의 「연결된 저장소」 표는 저장소마다 한 줄이다. 재실측은 지금 화면이 작업 단위라 같은 저장소가 여러 줄로 나온다고 적었다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "큼",
     "opus": "중간",
     "merged": "큼",
     "why": "두 안이 크게 보았고, 실제 산출물의 형식을 아직 모른다."
    }
   ],
   "decide": [
    "Graphify 를 설치해도 되는지, 사용자가 직접 할지 제품이 안내하고 실행까지 맡을지",
    "코드는 미리 보기 뒤 확정 없이 바로 담아도 되는지"
   ],
   "verify": [
    "미리 만든 산출물 없이 실제 Go 와 Python 이 섞인 저장소를 연결하고, 손으로 센 함수 10개의 호출자와 맞춘다.",
    "함수와 파일을 지우고 다시 읽어 노드와 관계가 사라지는지 본다.",
    "앞뒤로 원본 파일의 해시를 비교해 바뀐 파일이 0건인지 본다."
   ],
   "screenLink": [
    {
     "screen": "repo.html",
     "part": "「연결된 저장소」 표의 심볼 수, 호출 수, 「전체 다시 읽기」",
     "needs": "저장소 단위 기록과 사라진 것까지 반영하는 다시 읽기"
    },
    {
     "screen": "repo.html",
     "part": "「들어가는 것 미리 보기」의 언어별 비율과 빠지는 이유",
     "needs": "Graphify 를 돌리기 전에 파일을 훑어 세는 미리 보기 기능"
    },
    {
     "screen": "repo.html",
     "part": "「언어 맞춤 더하기」",
     "needs": "언어 맞춤 설정을 작업용 사본에만 적어 실행에 넘기는 일"
    },
    {
     "screen": "repo.html",
     "part": "「저장소 연결」 단추",
     "needs": "Graphify 실행, 결과 검증, 자동으로 담기까지 한 줄로 이어진 작업"
    }
   ],
   "depends": [
    "K16",
    "K12",
    "K05"
   ],
   "size": "큼",
   "risk": "실제 Graphify 산출물이 변환기의 가정과 달라 호출 관계가 통째로 빠질 수 있다."
  },
  {
   "id": "K02",
   "name": "실시간 코드 그래프(Gortex 연동, 변경 감시)",
   "phase": "P4",
   "screens": [
    "repo.html",
    "code.html"
   ],
   "req": [
    {
     "id": "R-VIS-4",
     "text": "코드 버킷은 실시간 인덱스 갱신을 보장한다."
    },
    {
     "id": "§2 Gortex",
     "text": "파일 저장 시 실시간 갱신, 멀티레포·워크트리, 크로스레포 계약 매칭, 영향 범위 분석, 심볼 단위 메모리"
    }
   ],
   "now": {
    "state": "없음",
    "facts": [
     "서버와 워커 코드에 gortex 를 부르는 곳이 0건이고 파일 감시 코드도 없다.",
     "화면에는 「Gortex 실시간」이 고른 것처럼 보이지만 눌리지 않는다 (web/app/repo-ingest/page.tsx:196-215).",
     "이 기기에 Gortex v0.64.13 이 있고 데몬은 꺼져 있다."
    ]
   },
   "steps": [
    {
     "do": "Gortex 데몬을 켜고 끄고 상태와 소유권을 관리하는 부분을 만든다.",
     "where": "server/internal/gortex (새로 만듦)",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "연결한 저장소를 Gortex 에 등록하고 저장소마다 마지막으로 반영한 때나 위치를 적는다.",
     "where": "server/internal/gortex, 저장소 기록",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "바뀐 심볼과 관계만 Relate 에 반영하고, 지워진 것도 함께 지운다.",
     "where": "ingest/studio_ingest 의 Gortex 변환기, 서버의 반영 경로",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "끊겼다 다시 이어지면 전체를 대조해 빠진 변경을 메운다.",
     "where": "server/internal/gortex, ingest/studio_ingest",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "브랜치를 바꿔 수백 파일이 한꺼번에 바뀌면 몰아서 처리한다.",
     "where": "서버의 반영 경로",
     "who": [
      "opus"
     ]
    },
    {
     "do": "감시 상태, 방금 바뀐 파일, 늦어진 시간을 화면에 보인다.",
     "where": "web/app/repo-ingest, web/app/code-graph",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "Graphify 와 Gortex 사이를 바꿀 때의 규칙과 데몬 소유 방식을 문서에 적는다.",
     "where": "API 명세, 기술 스택, 보안 가이드",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "데몬을 누구 것으로 쓸지",
     "sol": "앱이 소유한 데몬 하나를 쓴다.",
     "astra": "사용자의 기존 데몬과 제품이 켠 데몬을 구분한다. 자동으로 켜도 되는지 묻는다.",
     "opus": "제품 전용으로 나누기를 권하고 사용자에게 묻는다.",
     "merged": "제품 전용 데몬",
     "why": "두 안이 제품 소유를 말했고 사용자가 따로 쓰는 설정을 건드리지 않는다. 설정 폴더를 나눌 수 있는지는 P0 에서 확인한다."
    },
    {
     "topic": "바뀐 것을 알아내는 방법",
     "sol": "갱신 신호를 확인하고, 없으면 제한된 주기로 export 결과의 변경분을 비교한다.",
     "astra": "변경 통지가 없으면 최신 상태를 주기적으로 확인하고 필요한 범위만 갱신한다.",
     "opus": "감시는 Gortex 에 맡기고 바뀐 파일의 심볼과 간선만 받는다. 통지가 없으면 자체 감시나 주기 대조가 필요하다.",
     "merged": "통지를 먼저 쓰고, 없으면 주기적으로 비교한다.",
     "why": "세 안 모두 통지 기능을 확인하지 못했고 대비책은 비슷하다."
    },
    {
     "topic": "변환을 맡는 곳",
     "sol": "워커에 Gortex 변환기를 둔다.",
     "astra": "워커에 gortex_etl.py 를 새로 만든다.",
     "opus": "서버가 파일 단위 차이를 반영하고 워커는 처음 한 번의 전체 적재만 맡는다.",
     "merged": "변환기는 워커에 두되, 반영 시간을 재서 늦으면 작은 변경만 서버로 옮긴다.",
     "why": "두 안이 워커를 골랐다. 허용할 반영 시간은 아직 정해지지 않았다."
    },
    {
     "topic": "도구를 바꿔도 이어지는 심볼 식별자",
     "sol": "전환할 때 이전 도구가 만든 관계만 교체한다.",
     "astra": "두 그래프의 심볼 식별자를 대응시킨다.",
     "opus": "gid 를 도구의 ID 가 아니라 저장소, 상대 경로, 정규화한 심볼 이름으로 만든다.",
     "merged": "도구와 무관한 gid 를 쓰고 두 도구의 식별자 대응표를 둔다.",
     "why": "태그와 손 링크, 검수 기록이 도구를 바꿔도 남아야 한다. 두 도구가 같은 이름을 내는지는 확인이 필요하다."
    }
   ],
   "decide": [
    "등록한 저장소에 한해 Gortex 데몬을 자동으로 켜도 되는지, 제품 전용으로 나눌지",
    "저장한 뒤 화면과 찾기에 반영되기까지 허용할 시간"
   ],
   "verify": [
    "실제 저장소 두 곳에서 호출을 더하고 지우고 파일을 옮긴 뒤, Gortex 의 답과 Relate 의 관계를 맞춘다.",
    "호출 한 줄을 더해 저장하고 찾기와 부르는 곳에 나올 때까지의 시간을 잰다. opus 안의 기준은 10초다.",
    "데몬을 껐다 켠 뒤 그 사이 바뀐 것이 빠지지 않았는지 본다."
   ],
   "screenLink": [
    {
     "screen": "repo.html",
     "part": "「방금 바뀐 것」과 「지켜보기」 스위치",
     "needs": "파일별 심볼과 호출의 증감을 받는 감시 연결"
    },
    {
     "screen": "repo.html",
     "part": "갱신 방식 고르기 「저장할 때마다」와 「한 번에 찍어 두기」",
     "needs": "도구를 바꿔도 담긴 지식이 남는 전환 규칙"
    },
    {
     "screen": "code.html",
     "part": "제목 아래의 「Gortex 가 2초 전에 갱신」",
     "needs": "저장소별 마지막 반영 시각"
    }
   ],
   "depends": [
    "K16",
    "K12",
    "K05",
    "K01"
   ],
   "size": "큼",
   "risk": "Gortex 와 Relate 의 상태가 어긋나 오래된 호출 관계를 지금 사실처럼 보여 줄 수 있다."
  },
  {
   "id": "K03",
   "name": "문서와 링크 넣기, 개념과 관계 추출",
   "phase": "P5",
   "screens": [
    "docs.html"
   ],
   "req": [
    {
     "id": "§5.3 지식 행",
     "text": "파일 드래그&드롭, URL 붙여넣기 → 시맨틱 추출"
    },
    {
     "id": "R-ING-1",
     "text": "문서는 선별적 시맨틱 추출(LLM 비용 관문), 빌드 출력·반복 문서는 배제."
    },
    {
     "id": "R-ING-2",
     "text": "시맨틱 추출의 LLM 백엔드는 로컬(Ollama) 허용을 기본-option으로 제공한다 (데이터 레지던시)."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "받는 형식은 .md, .markdown, .txt 뿐이다 (ingesthandler.go:39-43). 주소 붙여 넣기는 없다.",
     "문서에서 노드만 뽑고 관계는 뽑지 않는다. 추출 코드에 관계 추출이 0건이다 (worker.py:93-112).",
     "글의 앞 20000자만 읽는다 (worker.py:669-671).",
     "올리면 곧바로 모든 파일을 추출해 미리 고르는 단계가 없다 (ingesthandler.go:841).",
     "document 테이블은 있으나 넣는 코드가 없다."
    ]
   },
   "steps": [
    {
     "do": "넣기를 대기 목록, 고르기, 앞부분 뽑아 보기, 추출, 골라 담기로 나눈다.",
     "where": "server/internal/ingesthandler, document 테이블",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "PDF, 오피스, 웹 주소에서 글을 뽑는 모듈을 형식별로 만든다.",
     "where": "ingest/studio_ingest/worker.py 와 형식별 모듈",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "긴 문서를 나눠 개념과 방향 있는 관계를 함께 뽑고, 원문 위치와 인용을 대조한다.",
     "where": "ingest/studio_ingest/llm.py",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "주소를 넣을 때 내부 주소를 막고, 옮겨 갈 때마다 다시 검사한다.",
     "where": "server/internal/ingesthandler, 보안 가이드",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "영상과 음성은 이 기기에서 글로 옮기고, 이미지는 고른 비전 모델로 읽는다.",
     "where": "ingest/studio_ingest",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "이미 있는 개념과 합칠 후보를 찾아 보여 준다.",
     "where": "ingest/studio_ingest",
     "who": [
      "sol",
      "opus"
     ]
    },
    {
     "do": "원문과 뽑힌 것을 나란히 놓고 항목마다 고르는 화면을 만든다.",
     "where": "web/app/ingest",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "화면을 만들기 전에 실제 문서 10건으로 로컬 모델의 질을 재고 모델을 정한다.",
     "where": "P0 평가",
     "who": [
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "한꺼번에 지원할 형식",
     "sol": "PDF, 오피스, 영상과 음성, 이미지를 모두 다룬다.",
     "astra": "텍스트, PDF, 오피스, 주소, 영상과 음성, 이미지를 모두 다룬다.",
     "opus": "PDF, 오피스, 링크를 먼저 하고 음성은 뒤에, 이미지는 선택으로 둔다.",
     "merged": "순서는 opus 안을 따르고 범위는 줄이지 않는다.",
     "why": "요구사항 표에 영상과 음성이 있어 뺄 수 없다. 다만 추가 모델 설치가 필요해 승인 뒤에 잇는다."
    },
    {
     "topic": "찾기(K06)가 먼저 끝나야 하는지",
     "sol": "의미 색인을 붙이는 데 필요하다.",
     "astra": "먼저 끝나야 한다.",
     "opus": "먼저 끝날 것으로 적지 않았다.",
     "merged": "K06 을 먼저 끝낸다.",
     "why": "단계 틀에서 K06 이 P2, K03 이 P5 라 순서가 이미 맞다."
    }
   ],
   "decide": [
    "문서 글을 바깥 모델로 보내는 것을 허용할지",
    "음성을 옮기는 모델과 이미지를 읽는 모델을 더 설치할지, 이번 범위에 넣을지",
    "docs.html 과 add.html 에서 문서 쪽 도구로 적힌 Graphify 를 Ollama 로 고쳐도 되는지"
   ],
   "verify": [
    "실제 PDF, DOCX, 웹 주소 10건을 로컬 모델로 뽑아 맞음, 틀림, 근거 없음의 비율을 센다.",
    "긴 문서의 뒤쪽에 있는 근거까지 찾아지는지 본다.",
    "고르지 않은 문서는 모델을 부르지 않고, 뺀 관계는 담기지 않는지 건수로 확인한다."
   ],
   "screenLink": [
    {
     "screen": "docs.html",
     "part": "파일 놓는 자리와 「주소 넣기」",
     "needs": "형식별 글 추출과 주소를 안전하게 가져오는 기능"
    },
    {
     "screen": "docs.html",
     "part": "「대기 목록」과 「고른 문서 추출하기」",
     "needs": "올리기와 추출을 나눈 대기 상태, 쪽수와 예상 시간"
    },
    {
     "screen": "docs.html",
     "part": "「앞부분 뽑아 보기」와 원문 옆의 개념, 관계 목록",
     "needs": "일부만 뽑는 작업과 쪽 단위 근거 위치"
    },
    {
     "screen": "docs.html",
     "part": "「추출을 맡는 모델」의 이 기기 Ollama 와 바깥 모델",
     "needs": "예상 비용 계산과 바깥 전송 동의"
    }
   ],
   "depends": [
    "K05",
    "K12",
    "K06"
   ],
   "size": "큼",
   "risk": "로컬 모델이 원문에 없는 관계를 만들어 내고, 그것이 확인된 사실처럼 보일 수 있다."
  },
  {
   "id": "K04",
   "name": "노트 쓰기와 자동 색인",
   "phase": "P1",
   "screens": [
    "note.html"
   ],
   "req": [
    {
     "id": "P1",
     "text": "원본은 마크다운 노트 + 원본 파일. 그래프는 언제든 재구축 가능한 인덱스(캐시)."
    },
    {
     "id": "§5.3 노트 행",
     "text": "마크다운 편집기 내장 또는 외부 노트 앱 동기화"
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "노트를 마크다운 파일로 저장하는 것은 동작한다 (notehandler.go:315-328).",
     "저장만으로는 그래프에 들어가지 않는다. 노트마다 재색인을 누르고 담기도 손으로 해야 한다 (notehandler.go:347-389).",
     "본문은 색인되지 않고 모델이 뽑은 노드만 들어간다. 모델 설정이 없으면 결과가 비어 있다 (worker.py:500-506).",
     "노트 본문의 링크 문법을 읽는 코드가 없고 편집기에 태그와 링크 입력이 없다."
    ]
   },
   "steps": [
    {
     "do": "저장할 때마다 원본을 안전하게 바꿔 쓰고 색인 작업을 저절로 등록한다.",
     "where": "server/internal/notehandler 의 만들기와 저장 경로",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "[[링크]] 와 #태그 를 모델 없이 규칙으로 읽어 관계와 태그로 만든다.",
     "where": "노트 색인 경로",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "규칙으로 읽는 색인을 먼저 끝내고 의미 색인과 모델 추출은 따로 돌린다.",
     "where": "server/internal/notehandler, ingest/studio_ingest/worker.py",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "노트와 색인의 버전을 적어 늦게 끝난 작업이 새 내용을 덮지 못하게 한다.",
     "where": "server/internal/notehandler",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "제목을 바꿔도 같은 노드로 남기고 옛 제목으로 건 링크가 끊기지 않게 한다.",
     "where": "노트 색인 경로, 노트 문법 규칙 문서",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "바깥 편집기로 고친 것도 같은 색인 경로로 받는다.",
     "where": "server/internal/sourcefile, notehandler",
     "who": [
      "astra",
      "opus"
     ]
    },
    {
     "do": "링크 자동 완성, 미리 보기, 들어오고 나가는 링크, 색인 상태를 편집 화면에 넣는다.",
     "where": "web/app/notes",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "바깥 노트 폴더를 언제 이을지",
     "sol": "내장 편집기로 먼저 시작하고, 첫 출시부터 감시할지는 사용자에게 묻는다.",
     "astra": "바깥 편집기의 변경도 같은 색인 경로로 받는다. 결정할 것은 없다고 적었다.",
     "opus": "읽기만 하는 것을 권하고 이 단위의 끝에 둔다. 사용자에게 묻는다.",
     "merged": "내장 편집기부터 끝내고 바깥 폴더는 읽기만으로 이어 붙인다.",
     "why": "두 안이 뒤로 두었고, 양쪽에서 고칠 때의 충돌을 피한다."
    },
    {
     "topic": "링크와 태그를 읽는 곳",
     "sol": "워커가 노트 노드, 본문 조각, 링크와 태그의 변경분을 만든다.",
     "astra": "워커에 마크다운 분석과 변경분 색인을 더한다.",
     "opus": "서버의 noteindex 가 저장 때 바로 읽고 워커는 모델 추출만 맡는다.",
     "merged": "워커에서 읽되, 저장 뒤 3초 안에 보이지 않으면 서버로 옮긴다.",
     "why": "두 안이 워커를 골랐다. 3초는 opus 안의 확인 기준이다."
    }
   ],
   "decide": [
    "바깥 노트 폴더도 이을지, 읽기만 할지 양쪽에서 고칠지",
    "노트 파일 이름을 지금의 노트 ID 에서 제목으로 바꿀지"
   ],
   "verify": [
    "Ollama 를 끈 채 실제 노트 세 개를 서로 잇고 저장해 링크, 역링크, 태그가 나오는지 본다.",
    "링크를 지우고 제목을 바꾼 뒤 찾기와 역링크가 마지막 저장본과 같은지 본다.",
    "서버를 다시 켜고 그래프를 다시 만든 뒤에도 같은 결과인지 본다."
   ],
   "screenLink": [
    {
     "screen": "note.html",
     "part": "편집기 아래의 「원본 파일로 저장됨. 그래프에 반영됨(3초 전)」",
     "needs": "저장 때 자동으로 등록되는 색인 작업과 그 상태"
    },
    {
     "screen": "note.html",
     "part": "「[[ 를 치면 노트와 개념을 골라 잇습니다」",
     "needs": "이름으로 노트와 개념을 찾는 자동 완성"
    },
    {
     "screen": "note.html",
     "part": "「이 노트에서 나가는 링크」와 「이 노트를 가리키는 링크」",
     "needs": "모델 없이 만든 링크 관계와 역방향 조회"
    },
    {
     "screen": "note.html",
     "part": "「이 노트에서 만들어진 노드」의 추론과 모호 표시",
     "needs": "뒤에서 도는 모델 추출과 검수 연결"
    }
   ],
   "depends": [
    "K12",
    "K05"
   ],
   "size": "중간",
   "risk": "저장과 색인 등록 사이에 문제가 생기거나 옛 색인이 늦게 끝나 마지막 내용과 어긋날 수 있다."
  },
  {
   "id": "K05",
   "name": "걸러내기 규칙과 검수",
   "phase": "P5",
   "screens": [
    "add.html",
    "review.html"
   ],
   "req": [
    {
     "id": "R-SEA-4",
     "text": "신뢰도 낮은(AMBIGUOUS) 노드는 기본 쿼리에서 제외하고 검수 큐로 분리."
    },
    {
     "id": "R-ING-1",
     "text": "문서는 선별적 시맨틱 추출(LLM 비용 관문), 빌드 출력·반복 문서는 배제."
    },
    {
     "id": "F6",
     "text": "검수 워크플로 로직 (승인→EXTRACTED 승격, 거부→큐 제외·원본 보존)"
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "모호한 노드를 검수 목록으로 나누고 승인과 거부를 기록하는 것은 동작한다 (reviewhandler.go:159-320).",
     "제외 규칙의 기본값이 글자 그대로 「빌드 출력」과 「반복 문서」라 아무 파일도 걸리지 않는다 (000001_initial_schema.up.sql:454).",
     "검수 화면의 점수 줄, 추정 문장, 관련 원문 노드는 예시 자료다 (context/page.tsx:223).",
     "「고쳐서 승인」 단추는 눌리지 않는 예시다 (context/page.tsx:467-503)."
    ]
   },
   "steps": [
    {
     "do": "제외 규칙의 기본값을 실제 경로 규칙으로 고치고 서버와 워커가 같은 규칙을 쓰게 한다.",
     "where": "server/internal/excludepattern, ingest/studio_ingest/exclude_pattern.py",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "비밀 파일은 내용을 열기 전에 막는다. 이 규칙은 끌 수 없다.",
     "where": "모든 넣기 경로의 사전 검사",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "내용 해시와 유사도로 반복 문서를 가린다.",
     "where": "ingest/studio_ingest, server/internal/ingesthandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "검수 대상을 관계까지 넓히고 두 원문의 위치와 짐작한 까닭을 함께 남긴다.",
     "where": "server/internal/reviewhandler, reviewstore, 워커의 추출기",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "맞음, 아님, 고쳐서 맞춤, 여러 건 한 번에 판정을 만든다.",
     "where": "server/internal/reviewhandler, web/app/review",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "판정을 따로 기억해 다시 넣거나 그래프를 다시 만들어도 덧입힌다.",
     "where": "server/internal/reviewstore, 마이그레이션",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "넣기 기록과 규칙 고치기를 화면에 잇는다.",
     "where": "web/app/ingest",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "언제 만들지",
     "sol": "입력 필터를 먼저 만들고 K12, K04 와 함께 검수 경로를 완성한다. 단계표에는 2, 4, 5단계에 나눠 적었다.",
     "astra": "1단계에서 제외와 검수를 함께 끝낸다.",
     "opus": "규칙은 2단계, 검수는 K03 과 함께 4단계에 둔다.",
     "merged": "규칙은 P1 에서, 관계 검수는 P5 에서 끝낸다.",
     "why": "노트와 코드를 넣기 전에 규칙이 필요하고, 관계 검수는 문서에서 관계가 나와야 실제로 시험할 수 있다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "큼",
     "opus": "중간",
     "merged": "큼",
     "why": "두 안이 크게 보았고 찾기, 그래프, 위키, 에이전트가 모두 같은 판정을 따라야 한다."
    }
   ],
   "decide": [],
   "verify": [
    "이 저장소를 넣어 빌드 폴더와 node_modules 가 0건인지 센다.",
    "비밀 파일 이름의 빈 가짜 파일이 열리지 않고 빠지는지 본다.",
    "관계를 거부하고 같은 문서를 다시 넣은 뒤 되살아나지 않는지 본다."
   ],
   "screenLink": [
    {
     "screen": "add.html",
     "part": "「넣지 않고 걸러내는 것」의 건수와 「규칙 고치기」",
     "needs": "실제 경로 규칙과 제외한 까닭별 집계"
    },
    {
     "screen": "add.html",
     "part": "「넣기 기록」의 「안 들어간 것」과 「그래도 넣기」",
     "needs": "반복 문서 판정과 예외 처리, 실패한 까닭의 기록"
    },
    {
     "screen": "review.html",
     "part": "두 원문을 나란히 놓은 대조와 「왜 이렇게 짐작했나」",
     "needs": "관계마다 남긴 양쪽 원문 위치와 추론 근거"
    },
    {
     "screen": "review.html",
     "part": "「고쳐서 맞춤」과 「모두 맞음」, 「모두 아님」",
     "needs": "관계 종류와 대상을 바꾸는 판정, 묶음 판정"
    }
   ],
   "depends": [
    "K16",
    "K12"
   ],
   "size": "큼",
   "risk": "다시 넣거나 그래프를 다시 만들 때 사람의 판정이 지워져 거부한 관계가 다시 나올 수 있다."
  },
  {
   "id": "K06",
   "name": "관계와 의미를 함께 쓰는 찾기",
   "phase": "P2",
   "screens": [
    "search.html"
   ],
   "req": [
    {
     "id": "R-SEA-1",
     "text": "통합 검색 파사드: 워크스페이스 수준에서 구조(그래프) + 의미(벡터) 하이브리드 검색."
    },
    {
     "id": "R-SEA-2",
     "text": "검색 결과 재정렬: 신뢰도·최신성·버킷 우선순위 가중치 적용."
    },
    {
     "id": "R-SEA-5",
     "text": "검색 범위는 전역 우선이며, 버킷 내 검색은 통합 검색 화면의 버킷 필터로 제공한다 (Q4 확정)."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "찾기는 이름의 일부가 맞는지만 본다 (graphstore.go:770). 벡터와 하이브리드 코드는 0건이다.",
     "버킷과 유형을 골라도 결과가 같다. 서버가 그 값을 읽지 않는다 (graphhandler.go:196-217).",
     "v0.282 화면에서 버킷을 「httpx 코드」에서 「httpx 문서」로 바꿔도 결과 목록이 같은 것을 직접 확인했다.",
     "최신성 점수는 시각이 비어 있어 모든 결과가 같다 (graphhandler.go:296).",
     "설정의 「모호 제외」 값은 저장만 되고 찾기가 읽지 않는다 (settinghandler.go:102)."
    ]
   },
   "steps": [
    {
     "do": "버킷마다 전문 색인과 벡터 색인을 만들고 모델, 차원, 본문 버전을 적는다.",
     "where": "server/internal/graphstore, 임베딩 생성부",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "이름과 본문으로 시작점을 찾고 이어진 관계를 따라가 후보를 넓힌다.",
     "where": "server/internal/graphstore, graphhandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "관계와 의미 후보를 합치고 신뢰도, 실제 시각, 버킷 순서로 다시 줄 세운다.",
     "where": "server/internal/searchscore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "버킷, 유형, 태그, 신뢰도 거르기를 결과 수를 자르기 전에 적용한다.",
     "where": "server/internal/graphhandler 의 찾기",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "두 갈래로 나뉜 찾기 요청을 같은 규칙으로 모은다.",
     "where": "server/internal/graphhandler",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "답하지 못한 버킷이 있으면 결과에 밝힌다.",
     "where": "server/internal/graphhandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "모델을 바꾸면 새 색인이 준비된 뒤에 바꿔 끼운다.",
     "where": "임베딩 생성부",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "세 가지 찾는 방식, 거르기, 순서의 까닭을 보이는 점수 막대를 잇는다.",
     "where": "web/app/search, web/src/lib/api.ts",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "임베딩을 만드는 곳",
     "sol": "워커",
     "astra": "워커",
     "opus": "Go 서버 한 곳",
     "merged": "지식을 넣을 때의 임베딩은 워커, 찾는 말의 임베딩은 Go 서버 (지휘 세션이 정함)",
     "why": "넣을 때는 두 안이 고른 워커가 맡는다. 찾는 말은 요청을 받는 Go 서버가 같은 Ollama 모델에 바로 묻는다. 모델 이름과 차원을 색인에 적어 두고 다르면 쓰지 않게 해 Opus 가 걱정한 어긋남을 막는다."
    },
    {
     "topic": "두 결과를 합치는 방법",
     "sol": "관계와 의미 점수를 합치고 가중치는 실제 질의 평가로 정한다.",
     "astra": "두 후보의 순위를 결합한 뒤 다시 줄 세운다.",
     "opus": "벡터, 전문, 이름 일치의 순위를 합산하고 한 걸음 이어진 노드를 관계 점수로 더한다.",
     "merged": "순위를 합치고, 가중치는 실제 질문 평가로 정한다.",
     "why": "두 안이 순위 결합을 골랐고, 서로 다른 점수의 크기를 맞추지 않아도 된다."
    }
   ],
   "decide": [
    "임베딩 모델을 bge-m3 로 확정할지",
    "코드 심볼은 이름, 서명, 주석만 의미 색인하고 본문은 뺄지"
   ],
   "verify": [
    "실제 질문 20~30개로 지금의 이름 일치와 새 방식의 상위 5개 적중률을 나란히 낸다.",
    "「httpx 코드」를 「httpx 문서」로 바꿨을 때 결과 목록이 달라지는지 같은 화면에서 다시 본다.",
    "비슷한 말로만 찾아지는 것과 관계로만 닿는 것을 하나씩 확인한다."
   ],
   "screenLink": [
    {
     "screen": "search.html",
     "part": "「함께」, 「관계」, 「의미」 전환",
     "needs": "전문 색인, 벡터 색인, 관계 따라가기 세 가지"
    },
    {
     "screen": "search.html",
     "part": "버킷, 신뢰도, 유형, 태그 거르기",
     "needs": "결과를 자르기 전에 적용되는 거르기와 K14 의 태그 조회"
    },
    {
     "screen": "search.html",
     "part": "결과마다 있는 점수 막대와 순서의 까닭",
     "needs": "의미, 관계, 최근, 신뢰도, 버킷의 점수 내역"
    },
    {
     "screen": "search.html",
     "part": "「모호한 것도 보기」와 빠진 건수 안내",
     "needs": "모호한 것을 기본으로 빼되 몇 건인지 세는 답"
    }
   ],
   "depends": [
    "K12",
    "K04",
    "K05",
    "K14"
   ],
   "size": "큼",
   "risk": "후보를 너무 일찍 잘라 거르기에 맞는 정답이 순서를 정하는 데까지 오지 못할 수 있다."
  },
  {
   "id": "K07",
   "name": "그래프 탐색기(손으로 잇기, 역링크 포함)",
   "phase": "P2",
   "screens": [
    "graph.html"
   ],
   "req": [
    {
     "id": "R-VIS-1",
     "text": "커뮤니티(서브시스템) 단위 색상, 노드 클릭 선택, 2홉 경로 하이라이트, 버킷·신뢰도 필터를 제공한다."
    },
    {
     "id": "F3",
     "text": "링크 스토어 (gid 참조 링크 저장·해석·역인덱스)"
    },
    {
     "id": "Q5",
     "text": "자동 추출 + 수동 생성 모두"
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "포스 배치, 노드 고르기, 두 걸음 강조, graph.html 내보내기는 동작한다. 한 번에 200노드 첫 쪽만 그린다 (graph/page.tsx:81).",
     "모호한 것을 기본으로 빼야 하는데 처음 값이 「포함」이다 (graph/page.tsx:40).",
     "서버는 버킷으로 거를 수 있지만 화면이 값을 보내지 않는다 (graph/page.tsx:81).",
     "손으로 잇기는 동작한다 (graphhandler.go:1553-1690). 역링크는 조회할 때마다 켜진 스토어를 모두 묻는다 (graphhandler.go:1122-1217).",
     "탐색 응답의 관계는 방향이 없고 같은 쌍을 하나로 합친다 (graphhandler.go 의 탐색 응답)."
    ]
   },
   "steps": [
    {
     "do": "고른 노드의 한 걸음과 두 걸음을 서버에서 읽어 화면 밖의 관계까지 보인다.",
     "where": "server/internal/graphhandler, graphstore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "기본값을 모호 제외로 바꾸고 버킷, 서브시스템, 유형, 태그 거르기를 잇는다.",
     "where": "server/internal/graphhandler, web/app/graph",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "그래프, 위키, 리포트가 같은 서브시스템 값을 쓰게 한다.",
     "where": "server/internal/community",
     "who": [
      "sol",
      "opus"
     ]
    },
    {
     "do": "손으로 이은 관계를 원본 기록에 남기고 다시 분석해도 지킨다.",
     "where": "server/internal/graphhandler 의 링크 기록, 워커",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "역링크를 바로 찾는 인덱스를 두고 원본 링크 기록에서 다시 만들 수 있게 한다.",
     "where": "PostgreSQL 의 링크 위치 인덱스",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "끌기와 이동, 노드 상세와 역링크, 손으로 잇기를 한 화면에 모은다.",
     "where": "web/app/graph, web/app/nodes",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "많은 노드를 그리는 방법",
     "sol": "기존 포스 배치를 유지하고 고른 노드의 두 걸음을 서버에서 읽는다.",
     "astra": "기존 포스 배치를 유지하고 고른 노드 둘레를 단계적으로 불러온다.",
     "opus": "전체를 그리지 않고 고른 것의 둘레로 연다. 500개를 넘으면 캔버스로 바꾼다.",
     "merged": "기존 배치를 쓰되 고른 것의 둘레로 열고, 캔버스는 실제로 느릴 때 바꾼다.",
     "why": "세 안 모두 둘레부터 읽는다. 500개라는 기준은 한 안만 적었고 재 본 값이 아니다."
    }
   ],
   "decide": [],
   "verify": [
    "실제 두 버킷 사이를 서로 다른 유형으로 이은 뒤 양쪽의 역링크를 본다.",
    "그래프를 다시 만든 뒤에도 손으로 이은 관계가 남는지 본다.",
    "노드가 1만 개를 넘는 실제 버킷에서 첫 그림까지 걸리는 시간을 잰다."
   ],
   "screenLink": [
    {
     "screen": "graph.html",
     "part": "왼쪽 거르기의 버킷, 서브시스템, 신뢰도, 유형, 태그",
     "needs": "탐색 요청이 다섯 가지 거르기를 모두 읽는 일"
    },
    {
     "screen": "graph.html",
     "part": "노드를 누르면 굵어지는 한 걸음, 두 걸음 길",
     "needs": "화면에 없는 노드까지 읽는 이웃 조회"
    },
    {
     "screen": "graph.html",
     "part": "고른 노드 상세의 나가는 것, 들어오는 것, 「다른 버킷으로」",
     "needs": "방향을 지킨 관계와 버킷을 넘는 역링크"
    },
    {
     "screen": "graph.html",
     "part": "「그림 파일로 내보내기(graph.html)」",
     "needs": "내보낼 범위를 정한 정적 파일"
    },
    {
     "screen": "graph.html",
     "part": "오른쪽 정보판의 「다른 노드와 잇기」와 「이 노드를 가리키는 것」",
     "needs": "손으로 만든 간선을 gid·출처와 함께 저장하고, 역방향 간선을 같은 버킷과 다른 버킷으로 나눠 돌려주는 조회"
    }
   ],
   "depends": [
    "K12",
    "K05",
    "K14"
   ],
   "size": "중간",
   "risk": "쪽 나누기로 관계가 잘린 그림을 전체로 오해하거나, 같은 두 노드 사이의 여러 관계가 하나로 합쳐질 수 있다."
  },
  {
   "id": "K08",
   "name": "코드 그래프 뷰(부르는 곳, 영향 범위, 경로, 계약)",
   "phase": "P4",
   "screens": [
    "code.html"
   ],
   "req": [
    {
     "id": "R-VIS-4",
     "text": "코드 버킷에 한해 심볼 단위 호출자/피호출/영향 범위(blast radius)/경로를 표시한다."
    },
    {
     "id": "R-VIS-4",
     "text": "크로스레포 계약은 계약 ID로 연결한다."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "부르는 곳과 영향 범위의 질의 코드는 있으나 자료를 사용자가 손으로 준비해야 한다 (graphhandler.go:1862-1927).",
     "관계 유형이 정확히 CALLS 여야 잡힌다. 변환기는 산출물의 값을 그대로 옮긴다 (repo_etl.py:311).",
     "경로, 알아낸 방법, 저장소 사이 계약은 서버 기능이 없고 화면은 예시다 (code-graph/page.tsx:441-513).",
     "표시하는 신뢰도는 관계가 아니라 상대 노드의 값이다."
    ]
   },
   "steps": [
    {
     "do": "부르는 곳, 부르는 것, 영향 범위, 경로를 Gortex 에 직접 묻는 서버 기능을 만든다.",
     "where": "server/internal 의 코드 조회 처리기와 Gortex 연결",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "스냅숏 저장소이거나 데몬이 꺼졌으면 Relate 에 담긴 관계로 답하고 기준 시각을 밝힌다.",
     "where": "server/internal/graphhandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "걸음마다 알아낸 방법과 신뢰도, 출처를 붙인다.",
     "where": "서버 응답, 워커의 변환기",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "저장소 사이의 계약을 찾아 서로 잇는다.",
     "where": "서버의 계약 조회, 워커의 변환기",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "코드 버킷인지 검사하고 돌고 도는 호출과 탐색 한도를 처리한다.",
     "where": "server/internal/graphhandler",
     "who": [
      "sol"
     ]
    },
    {
     "do": "탭 넷, 심볼 찾기, 편집기로 열기를 화면에 넣는다.",
     "where": "web/app/code-graph",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "쓸 Gortex 기능",
     "sol": "analyze, flow, MCP 에서 확인한 기능으로 조회한다.",
     "astra": "query callers, calls, dependents, analyze 의 impact, trace 를 쓰고 flow 는 데이터 흐름 분석에만 쓴다.",
     "opus": "query callers, calls, dependents, trace 와 analyze 의 cross_repo, routes 에 해당하는 데몬 호출을 쓴다.",
     "merged": "호출과 경로는 query 와 trace 로, 영향과 계약은 analyze 로 묻는다.",
     "why": "두 안이 같은 명령을 골랐다. 데몬으로도 같은 답이 나오는지는 P0 에서 확인한다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "큼",
     "opus": "중간",
     "merged": "큼",
     "why": "두 안이 크게 보았고 계약이 어디까지 나오는지 확인하지 못했다."
    }
   ],
   "decide": [
    "저장소 사이 계약을 이으려고 사용자 저장소에 .gortex.yaml 을 써야 한다면 허용할지. 바깥 설정으로 되는지 먼저 확인한다"
   ],
   "verify": [
    "이 저장소의 StoreManager.Query 를 부르는 곳을 편집기의 참조 찾기 결과와 맞춘다.",
    "웹의 api.ts 에서 Go 경로까지 계약으로 이어지는지 본다.",
    "호출 하나를 지운 뒤 영향 범위가 줄어드는지 본다."
   ],
   "screenLink": [
    {
     "screen": "code.html",
     "part": "「바꾸면 영향받는 곳」의 걸음별 그림과 목록",
     "needs": "깊이를 정해 묻는 영향 범위 조회"
    },
    {
     "screen": "code.html",
     "part": "「두 심볼 사이 길」의 시작, 끝, 「길 찾기」",
     "needs": "가장 짧은 경로 조회. 지금은 서버 기능이 없다"
    },
    {
     "screen": "code.html",
     "part": "「어떻게 알아냈나」의 「코드에서 확정」과 「계약으로 추론」",
     "needs": "관계마다 저장한 알아낸 방법과 신뢰도"
    },
    {
     "screen": "code.html",
     "part": "「다른 저장소와 맺은 계약」 표",
     "needs": "계약 이름으로 두 저장소를 맞춘 결과"
    }
   ],
   "depends": [
    "K01",
    "K02",
    "K07"
   ],
   "size": "큼",
   "risk": "짐작한 계약이나 동적 호출을 확정된 관계로 보여 줄 수 있다."
  },
  {
   "id": "K09",
   "name": "위키와 리포트",
   "phase": "P5",
   "screens": [
    "wiki.html",
    "report.html"
   ],
   "req": [
    {
     "id": "R-VIS-3",
     "text": "위키 뷰 (LLM Wiki): 그래프에서 마크다운 위키를 생성한다."
    },
    {
     "id": "R-VIS-5",
     "text": "그래프 리포트: 핵심 개념·서브시스템·놀라운 연결·추천 질문 대시보드를 제공한다"
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "위키 쪽은 만들어지지만 모델을 쓰지 않는 틀 채우기라 설명 글이 없다 (wikihandler.go:344-449).",
     "개념 쪽의 본문은 유형, gid, 버킷 세 줄뿐이다 (wikihandler.go:616-628).",
     "글 안의 링크가 풀리지 않아 글자 그대로 보인다 (wiki/page.tsx:36-49).",
     "추천 질문은 항상 비어 있고 화면은 늘 예시를 그린다 (reporthandler.go:74).",
     "리포트의 서브시스템은 묶음이 아니라 노드 유형 이름이다 (reporthandler.go:195-212)."
    ]
   },
   "steps": [
    {
     "do": "서브시스템과 개념마다 근거 노드를 모아 모델이 글을 쓰고 문단마다 근거를 단다.",
     "where": "server/internal/wikihandler, 워커의 글쓰기 작업",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "근거가 맞지 않거나 없는 문장은 걸러 낸다.",
     "where": "ingest/studio_ingest 의 인용 검사",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "모델이 없어도 출처가 있는 목록이나 틀로 쪽을 만든다.",
     "where": "server/internal/wikihandler, 워커",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "글 안의 링크를 gid 로 풀어 해당 쪽이나 노드로 잇는다.",
     "where": "server/internal/wikihandler, web/app/wiki",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "바뀐 묶음만 다시 만든다.",
     "where": "server/internal/wikitrigger, wikihandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "리포트에서 실제 연결 수, 서브시스템 표, 뜻밖의 연결을 계산한다.",
     "where": "server/internal/reporthandler, community",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "그래프의 근거에서 추천 질문을 만든다.",
     "where": "server/internal/reporthandler, web/app/report",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "위키에 Graphify 가 필요한지",
     "sol": "Relate 와 Ollama 만으로 만들기를 제안하고, 첫 실행 화면의 안내를 바꿔도 되는지 묻는다.",
     "astra": "Graphify 가 없어도 자체 위키 생성을 유지한다.",
     "opus": "모델이 글을 쓰는 방식을 권하고 모델이 없으면 목록형으로 둔다. Graphify 는 말하지 않음.",
     "merged": "Graphify 없이 만든다.",
     "why": "두 안이 분명히 같은 쪽이고, 남은 한 안의 방법에도 Graphify 가 없다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "중간",
     "opus": "큼",
     "merged": "큼",
     "why": "두 안이 크게 보았고 글의 사실 여부를 사람이 대조해야 한다."
    }
   ],
   "decide": [
    "모델이 글을 쓰는 위키로 할지 목록형으로 둘지",
    "start.html 의 「Graphify가 없으면 위키 만들기가 안 됩니다」라는 안내를 고쳐도 되는지"
   ],
   "verify": [
    "실제 버킷으로 만든 문단 20개의 근거를 열어 사람이 맞는지 대조한다.",
    "노트 하나를 고친 뒤 관련된 쪽만 바뀌는지 본다.",
    "관계를 거부한 뒤 위키와 추천 질문에서 그 내용이 사라지는지 본다."
   ],
   "screenLink": [
    {
     "screen": "wiki.html",
     "part": "문단 끝의 「근거 노드」 개수와 신뢰도 표시",
     "needs": "문단마다 저장한 근거 gid"
    },
    {
     "screen": "wiki.html",
     "part": "왼쪽 나무의 「서브시스템」과 「태그」 전환",
     "needs": "서브시스템 이름과 K14 의 태그별 묶음"
    },
    {
     "screen": "wiki.html",
     "part": "「원본 노트 열기」",
     "needs": "근거 노드에서 원본 파일로 가는 길"
    },
    {
     "screen": "report.html",
     "part": "「뜻밖의 연결」과 「핵심 개념」의 이어진 수",
     "needs": "실제 관계 유형과 연결 수 계산"
    },
    {
     "screen": "report.html",
     "part": "「물어볼 만한 질문」",
     "needs": "근거가 있는 질문 만들기와 찾기로 넘기기"
    }
   ],
   "depends": [
    "K03",
    "K05",
    "K06",
    "K07",
    "K14"
   ],
   "size": "큼",
   "risk": "그럴듯하지만 근거와 어긋난 문장이 위키에 실릴 수 있다."
  },
  {
   "id": "K10",
   "name": "데이터 표와 읽기 전용 질의",
   "phase": "P2",
   "screens": [
    "data.html"
   ],
   "req": [
    {
     "id": "R-VIS-2",
     "text": "데이터 브라우저: 노드·엣지 원자 데이터를 테이블로 열람하고 gid·라벨·유형·버킷·신뢰도·출처를 표시한다."
    },
    {
     "id": "R-VIS-2",
     "text": "선택한 스토어에 대해 읽기 전용 Cypher 콘솔을 제공하며, 쓰기는 Relate 안전 모드(Relate safe mode) 제약을 따른다."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "노드 표와 쪽 이동, 내보내기는 동작한다 (browser/page.tsx:147-193).",
     "관계 표는 저장된 그대로가 아니다. 방향이 없고 식별자를 지어내며 같은 쌍을 합친다.",
     "질의 칸은 전체가 예시이고 「실행」 단추는 눌리지 않는다 (browser/page.tsx:217-248).",
     "서버에 질의문을 받는 길이 없고, 확정 결정 T-1 의 원시 중계 금지와 요구가 서로 어긋난다."
    ]
   },
   "steps": [
    {
     "do": "노드와 관계를 저장된 그대로 따로 읽는 목록 기능을 만든다.",
     "where": "server/internal/graphstore, graphhandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "읽기만 되는 질의 실행기를 만들고 쓰기와 여러 문장은 실행 전에 거절한다.",
     "where": "server/internal/graphhandler, server/cmd/studio/assembly.go",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "돌려줄 줄 수와 시간에 상한을 둔다.",
     "where": "질의 실행기, API 명세",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실제 표, 자주 쓰는 질의, 막힌 까닭을 화면에 잇는다.",
     "where": "web/app/browser",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "확정 결정 T-1, API 명세, 보안 가이드의 질의 규칙을 서로 맞춘다.",
     "where": "docs 의 사전 구현 문서, API 명세, 보안 가이드",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "사용자가 쓴 질의를 어디까지 받을지",
     "sol": "허용된 조회 형식과 매개변수만 받아 서버의 고정 질의로 실행한다. 충분한지 사용자에게 묻는다.",
     "astra": "허용된 읽기 문법을 분석해 등록된 뷰로 바꾼다. 처음에는 기존 결정을 지키기를 권한다.",
     "opus": "T-1 을 읽기 전용에 한해 풀기를 권한다. 사용자 질의를 받되 읽기 전용 실행, 실행 계획 검사, 5초와 1,000줄 상한을 둔다.",
     "merged": "허용한 형식부터 만들고, T-1 을 풀지는 사용자가 정한다.",
     "why": "T-1 은 이미 확정된 결정이라 사용자 승인 없이 풀 수 없고, 두 안이 지키는 쪽이다."
    },
    {
     "topic": "Relate 안전 모드를 믿을 수 있는지",
     "sol": "Relate 의 읽기 전용 제약을 추가로 확인한다.",
     "astra": "--safe 를 추가 보호로 쓴다.",
     "opus": "--safe 는 범위 없는 읽기를 막을 뿐이라 쓰기 차단 수단으로 믿지 않는다. 실측이라고 적었다.",
     "merged": "안전 모드는 덧대는 보호로만 쓰고, 쓰기는 서버가 먼저 거절한다.",
     "why": "세 안 모두 안전 모드 하나에 기대지 않는다."
    }
   ],
   "decide": [
    "원시 Cypher 중계를 금지한 확정 결정 T-1 을 읽기 전용에 한해 풀지"
   ],
   "verify": [
    "쓰기, 삭제, 색인 만들기, 파일 읽기 질의 20종을 실제 스토어에 보내 모두 막히는지 본다.",
    "막은 앞뒤로 노드와 관계의 수가 같은지 센다.",
    "같은 두 노드 사이의 서로 다른 관계와 반대 방향 관계가 표에 따로 나오는지 본다."
   ],
   "screenLink": [
    {
     "screen": "data.html",
     "part": "「관계」 표의 방향, 유형, 신뢰도, 출처",
     "needs": "간선 속성을 지켜 담은 저장 모양과 관계 목록 조회"
    },
    {
     "screen": "data.html",
     "part": "「직접 질의하기」와 「질의 실행」",
     "needs": "T-1 결정과 읽기 전용 실행기"
    },
    {
     "screen": "data.html",
     "part": "「자주 쓰는 질의」 세 가지",
     "needs": "목업 질의가 쓰는 Symbol 라벨과 CALLS 유형이 실제로 있는 스토어"
    },
    {
     "screen": "data.html",
     "part": "「바꾸는 질의라 실행하지 않았습니다」",
     "needs": "실행 전에 쓰기를 가려내고 까닭을 돌려주는 검사"
    }
   ],
   "depends": [
    "K12",
    "K16"
   ],
   "size": "중간",
   "risk": "거르기가 새면 쓰기 가능으로 떠 있는 프로세스에서 담긴 지식이 바로 바뀔 수 있다."
  },
  {
   "id": "K11",
   "name": "에이전트 연결(MCP, 명령줄, 길 안내 지침)",
   "phase": "P6",
   "screens": [
    "agents.html"
   ],
   "req": [
    {
     "id": "목표 4",
     "text": "AI 에이전트(Claude Code, Cursor 등)가 MCP/CLI로 지식을 쿼리"
    },
    {
     "id": "R-SEA-3",
     "text": "에이전트 인터페이스는 MCP로 통일 (relate serve --mcp)."
    },
    {
     "id": "R-SEA-4",
     "text": "에이전트 지침에 \"신뢰도 낮은 노드는 근거를 먼저 제시\" 명시."
    }
   ],
   "now": {
    "state": "없음",
    "facts": [
     "relate serve 를 부르는 코드가 없고 「쓰지 않는다」는 주석만 있다 (storesvc.go:253-256).",
     "질의용 명령줄 도구가 없다. 서버 실행 파일은 API 서버 하나다.",
     "에이전트 지침 문서와 에이전트 화면이 없다."
    ]
   },
   "steps": [
    {
     "do": "Go 서버에 읽기만 되는 MCP 중계를 두고 질문 종류에 따라 Relate, 찾기, Gortex 로 보낸다.",
     "where": "server/internal 의 새 에이전트 중계",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "에이전트마다 볼 수 있는 버킷을 서버가 검사한다.",
     "where": "에이전트 중계의 권한 검사",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "개인 버킷은 처음에 꺼 둔다.",
     "where": "에이전트 중계의 기본값",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "같은 규칙을 쓰는 명령줄 도구를 만든다.",
     "where": "server/cmd",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "모호한 것은 빼고, 추론한 것은 근거를 답보다 먼저 준다.",
     "where": "에이전트 응답 형식과 지침 글",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "길 안내 지침을 파일로 내보낸다.",
     "where": "서버의 지침 내보내기, docs",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "연결 안내, 버킷 스위치, 연결 확인, 최근 물음을 보이는 화면을 만든다.",
     "where": "web/app/agents (새로 만듦)",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "문서에 섞인 지시문에 대비해 결과를 자료로 표시하고 쓰기 도구를 두지 않는다.",
     "where": "에이전트 중계, 보안 가이드",
     "who": [
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "언제 만들지",
     "sol": "마지막 6단계",
     "astra": "마지막 5단계",
     "opus": "코드 연결과 함께 3단계. 목표 4가 지금 0건이고 K06 이 있으면 덧붙이는 일이 작다고 보았다.",
     "merged": "P6",
     "why": "두 안과 단계 틀이 마지막에 둔다. 더 일찍 쓰고 싶으면 P4 뒤로 당길 수 있다."
    },
    {
     "topic": "Relate 의 MCP 를 어떻게 쓸지",
     "sol": "Go 중계기를 두고 relate serve --mcp 를 같은 프로세스에서 이을 수 있는지 먼저 확인한다.",
     "astra": "Go 중계 계층이 구조 질문을 Relate MCP 로 보낸다.",
     "opus": "Relate 의 MCP 를 그대로 열지 않고 서버가 버킷별 주소를 낸다.",
     "merged": "Go 중계가 버킷별 주소를 낸다.",
     "why": "세 안 모두 중계를 두고, 목업은 버킷마다 주소가 하나라고 적는다."
    },
    {
     "topic": "물은 내용을 얼마나 남길지",
     "sol": "도구, 건수, 시간만 남긴다.",
     "astra": "민감정보를 뺀 요약과 통계만 남긴다.",
     "opus": "물은 기록을 남기고 보관 기간을 묻는다.",
     "merged": "사용자가 정할 때까지 도구, 건수, 시간만 남긴다.",
     "why": "가장 적게 남기는 쪽이 안전하다. 다만 목업은 질문 글을 보여 주므로 결정이 필요하다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "큼",
     "opus": "중간",
     "merged": "큼",
     "why": "두 안이 크게 보았고 권한 검사가 새면 안 된다."
    }
   ],
   "decide": [
    "질문 글을 이 기기에 남길지와 보관 기간",
    "요구사항의 「relate serve --mcp 로 통일」을 서버 중계 방식으로 풀어도 되는지"
   ],
   "verify": [
    "실제 Claude Code 와 명령줄에서 구조, 의미, 실시간 질문을 하나씩 던지고 지침대로 길을 고르는지 본다.",
    "버킷 스위치를 끈 직후 이미 이어진 연결에서도 거절되는지 본다.",
    "웹에서 찾은 결과와 근거가 같은지 맞춘다."
   ],
   "screenLink": [
    {
     "screen": "agents.html",
     "part": "「길 안내 규칙」과 「지침 파일로 내보내기」",
     "needs": "질문 종류별 세 갈래 길과 지침 글 만들기"
    },
    {
     "screen": "agents.html",
     "part": "에이전트와 버킷이 만나는 스위치 표",
     "needs": "요청마다 검사하는 버킷별 허용"
    },
    {
     "screen": "agents.html",
     "part": "「연결하는 법」과 「연결 확인」",
     "needs": "실제로 열린 버킷별 MCP 주소와 연결 시험"
    },
    {
     "screen": "agents.html",
     "part": "「최근 에이전트가 물은 것」",
     "needs": "질문 기록의 범위와 보관 기간 결정"
    }
   ],
   "depends": [
    "K02",
    "K05",
    "K06",
    "K08",
    "K10",
    "K12",
    "K13"
   ],
   "size": "큼",
   "risk": "안쪽 Relate 나 Gortex 연결로 버킷 제한과 검수 규칙을 비켜 갈 수 있다."
  },
  {
   "id": "K12",
   "name": "버킷=스토어=프로세스와 상태 감시",
   "phase": "P1",
   "screens": [
    "stores.html",
    "home.html"
   ],
   "req": [
    {
     "id": "P2",
     "text": "버킷 = 스토어 = 프로세스 1:1:1"
    },
    {
     "id": "R-BKT-3",
     "text": "새 버킷 생성 시 새 스토어 = 새 프로세스(1:1:1)가 초기화된다."
    },
    {
     "id": "F5",
     "text": "스토어 오케스트레이션 (버킷당 Relate 프로세스 기동·상태 감시·재시작)"
    }
   ],
   "now": {
    "state": "형식만",
    "facts": [
     "켜기와 끄기는 DB 상태만 바꾸고, 적는 프로세스 번호는 API 서버 자신의 것이다 (storesvc.go:172-188).",
     "질의할 때마다 relate 명령을 한 번씩 실행한다 (graphstore.go:182 외 13곳).",
     "새 버킷을 만들어도 DB 행만 생기고 스토어 파일은 첫 쓰기 때 생긴다.",
     "상태를 지켜보는 코드가 없고 화면의 메모리 값은 예시다 (stores/page.tsx:160).",
     "그래프 다시 만들기는 원본이 아니라 DB 에 남은 미리보기를 쓴다 (rebuild.go:136-305)."
    ]
   },
   "steps": [
    {
     "do": "버킷마다 전용 Relate 프로세스를 띄우고 서버가 관리한다.",
     "where": "server/internal 의 프로세스 관리, storesvc",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "한 번씩 부르던 질의와 쓰기를 모두 상주 연결로 바꾼다.",
     "where": "server/internal/graphstore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실제 프로세스 번호, 응답 여부, 메모리, 파일 크기를 재고 다시 켜는 횟수에 상한을 둔다.",
     "where": "server/internal/storesvc, storehandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "백업하고 되살리는 동안 스토어가 어긋나지 않게 한다.",
     "where": "server/internal/backupstore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "그래프를 원본과 손 링크, 검수 기록에서 다시 만들 수 있게 한다.",
     "where": "server/internal/storehandler 의 다시 만들기, 워커",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "서버가 갑자기 꺼졌다 켜져도 남은 프로세스를 정리해 겹치지 않게 한다.",
     "where": "프로세스 관리",
     "who": [
      "opus"
     ]
    },
    {
     "do": "스토어 화면과 홈에 실제 상태, 할 일, 최근 지식을 보인다.",
     "where": "web/app/stores, web/app/backups, web/app/page.tsx",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "서버와 Relate 를 잇는 방식",
     "sol": "relate serve --bolt",
     "astra": "relate serve --http --mcp",
     "opus": "relate serve 의 HTTP",
     "merged": "HTTP",
     "why": "두 안이 HTTP 를 골랐고, astra 안은 HTTP 와 MCP 를 함께 여는 방식을 도움말에서 확인했다고 적었다."
    },
    {
     "topic": "스토어 파일의 형식",
     "sol": "버킷을 만들 때 .rl 과 전용 프로세스를 함께 만든다.",
     "astra": "말하지 않음",
     "opus": ".rl 한 파일에서 디렉터리 형식으로 옮긴다. .rl 은 쓰는 프로세스가 잡으면 다른 프로세스가 읽지 못한다고 적었다.",
     "merged": "P0 에서 두 형식을 재 본 뒤 정한다.",
     "why": "백업과 읽기 전용 질의의 방법이 여기에 달려 있는데 쓰는 중의 사본이 일관된지 아무 안도 확인하지 못했다."
    },
    {
     "topic": "백업하는 방법",
     "sol": "해당 스토어의 쓰기를 멈추고 백업한다.",
     "astra": "생성, 기동, 종료, 백업을 한 상태 관리 경로로 잇는다.",
     "opus": "relate clone 으로 사본을 뜬다.",
     "merged": "쓰기를 멈춘 뒤 사본을 뜬다.",
     "why": "쓰는 중에 뜬 사본이 온전한지 확인되지 않았다."
    },
    {
     "topic": "메모리가 모자랄 때",
     "sol": "전체 상한을 두고 넘으면 어느 버킷부터 멈출지 사용자가 정한다.",
     "astra": "버킷별 한도와 전체 한도를 사용자에게 승인받는다.",
     "opus": "쉬는 버킷을 저절로 끄지 않고 경고만 한다.",
     "merged": "경고부터 만들고 한도와 멈출 순서는 사용자가 정한다.",
     "why": "저절로 끄면 찾기 결과에서 버킷이 빠지므로 사용자 결정이 먼저다."
    },
    {
     "topic": "새 화면 뼈대를 만드는 때",
     "sol": "K15 에서 잇는다.",
     "astra": "K15 에서 개편한다.",
     "opus": "K12 에서 먼저 만든다.",
     "merged": "단위는 K15 에 두고 뼈대만 P1 에서 먼저 만든다.",
     "why": "뒤 단계의 화면이 모두 이 뼈대 위에 놓인다. sol 과 astra 도 K15 의 일부를 노트 흐름과 같은 단계에 적었다."
    }
   ],
   "decide": [
    "질의마다 실행하던 기존 결정을 상주 방식으로 바꾸는 승인",
    "메모리 상한과 넘었을 때의 처리"
   ],
   "verify": [
    "실제 버킷 세 개의 프로세스 번호가 서로 다른지 본다.",
    "하나를 강제로 끝낸 동안 나머지 버킷의 찾기가 되고, 끝난 것이 저절로 살아나는지 본다.",
    "서버를 강제로 껐다 켠 뒤 프로세스가 겹치지 않는지 센다.",
    "백업에서 되살린 뒤 노드, 관계, 색인이 같은지 비교한다."
   ],
   "screenLink": [
    {
     "screen": "stores.html",
     "part": "「버킷마다 돌고 있는 프로세스」 표의 프로세스 번호, 메모리, 마지막 확인",
     "needs": "실제 자식 프로세스를 재는 감시"
    },
    {
     "screen": "stores.html",
     "part": "「끄기」, 「다시 켜기」와 답하지 않는 버킷 안내",
     "needs": "프로세스를 실제로 켜고 끄는 제어와 무응답 판정"
    },
    {
     "screen": "stores.html",
     "part": "「백업」 표와 「되살리기」",
     "needs": "쓰기를 멈춘 온전한 사본과 복원 뒤 비교"
    },
    {
     "screen": "home.html",
     "part": "「담는 버킷」과 「내가 할 일」",
     "needs": "버킷별 실제 상태와 할 일을 모은 요약 기능"
    }
   ],
   "depends": [
    "K16"
   ],
   "size": "큼",
   "risk": "모든 읽기와 쓰기가 지나는 곳을 바꾸므로 잘못되면 전체가 멈추거나 두 프로세스가 한 스토어를 열 수 있다."
  },
  {
   "id": "K13",
   "name": "통합 방식과 옮겨 담기(관계 유형과 속성 보존 포함)",
   "phase": "P3",
   "screens": [
    "buckets.html"
   ],
   "req": [
    {
     "id": "R-INT-4",
     "text": "전환 완료 전까지 파사드는 두 모드 결과를 병합하지 않고"
    },
    {
     "id": "R-ID-1",
     "text": "모든 노드/엣지에 애플리케이션 수준 불변 `gid` 속성을 부여한다"
    },
    {
     "id": "R-MIG-1",
     "text": "논리→물리: 대상 버킷의 노드/엣지를 대상 스토어로 복사"
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "합치기, 스냅숏, 되돌리기의 흐름은 동작한다 (executor.go:590-653).",
     "관계에 gid 가 없고 유형이 모두 RELATED 라벨로 들어간다 (graphstore.go:331-333).",
     "합칠 때 관계의 원래 유형, 신뢰도, 출처가 사라진다. 코드로 확인했고 실행해 보지는 않았다 (graphstore.go:356).",
     "전환 중에도 결과를 그대로 합쳐 보여 준다 (graphhandler.go:192-360).",
     "보관된 버킷에도 손 링크, 검수 승인, 다시 만들기로 쓸 수 있다.",
     "설정 화면에서 「논리」를 저장하면 기록만 남고 실제로 바뀌지 않는다 (workspacehandler.go:138-167)."
    ]
   },
   "steps": [
    {
     "do": "관계에 gid, 실제 유형, 방향, 신뢰도, 출처를 담는 저장 모양을 만든다. P1 에서 K12 와 함께 먼저 한다.",
     "where": "server/internal/graphstore, server/cmd/studio/graphwriter_adapter.go",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "이미 쌓인 RELATED 관계를 새 모양으로 옮기고 되살리지 못한 것을 센다.",
     "where": "스토어 전환 절차, 다시 만들기",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "합칠 때 관계의 모든 속성을 옮기고 앞뒤를 비교한다.",
     "where": "server/internal/migrationhandler/executor.go, migration_adapter.go",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "지금 이 gid 가 어느 스토어에 있는지 한곳에서 답하게 한다.",
     "where": "서버의 공통 위치 조회",
     "who": [
      "sol",
      "opus"
     ]
    },
    {
     "do": "바꾸는 동안 찾기와 에이전트를 멈추고 「전환 중」으로 보인다.",
     "where": "server/internal/graphhandler, workspacehandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "보관된 버킷에 쓰는 길을 모두 막는다.",
     "where": "서버의 공통 쓰기 검사",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "순서, 종류, 예외, 네 걸음 진행, 되돌리기를 한 화면에 모은다.",
     "where": "web/app/buckets, web/app/integration, web/app/migration",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "기존 스토어를 새 모양으로 옮기는 법",
     "sol": "속성, 미리보기, 수동 링크 기록으로 복구하고 근거가 없으면 검수에 남긴다.",
     "astra": "edgeType 을 먼저 해석하고 잃은 정보는 원본에서 복구한다.",
     "opus": "고쳐 쓰지 않고 원본과 잡 기록에서 새로 만든 뒤 바꿔 끼운다.",
     "merged": "새 스토어를 따로 만들어 견준 뒤 바꾸고, 근거를 못 찾은 관계는 검수에 남긴다.",
     "why": "옛 스토어를 그대로 두어 되돌릴 수 있고, 잃은 관계를 숨기지 않는다."
    },
    {
     "topic": "합친 뒤 새로 넣은 지식",
     "sol": "되돌릴 때 원래 출처가 없는 것은 사용자가 버킷을 고른다.",
     "astra": "추가 변경 목록을 보존하고 되살린 뒤 다시 반영한다.",
     "opus": "합친 버킷으로만 넣고 원본은 읽기 전용으로 둔다.",
     "merged": "합친 버킷에만 넣고 목록을 남겨, 되돌린 뒤 다시 넣는다.",
     "why": "세 안은 서로 다른 때를 말해 함께 쓸 수 있다. 어느 버킷으로 돌릴지는 사용자 결정이 남는다."
    }
   ],
   "decide": [
    "합친 뒤 새로 넣은 지식을 되돌릴 때 어느 버킷으로 보낼지"
   ],
   "verify": [
    "관계 유형이 여섯 가지 이상인 실제 버킷 둘을 합쳐 유형별 건수, 신뢰도, 출처를 앞뒤로 비교한다.",
    "같은 두 노드 사이의 CALLS 와 REFERENCES, 반대 방향 관계가 따로 남는지 본다.",
    "옮기는 도중 서버를 끝내고 다시 켜서 원본이 온전한지 본다."
   ],
   "screenLink": [
    {
     "screen": "buckets.html",
     "part": "「통합 방식」의 논리적, 물리적 비교와 「물리적으로 바꾸기」",
     "needs": "두 방식이 모두 실제로 바뀌는 전환 기능"
    },
    {
     "screen": "buckets.html",
     "part": "「항상 따로 둘 버킷」 스위치",
     "needs": "예외 버킷을 빼고 합치는 실행기"
    },
    {
     "screen": "buckets.html",
     "part": "「3. 옮겨 담는 중」의 단계별 진행과 「찾기 잠시 멈춤」",
     "needs": "실제 진행 수와 전환 중 찾기, 에이전트 차단"
    },
    {
     "screen": "buckets.html",
     "part": "「되돌리기」와 「스냅숏에서 되살리기」",
     "needs": "관계의 속성까지 되돌리는 복원과 새로 넣은 지식의 목록"
    },
    {
     "screen": "buckets.html",
     "part": "「보관된 버킷」의 「읽기만 됩니다」",
     "needs": "보관된 버킷에 쓰는 모든 길을 막는 검사"
    }
   ],
   "depends": [
    "K12",
    "K06",
    "K07",
    "K10",
    "K14"
   ],
   "size": "큼",
   "risk": "노드와 관계의 수는 맞는데 관계의 뜻과 출처가 사라져도 알아채지 못할 수 있다."
  },
  {
   "id": "K14",
   "name": "태그(찾기, 그래프, 위키의 공통 축, 되돌리기)",
   "phase": "P2",
   "screens": [
    "tags.html"
   ],
   "req": [
    {
     "id": "R-TAG-4",
     "text": "태그는 통합 검색 필터(R-SEA-5), 그래프 필터(R-VIS-1), 위키 페이지 그룹(R-VIS-3)에서 공통 축으로 사용된다."
    },
    {
     "id": "R-TAG-5",
     "text": "태그 일괄 부여·해제는 대상 수를 먼저 표시하고 확인 후 실행하며, 되돌릴 수 있다."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "손으로 붙이기, 규칙으로 붙이기, 다시 계산은 동작한다 (taghandler.go:272-365).",
     "태그로 노드를 찾거나 노드의 태그를 보는 기능이 없다 (taghandler.go:96-99 는 수만 센다).",
     "찾기는 태그 값을 받고 버린다 (graphhandler.go:1511). 그래프와 위키에는 태그가 없다.",
     "되돌리기는 기록만 남고 실행하는 길이 없다 (taghandler.go:323-326)."
    ]
   },
   "steps": [
    {
     "do": "태그에서 노드로, 노드에서 태그로 찾는 기능을 만든다.",
     "where": "server/internal/taghandler",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "찾기, 그래프, 위키가 같은 태그 거르기를 쓰게 한다.",
     "where": "server/internal/graphhandler, wikihandler, web/app/search, graph, wiki",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "한꺼번에 붙이고 뗄 때 바뀐 대상과 이전 상태를 적는다.",
     "where": "server/internal/taghandler, db/migrations",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "그 작업이 바꾼 것만 되돌리고 뒤에 손으로 고친 것은 지킨다.",
     "where": "server/internal/taghandler 의 되돌리기",
     "who": [
      "sol",
      "astra"
     ]
    },
    {
     "do": "조건으로 대상을 고르고 수를 세어 보인다.",
     "where": "server/internal/taghandler, web/app/tags",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "규칙에 「제목에 들어간 말」 조건을 더한다.",
     "where": "server/internal/tagrule",
     "who": [
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "태그로 거르는 자리",
     "sol": "PostgreSQL 의 태그 기록을 양쪽으로 조회한다.",
     "astra": "PostgreSQL 을 공통 기준으로 두고 gid 로 각 스토어의 노드와 잇는다.",
     "opus": "PostgreSQL 을 진실로 두고 노드 속성 tags 로 비춰 Relate 질의 안에서 거른다.",
     "merged": "PostgreSQL 에서 대상 gid 를 찾아 거르고, 느리면 노드 속성으로 비춘다.",
     "why": "두 안이 PostgreSQL 만 쓴다. 두 곳에 두면 어긋날 수 있어 실제로 느릴 때만 더한다."
    },
    {
     "topic": "규칙으로 붙은 태그를 손으로 뗀 경우",
     "sol": "손으로 뗀 것은 유지하기를 제안하고 사용자에게 묻는다.",
     "astra": "말하지 않음",
     "opus": "말하지 않음",
     "merged": "사용자에게 묻는다.",
     "why": "목업은 규칙으로 붙은 태그는 규칙을 고쳐야 떨어진다고 적어 sol 안의 제안과 다르다."
    },
    {
     "topic": "크기 어림",
     "sol": "중간",
     "astra": "중간",
     "opus": "작음",
     "merged": "중간",
     "why": "두 안이 중간으로 보았고 세 화면에 함께 이어야 한다."
    }
   ],
   "decide": [
    "규칙으로 붙은 태그를 손으로 뗐을 때 다시 계산하면 또 붙일지"
   ],
   "verify": [
    "실제 노드 100개에 태그를 붙이고 찾기, 그래프, 위키에서 같은 대상이 나오는지 비교한다.",
    "한꺼번에 뗀 뒤 일부를 손으로 고치고 되돌려, 고친 것이 남는지 본다.",
    "버킷을 보관했다 되살린 뒤 태그와 붙인 기록이 남는지 본다."
   ],
   "screenLink": [
    {
     "screen": "tags.html",
     "part": "「한꺼번에 붙이기·떼기」의 「대상 세기」",
     "needs": "찾는 말과 조건으로 대상을 정하고 실제로 바뀔 수를 세는 기능"
    },
    {
     "screen": "tags.html",
     "part": "한꺼번에 붙인 뒤의 「되돌리기」",
     "needs": "작업마다 저장한 대상 목록과 이전 상태"
    },
    {
     "screen": "tags.html",
     "part": "「「장애 대응」이 붙은 노드」 표",
     "needs": "태그에서 노드로 가는 조회와 붙은 방법"
    },
    {
     "screen": "tags.html",
     "part": "「자동으로 붙이는 규칙」의 제목 조건",
     "needs": "제목 조건을 읽는 규칙 평가"
    },
    {
     "screen": "search.html",
     "part": "태그 거르기",
     "needs": "결과를 자르기 전에 적용되는 태그 조건"
    }
   ],
   "depends": [
    "K12",
    "K05"
   ],
   "size": "중간",
   "risk": "되돌리기가 그 뒤에 손으로 붙이거나 뗀 태그까지 덮어쓸 수 있다."
  },
  {
   "id": "K15",
   "name": "알림, 설정, 계정, 첫 실행",
   "phase": "P6",
   "screens": [
    "alerts.html",
    "settings.html",
    "start.html"
   ],
   "req": [
    {
     "id": "R-NTF-4",
     "text": "알림 클릭 시 해당 화면으로 이동하며, 이력 보관 기간은 설정에서 조정한다 (기본 30일)."
    },
    {
     "id": "R-AUTH-5",
     "text": "계정은 온보딩 마법사 1단계에서 생성한다 (2026-12-26 추가)."
    },
    {
     "id": "R-NAV-1",
     "text": "웹 화면은 좌측 220px 전역 내비를 항상 표시한다."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "비밀번호 바꾸기, 로그아웃, 자동 로그아웃 시간은 동작한다.",
     "표시 이름을 받는 화면이 없어 늘 빈 값이 저장된다 (setup/page.tsx:53).",
     "알림 보관 기간은 서버를 다시 켜야 쓰이고 지난 알림은 손으로 지워야 한다 (assembly.go:262-267).",
     "스토어 이상 알림과 위키 갱신 알림이 없다.",
     "저장된 모델 기본값은 「사용 안 함」이다 (000001_initial_schema.up.sql:450-451).",
     "첫 실행 안내가 저절로 뜨는지는 로그인 화면을 열지 않아 확인하지 못했다."
    ]
   },
   "steps": [
    {
     "do": "상단 묶음, 버킷 줄, 본문 탭으로 된 새 뼈대를 만든다.",
     "where": "web/src/components/GlobalShell.tsx",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "계정, 도구 확인, 첫 버킷, 첫 지식, 첫 찾기를 한 흐름으로 잇는다.",
     "where": "web/app/setup, web/app/onboarding",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "서버가 도구 네 가지의 설치 여부를 확인해 돌려준다.",
     "where": "server/internal/settinghandler 와 도구 진단",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "저장만 되던 설정을 찾기, 추출, 알림이 바로 읽게 한다.",
     "where": "server/internal/settinghandler, ntfstore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "스토어 이상 알림을 더하고 알림 다시 만들기의 범위를 넓힌다.",
     "where": "server/internal/ntfevent, ntfstore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "지난 알림을 보관 기간에 맞춰 저절로 지운다.",
     "where": "server/internal/ntfstore",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "표시 이름을 받고 보여 준다.",
     "where": "server/internal/authhandler, web/app/setup",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "데스크톱 알림",
     "sol": "제공할지 사용자에게 묻는다.",
     "astra": "요구를 유지하면 선택 설정으로 제공한다.",
     "opus": "뺄지 묻는다. 새 목업이 「이 화면에서만」이라고 적는다고 했다.",
     "merged": "사용자가 정할 때까지 요구에 남겨 둔다.",
     "why": "요구를 빼는 결정은 사용자 확인이 필요하다."
    },
    {
     "topic": "모델의 기본값",
     "sol": "말하지 않음",
     "astra": "말하지 않음",
     "opus": "「사용 안 함」에서 Ollama 로 바꾸기를 권한다.",
     "merged": "Ollama 로 바꾸기를 사용자에게 묻는다.",
     "why": "요구 R-ING-2 가 로컬 Ollama 를 기본으로 제공하라고 적는다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "중간",
     "opus": "중간",
     "merged": "큼",
     "why": "새 뼈대를 이 단위에 두어 opus 안보다 일이 많다."
    }
   ],
   "decide": [
    "왼쪽 220px 내비와 16개 항목 규정을 목업 2판의 뼈대로 바꿀지",
    "F12 의 데스크톱 알림을 제공할지 뺄지",
    "모델의 기본값을 Ollama 로 바꿀지"
   ],
   "verify": [
    "새 DB 와 새 폴더로 처음부터 시작해 첫 찾기까지 간다.",
    "설정에서 가중치를 바꾸면 찾기 결과의 순서가 바뀌는지 본다.",
    "스토어를 강제로 끝내 알림과 배지가 뜨고 눌렀을 때 해당 화면으로 가는지 본다."
   ],
   "screenLink": [
    {
     "screen": "start.html",
     "part": "「이 기기에 있는 도구를 확인했습니다」 표와 「다시 확인」",
     "needs": "도구 설치 여부를 돌려주는 서버 기능"
    },
    {
     "screen": "start.html",
     "part": "다섯 걸음과 「처음으로 찾아봅니다」",
     "needs": "K12 의 버킷 만들기, K04 의 첫 노트, K06 의 찾기"
    },
    {
     "screen": "settings.html",
     "part": "「순서를 정할 때 얼마나 볼지」와 「모호한 것 빼기」",
     "needs": "찾기가 설정값을 실제로 읽는 일"
    },
    {
     "screen": "settings.html",
     "part": "「알림 보관 기간」",
     "needs": "다시 켜지 않아도 적용되는 값과 자동 지우기"
    },
    {
     "screen": "alerts.html",
     "part": "「해야 할 일」의 버킷이 꺼졌다 켜진 알림",
     "needs": "K12 의 감시가 내는 이상 사건"
    }
   ],
   "depends": [
    "K12",
    "K04",
    "K05",
    "K06",
    "K09",
    "K13",
    "K01",
    "K02"
   ],
   "size": "큼",
   "risk": "설정 화면의 값이 실제 찾기, 추출, 알림에 반영되지 않는 일이 되풀이될 수 있다."
  },
  {
   "id": "K16",
   "name": "검증 체계(요구 추적 관문, 실제 구성 요소로 하는 시험)",
   "phase": "P0",
   "screens": [],
   "req": [
    {
     "id": "§7",
     "text": "실제 질의 20~30개를 수집해 도구별 답 품질로 판단한다."
    },
    {
     "id": "§7",
     "text": "과설계 금지 원칙: Phase 0(평가) 전에 파이프라인 코드를 쓰지 않는다."
    }
   ],
   "now": {
    "state": "일부",
    "facts": [
     "릴리스 관문의 검사 27개 가운데 요구사항 문서를 읽는 검사가 0개다.",
     "요구 90행 가운데 전체를 실제 구성 요소로 확인하는 것은 7행, 일부만 확인하는 것은 53행이다.",
     "가짜 상대로만 확인하는 것 10행, 형식만 보는 것 4행, 시험이 없는 것 12행이다.",
     "구현 조각은 제외를 뺀 367개 가운데 244개(66%)가 동작한다."
    ]
   },
   "steps": [
    {
     "do": "실제 질문 20~30개와 기대하는 답, 근거를 모아 도구별 답을 비교한다.",
     "where": "평가 자료와 평가표",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "요구 문장마다 단위, 화면, 시험을 이은 추적표를 만든다.",
     "where": "docs 의 요구 추적표",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "요구가 빠졌거나 가짜 시험뿐이면 관문이 실패하게 한다.",
     "where": "tools/RELEASE-GATE.js 와 요구 검사 도구",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실제 Relate, Gortex, Ollama 를 붙인 통합 시험을 만든다.",
     "where": "server/cmd/studio 의 통합 시험",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실제 Graphify 산출물과 실제 문서로 워커를 시험한다.",
     "where": "ingest/tests",
     "who": [
      "sol",
      "astra",
      "opus"
     ]
    },
    {
     "do": "실제 화면에 예시 자료가 섞였는지 검사한다.",
     "where": "web 의 시험",
     "who": [
      "astra",
      "opus"
     ]
    },
    {
     "do": "목업 검사 도구의 기준을 2판으로 옮긴다.",
     "where": "tools 의 목업 검사와 링크 검사",
     "who": [
      "opus"
     ]
    }
   ],
   "split": [
    {
     "topic": "도구가 없어 시험을 못 돌릴 때",
     "sol": "빠지거나 건너뛰면 관문을 실패시킨다.",
     "astra": "미설치나 건너뜀은 완료로 인정하지 않는다.",
     "opus": "건너뜀이 아니라 「미검증」으로 센다.",
     "merged": "미검증으로 적고 꼭 필요한 시험이면 관문을 실패시킨다.",
     "why": "세 안 모두 통과로 치지 않는다. 적는 이름과 막는 규칙을 함께 쓸 수 있다."
    },
    {
     "topic": "재실측 결과를 기준선으로 쓰는 법",
     "sol": "요구 원본의 목표, 원칙, 기능을 단위와 시험에 잇는다. 기준선은 말하지 않음.",
     "astra": "142항목, 378조각, 90시험행을 각각 따로 둔다.",
     "opus": "378조각을 표로 옮겨 지금의 동작 244가 그대로 나오는지 본다.",
     "merged": "378조각을 추적표의 바탕으로 삼고 나머지 둘은 따로 남긴다.",
     "why": "조각 단위가 구현과 바로 이어지고, 세는 단위가 다른 세 기준을 섞지 않는다."
    },
    {
     "topic": "크기 어림",
     "sol": "큼",
     "astra": "큼",
     "opus": "중간",
     "merged": "큼",
     "why": "두 안이 크게 보았고 모든 단계에 걸친다."
    }
   ],
   "decide": [
    "실제 질문 20~30개와 정답을 누가 정할지, 찾기 질의 합격선",
    "브라우저로 하는 시험의 범위",
    "옛 목업 30종과 그 검사를 언제 내릴지"
   ],
   "verify": [
    "일부러 버킷 거르기를 끊은 코드로 관문을 돌려 실패하는지 본다.",
    "관계 유형을 잃게 하거나 가짜 프로세스 번호를 쓰게 한 코드에서도 실패하는지 본다.",
    "정상 코드는 따로 나눈 실제 구성에서 통과하는지 본다."
   ],
   "screenLink": [
    {
     "screen": "search.html",
     "part": "버킷 거르기",
     "needs": "거르기를 일부러 끊었을 때 실패하는 시험"
    },
    {
     "screen": "buckets.html",
     "part": "「합치기를 마쳤습니다」의 노드 수 확인",
     "needs": "수뿐 아니라 관계의 유형과 출처까지 비교하는 시험"
    },
    {
     "screen": "stores.html",
     "part": "프로세스 번호 칸",
     "needs": "가짜 번호를 쓰면 실패하는 시험"
    },
    {
     "screen": "wiki.html",
     "part": "글 안의 링크",
     "needs": "링크가 실제 쪽으로 이어지는지 보는 시험"
    }
   ],
   "depends": [],
   "size": "큼",
   "risk": "추적표의 칸만 채워지고 사용자가 실제로 얻는 결과는 확인되지 않을 수 있다."
  }
 ],
 "decisions": [
  {
   "id": "D1",
   "q": "질의마다 relate 를 실행하던 기존 결정을 버킷마다 늘 켜 두는 방식으로 바꿀까요?",
   "options": [
    "상주 프로세스로 바꾼다",
    "지금처럼 질의마다 실행한다"
   ],
   "suggest": "상주 프로세스로 바꾼다 (sol, astra, opus). 사용자 승인이 필요하다고 적은 것은 astra 다.",
   "units": [
    "K12"
   ]
  },
  {
   "id": "D2",
   "q": "요구사항의 왼쪽 220px 내비와 16개 항목 규정을 목업 2판의 뼈대로 바꿀까요?",
   "options": [
    "목업 2판의 뼈대로 규정을 고친다",
    "기존 규정을 지키고 목업을 고친다"
   ],
   "suggest": "세 안 모두 사용자에게 묻는다. opus 는 P1 을 시작하기 전에 필요하다고 적었다.",
   "units": [
    "K15",
    "K12"
   ]
  },
  {
   "id": "D3",
   "q": "원시 Cypher 중계를 금지한 확정 결정 T-1 을 읽기 전용에 한해 풀까요?",
   "options": [
    "허용한 조회 형식만 받는다",
    "읽기 전용이면 사용자가 쓴 질의도 받는다"
   ],
   "suggest": "sol 과 astra 는 허용한 형식부터, opus 는 읽기 전용에 한해 풀기를 권했다.",
   "units": [
    "K10",
    "K11"
   ]
  },
  {
   "id": "D4",
   "q": "Graphify 를 이 기기에 설치해도 될까요? 설치는 누가 할까요?",
   "options": [
    "사용자가 직접 설치한다",
    "제품이 안내하고 실행까지 맡는다",
    "설치하지 않는다"
   ],
   "suggest": "세 안 모두 승인을 요청했다. opus 는 버전을 고정해 설치하는 방법을 적었다.",
   "units": [
    "K01",
    "K15"
   ]
  },
  {
   "id": "D5",
   "q": "Gortex 데몬을 제품이 저절로 켜도 될까요? 따로 쓰는 Gortex 와 나눌까요?",
   "options": [
    "제품 전용으로 나눈다",
    "기존 데몬을 함께 쓴다",
    "사용자가 직접 켠다"
   ],
   "suggest": "제품 전용 (opus 가 권함, sol 도 앱이 소유한 데몬을 전제로 함). astra 는 자동으로 켜는 승인을 물었다.",
   "units": [
    "K02",
    "K08"
   ]
  },
  {
   "id": "D6",
   "q": "코드를 저장한 뒤 화면과 찾기에 반영되기까지 얼마나 걸려도 괜찮을까요?",
   "options": [
    "10초 안",
    "사용자가 다른 시간을 정한다"
   ],
   "suggest": "sol 이 물었다. opus 는 10초를 확인 기준으로 적었다.",
   "units": [
    "K02"
   ]
  },
  {
   "id": "D7",
   "q": "그래프가 쓸 메모리의 상한과, 넘었을 때의 처리는 어떻게 할까요?",
   "options": [
    "경고만 한다",
    "상한을 넘으면 정한 순서로 버킷을 끈다"
   ],
   "suggest": "opus 는 경고만, sol 과 astra 는 상한을 사용자가 정하기를 바랐다.",
   "units": [
    "K12"
   ]
  },
  {
   "id": "D8",
   "q": "문서 글을 바깥 모델로 보내는 것을 허용할까요?",
   "options": [
    "이 기기의 모델만 쓴다",
    "문서마다 동의하면 보낸다"
   ],
   "suggest": "기본은 이 기기에서만 처리 (sol, astra)",
   "units": [
    "K03"
   ]
  },
  {
   "id": "D9",
   "q": "영상과 음성, 이미지를 읽는 모델을 더 설치해 이번에 넣을까요?",
   "options": [
    "PDF, 오피스, 링크를 먼저 하고 음성은 뒤에 한다",
    "한 단계에서 모두 한다"
   ],
   "suggest": "opus 가 차례로 하기를 권했다. sol 과 astra 는 모두 다루되 설치 범위를 물었다.",
   "units": [
    "K03"
   ]
  },
  {
   "id": "D10",
   "q": "실제 질문 20~30개와 정답, 찾기 품질의 합격선을 누가 정할까요?",
   "options": [
    "사용자가 고르고 정한다",
    "후보를 만들어 사용자가 확인한다"
   ],
   "suggest": "opus 는 사용자가 골라야 한다고 적었다. sol 과 astra 는 담당자와 합격선을 물었다.",
   "units": [
    "K16",
    "K06"
   ]
  },
  {
   "id": "D11",
   "q": "합친 버킷을 되돌릴 때 그 뒤에 넣은 지식은 어디로 보낼까요?",
   "options": [
    "사용자가 항목마다 고른다",
    "목록을 남겨 되돌린 뒤 다시 넣는다",
    "원본에서 다시 만든다"
   ],
   "suggest": "sol 은 출처가 없는 것만 사용자 선택, astra 는 목록을 남겨 다시 반영, opus 는 합친 버킷으로만 넣기를 권했다.",
   "units": [
    "K13"
   ]
  },
  {
   "id": "D12",
   "q": "에이전트가 물은 글을 이 기기에 남길까요? 얼마나 남길까요?",
   "options": [
    "도구, 건수, 시간만 남긴다",
    "민감정보를 뺀 요약을 남긴다",
    "질문 글을 기간을 정해 남긴다"
   ],
   "suggest": "sol 은 첫째, astra 는 둘째를 권했다. opus 는 보관 기간을 물었다.",
   "units": [
    "K11"
   ]
  },
  {
   "id": "D13",
   "q": "요구사항의 「relate serve --mcp 로 통일」을 서버가 중계하는 방식으로 풀어도 될까요?",
   "options": [
    "서버 중계로 푼다",
    "Relate 의 MCP 를 그대로 연다"
   ],
   "suggest": "서버 중계. 세 안 모두 중계를 두었고 해석을 물은 것은 opus 다.",
   "units": [
    "K11"
   ]
  },
  {
   "id": "D14",
   "q": "데스크톱 알림을 제공할까요, 요구에서 뺄까요?",
   "options": [
    "선택 설정으로 제공한다",
    "이번 범위에서 뺀다"
   ],
   "suggest": "astra 는 요구를 유지하면 선택 설정으로 제공하자고 했다. sol 과 opus 는 물었다.",
   "units": [
    "K15"
   ]
  },
  {
   "id": "D15",
   "q": "바깥 노트 폴더도 이을까요? 노트 파일 이름을 제목으로 바꿀까요?",
   "options": [
    "내장 편집기만 쓴다",
    "바깥 폴더를 읽기만 한다",
    "양쪽에서 고친다"
   ],
   "suggest": "sol 은 내장 편집기부터, opus 는 읽기만을 권했다. 파일 이름은 opus 만 물었다.",
   "units": [
    "K04"
   ]
  },
  {
   "id": "D16",
   "q": "위키를 모델이 쓰는 글로 만들고, Graphify 가 없으면 위키가 안 된다는 안내를 고칠까요?",
   "options": [
    "모델이 쓰고, 없으면 목록으로 만든다",
    "목록형으로만 둔다"
   ],
   "suggest": "모델이 쓰는 글 (opus). Graphify 없이 만들기는 sol 과 astra 가 적었다.",
   "units": [
    "K09",
    "K15"
   ]
  },
  {
   "id": "D17",
   "q": "규칙으로 붙은 태그를 손으로 떼면 다시 계산할 때 또 붙일까요?",
   "options": [
    "뗀 상태를 지킨다",
    "규칙대로 다시 붙인다"
   ],
   "suggest": "뗀 상태를 지킨다 (sol). 목업은 규칙을 고쳐야 떨어진다고 적는다.",
   "units": [
    "K14"
   ]
  },
  {
   "id": "D18",
   "q": "저장소 사이 계약을 이으려고 사용자 저장소에 설정 파일을 써야 한다면 허용할까요?",
   "options": [
    "쓰지 않는다. 바깥 설정으로 안 되면 계약을 미룬다",
    "사용자가 허락한 저장소에만 쓴다"
   ],
   "suggest": "opus 만 물었다. 바깥 설정으로 되는지 먼저 확인한다.",
   "units": [
    "K08",
    "K02"
   ]
  },
  {
   "id": "D19",
   "q": "추출 모델의 기본값을 Ollama 로, 임베딩 모델을 bge-m3 로 정할까요?",
   "options": [
    "둘 다 정한다",
    "추출은 사용 안 함을 유지한다"
   ],
   "suggest": "둘 다 정한다 (opus). bge-m3 사용은 세 안이 같다.",
   "units": [
    "K15",
    "K06",
    "K03"
   ]
  },
  {
   "id": "D20",
   "q": "옛 목업 30종과 그 검사를 언제 내릴까요? 브라우저 시험은 어디까지 할까요?",
   "options": [
    "화면이 바뀔 때마다 하나씩 내린다",
    "새 화면이 모두 끝난 뒤 한꺼번에 내린다"
   ],
   "suggest": "하나씩 내린다 (opus). 브라우저 시험의 범위는 sol 이 물었다.",
   "units": [
    "K16"
   ]
  },
  {
   "id": "D21",
   "q": "코드는 미리 보기 뒤 확정을 누르지 않아도 바로 담을까요?",
   "options": [
    "바로 담는다",
    "확정을 누른 뒤 담는다"
   ],
   "suggest": "바로 담는다 (opus 가 권함, sol 도 자동 반영으로 적음)",
   "units": [
    "K01"
   ]
  }
 ],
 "unsure": [
  {
   "topic": "Graphify 의 실제 산출물 형식, 관계 이름, 묶음 값",
   "who": [
    "sol",
    "astra",
    "opus"
   ],
   "check": "설치한 뒤 작은 저장소로 산출물을 만들어 변환기가 읽는 칸과 맞춰 본다.",
   "units": [
    "K01"
   ]
  },
  {
   "topic": "Gortex 가 바뀐 파일을 알려 주는지, 지운 것과 계약 이름을 어디까지 주는지",
   "who": [
    "sol",
    "astra",
    "opus"
   ],
   "check": "데몬을 켜고 표본 저장소에서 파일을 고치고 지우며 답을 본다.",
   "units": [
    "K02",
    "K08"
   ]
  },
  {
   "topic": "Gortex 설정 폴더와 작업 묶음을 사용자 저장소 밖에 둘 수 있는지",
   "who": [
    "opus"
   ],
   "check": "제품 전용 폴더로 데몬을 켜서 사용자의 설정과 저장소에 바뀐 파일이 없는지 본다.",
   "units": [
    "K02",
    "K08"
   ]
  },
  {
   "topic": "Relate 한 프로세스에서 질의 연결과 MCP 를 함께 열 수 있는지",
   "who": [
    "sol"
   ],
   "check": "임시 스토어로 함께 켜서 두 길로 묻는다. astra 는 HTTP 와 MCP 를 함께 여는 방식을 도움말에서 확인했다고 적었다.",
   "units": [
    "K11",
    "K12"
   ]
  },
  {
   "topic": "쓰는 중에 뜬 백업 사본과 색인이 온전한지",
   "who": [
    "sol",
    "astra",
    "opus"
   ],
   "check": "계속 쓰면서 사본을 뜨고, 사본을 열어 노드, 관계, 색인 질의 결과를 비교한다.",
   "units": [
    "K12"
   ]
  },
  {
   "topic": "요청마다 읽기 전용으로 실행할 수 있는지",
   "who": [
    "opus"
   ],
   "check": "쓰기 가능으로 켠 프로세스에 읽기 전용으로 쓰기 질의를 보내 막히는지 본다.",
   "units": [
    "K10",
    "K11"
   ]
  },
  {
   "topic": "노드 1만 개 이상에서 상주 방식의 속도와 메모리",
   "who": [
    "opus"
   ],
   "check": "실제 버킷에 벡터를 얹어 담는 시간, 묻는 시간, 메모리를 잰다.",
   "units": [
    "K12",
    "K06"
   ]
  },
  {
   "topic": "이미 사라진 관계 속성을 얼마나 되살릴 수 있는지",
   "who": [
    "sol",
    "astra"
   ],
   "check": "원본과 미리보기, 링크 기록을 견주어 되살릴 수 있는 건수를 센다.",
   "units": [
    "K13"
   ]
  },
  {
   "topic": "이 기기의 모델이 한국어 관계 추출과 이미지 읽기, 글쓰기에 쓸 만한지",
   "who": [
    "astra",
    "opus"
   ],
   "check": "실제 문서 10건을 뽑아 사람이 정한 답과 비교한다.",
   "units": [
    "K03",
    "K09"
   ]
  },
  {
   "topic": "Graphify 와 Gortex 가 같은 함수에 같은 이름을 내는지",
   "who": [
    "opus"
   ],
   "check": "같은 저장소를 두 도구로 읽어 심볼 이름을 맞춰 보고 어긋난 수를 센다.",
   "units": [
    "K01",
    "K02"
   ]
  },
  {
   "topic": "로그인 화면과 첫 실행 안내가 저절로 이어지는지",
   "who": [
    "sol",
    "astra",
    "opus"
   ],
   "check": "새 DB 와 새 폴더로 켜서 처음 들어가는 화면부터 따라가 본다.",
   "units": [
    "K15"
   ]
  }
 ]
};
