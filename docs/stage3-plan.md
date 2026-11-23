# 3단계(최소 동작) 구현 계획

기준 문서는 `CLAUDE.md`, 기준 코드는 `prototype/hunchtrail_prototype_v6.html`(이하 "시안")이다.
이 문서는 CLAUDE.md에서 정한 것을 바꾸지 않는다. 정하지 않고 남겨둔 것만 정한다.
그중 세 가지(엔진의 trail.json 쓰기 방식, 엔진 어댑터 인터페이스, 서버-화면 API)를 먼저 정하고, 그다음 작업 순서를 적는다.

---

## 0. 전제: 시안에서 무엇을 옮기고 무엇을 바꾸나

시안에서 시뮬레이션인 부분은 두 곳뿐이다. 나머지 로직은 그대로 옮긴다.

| 시안 | 3단계 |
|---|---|
| `localStorage` 저장 (`persist()`, `restore()`) | 서버의 `.hunchtrail/` 파일 |
| `gen()`, `run()` (에이전트 시뮬레이션) | 엔진 어댑터 호출 + 서버가 제안을 반영 |
| `agentWrite()` (확정 노드 보호) | **서버에서** 실행 (CLAUDE.md 지정) |
| `gapOf()`, `propagate()`, `applyRev()`, `approve()` 등 판단 함수 | 서버로 옮긴다 (이유는 ③) |
| `PROMPTS` | 쓰지 않는다. 서버가 `prompts/*.md`를 읽는다 (CLAUDE.md) |
| `buildPayload()`, `trailSummary()` | 서버로 옮긴다. 조립 순서는 그대로 둔다 |
| `rows()`, `buildXlsx()` | 서버로 옮긴다. 로직은 그대로 둔다 |
| 화면 그리기(`drawCanvas()`, `renderThread()` 등) | 화면에 그대로 둔다 |
| 패널 폭·열림 상태(`hunchtrail-ui`) | `localStorage`에 그대로 둔다. 보는 사람마다 다른 설정이라 trail이 아니다 |

시안의 판단 함수는 DOM을 건드리지 않는 순수 로직이다. 그래서 서버 모듈 하나(`core`)로 떼어내면 된다. 다시 쓸 필요가 없다.

---

## ① 엔진의 trail.json 쓰기 방식

### 결정

**엔진은 trail.json을 쓰지 않는다. 턴의 최종 응답으로 제안(ops)을 내고, 서버가 검증해서 trail.json에 쓴다.**
trail.json을 쓰는 건 서버 하나뿐이다. 엔진은 trail.json을 읽기만 한다.

**쓰기 제한은 샌드박스에 기대지 않는다.** Codex 0.169.0을 Windows(`elevated`)에서 `command/exec`로 시험해 보니 `readOnly`는 쓰기를 막지만, `workspaceWrite`는 `writableRoots`를 `out/` 하나로 줘도 `../trail.json` 쓰기가 성공했다. 그래서 두 겹으로 지킨다.

1. **턴 종류별 모드.** `/조사`·`/정리`·자유 대화는 `readOnly`(쓰기가 막힌다). PPT 턴만 `workspaceWrite`(`.pptx`를 `out/`에 만들어야 한다).
2. **모든 턴이 끝날 때 상태 파일 검증.** 서버가 마지막으로 쓴 `trail.json`·`chat.json`·`session.json` 내용과 디스크가 다르면, 엔진이 바꾼 것으로 보고 서버 메모리 상태로 다시 쓴다. 대화에 "엔진이 상태 파일을 바꿔서 되돌렸어요"를 남긴다. 어떤 엔진이든, 어떤 모드든 똑같이 한다.

읽기는 `.hunchtrail/`로 묶을 수 없다(`readOnly`에서 프로젝트 밖 파일도 읽힌다). 읽기 제한은 프롬프트로만 둔다.

### 흐름

```
서버: payload 조립 (prompts/ · buildPayload 순서) ─→ 엔진: trail.json 읽기, 웹 검색
                                             │
서버: ops 파싱·검증 ←── 최종 응답 (JSON) ←────┘
  ├─ create  → 새 노드, status는 무조건 draft
  ├─ revise  → draft면 바로 고침 / accepted·recheck면 rev로 (agentWrite)
  ├─ brief   → /정리일 때만 반영
  └─ trail.json 원자적 쓰기 → 화면에 알림
```

### 제안(ops) 형식

시안의 `gen()`이 만들던 `{create}`, `{rev}` 단계와 같은 모양이다. 시뮬레이션을 엔진 출력으로 바꾸기만 한다.

