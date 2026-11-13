# 5~8명 정성 테스트의 합격선 관례 조사

- 티켓: #4 (상위 맵 #1 "HunchTrail 기획 의도와 검증 기준 확정")
- 질문: 5~8명 규모의 정성 사용성·컨셉 테스트에서 합격선(예: "n명 중 m명이 관찰 행동 X를 보이면 통과")은 보통 어떻게 정하고, 그 근거와 한계는 무엇인가? Wizard-of-Oz(WoZ)로 AI 출력 품질을 검증할 때는 무엇을 주의해야 하는가?
- 조사일: 2026-11-13

## 한 줄 결론

5~8명 테스트에는 업계 표준 합격선이 **없다**. 이 규모는 문제를 *발견*하는 데 쓰는 것이지 비율을 *추정*하는 데 쓰는 것이 아니기 때문이다. 그래서 합격선은 사전에 정한 느슨한 판정 규칙으로 두고, 숫자는 방향 신호로만 읽는다. 실무에서는 다음 세 층을 함께 쓰는 것이 타당하다.

1. 핵심 행동은 "8명 중 6명 이상(5명 테스트면 4명 이상)"이면 통과로 본다.
2. 치명적 실패는 1~2명에게만 나타나도 재설계 신호로 본다.
3. 경계 결과(8명 중 4~5명)는 "보류"로 두고 다음 라운드에서 다시 본다.

---

## 1. 왜 5~8명인가: 문제 발견 모델

- Nielsen과 Landauer의 모델에서 n명이 찾는 문제의 비율은 `1 − (1 − L)^n`이다. L은 사용자 한 명이 찾는 문제의 비율로, 평균 약 31%다. 이 값으로 계산하면 5명이 문제의 약 85%를 찾는다. Nielsen은 15명으로 한 번 테스트하기보다 **5명씩 3라운드 반복**을 권한다. 사용자 집단이 뚜렷이 다르면 집단마다 3~4명씩 테스트하라고도 한다. 이 공식은 사용자들이 비슷하고 비슷하게 쓴다는 가정에 기댄다. — https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/
- 반론도 있다. Faulkner(2003)는 시뮬레이션을 돌려, 5명으로 구성된 특정 세트 하나에 의존하면 문제의 상당 부분을 놓칠 수 있음을 보였다. 표본을 늘리면 발견률의 변동이 크게 줄었다. — Behavior Research Methods, Instruments & Computers 35(3), 379–383, https://doi.org/10.3758/BF03195514 (https://pubmed.ncbi.nlm.nih.gov/14587545/)
- Hwang과 Salvendy(2010)는 메타분석에서 문제의 80%를 찾으려면 10±2명이 필요하다고 결론지었다. 이후 CACM 2012 기고는 이 수치도 과소추정이라고 비판하며 약 16명을 제시했다. — CACM 53(5), 130–133, https://cacm.acm.org/research/number-of-people-required-for-usability-evaluation / https://cacmb4.acm.org/magazines/2012/4/147354-sample-size-in-usability-studies/fulltext
- 같은 공식을 문제 하나에 적용하면, 발생률 p인 행동을 n명 중 1명 이상에게서 볼 확률은 `1 − (1 − p)^n`이다. 아래는 직접 계산한 값이다.

  | 발생률 p | 5명 | 8명 |
  |---|---|---|
  | 10% | 41% | 57% |
  | 20% | 67% | 83% |
  | 31% | 84% | 95% |

  → 8명이면 사용자 20% 이상에게 나타나는 행동이나 문제를 대체로 한 번은 본다. 10%짜리 드문 행동은 절반 가까이 놓친다. 따라서 "아무도 X를 안 했다"는 결과를 "X가 없다"는 증거로 읽으면 안 된다.

**HunchTrail 함의:** 8명 1회보다 4~5명씩 2라운드(v5 → 수정 → 재검증)가 문헌의 권고에 더 가깝다. 대상 집단이 둘(예: 신사업 담당자와 전략 기획자)이면 집단마다 최소 3~4명을 둔다.

