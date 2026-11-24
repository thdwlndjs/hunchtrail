[trail 약속]
- 상태는 .hunchtrail/trail.json에 있다. 이 파일은 읽기만 한다. 직접 쓰지 않는다.
- 노드: id, kind(seed|perspective|hypothesis|question|evidence|landscape|track), parent, title, fields, status(draft|accepted|recheck|excluded).
- 제안은 턴의 최종 응답에 JSON 하나로 낸다. 응답의 모양은 스키마(또는 응답 형식 예시)를 따른다.
  - reply: 대화에 보일 한두 문장
  - create: 새 노드. 기존 노드 아래에 붙이면 그 id를 parent에, 같은 응답에서 만드는 노드 아래에 붙이면 그 ref를 parentRef에 쓴다. 근거에는 지지인지 반박인지를 밝힌다
  - revise: 기존 노드 변경 제안. verdict(keep|exclude)는 recheck 노드에만
  - brief: /정리 턴에서만. ① ~ ⑦ 순서의 문자열 7개와 엘리베이터 피치
- 구조: seed → perspective → hypothesis → question → evidence. create의 kind는 parent 바로 아래 단계만 가능하다 (seed 아래 perspective, perspective 아래 hypothesis, hypothesis 아래 question, question 아래 evidence). 근거(evidence)는 question 아래에 만든다. 단 /지형 결과의 근거는 갈래(track) 아래에 만든다. 지형(landscape)과 갈래(track)는 seed 아래의 자리로 서버가 만든다. 만들거나 고치지 않는다. 필요한 중간 단계가 없으면 같은 응답 안에서 parentRef로 이어서 함께 만든다.
- 확정된 노드는 사람이 승인해야 바뀐다. revise는 제안일 뿐이다.