| 키 | 내용 | 서버 검증 |
|---|---|---|
| `reply` | 대화에 보일 한두 문장 | 없음 |
| `create[]` | `ref`, `kind`, `parent`(기존 id) 또는 `parentRef`(같은 응답의 ref), `title`, `fields`(지지/반박은 `fields.stance`) | `kind`가 부모의 `CHILD[parent.kind]`와 맞는가, 부모가 살아 있는가(`alive()`). id·`status: draft`·`prov`는 서버가 붙인다 |
| `revise[]` | `id`, `title`, `fields`, `verdict`(keep·exclude·null), `note` | 대상이 있는가, `excluded`가 아닌가. `verdict`는 `recheck` 노드에만 받는다 |
| `brief` | `title`, `summary`, `problem`, `hypothesis`, `uncertainty` | `/정리` 턴에서만 받는다 |
| `suggest` | `"research"` 또는 null | 자유 대화 턴에서만 받는다. 값이 있으면 "/조사로 찾을까요?" 버튼을 띄운다 |

- `fields`는 키를 고정한다(`main`, `why`, `link`, `falsify`, `source`, `num`, `limit`, 모두 nullable 문자열). 시안의 `SLOTS`에 나오는 키 전부다. Codex 출력 스키마는 strict 모드라서 키가 정해지지 않은 객체를 받지 못하기 때문이다.
- 엔진에 알리는 방법: `prompts/always.md`(trail 약속)에 들어 있다. trail.json은 읽기만 한다, 제안은 최종 응답의 JSON으로 낸다, 근거를 찾는 요청이면 `suggest`를 채운다. 따로 블록을 덧붙이지 않는다. 근거 규칙은 여전히 `/조사`일 때만 들어간다.

### 이유

1. **원칙 3("사람이 확정한 것은 코드가 지킨다")을 가장 곧게 지킨다.** 엔진이 파일을 직접 쓰면 서버는 사후에 차이를 보고 되돌려야 한다. 되돌리기 전 잠깐 동안은 파일이 틀린 상태로 있다. 제안을 받아서 쓰면 틀린 상태가 아예 생기지 않는다.
2. **사람의 조작과 엔진의 제안이 부딪치지 않는다.** 엔진이 조사하는 몇 분 동안 사람은 승인도 하고 수정도 한다. 엔진이 턴 시작 때 읽은 trail.json을 통째로 다시 쓰면, 그사이 사람이 한 판단이 지워진다. 서버가 ops를 **그 시점의 최신 상태에** 적용하면 이 문제가 없다. 예를 들어 엔진이 draft로 알고 고친 노드를 그사이 사람이 승인했다면, `agentWrite()`가 알아서 rev로 돌린다.
3. **세 엔진이 같은 길을 쓴다.** Codex와 Claude Agent SDK는 출력 스키마를 지원한다. 헤르메스(ACP)는 지원이 불확실하다. "최종 응답의 JSON을 서버가 파싱·검증한다"로 정해두면, 스키마는 지원하는 엔진에서만 쓰는 보조 수단이 된다. 판정 로직은 어댑터마다 다시 만들 필요 없이 서버 한 곳에만 있다.
4. **엔진의 쓰기 권한을 거의 없앨 수 있다.** 엔진이 trail.json을 쓸 필요가 없으므로 PPT 턴을 뺀 모든 턴을 읽기 전용으로 돌린다. PPT는 `.hunchtrail/out/`에 만든다.

### 버린 대안

- **엔진이 trail.json을 직접 쓰고 서버가 차이를 되돌리는 방식.** 시안의 문구("trail.json에 썼어요")에 가장 가깝다. 하지만 위 1·2번 문제가 있다. 그리고 JSON 하나가 깨지면 프로젝트 전체가 깨진다. (이 대안은 "서버가 사후에 되돌린다"는 점에서 위의 턴 종료 검증과 다르다. 검증은 엔진이 쓰지 않는 것이 정상인 상태에서 어긴 경우만 잡는 마지막 안전망이다.)
- **엔진이 MCP 도구(`propose_node` 등)로 제안하는 방식.** 턴 중간에 노드가 하나씩 나타나서 시안의 느낌에 더 가깝다. 하지만 엔진마다 MCP 등록 방법이 달라서 어댑터 셋이 다 커진다. 최소 동작 단계에서는 진행 로그("생각함")로 충분하다. 노드는 턴이 끝날 때 한 번에 나타난다.

### trail.json 모양

시안의 `persist()`가 저장하던 것을 두 파일로 나눈다. 주장과 근거의 상태는 `trail.json`, 대화 기록은 `chat.json`이다.