## 2. 왜 작은 n의 비율은 방향 신호일 뿐인가

- NN/g는 정성 테스트가 형성적(formative) 평가이고 "문제 목록"을 산출한다고 정리한다. 모집단에서 성공률이 얼마인지 추정하지 않으며, 정성 테스트에서 낸 지표는 일반화되지 않아 오해를 부르기 쉽다고 한다. 정량 연구에는 보통 30명 이상, 쓸 만한 신뢰구간에는 40명 이상이 필요하다고 본다. — https://www.nngroup.com/articles/5-test-users-qual-quant/
- Nielsen은 정량 사용성 지표용으로 20명을 권한다. 20명이어도 90% 신뢰구간의 오차가 평균 대비 약 ±19%다. — https://www.nngroup.com/articles/quantitative-studies-how-many-users/
- MeasuringU(Sauro)는 다르게 본다. 작은 표본(5~30명)으로도 큰 차이는 통계적으로 다룰 수 있다는 입장이다. 다만 신뢰구간 폭이 보통 20~30%p에 이른다. 이진 지표에는 **Adjusted Wald 구간**을 권한다. 예로, 8명 중 6명이 안내문을 건너뛰면 "전체 사용자의 최소 약 40%가 그럴 것"이라고 말할 수 있다. 5명이면 가능한 비율이 0/20/40/60/80/100%뿐이고, 100%도 드물지 않다. — https://measuringu.com/small-n/

**Adjusted Wald 95% 신뢰구간** (직접 계산, `p̃=(x+1.92)/(n+3.84)`)

| 관찰 | 95% 구간 | 해석 |
|---|---|---|
| 3/5 | 23–88% | 사실상 정보 없음 |
| 4/5 | 36–98% | 소수만의 행동은 아님 |
| 5/5 | 51–100% | 과반일 가능성 높음 |
| 4/8 | 22–78% | 판단 불가 → 보류 |
| 5/8 | 30–87% | 약한 신호 |
| 6/8 | 40–94% | "상당수"라고 말할 수 있음 |
| 7/8 | 51–100% | 과반 행동일 가능성 높음 |
| 8/8 | 63–100% | 강한 신호 |

→ "8명 중 5명"은 하한이 30%라서 *과반이 그렇다*고 말할 근거가 되지 못한다. 하한이 50%를 넘으려면 8명 중 7명, 5명 중 5명이 필요하다. 그래서 합격선은 **통계적 증명이 아니라 사전에 약속한 판정 규칙**으로 써야 한다.

## 3. "n명 중 m명" 합격선의 실무 패턴

문헌이 하나의 숫자를 정해 주지는 않는다. 위 근거에서 도출되는 실무 패턴은 다음과 같다(이 절은 근거를 종합한 권고이며 출처의 직접 인용이 아니다).

1. **사전 등록.** 세션 전에 행동, 합격선, 판정 규칙을 표에 적어 둔다. 결과를 본 뒤 선을 옮기면 확증 편향이 생긴다.
2. **비대칭 규칙.** 원하는 행동(예: 가설 트리를 승인하거나 수정함)은 다수 기준(8명 중 6명 이상)으로 판정한다. 치명적 실패(예: 에이전트 제안을 근거 없이 그대로 승인함, 승인과 거절을 혼동함)는 소수 기준(1~2명 이상이면 수정)으로 판정한다. 발견 모델상 한 번이라도 관찰된 문제는 실재하는 문제로 본다(NN/g).
3. **3구간 판정.** 통과 / 보류(재검증) / 실패로 나눈다. 경계값(8명 중 4~5명)은 통과도 실패도 아닌 "다음 라운드에서 다시"로 둔다.
4. **행동을 관찰 가능한 단위로 정의.** "이해했다"가 아니라 "설명 없이 노드를 승인했다", "근거 패널을 열었다"처럼 쓴다. 이렇게 해야 m을 셀 수 있다.
5. **분모 명시.** 실제 참여 인원 기준으로 쓴다(예: 7명이 참여하면 "7명 중 5명"). 집단별 하위 분석은 집단당 3~4명 수준이라 개별 사례로만 다룬다.
6. **숫자와 정성 근거 병기.** "6/8 + 대표 발화 2개" 형태로 기록한다. 정성 테스트 보고에서 비율만 내세우지 않는 것이 NN/g의 입장이다.

