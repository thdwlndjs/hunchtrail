# 유사 도구와 HunchTrail의 차별점 조사

- 티켓: [#3](https://github.com/thdwlndjs/hunchtrail/issues/3) (상위: #1)
- 조사일: 2026-11-13
- 방법: 각 도구의 공식 사이트·문서·1차 출처(제조사 블로그, 원저자 문서)를 우선 확인했다. 1차 출처를 직접 열지 못한 경우는 표시해 두었다.
- 용어는 [GLOSSARY.md](../../GLOSSARY.md)를 따른다.

## 질문

신사업·아이디어 탐색과 가설 검증을 돕는 기존 도구는 무엇을 하는가. HunchTrail의 구조(출발 관찰→관점→가설→검증 항목→근거, 사람 승인, 반박 우선, 승인 노드만 인용하는 Opportunity Brief)와 어디가 겹치고 어디가 다른가.

## 1. AI 리서치 도구

### ChatGPT deep research (OpenAI)
- **하는 일**: 웹 검색, 업로드 파일, 지정 사이트, 연결 앱을 출처로 삼아 여러 단계로 조사하고, 그 결과를 "documented report"로 낸다. 시작 전에 연구 계획을 제안하며, 사용자는 이 계획을 고칠 수 있다. 출처: [Deep research FAQ](https://help.openai.com/en/articles/10500283-deep-research-faq). 소개 글(openai.com)은 403으로 열리지 않아 FAQ만 확인했다.
- **겹침**: 에이전트가 조사하고 출처를 단 문서를 만든다. 사람은 계획 단계에서 개입한다.
- **차이**: 결과물은 한 편의 서술형 보고서다. 주장 하나하나를 노드로 쪼개 승인하거나 거절하는 단위가 없다. 가설의 반증 조건이나 반박 근거를 따로 다루는 칸도, 빈 칸(논리 공백)을 알려 주는 기능도 없다. 사람이 개입하는 지점은 시작 전 계획 한 번이다.

### Elicit
- **하는 일**: 학술 논문 검색("up to 1,000 relevant papers"), 대량 데이터 추출, 체계적 문헌고찰의 스크리닝·추출 자동화, 연구 브리프 생성을 한다. 주장에는 "sentence-level citations"가 붙는다. 출처: [elicit.com](https://elicit.com/)
- **겹침**: 근거를 출처와 함께 구조화된 표로 모은다. 출처를 인용한 브리프를 만든다.
- **차이**: 학술 문헌에 특화되어 있다. 사람이 세운 가설 트리가 아니라 연구 질문 하나를 중심으로 돌아간다. 브리프에 들어갈 내용을 사람이 노드 단위로 승인하는 게이트가 없다.

### NotebookLM (Google)
- **하는 일**: 사용자가 올린 자료에만 근거해 답한다("source-grounding architecture"). 인라인 인용을 누르면 원문 해당 구절로 이동한다. 출처: [Google 블로그](https://blog.google/innovation-and-ai/products/notebooklm-goes-global-support-for-websites-slides-fact-check/). 현재 제품 페이지 notebooklm.google은 notebook.google("Gemini Notebook")로 리다이렉트된다. 이름이 바뀐 시점은 1차 출처로 확인하지 못했다.
- **겹침**: "확인된 자료만 인용"한다는 원칙이 Opportunity Brief의 "승인된 노드만 인용"과 같은 계열이다.
- **차이**: NotebookLM은 업로드된 자료 전체에 기대고, 그 자료를 사람이 검증했는지는 묻지 않는다. HunchTrail은 사람이 승인한 노드에만 기댄다. 가설·검증 항목 같은 추론 구조도, 반박 쪽 근거를 따로 찾는 장치도 없다.

## 2. 가설·실험 관리 도구

### Strategyzer Test Card와 Strategyzer 앱
- **하는 일**: Test Card는 가설("We believe that…"), 테스트, 지표, 판정 기준("We are right if…")의 4칸으로 실험 하나를 정의한다. Strategyzer 앱에서는 캔버스 스티키마다 가설·테스트·학습을 여러 개 달 수 있다. 가설 상태는 Valid / Invalid / Unknown 중 하나이고, 테스트는 지표와 성공 기준을 가진다. 출처: [Strategyzer 앱 안내](https://www.strategyzer.com/library/new-in-strategyzer-test-your-business-assumptions-directly-in-our-app), [Test Card 소개](https://www.strategyzer.com/blog/posts/2015/3/5/validate-your-ideas-with-the-test-card)
- **겹침**: HunchTrail과 가장 직접적으로 겹치는 방법론이다. 가설→검증 항목→판정 기준의 구조는 HunchTrail의 가설(반증 조건)→검증 항목(반박 기준)과 거의 같다.
- **차이**: 판정 기준은 "옳다면 이렇게 된다"는 지지 쪽으로 쓴다. 근거는 학습 메모 수준이고, 지지와 반박을 나란히 비교하는 매트릭스는 없다. 확인한 공식 안내에는 에이전트가 제안하고 사람이 승인하는 흐름이나 논리 공백 감지가 나오지 않는다. 출발점이 관찰이 아니라 비즈니스 모델 캔버스다.

### Opportunity Solution Tree(Teresa Torres)와 Vistaly
- **하는 일**: OST는 결과(Outcome)→기회(Opportunity)→해결책(Solution)→가정 테스트(Assumption test)로 이어지는 트리다. 가장 위험한 가정부터 테스트하고, 그 결과로 아이디어를 버리거나 다듬는다. 출처: [Product Talk](https://www.producttalk.org/opportunity-solution-trees/). Vistaly는 AI로 고객 인터뷰에서 니즈와 페인을 뽑아 OST 캔버스를 만든다. 카드마다 "verbatim quotes you can audit"이 붙고, MCP로 Claude·ChatGPT·Cursor와 연결된다. 출처: [vistaly.com](https://www.vistaly.com/)
- **겹침**: 구조로는 가장 가까운 사례다. 루트에서 시작해 잎에서 검증하는 트리 형태, AI가 노드를 제안한다는 점, 카드마다 출처를 남긴다는 점, 에이전트(MCP)와 연동된다는 점이 겹친다.
- **차이**: OST의 루트는 이미 정해진 비즈니스 결과 지표이고, 재료는 고객 인터뷰다. 기존 제품팀의 디스커버리를 위한 도구다. HunchTrail의 루트는 아직 사업이 없는 상태의 출발 관찰이고, 그 위에 관점이라는 층이 하나 더 있다. 가설에 반증 조건을 꼭 적게 하는 규칙, 지지·반박 근거 매트릭스, AI 제안 카드를 승인 대기 상태로 묶어 두는 게이트는 Vistaly 공식 페이지에서 확인되지 않았다.

### A/B 실험 플랫폼 (GrowthBook, Optimizely 등)
- 이미 있는 제품의 변경을 통계적으로 검증하는 도구다. 신사업 탐색 단계에서는 검증할 트래픽이 없으므로 겹치는 부분이 거의 없다. 공식 문서를 확인하지 않았으므로 범주 수준의 판단으로만 남긴다.

## 3. 화이트보드·문서 도구

### Miro AI
- **하는 일**: 캔버스 전체를 프롬프트 맥락으로 쓰고("Use your entire canvas as a prompt"), 팀 맥락을 아는 AI 에이전트(Sidekicks)와 여러 단계 AI 워크플로(Flows)를 제공한다. 리서치 종합용 플레이북과 Slack·Jira 연동도 있다. 출처: [miro.com/ai](https://miro.com/ai/)
- **겹침**: AI가 캔버스 위에 구조를 만든다. 리서치를 종합한다.
- **차이**: 형식이 자유로운 범용 캔버스다. 노드 타입(관찰·관점·가설·검증 항목·근거)이나 그 사이의 규칙이 없어서 논리 공백을 판정할 기준이 없다. AI가 만든 것을 승인하는 상태도, 승인된 것만 인용하는 산출물도 없다. Notion AI 같은 문서 도구도 같은 범주로 본다(1차 출처 미확인).

## 4. 구조적으로 더 가까운 사례

### Analysis of Competing Hypotheses (ACH, Richards Heuer, CIA)
- **하는 일**: 가설을 열에, 근거를 행에 놓고, 각 칸에 그 근거가 가설과 맞는지 맞지 않는지를 표시한다. 가설은 반증하는 방향으로 평가하고, 맞지 않는 근거가 가장 많은 가설부터 버린다. 모든 가설과 똑같이 맞는 근거는 진단력(diagnosticity)이 없다고 본다. 출처: Heuer, *Psychology of Intelligence Analysis* 8장, [cia.gov PDF](https://www.cia.gov/resources/csi/static/Pyschology-of-Intelligence-Analysis.pdf). 8장 본문은 직접 읽지 못했고, 요약은 [Wikipedia](https://en.wikipedia.org/wiki/Analysis_of_competing_hypotheses) 같은 2차 출처를 바탕으로 했다.
- **겹침**: "반박 우선"과 근거 매트릭스의 원형이다. HunchTrail의 근거 매트릭스(검증 항목별 지지·반박)와 가설의 반증 조건은 ACH의 생각을 그대로 잇는다.
- **차이**: ACH는 분석가 혼자 쓰는 수작업 방법론이다. 에이전트가 근거를 찾아 제안하는 흐름, 승인 게이트, 트리 구조(관점→가설→검증 항목)가 없다. 또 ACH는 경쟁하는 가설들을 한 매트릭스에서 맞비교하지만, HunchTrail의 매트릭스는 검증 항목별로 지지와 반박을 나눈다. 비판도 있다. 가설을 처음 세우는 단계를 소홀히 다루고, 편향을 줄인다는 실증 근거가 약하다는 것이다([Dhami et al. 2019](https://strathprints.strath.ac.uk/69049/)).

### Kialo
- **하는 일**: 논제(thesis) 하나를 루트로 두고 찬성(pro)·반대(con) 주장을 트리로 쌓는다. 각 주장에도 다시 찬반이 달린다. 출처: [Kialo Edu 지원 문서](https://support.kialo-edu.com/hc/articles/360034739892), [kialo.com/about](https://www.kialo.com/about)
- **겹침**: 지지와 반박을 같은 무게의 일급 구조로 다루는 트리라는 점이 HunchTrail의 근거 매트릭스와 닮았다.
- **차이**: 여러 사람이 토론하는 도구다. 출처나 근거 강도, 검증 항목, 반증 조건이 없고, AI 제안과 승인 흐름도 없다. 사업 기회 문서로 이어지지도 않는다.

## 종합

**HunchTrail이 새롭지 않은 부분**
- 가설 → 검증 → 판정이라는 뼈대 (Strategyzer Test Card, OST의 가정 테스트)
- 트리 형태의 탐색, AI가 카드를 만들고 출처를 붙이는 방식, 에이전트 연동 (Vistaly)
- 반박 우선과 지지·반박 매트릭스라는 발상 (ACH, Kialo)
- 확인된 자료만 인용하는 문서 생성 (NotebookLM, Elicit의 문장 단위 인용)

**HunchTrail이 다른 부분 (조사한 범위의 공식 자료에서 같은 조합을 찾지 못함)**
1. **사람 승인 게이트를 노드 단위로 둔다.** 에이전트가 낸 노드는 승인 대기 상태로 남고, 사람이 확정한다. Opportunity Brief는 승인된 노드만 인용한다. 다른 도구는 AI 결과를 곧바로 산출물로 쓰거나(deep research, Elicit), 근거를 업로드된 자료 전체에 둔다(NotebookLM).
2. **반증 조건과 반박 근거를 필수 칸으로 강제하고, 비어 있으면 논리 공백으로 표시한다.** ACH의 반증 원칙을 도구의 데이터 모델과 감지 기능으로 옮긴 형태인데, 이렇게 구현한 사례는 이번 조사에서 찾지 못했다.
3. **루트가 사업 지표나 고객 인터뷰가 아니라 출발 관찰이고, 그 아래에 관점이라는 층이 있다.** 사업이 아직 없는 0단계 신사업 탐색에 맞춘 구조로, 기존 제품 디스커버리용인 OST·Vistaly와 다르다.
4. **Claude Code나 Codex 같은 범용 코딩 에이전트가 제안자 역할을 한다.** 도구 안에 AI가 내장된 형태가 아니라, 외부 에이전트가 노드를 제안하는 작업 공간이다. 다만 Vistaly도 MCP로 에이전트와 연결하므로, 이 점만으로는 강한 차별점이 되기 어렵다.

**주의할 점**
- 차별점은 개별 기능이 아니라 이 요소들의 조합과 강제 규칙에 있다. 기능 하나하나는 거의 모두 기존 도구에 이미 있다.
- 가장 가까운 경쟁 사례는 Vistaly(OST + AI + MCP)다. Vistaly가 승인 상태나 반박 근거 칸을 추가하면 차이가 크게 줄어든다.
- ACH에 대한 비판(가설을 세우는 단계 소홀, 편향 감소 효과의 실증 부족)은 HunchTrail의 "반박 우선" 주장에도 똑같이 적용될 수 있다. 검증 기준을 정할 때 고려해야 한다.