```
.hunchtrail/
  trail.json     { version, rev, nodes[], brief, judgments[], mut }
  chat.json      { thread[], intents[] }          // 시안의 thread·intents, 최근 것만 보관
  session.json   { engine, sessionId, fresh }     // 프로젝트마다 엔진 세션 하나
  out/           엑셀·PPT 산출물 (엔진의 유일한 쓰기 범위)
```

- `rev`: 서버가 쓸 때마다 1씩 올린다. 화면은 이 값으로 최신 여부를 판단한다.
- `judgments`: 아직 엔진에 보내지 않은 사람의 판단이다. 서버를 껐다 켜도 남아 있어야 하므로 trail.json에 둔다. 보낸 뒤에는 비운다(`drainJudgments()`).
- 쓰기는 임시 파일에 쓴 뒤 이름을 바꾸는 방식으로 원자적으로 한다. Windows에서는 다른 프로세스가 파일을 열고 있으면 이름 바꾸기가 `EPERM`으로 실패할 수 있다. 그래서 짧게 몇 번 재시도한다.
- 변경 감지: 서버는 마지막으로 쓴 내용의 해시를 기억한다. 엔진 턴이 아닌 때 달라지면 바깥(사람이 손으로 고침)에서 바꾼 것으로 보고 화면에 경고만 띄운다. 엔진 턴이 끝났을 때 달라져 있으면 위의 "턴 종료 검증"이 서버 상태로 되돌린다.

---

## ② 엔진 어댑터 인터페이스

### 결정

CLAUDE.md의 네 단계(`세션 시작/재개 → 메시지 보내기 → 진행 이벤트 받기 → 완료`)를 그대로 인터페이스로 만든다. **어댑터는 trail을 모른다.** 텍스트를 받아 엔진에 보내고, 진행 이벤트를 흘리고, 최종 텍스트를 돌려준다. 그게 전부다.

| 메서드 | 하는 일 |
|---|---|
| `open({ resumeId? })` → `{ sessionId, resumed }` | 엔진 프로세스가 없으면 띄우고 초기화한다. `resumeId`가 있으면 그 세션을 이어받고, 없거나 이어받지 못하면 새 세션을 연다 |
| `send(sessionId, { text, schema? }, onEvent)` → `{ status, finalText, files[] }` | 한 턴을 보낸다. 턴이 끝날 때까지 `onEvent`로 진행 이벤트를 흘린다. `status`는 `completed`·`failed`·`cancelled` |
| `cancel(sessionId)` | 진행 중인 턴을 멈춘다 |
| `close()` | 엔진 프로세스를 정리한다 |
| `capabilities` | `{ schema: bool, webSearch: bool }` |

진행 이벤트는 `{ kind: 'think' | 'search' | 'tool' | 'text', text }` 하나로 통일한다. 화면은 이걸 "생각함" 로그(`it.steps`)에 그대로 붙인다.

`send`는 `mode: 'read' | 'write'`를 받는다. 어댑터가 엔진의 샌드박스 설정으로 옮긴다(Codex는 `readOnly` / `workspaceWrite`). 어댑터를 만들 때 서버가 **권한 판정 함수 하나**(`canAccess(경로, 모드)`)를 넘긴다. 엔진이 승인을 요청하면 어댑터는 이 함수에 묻는다. 규칙은 서버 한 곳에만 있다: 쓰기는 `write` 모드 턴에서 `.hunchtrail/out/` 안만 허용하고, 그 밖의 승인 요청(명령·권한·도구·입력)은 모두 거절한다.

### 이유

1. **보호 로직이 어댑터로 새지 않는다.** ops 파싱, 검증, `agentWrite()`, 전파는 엔진과 상관없이 같아야 한다. 이걸 어댑터 안에 두면 엔진 셋이 조금씩 다르게 지키게 된다. 어댑터는 통신만 하고, 지키는 일은 서버가 한다.
2. **세 엔진의 공통분모가 정확히 이 모양이다.** 세 엔진 모두 "세션(스레드)을 열거나 잇는다 → 프롬프트를 보낸다 → 알림이 스트리밍된다 → 턴이 끝난다 → 중간에 권한을 묻는다"로 움직인다.
3. **`schema`는 선택이다.** 스키마를 지원하는 엔진은 엄격하게 받고, 지원하지 않는 엔진은 최종 텍스트에서 JSON 블록을 꺼낸다. 어느 쪽이든 서버가 다시 검증하므로 결과는 같다.
4. **엔진을 바꾸는 일은 새 세션을 여는 일이다.** 화면에서 엔진을 바꾸면 서버는 새 어댑터로 `open()`을 하고 `session.json`의 `fresh`를 켠다. 그러면 다음 턴에 trail 요약이 들어간다. "새 대화"도 같은 길을 탄다. 따로 처리할 것이 없다.