## 4. Wizard-of-Oz로 AI 품질을 검증할 때의 주의점

HunchTrail 방식은 진행자가 참여자의 주제로 Claude를 실시간으로 돌리고, 그 결과를 프로토타입에 반영하는 것이다.

- **정의와 적합성.** WoZ는 사용자가 자율 시스템처럼 보이는 인터페이스와 상호작용하지만, 실제로는 사람이 전부 또는 일부를 제어하는 방식이다. 대화형 UI에는 미리 준비한 응답과 즉석 응답을 섞는 하이브리드 방식이 맞는다. — https://www.nngroup.com/articles/wizard-of-oz/
- **지연(latency).** 응답을 고르거나 만드는 데 시간이 걸린다. NN/g는 "Loading… please wait" 같은 대기 응답으로 가리라고 권한다(같은 출처). 실시간 Claude 호출과 프로토타입 반영 시간이 실제 제품의 지연과 다르면, 참여자의 인내와 신뢰 반응이 왜곡된다. **대응:** 대기 화면을 일관되게 쓰고, 지연은 평가 항목에서 빼거나 따로 기록한다.
- **일관성.** 즉석 응답은 세션마다 달라지기 쉽다. 응답의 편차가 크면 인터페이스 성능을 평가하기 어렵다(같은 출처). LLM은 같은 프롬프트에도 출력이 달라지므로 이 문제가 커진다. **대응:** 프롬프트 템플릿을 고정하고, 진행자가 편집할 수 있는 범위(오탈자와 서식만 고침, 내용은 고치지 않음)를 프로토콜에 명시한다. 매 세션의 원본 출력을 저장한다.
- **진행자(위저드) 편향.** 진행자가 "좋은" 출력만 골라 반영하면, 측정하는 것이 AI 품질이 아니라 진행자의 큐레이션 품질이 된다. Riek(2012)은 HRI 분야 WoZ 연구 54편을 검토했다. 위저드 오류를 측정한 연구는 3.7%, 사전 위저드 훈련을 보고한 연구는 5.4%에 그쳤다. 이를 근거로 위저드 행동 보고 지침을 제안했다. — Journal of Human-Robot Interaction 1(1), 119–136, DOI 10.5898/JHRI.1.1.Riek (https://dblp.org/rec/journals/thri/Riek12)
  **대응:** "첫 출력을 그대로 반영" 규칙을 두고, 재생성 횟수와 개입 내역을 기록한다.
- **실현 가능성 경계.** 위저드는 실제 시스템이 낼 수 있는 범위 안에서만 응답해야 한다. 엔지니어를 일찍 참여시켜 현실적인 응답 범위를 정하고, 결정 트리·사전 응답·어조 지침을 담은 프로토콜을 만든 뒤 파일럿을 돌린다. — https://www.nngroup.com/articles/wizard-of-oz/ ; Dahlbäck, Jönsson & Ahrenberg(1993)는 WoZ가 사람 간 대화가 아닌 *인간-컴퓨터* 대화를 연구하기 위한 방법이며, 실행 방법론이 중요하다고 정리한다. — IUI '93, 193–200 (https://dblp.uni-trier.de/rec/conf/iui/DahlbackJA93.html)
- **참여자의 눈치챔과 디브리핑.** 저충실도 화면이거나 기술에 밝은 참여자는 사람이 응답한다는 것을 알아차리고 역할극처럼 행동할 수 있다. 실제 시스템처럼 대하라고 상기시키고, 속임이 있었다면 세션 후 디브리핑한다. — https://www.nngroup.com/articles/wizard-of-oz/
- **품질 판정의 분리.** WoZ 세션에서 볼 수 있는 것은 "AI 출력에 대한 사용자 반응"(승인, 수정, 거절 행동)이다. 출력 자체의 정확도는 아니다. 출력 품질은 세션 밖에서 별도 루브릭으로 채점하는 것이 안전하다. 이 점은 위 출처에서 도출한 권고다.

## 5. 검증 기준 표에 바로 쓰는 합격선 가이드

| 항목 유형 | 권장 합격선 (8명 기준 / 5명 기준) | 비고 |
|---|---|---|
| 핵심 행동 (v5 그대로 검증) | **8명 중 6명 이상** / 5명 중 4명 이상 | 하한 약 40%, "상당수" 수준 |
| 강한 주장이 필요한 핵심 가치 | 8명 중 7명 이상 / 5명 중 5명 | 하한 50% 이상 |
| 보조 행동, 탐색성 관찰 | 8명 중 4~5명 이상 | 방향 신호로만 기록 |
| 치명적 실패, 오용 (역방향) | **8명 중 2명 이하**여야 통과 (1명이라도 나오면 원인 기록) | 관찰되면 실재하는 문제 |
| 경계 결과 | 8명 중 4~5명 → 보류, 다음 라운드에서 재검증 | 선을 사후에 옮기지 않음 |
| WoZ AI 품질 항목 | 위 기준 + "첫 출력 그대로 반영" 세션만 집계, 개입 횟수 별도 기록 | 지연은 평가에서 제외 |

운영 원칙:
- 합격선은 세션 전에 고정한다.
- 숫자 옆에 대표 발화나 장면을 적는다.
- 집단 하위 분석은 하지 않는다(사례로만 다룬다).
- 가능하면 8명 1회 대신 4명씩 2라운드로 진행한다.

## 출처

- Nielsen, J. (2000). Why You Only Need to Test with 5 Users. NN/g. https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/
- Budiu, R. / NN/g. Why 5 Participants Are Okay in a Qualitative Study, but Not in a Quantitative One. https://www.nngroup.com/articles/5-test-users-qual-quant/
- Nielsen, J. Quantitative Studies: How Many Users to Test? NN/g. https://www.nngroup.com/articles/quantitative-studies-how-many-users/
- NN/g. The Wizard of Oz Method in UX. https://www.nngroup.com/articles/wizard-of-oz/
- Sauro, J. MeasuringU, small sample statistics. https://measuringu.com/small-n/
- Faulkner, L. (2003). Beyond the five-user assumption. Behav Res Methods Instrum Comput 35(3). https://doi.org/10.3758/BF03195514
- Hwang, W. & Salvendy, G. (2010). Number of People Required for Usability Evaluation: The 10±2 Rule. CACM 53(5). https://cacm.acm.org/research/number-of-people-required-for-usability-evaluation
- Sample Size in Usability Studies (CACM 2012). https://cacmb4.acm.org/magazines/2012/4/147354-sample-size-in-usability-studies/fulltext
- Riek, L. D. (2012). Wizard of Oz Studies in HRI: A Systematic Review and New Reporting Guidelines. JHRI 1(1). https://dblp.org/rec/journals/thri/Riek12
- Dahlbäck, N., Jönsson, A., Ahrenberg, L. (1993). Wizard of Oz studies — why and how. IUI '93. https://dblp.uni-trier.de/rec/conf/iui/DahlbackJA93.html

참고: Faulkner, Hwang & Salvendy, Riek의 세부 수치는 초록과 서지 데이터베이스 요약을 근거로 했고, 전문은 확인하지 못했다. 표의 신뢰구간과 발견 확률은 위 공식으로 직접 계산한 값이다.