### 엔진별 연결 (구현 첫날 확인할 것 포함)

| | Codex (1순위) | 헤르메스 + GPT (2순위) | Claude Code (3순위) |
|---|---|---|---|
| 띄우기 | `codex app-server`, stdio JSON-RPC | `hermes acp`, stdio JSON-RPC (ACP) | Agent SDK 라이브러리 (프로세스는 SDK가 관리) |
| `open` | `initialize` → `thread/start` 또는 `thread/resume` | `initialize` → `session/new` 또는 `session/load` | `query()`의 `resume` 옵션 |
| `send` | `turn/start` (`outputSchema` 지정) | `session/prompt` | `query()` (출력 형식 옵션) |
| 진행 이벤트 | `item/*` 알림, 메시지 델타 | `session/update` 알림 | 스트리밍 메시지 |
| 완료 | `turn/completed` | `session/prompt` 응답 | 결과 메시지 |
| 권한 | 명령 실행·파일 변경 승인 요청 → 판정 함수 | `session/request_permission` → 판정 함수 | `canUseTool` → 판정 함수 |
| `cancel` | `turn/interrupt` | `session/cancel` | 중단 신호 |
| 작업 폴더·모드 | cwd `.hunchtrail/out/`. `read`는 `readOnly`, `write`(PPT)는 `workspaceWrite` + `writableRoots:[out]`. 단, 샌드박스는 쓰기를 `out/`으로 묶지 못했다(위 ① 참고) | 같은 폴더 | 같은 폴더 |

- **Codex에서 먼저 확인할 것:** ① 메서드 이름과 파라미터. 버전마다 다르므로 설치된 버전에서 `codex app-server`의 스키마 생성 명령으로 뽑아서 대조한다. ② `turn/start`의 출력 스키마 지원 여부와 strict 규칙. ③ 웹 검색을 켜는 설정 키(CLAUDE.md의 열린 질문). ④ sandbox에서 네트워크(검색)와 쓰기 제한이 함께 되는지.
- **헤르메스:** 자체 메모리와 스킬은 건드리지 않는다(CLAUDE.md). 출력 스키마가 없으면 JSON 블록 파싱으로 간다.
- **Windows:** npm으로 설치한 `codex`는 `.cmd` 래퍼다. 셸 없이 spawn하면 실패하므로 실행 파일 경로를 직접 찾아서 띄운다.
- **개발용 가짜 엔진(`mock`):** 시안의 `gen()`을 ops JSON을 내도록 바꿔서 어댑터 하나로 둔다. 서버와 화면을 Codex 비용 없이 시험하는 용도다. 화면의 엔진 메뉴에는 넣지 않는다. 사용자 기능이 아니다.

---

## ③ 서버-화면 API

### 결정

- **화면 → 서버: 동작 단위 POST.** 사람이 한 조작을 "무엇을 했는지"로 보낸다(`approve e1`). 서버가 시안의 판단 함수를 실행해서 trail.json에 쓴다.
- **서버 → 화면: SSE 한 줄기.** trail이 바뀌면 전체 스냅샷을, 턴이 진행되면 그 턴의 상태를 밀어준다.
- 화면은 상태를 직접 고치지 않는다. 받은 스냅샷을 그대로 그린다.

### 엔드포인트

| 메서드·경로 | 용도 | 시안에서 대체하는 것 |
|---|---|---|
| `GET /` | 화면(HTML) | 시안 파일 열기 |
| `GET /api/state` | 처음 상태: `trail`, `chat`, `engine` (`{ id, status, sessionId }`) | `restore()` |
| `GET /api/events` | SSE: `trail`(스냅샷+rev), `intent`(상태·단계·진행률), `thread`(대화 항목 추가), `engine`(연결 상태), `file`(산출물 준비) | `persist()` 후 `renderAll()` |
| `POST /api/actions` | 사람의 판단 `{ type, id, ... }` → `{ rev }` | `approve()` `reject()` `keep()` `exclude()` `restoreNode()` `commitEdit()` `addDirect()` `removeNode()` `undoApprove()` `approveAll()` `rejectAll()`, Brief 직접 수정 |
| `POST /api/intents` | 엔진 요청 `{ type: research \| brief \| free \| ppt, target, text }` 또는 `{ type: research, targets: 'gaps' }` | `createIntent()`, `fillGaps()` |
| `POST /api/intents/:id/cancel` | 대기 중이면 지우고, 진행 중이면 `cancel()` | 취소 버튼 |
| `POST /api/session` | 새 대화 `{ engine? }`. 엔진 전환도 이걸로 한다 | 엔진 메뉴, 새 대화 |
| `POST /api/project` | 직감 한 줄로 새로 시작 `{ seed }` | `startNew()` |
| `GET /api/export/xlsx` | 서버가 `buildXlsx()`로 만든 파일 | `exportXlsx()` |
| `GET /api/files/:name` | `.hunchtrail/out/`의 `.pptx` 받기 | (시안에는 없음) |

서버는 `127.0.0.1`에만 연다. 다른 컴퓨터에서 이 서버에 접근할 수 없다.

### 이유

1. **쓰는 곳이 하나여야 보호가 성립한다.** CLAUDE.md는 확정 노드 보호를 서버에서 하라고 정했다. 그런데 사람의 판단을 화면이 계산해서 trail 전체를 PUT하면 쓰는 곳이 둘이 된다. 엔진 턴이 끝나 ops를 반영하는 순간과 사람이 승인하는 순간이 겹치면 한쪽이 지워진다. 동작 단위로 받으면 서버 안에서 순서대로 처리되므로 겹칠 일이 없다.
2. **원칙 2와 3을 함께 지킨다.** 원칙 2의 "클라이언트가 trail.json에 직접 쓴다"는 **엔진을 거치지 않는다**는 뜻으로 읽었다. 이 API에서 승인·거절·수정·제외·유지는 화면 조작 → 서버 코드 → trail.json으로 간다. 엔진은 끼지 않는다. 전파(`propagate()`)도 같은 서버 코드 안에서 일어나므로 원칙 3도 지켜진다.
3. **화면을 거의 다시 짜지 않는다.** 시안의 버튼 핸들러는 지금 `approve(id)` 같은 함수를 부른다. 이걸 `act('approve', id)` 같은 POST 한 줄로 바꾸고, `persist()`·`restore()`를 SSE 수신으로 바꾸면 끝이다. 그리기 코드는 손대지 않는다.
4. **SSE로 충분하다.** 서버에서 화면으로 가는 건 밀어주기만 필요하다. 화면에서 서버로 가는 건 평범한 POST다. SSE는 자동 재연결이 되고 라이브러리가 필요 없다. CLAUDE.md는 SSE와 WebSocket 둘 다 허용한다.
5. **스냅샷 전체를 보낸다.** trail은 노드 수십~수백 개 규모다. 차이만 보내는 방식은 이 크기에서 얻는 게 없고 버그만 는다.

### 서버 안에서 지키는 순서

- 쓰기는 서버 안의 큐 하나로 처리한다. 사람의 동작과 엔진 ops 반영이 같은 큐를 탄다. 엔진 턴 자체(몇 분)는 큐 밖에서 돈다.
- 엔진 턴은 한 번에 하나씩 돈다. 프로젝트마다 엔진 세션이 하나이기 때문이다. 시안의 `pump()`가 그대로 서버로 간다.
- 턴을 보낼 때 서버가 `drainJudgments()`로 판단 기록을 꺼내 payload에 넣고 비운다. 턴이 엔진에 전달되지 못하고 실패하면 꺼낸 판단을 되돌려 넣는다.
- `createIntent()`의 거절 조건(draft나 rev가 있는 대상, 제외된 대상, 같은 요청이 진행 중인 대상)은 서버가 검사한다. 걸리면 화면에 토스트 문구를 돌려준다.

---

## 4. payload: 시안에서 정해지지 않은 두 곳

순서(trail 약속 → 명령 규칙 → trail 요약 → 사람의 판단 → 대상 노드 → 요청)와 문구는 그대로 둔다. 다만 시안의 `[대상]`은 `/조사`와 자유 대화에만 있다. 그래서 두 곳을 정한다.

- **`/정리`의 `[대상]`:** 서버가 `rows()`로 만든 근거표 행(번호, 구분, 입증할 내용, 근거, 수치, 출처·연도, 상태)을 넣는다. `/정리` 규칙은 "수치마다 근거표 행 번호를 붙인다"인데, 행 번호는 코드가 정하므로 엔진이 스스로 세게 두면 틀린다. 빈 곳과 재확인 목록(`gapOf()` 결과)도 같이 넣는다. 핵심 불확실성에 들어가야 하기 때문이다.
- **PPT의 `[대상]`:** 서버가 먼저 `.hunchtrail/out/`에 엑셀(근거표·Brief 시트)을 만들고, 그 경로를 넣는다. 요청 문장은 정해진 한 줄 그대로다. 엔진은 그 파일을 읽고 `.pptx`를 같은 폴더에 만든다. 턴이 끝나면 서버가 새로 생긴 `.pptx`를 찾아서 대화에 받기 링크로 띄운다.

---

## 5. 작업 순서

CLAUDE.md의 3단계 순서를 그대로 따른다. 각 단계에 "끝났다고 볼 기준"을 붙였다.

### 5-1. 로컬 서버

1. `package.json`(`bin: hunchtrail`)과 실행 진입점을 만든다. 현재 폴더에 `.hunchtrail/`가 없으면 만들고, 서버를 띄운 뒤 브라우저를 연다. 의존성은 Node 기본 모듈만 쓴다.
2. `core` 모듈: 시안의 순수 함수를 옮긴다(`order`, `alive`, `liveKids`, `gapOf`, `counts`, `sub`, `propagate`, `commitEdit`, `applyRev`, `approve`, `reject`, `keep`, `exclude`, `agentWrite`, `rows`, `buildPayload`, `trailSummary`, `gapTargets`). 전역 변수 대신 trail 객체를 인자로 받게만 바꾼다. 프롬프트 문구는 `prompts/*.md`를 읽는다.
3. `store` 모듈: trail.json 읽기, 원자적 쓰기, 쓰기 큐, 바깥 변경 감지(경고만).
4. HTTP 라우트와 SSE(③의 표).
5. `xlsx` 모듈: 시안의 `buildXlsx()`, `zipStore()`, `crc32()`를 그대로 옮긴다.
6. 화면: 시안 v6를 복사해 `public/index.html`로 둔다. `persist`·`restore`와 판단 핸들러를 API 호출로 바꾸고, `gen`·`run`을 지운다. 원본 시안 파일은 그대로 둔다.
7. `mock` 엔진으로 시안과 같은 흐름이 도는지 확인한다.

**완료 기준:** 서버를 재시작해도 상태가 남는다. 브라우저 탭 두 개에서 한쪽이 승인하면 다른 쪽에 바로 보인다. 확정 가설을 직접 고치면 아래 노드가 `recheck`가 되고 "재확인 N · 빈 곳 M, 채울까요?"가 뜬다. 엑셀이 시안과 같은 내용으로 받아진다.

### 5-2. 어댑터 인터페이스와 Codex 연결

1. ②의 인터페이스를 고정하고, `mock`을 첫 구현으로 맞춘다.
2. Codex 어댑터: 프로세스 띄우기, `initialize`, 스레드 시작·재개, 턴, 알림을 진행 이벤트로 바꾸기, 권한 판정, 중단.
3. ops 파싱·검증·반영(①). 스키마를 어긴 응답은 반영하지 않는다. 대화에 "제안을 읽지 못했어요"와 원문 보기를 띄운다.
4. 엔진 상태 표시: 설치 안 됨, 로그인 안 됨, 연결됨, 처리 중. 시안의 엔진 표시 자리에 띄운다.

**완료 기준:** `/조사`를 보내면 실제 웹 출처가 붙은 근거가 draft로 들어온다. 확정 노드에 대한 제안은 rev로만 온다. 턴 중간에 사람이 승인한 노드를 엔진이 고쳐도 rev가 된다. 서버를 재시작해도 같은 Codex 스레드가 이어진다. 엔진이 상태 파일을 바꾸면 턴이 끝날 때 되돌려진다.

**진행 방식(B):** Codex 사용 한도가 풀리기 전(2026-12-07 이후)에는 가짜 JSON-RPC 서버(`test/fixtures/fake-codex.js`)로 어댑터를 만들고 시험한다. 실제 확인은 최소한만 한다: ① `OPS_SCHEMA`가 strict 모드를 통과하는가 ② `readOnly`에서 웹 검색과 출력 스키마를 같은 턴에 쓸 수 있는가 ③ 실제 주제로 `/조사` → `/정리` 한 번.

### 5-3. Codex로 실제 주제 한 바퀴

주제는 의류 관리(가구 단위 의류 통합 관리)다. 아래를 순서대로 돌리면서, 사람이 한 일이 "판단을 말하고 승인한 것"뿐인지 확인한다.

| # | 사람 | 보여야 하는 것 |
|---|---|---|
| 1 | 직감 한 줄 입력 → 관점 넓히기(자유 대화) | 관점·가설 draft |
| 2 | 승인 → 빈 곳 채우기 버튼 | `/조사`가 대상마다 나가고, 지지·반박 근거가 draft로 들어온다 |
| 3 | 근거 승인 | 근거표에 행이 생긴다 |
| 4 | 가설 하나를 직접 고침 | 그 아래 확정 근거가 `recheck`가 되고 "재확인 N · 빈 곳 M, 채울까요?"가 뜬다 |
| 5 | "채울까요?" 누름 | 재확인 근거마다 keep·exclude 판정이 rev로 오고, 새로 빈 곳에는 근거가 들어온다 |
| 6 | 판정 승인 | `recheck`가 사라진다. 지난 판단이 다음 턴 payload에 실렸다가 비워진다 |
| 7 | `/정리` | Brief 네 칸이 확정 근거만 행 번호와 함께 인용한다. 빈 곳과 재확인은 핵심 불확실성에 들어간다 |
| 8 | 엑셀로 받기, PPT로 받기 | `.xlsx`(시트 두 개)와 엔진이 만든 `.pptx` 받기 링크 |

**완료 기준:** CLAUDE.md의 완료 기준 그대로다. 8단계까지 사람 손 없이 이어진다. 막힌 곳이 있으면 고치는 대상은 프롬프트가 아니라 서버 코드다. 단, 엔진 출력의 질 문제는 예외로 프롬프트를 고친다.

### 5-4. 헤르메스(GPT) 연결 · 5-5. Claude Code 연결

같은 인터페이스에 어댑터만 더한다. 각각 5-3의 표를 다시 돌린다. 헤르메스는 GPT 연결 방식, 웹 검색 도구, PPT 생성 가능 여부를 먼저 확인한다(CLAUDE.md).

---

## 6. 이 계획에서 만들지 않는 것

CLAUDE.md의 "하지 말 것"에 더해, 이 계획에서 일부러 넣지 않은 것들이다.

- 턴 중간에 노드가 하나씩 나타나는 실시간 반영 (① 버린 대안)
- 차이(diff)만 보내는 동기화 (③ 이유 5)
- 여러 프로젝트 전환 화면. 프로젝트는 `npx hunchtrail`을 실행한 폴더 하나다
- 서버의 Brief 문장 검사(금지 주장 등). 프롬프트 규칙으로 두고, 사람이 승인 전에 본다

## 7. 남은 열린 질문

CLAUDE.md의 열린 질문 셋 중 "엔진이 trail.json을 직접 쓰게 할지"는 ①에서 닫았다. 남은 것은 이렇다.

- 받는 사람의 환경: Node 설치, Codex 로그인, 사내 보안 정책. 5-2의 엔진 상태 표시가 첫 진단 화면이 된다
- Codex 웹 검색 설정 방법 (5-2에서 확인)
- Codex 출력 스키마가 웹 검색과 같은 턴에서 함께 동작하는지. 안 되면 JSON 블록 파싱으로 간다. ①의 구조는 그대로다

---

## 8. Codex 0.169.0 확인 결과 (2026-11)

- 실행: Windows에서는 `codex.cmd`가 아니라 `<npm>/node_modules/@openai/codex/bin/codex.js`를 `process.execPath`로 직접 띄운다(셸 없음). 통신은 줄바꿈 단위 JSON, `jsonrpc` 필드 없음.
- 시작: `initialize`(`clientInfo{name,title,version}`) → `initialized` 알림. 응답에 `userAgent`, `codexHome`.
- 스레드: `thread/start`(`cwd`, `sandbox`, `approvalPolicy`, `config`, `ephemeral`), `thread/resume`(`threadId`). 전역 `~/.codex/config.toml`이 `approval_policy=never` + `danger-full-access`여도 스레드 시작 때 덮어쓰면 응답에 그대로 반영된다.
- 턴: `turn/start`(`threadId`, `input:[{type:'text',text,text_elements:[]}]`, `outputSchema`, `sandboxPolicy`, `effort`), `turn/interrupt`(`threadId`, `turnId`).
- 알림: `turn/started`, `item/started·completed`(`agentMessage`·`webSearch`·`commandExecution`·`fileChange`·`reasoning`), `item/agentMessage/delta`, `error`, `turn/completed`(`status`: completed|interrupted|failed). 최종 답은 `phase=final_answer`인 `agentMessage`.
- 승인 요청(서버→클라이언트): `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `item/tool/requestUserInput`, `mcpServer/elicitation/request`, `item/tool/call` 등. 거절 응답: 명령·파일 `{decision:'decline'}`, 권한 `{permissions:{fileSystem:null,network:null},scope:'turn'}`, 입력 `{answers:{}}`, 엘리시테이션 `{action:'decline'}`, 동적 도구 `{contentItems:[],success:false}`, 옛 방식(`applyPatchApproval`·`execCommandApproval`) `{decision:'denied'}`.
- 실패: `turn/completed`의 `status:'failed'`와 `error.codexErrorInfo`(예: `usageLimitExceeded`).
- 웹 검색: 설정 키 `web_search` = `disabled | cached | indexed | live`. 스레드 시작 때 `config:{web_search:'live'}`로 준다.
- **아직 확인 못 한 것(한도 소진):** `OPS_SCHEMA` strict 통과, 웹 검색+출력 스키마 같은 턴, `config.web_search`가 실제로 켜지는지, 승인 요청의 실제 모양.

---

## 9. 헤르메스 · Claude 어댑터와 배포 전 결정 (5-4 · 5-5)

- **엔진 선택:** 팀원용 실행(`npx hunchtrail`)은 첫 실행에서 직감 입력 전에 엔진 선택 화면을 띄운다(Codex·헤르메스·Claude, 상태 표시). 고른 엔진은 `session.json`에 저장한다. mock은 `--dev`(또는 `HUNCHTRAIL_DEV=1`)로 실행할 때만 보인다.
- **헤르메스(ACP):** `hermes acp`를 JSON-RPC 2.0으로 연결한다(`server/engines/hermes.js`). 출력 스키마가 없어서 최종 텍스트에서 JSON 블록을 꺼낸다(`ops.parseOps`). ACP에는 샌드박스 모드가 없어서 권한 요청에 대한 답으로 지킨다: `read`는 read·search·fetch·think 종류만(읽는 경로는 `.hunchtrail/` 안), `write`는 edit을 `out/` 안에만 허용하고 실행은 항상 거절한다. fs·terminal 능력은 내주지 않는다. **이 PC에 헤르메스가 없어서 표준 ACP 모양의 가짜 서버로만 시험했다.** GPT 연결 방식, 웹 검색 도구, PPT 생성 가능 여부는 설치된 PC에서 확인해야 한다.
- **Claude(Agent SDK):** `@anthropic-ai/claude-agent-sdk`(`server/engines/claude.js`). 로그인은 Claude Code의 로그인(구독)이나 `ANTHROPIC_API_KEY`를 SDK가 그대로 쓴다(hunchtrail은 키를 다루지 않는다). `settingSources: []`로 사용자 설정·개인 스킬·CLAUDE.md를 읽지 않는다. 구조화 출력은 `outputFormat: json_schema`(실제 모델에서 `OPS_SCHEMA`가 통과함). 읽기 턴의 도구는 `WebSearch·WebFetch·Read·Grep·Glob`뿐이고 Read·Grep·Glob은 `canUseTool`로 `.hunchtrail/` 안만 허용한다. PPT 턴은 `Write·Edit`를 `out/` 안에만 허용하고, `Bash`는 경로를 읽는 어림 규칙(`..`·`~`·밖의 절대 경로·삭제·설치·네트워크 거절)으로 거른다. Bash 규칙은 샌드박스가 아니다. 마지막 안전망은 턴 종료 상태 파일 검증이다.
- **PPT 스킬:** SDK 격리 모드의 기본 스킬 목록에는 pptx 스킬이 없다. 개인·계정 스킬은 사람마다 달라서 쓰지 않는다. 대신 모델이 `python`으로 `.pptx`를 만든다(실제 호출에서 `python-pptx`로 만들어 냈다). `pip install`은 거절하므로 `python-pptx`가 미리 설치되어 있어야 한다.
- **로그·진단:** 엔진과 주고받은 메시지를 `.hunchtrail/logs/engine-YYYY-MM-DD.log`에 남긴다(토큰·키·이메일은 가리고 긴 문자열은 앞부분만, 5MB 넘으면 돌리고 7일 지난 것은 지운다). 화면의 "진단 정보 복사"는 버전·엔진 상태·최근 요청과 오류·최근 로그를 모아 준다. 노드 제목이나 근거 같은 사업 내용은 넣지 않는다.

---

## 10. 에이전트 스킬로 띄우기

- `skills/hunchtrail/`(SKILL.md + agents/openai.yaml)이 지금 폴더에서 `hunchtrail --detach --engine <부른 에이전트>`를 실행한다. 사용자가 직접 부를 때만: Claude Code `disable-model-invocation: true`(실제 모델이 Skill 도구로 부르려다 거절당하는 것을 확인), Codex `policy.allow_implicit_invocation: false`(`$hunchtrail`은 된다, 바이너리 문서 문자열로 확인), 헤르메스는 끄는 설정이 없어 설명문으로만 막는다.
- 설치 위치(사용자 범위): Claude Code `~/.claude/skills/hunchtrail/`, Codex `~/.agents/skills/hunchtrail/`(`~/.codex/skills`도 읽는다, skills/list로 확인), 헤르메스 `~/.hermes/skills/hunchtrail/`(문서 기준, 미확인). `hunchtrail install-skill`이 복사한다.
- 서버는 `.hunchtrail/server.json`(pid·port·url·engine)으로 떠 있음을 알린다. `--detach`는 이미 떠 있으면 재사용하고 엔진이 다르면 껐다 다시 띄운다. `--stop`은 `/api/shutdown`으로 정상 종료한다.
