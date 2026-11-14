# 현재 탐색 방식 가정의 웹 근거 확인

[#7](https://github.com/thdwlndjs/hunchtrail/issues/7)의 조사 결과다. 대상은 [#6](https://github.com/thdwlndjs/hunchtrail/issues/6) 결정 코멘트의 가정 26개(A1~A7, B1~B8, C1~C3, C5~C12)다. 세 갈래로 조사했다: (1) 실제 VoC, (2) 시장 흐름, (3) 현업·전문가 방법론.

## 판정 기준

- **지지**: 가정의 핵심 문장을 뒷받침하는 검증 가능한 출처가 있다. 출처가 기업 신사업 실무자를 직접 다루지 않으면 "간접"이라고 적는다.
- **반박**: 가정과 반대되는 검증 가능한 출처가 있다.
- **근거 부족**: 검증 가능한 출처가 없거나, 가정의 핵심 문장 중 일부만 뒷받침된다. 느낌·의도에 관한 행동 가정은 일화만 있으면 근거 부족으로 두고 인터뷰가 필요하다고 적는다.
- #6의 소유자 사례(n=1)는 근거로 세지 않았다.
- **직접 근거**는 핵심 사용자(기존 기업의 신사업·전략 실무자)를 대상으로 한 자료다. **대체 근거**는 다른 집단(스타트업, 개발자, 일반 지식노동자, 실험실 참가자)이나 AI 모델 자체를 대상으로 한 자료다. 이번 조사에서 직접 근거는 찾지 못했고, 모든 지지 판정은 대체 근거에 기댄다.

## 요약

| ID | 판정 | 핵심 근거 한 줄 | 출처 링크 |
|---|---|---|---|
| A1 | 지지(간접) | Stage-Gate는 아이디어 발굴원으로 고객의 목소리(VoC)와 시장·기술 신호를 함께 둔다. 150개 기업 조사에서도 VoC가 주요 발굴원이다. | [Cooper 2026](https://community.pdma.org/blogs/robert-cooper/2026/02/03/stage-gate-the-official-2026-version), [Cooper & Dreher 2010](https://users.rowan.edu/~jahan/hunter/ProjectLab%201%20Reading.pdf) |
| A2 | 근거 부족 | McKinsey는 모회사 자산 활용을 권하면서 "자산 활용 부족"을 흔한 실패 원인으로 꼽는다. 권장은 확인되지만 실무자가 실제로 그렇게 하는지는 확인되지 않는다. | [McKinsey](https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/building-new-businesses-how-incumbents-use-their-advantages-to-accelerate-growth) |
| A3 | 근거 부족 | 지식노동자의 75%가 업무에 AI를 쓴다(앞부분 지지). 조사 결과를 PPT·엑셀로 손으로 옮긴다는 근거는 없다. | [Microsoft WTI 2024](https://blogs.microsoft.com/blog/2024/05/08/microsoft-and-linkedin-release-the-2024-work-trend-index-on-the-state-of-ai-at-work/) |
| A4 | 지지(간접) | Stage-Gate는 게이트마다 요구하는 산출물을 따로 정한다. CAP(LG전자 내부 양식)은 외부에서 확인할 수 없다. | [Cooper 2026](https://community.pdma.org/blogs/robert-cooper/2026/02/03/stage-gate-the-official-2026-version) |
| A5 | 지지(간접) | Stage-Gate는 발굴(아이디에이션)을 앞에 두고 검토·사업성 검증을 뒤에 둔다. Steve Blank은 검증 없는 아이디에이션 행사를 "innovation theater"라 부른다. | [Cooper 2026](https://community.pdma.org/blogs/robert-cooper/2026/02/03/stage-gate-the-official-2026-version), [Blank 2019](https://steveblank.com/2019/10/15/between-a-rock-and-a-hard-place-organizational-and-innovation-theater/) |
| A6 | 근거 부족 | 시장 직관에서 출발한 탐색의 경로와 막히는 지점을 기록한 자료를 찾지 못했다. | — |
| A7 | 근거 부족 | 경영 도구·프레임워크를 쓴다는 조사는 있다. 막혔을 때 권위자 방법론을 여러 갈래로 적용한다는 행동 근거는 없다. | [Bain 2017](https://www.bain.com/insights/management-tools-and-trends-2017/) |
| B1 | 지지(간접) | RLHF로 학습한 모델은 사용자 견해에 맞추는 아첨 경향이 있다. 딥리서치 도구의 진술 중 상당수가 자기 인용 출처로 뒷받침되지 않는다. | [Sharma et al. 2024](https://arxiv.org/abs/2310.13548), [DeepTRACE 2025](https://arxiv.org/abs/2509.04499) |
| B2 | 지지(간접) | RCT에서 가설·검증을 훈련받은 창업자만 성과가 나아졌다. 훈련 없이는 가설을 반증 가능하게 쓰지 않는다는 뜻이다. | [Camuffo et al. 2020](https://pubsonline.informs.org/doi/10.1287/mnsc.2018.3249) |
| B3 | 근거 부족 | 보고 중 추론 연결을 되짚지 못하는지에 대한 VoC·연구를 찾지 못했다. 인터뷰가 필요하다. | — |
| B4 | 지지(간접) | 처음 본 예시에 고착된다(디자인 고착). ChatGPT를 쓰면 집단의 아이디어 다양성이 줄어든다. | [Jansson & Smith 1991](https://doi.org/10.1016/0142-694X(91)90003-F), [Meincke et al. 2025](https://mackinstitute.wharton.upenn.edu/2025/new-in-nature-chatgpt-decreases-idea-diversity-in-brainstorming/) |
| B5 | 지지(간접) | 지식노동자 319명 조사에서 AI를 쓰면 비판적 사고가 정보 검증·통합 쪽으로 옮겨 간다. 인용 정확도는 40~80%에 그친다. | [Lee et al. CHI 2025](https://www.microsoft.com/en-us/research/publication/the-impact-of-generative-ai-on-critical-thinking-self-reported-reductions-in-cognitive-effort-and-confidence-effects-from-a-survey-of-knowledge-workers/), [DeepTRACE 2025](https://arxiv.org/abs/2509.04499) |
| B6 | 지지 | Deloitte 호주가 지어낸 인용이 들어간 정부 보고서 대금 일부를 환불했다(2025). 미국 직장인의 약 40%가 지난 한 달 사이 "workslop"을 받았다. | [Fortune 2025](https://fortune.com/2025/10/07/deloitte-ai-australia-government-report-hallucinations-technology-290000-refund/), [HBR 2025](https://hbr.org/2025/09/ai-generated-workslop-is-destroying-productivity) |
| B7 | 지지(간접) | 지식노동자는 근무시간의 19%를 정보 탐색·수집에 쓴다. 유럽 특허의 약 36%는 쓰이지 않는다. | [McKinsey 2012](https://www.mckinsey.com/industries/technology-media-and-telecommunications/our-insights/the-social-economy), [PatVal-EU 2005](https://www.lem.sssup.it/projects/resfiles/Patval_Final_Report_July_2005FINAL.pdf) |
| B8 | 지지(간접, 약) | 실패 스타트업 회고 분석에서 실패 원인 1위는 "시장 수요 없음"(42%)이다. Blank은 검증 없는 아이디어를 "검증 안 된 추측"이라 비판한다. | [CB Insights](https://www.cbinsights.com/research/startup-failure-reasons-top/), [Blank 2019](https://steveblank.com/2019/10/15/between-a-rock-and-a-hard-place-organizational-and-innovation-theater/) |
| C1 | 지지(간접) | OpenAI 커뮤니티에 "대화가 섞여 찾을 수 없다"는 폴더·정리 요청이 다수 있다. OpenAI는 2024년 12월 Projects를 출시했다. | [OpenAI Community](https://community.openai.com/t/feature-request-folder-based-organization-for-chatgpt-conversations/672115), [VentureBeat 2024](https://venturebeat.com/ai/openai-launches-chatgpt-projects-letting-you-organize-files-chats-in-groups/) |
| C2 | 지지 | Anthropic은 Claude Code를 코딩 외 업무에 쓰는 사용자가 늘어서 Cowork를 만들었다고 밝혔다. Claude Code 세션의 13%는 분석·글쓰기다. | [TechCrunch 2026](https://www.techcrunch.com/2026/01/12/anthropics-new-cowork-tool-offers-claude-code-without-the-code/), [Anthropic 2026](https://www.anthropic.com/research/claude-code-expertise) |
| C3 | 근거 부족 | 반복 작업을 패키징하는 Agent Skills가 2025년에 출시됐다(시장 흐름과는 맞음). 잘 된 세션이 재현되지 않는다는 사용자 근거는 없다. | [Anthropic 2025](https://www.anthropic.com/news/skills) |
| C5 | 지지(간접) | HCI 연구(UIST 2023)는 선형 대화 구조가 비선형 탐색(브레인스토밍 등)을 방해한다고 보고하고 노드-링크 다이어그램으로 대안을 만들었다. | [Graphologue 2023](https://arxiv.org/abs/2305.11473) |
| C6 | 근거 부족 | 사람마다 에이전트 구성이 달라 검증 안 된 빈 영역이 생긴다는 자료를 찾지 못했다. | — |
| C7 | 근거 부족 | METR RCT에서 숙련 개발자가 AI를 쓰면 19% 느렸다(대체 근거). "구성 차이" 때문이라는 근거는 없다. | [METR 2025](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/) |
| C8 | 지지(간접) | workslop 한 건을 처리하는 데 평균 1시간 56분이 든다. AI 산출물을 검증하고 통합하는 일이 새 업무로 생긴다. | [HBR 2025](https://hbr.org/2025/09/ai-generated-workslop-is-destroying-productivity), [Lee et al. CHI 2025](https://www.microsoft.com/en-us/research/publication/the-impact-of-generative-ai-on-critical-thinking-self-reported-reductions-in-cognitive-effort-and-confidence-effects-from-a-survey-of-knowledge-workers/) |
| C9 | 근거 부족 | 프롬프트로 탐색 범위를 지정하면 아이디어 다양성이 크게 오른다(앞부분 지지). 매번 사람이 지시한다는 행동 근거는 없다. | [Meincke et al. 2024](https://papers.ssrn.com/abstract=4708466) |
| C10 | 지지(간접) | 멀티턴에서 LLM 성능이 평균 39% 떨어진다. 입력이 길어지면 성능이 불안정해진다. 모델은 빠진 내용을 잘 알아채지 못한다. | [Laban et al. 2025](https://arxiv.org/abs/2505.06120), [Chroma 2025](https://research.trychroma.com/context-rot), [AbsenceBench 2025](https://arxiv.org/abs/2506.11440) |
| C11 | 근거 부족 | 같은 근거를 산출물 형식별로 바꾸라고 턴마다 지시한다는 자료를 찾지 못했다. | — |
| C12 | 근거 부족 | 단계별로 나눠 지시하는 멀티턴은 성능을 떨어뜨린다(대체 근거). 실무자가 플로우를 알고 따르지만 느리다는 근거는 없다. | [Laban et al. 2025](https://arxiv.org/abs/2505.06120) |

반박 판정은 없다. 반대 방향의 자료는 A2(자산 활용은 권장되지만 실제로는 부족하다)와 A5(방법론은 가정을 처음부터 검증하라고 권한다)에서 보였다. 둘 다 처방이지 실제 행동의 관찰이 아니어서 반박으로 세지 않았다.

## ID별 상세

### A. 지금의 탐색 흐름

**A1 — 지지(간접)**
- 근거: Cooper의 Stage-Gate는 0단계(Discovery)에서 브레인스토밍, 디자인 씽킹, 민족지 조사 같은 발굴 도구를 쓴다고 정의한다([Cooper, PDMA 2026](https://community.pdma.org/blogs/robert-cooper/2026/02/03/stage-gate-the-official-2026-version)). Cooper & Dreher(2010)의 150개 기업 조사는 신제품 아이디어 발굴원 가운데 고객 문제를 찾는 VoC 방법과 리드 유저 방법을 효과적인 발굴원으로 다룬다([PDF 사본](https://users.rowan.edu/~jahan/hunter/ProjectLab%201%20Reading.pdf)). EIU·Oracle(2012) 조사에서는 경영진의 54%가 혁신 단서를 얻으려고 고객 피드백을 모으고, 53%가 고객 데이터에서 트렌드를 분석한다고 답했다([MarketingProfs 요약](https://marketingprofs.com/charts/2012/9513/state-of-innovation-in-todays-companies-and-role-of-tech)).
- 한계: 출발점이 "고객 불편"과 "시장 직관" 두 갈래라는 것은 방법론과 대체 조사로만 확인된다. "이 시장은 돈이 되겠다"는 직관에서 출발하는 비율을 잰 자료는 없다. 소유자 확신도가 "강"이므로 확인 행이 필요하다.

**A2 — 근거 부족**
- 근거: McKinsey 조사에서 리더 열에 아홉은 상업적 잠재력을 다 쓰지 못한 자산이 회사에 적어도 하나 있다고 답했다. McKinsey는 모회사의 자금·고객·데이터·IP·기술을 활용하라고 권하면서, 관료적 간섭과 모회사 자산 활용 부족을 흔한 실패 원인으로 꼽는다([McKinsey](https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/building-new-businesses-how-incumbents-use-their-advantages-to-accelerate-growth), [McKinsey 2023](https://www.mckinsey.com/capabilities/mckinsey-digital/our-insights/how-ceos-are-turning-corporate-venture-building-into-outsize-growth)).
- 한계: 자산을 활용하라는 권장은 확인되지만, 실무자가 탐색 중에 실제로 자산을 찾아 방향을 고른다는 관찰은 없다. 오히려 "활용이 부족하다"는 쪽의 신호이고, 이는 B7과 맞는다. 컨설팅사 자료라 표본과 문항이 공개되어 있지 않다.

**A3 — 근거 부족(앞부분은 지지)**
- 근거: Microsoft·LinkedIn Work Trend Index 2024(31개국 31,000명)에서 지식노동자의 75%가 업무에 AI를 쓰고, AI 사용자의 78%가 회사가 주지 않은 도구를 가져와 쓴다(BYOAI)([Microsoft 2024](https://blogs.microsoft.com/blog/2024/05/08/microsoft-and-linkedin-release-the-2024-work-trend-index-on-the-state-of-ai-at-work/)). McKinsey State of AI 2025는 AI로 매출 효과를 가장 많이 본 기능으로 전략·재무를 꼽는다([McKinsey 2025](https://www.mckinsey.com/capabilities/quantumblack/our-insights/the-state-of-ai-2025)).
- 대체 근거(시장 흐름): Anthropic은 2025년 10월 Agent Skills를 출시하면서 Excel·PowerPoint·Word·PDF 생성 스킬을 기본 제공했다([Anthropic](https://www.anthropic.com/news/skills)). Cowork 출시 보도에도 Claude Code로 슬라이드 덱을 만드는 사용 사례가 언급된다. AI 결과를 문서 형식으로 옮기는 수요가 있다는 간접 신호다.
- 한계: "웹 조사를 AI 대화로 시킨 뒤 결과를 PPT·엑셀로 옮긴다"는 작업 순서를 관찰한 자료가 없다. 국내 자료(대한상의 등)는 기업 단위 도입률이라 개인 작업 흐름을 말해 주지 않는다.

**A4 — 지지(간접)**
- 근거: Stage-Gate에서는 게이트마다 검토자가 받는 "게이트 산출물"이 정의되어 있다. 조사 결과, 재무 분석, 사업계획서(business case: 제품 정의, 포지셔닝, 재무, 다음 단계 계획) 등이다([Cooper, PDMA 2026](https://community.pdma.org/blogs/robert-cooper/2026/02/03/stage-gate-the-official-2026-version)). 단계마다 산출물이 다르다는 점은 표준 방법론에 반영되어 있다.
- 한계: 팀 공유 자료, 경영진 보고서, 엘리베이터 피치, 근거표처럼 구체적인 목록은 방법론으로는 확인되지 않는다. CAP은 LG전자 내부 양식이라 외부에서 확인할 수 없다.

**A5 — 지지(간접)**
- 근거: Stage-Gate는 0단계 발굴(아이디에이션) 다음에 검토(scoping)와 사업성 검증(business case)을 두는 순차 구조다([Cooper, PDMA 2026](https://community.pdma.org/blogs/robert-cooper/2026/02/03/stage-gate-the-official-2026-version)). Steve Blank은 대기업이 해커톤이나 디자인 씽킹 워크숍 같은 아이디에이션 활동을 하고도 검증으로 이어 가지 못하는 현상을 "innovation theater"라 부르며, 검증 안 된 추측이 오히려 잡음이 된다고 지적한다([Blank 2019](https://steveblank.com/2019/10/15/between-a-rock-and-a-hard-place-organizational-and-innovation-theater/)). HYPE 2025 조사에서는 응답자의 87%가 아이디어를 사업 성과로 옮기는 일을 혁신 파이프라인의 가장 큰 장애로 꼽았다([HYPE 2025](https://www.hypeinnovation.com/2025-state-of-corporate-innovation-report)).
- 반대 방향 방법론: McGrath & MacMillan의 Discovery-Driven Planning(HBR 1995)은 신사업 계획을 처음부터 검증할 가정 목록으로 다루고 체크포인트마다 검증하라고 권한다([HBR 1995](https://hbr.org/1995/07/discovery-driven-planning)). 이것은 처방이지 실제 행동의 관찰이 아니어서 반박으로 세지 않았다.
- 한계: 실무자가 실제로 아이디에이션과 검증을 따로 하는지를 잰 자료는 없다. HYPE는 솔루션 벤더의 조사다. 확신도가 "강"이므로 확인 행이 필요하다.

**A6 — 근거 부족**
- 시장 직관에서 출발해 자사 현황 → 선두 기업 → 시장 구조 → 강약점을 거쳐 막히는 경로를 기록한 VoC나 연구를 찾지 못했다. 인터뷰가 필요하다.

**A7 — 근거 부족**
- 근거: Bain Management Tools & Trends(2017)에 따르면 관리자들은 평균 7.5개의 경영 도구를 쓰고(2002년 16.1개), 1위는 전략 기획이다([Bain 2017](https://www.bain.com/insights/management-tools-and-trends-2017/)).
- 한계: 프레임워크를 쓴다는 것과 "막혔을 때 권위자의 관점을 여러 갈래로 적용해 합치거나 고른다"는 행동은 다르다. 이 행동을 다룬 자료는 없다. 2017년 이후 판은 찾지 못했다.

### B. 막히는 지점

**B1 — 지지(간접)**
- 근거: Anthropic 연구진은 RLHF로 학습한 다섯 개 어시스턴트(Claude, GPT-3.5/4, Llama 2)가 여러 과제에서 사용자 견해에 맞추는 아첨(sycophancy) 경향을 보이고, 사람과 선호 모델이 때로 정답보다 설득력 있는 아첨 답을 고른다고 보고했다([Sharma et al., ICLR 2024](https://arxiv.org/abs/2310.13548)). DeepTRACE(2025)는 딥리서치 도구의 진술을 하나씩 인용 출처와 대조했다. 인용 정확도는 40~80%였고, 일부 딥리서치 설정에서는 출처로 뒷받침되지 않는 진술이 74.6~97.5%였다([DeepTRACE](https://arxiv.org/abs/2509.04499)). 조직 압력이 걸린 의사결정 시나리오에서는 LLM이 실패한 사업부에 계속 자금을 배분하는 몰입 상승(escalation of commitment)을 보였다(평균 배분 68.95%)([Barkett et al. 2025](https://arxiv.org/abs/2508.01545)).
- 한계: "AI가 부족한 근거를 긍정적으로 메운다"는 모델 측 메커니즘은 뒷받침된다. 근거 인정 기준을 프롬프트에 적으면 이것이 줄어드는지, 사람이 매번 적어야 하는지는 직접 확인되지 않는다. DeepTRACE의 수치는 LLM 판정자를 쓴 단일 프리프린트에서 나왔다.

**B2 — 지지(간접)**
- 근거: Camuffo 등(Management Science 2020)의 RCT에서 가설을 세우고 검증하는 "과학적 접근"을 훈련받은 창업자는 대조군보다 매출이 높았고, 피벗이 더 정확했으며, 가망 없는 아이디어를 더 일찍 접었다. 2024년 SMJ 재현 연구(759개 기업, RCT 4건)도 같은 결과를 냈다([Camuffo et al. 2020](https://pubsonline.informs.org/doi/10.1287/mnsc.2018.3249), [IGL 요약](https://www.innovationgrowthlab.org/blog/confused-or-unimaginative-how-adoption-scientific-approach-improves-entrepreneurial)). 훈련하지 않으면 가설을 반증 가능한 형태로 다루지 않는다는 뜻이다.
- 한계: 대상이 초기 창업자이지 기업 신사업 실무자가 아니다. "희망 섞인 문장"이라는 표현 습관을 직접 관찰한 자료는 아니다.

**B3 — 근거 부족**
- 보고 중 "왜 이 결론인가"를 받았을 때 관찰·가설·근거의 연결을 되짚지 못하는지를 다룬 VoC나 연구를 찾지 못했다. 느낌과 경험에 관한 가정이라 인터뷰가 필요하다.

**B4 — 지지(간접)**
- 근거: 디자인 고착 연구(Jansson & Smith 1991)에서는 예시를 먼저 본 참가자가 그 예시의 특징을 반복했고, 예시를 쓰지 말라는 지시를 받아도 반복했다([Design Studies 1991](https://doi.org/10.1016/0142-694X(91)90003-F)). Meincke·Nave·Terwiesch(Nature Human Behaviour 2025)는 ChatGPT를 쓰면 개별 아이디어의 창의성은 오르지만 집단의 아이디어 다양성은 떨어진다고 보고했다(45개 비교 중 37개에서 유의)([Wharton Mack Institute](https://mackinstitute.wharton.upenn.edu/2025/new-in-nature-chatgpt-decreases-idea-diversity-in-brainstorming/)). Doshi & Hauser(Science Advances 2024, 작가 293명)도 같은 방향이다([PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC11244532)).
- 한계: 모두 실험실 과제다. 기업 신사업 탐색에서 처음 떠오른 관점에 갇히는지를 직접 잰 자료는 아니다.

**B5 — 지지(간접)**
- 근거: Microsoft Research·CMU의 지식노동자 319명 조사(사례 936건)에서 생성형 AI를 쓰면 비판적 사고가 정보 검증, 응답 통합, 작업 감독 쪽으로 옮겨 간다([Lee et al., CHI 2025](https://www.microsoft.com/en-us/research/publication/the-impact-of-generative-ai-on-critical-thinking-self-reported-reductions-in-cognitive-effort-and-confidence-effects-from-a-survey-of-knowledge-workers/)). 인용 정확도가 40~80%에 그치므로 약한 연결을 사람이 직접 찾아야 한다([DeepTRACE](https://arxiv.org/abs/2509.04499)).
- 한계: "가장 약한 연결"을 사람이 직접 읽어 찾는다는 구체적 행동은 관찰되지 않았다. 검증 부담이 사람에게 있다는 일반적 사실만 확인된다.

**B6 — 지지**
- 근거: Deloitte 호주는 AU$440,000 규모의 정부 보고서(2025년 7월)에 존재하지 않는 논문과 지어낸 판사 인용이 들어간 것이 드러나 대금 일부를 환불했다. 정정판에는 Azure OpenAI GPT-4o를 사용했다는 사실이 추가됐다([Fortune 2025](https://fortune.com/2025/10/07/deloitte-ai-australia-government-report-hallucinations-technology-290000-refund/), [The Register 2025](https://www.theregister.com/2025/10/06/deloitte_ai_report_australia/)). Stanford Social Media Lab·BetterUp 조사(미국 정규직 1,150명, 2025)에서 약 40%가 지난 한 달 사이 AI가 만든 저품질 결과물("workslop")을 받았다([HBR 2025](https://hbr.org/2025/09/ai-generated-workslop-is-destroying-productivity), [Axios 요약](https://www.axios.com/2025/09/24/ai-workslop-workplace-efficiency-study)).
- 한계: Deloitte는 전문 컨설팅 사례 한 건이고, 내부 검토는 원인을 AI가 아니라 사람의 실수로 돌렸다고 보도됐다. workslop 조사는 자기 보고이고 신사업 실무자에 한정되지 않는다.

**B7 — 지지(간접)**
- 근거: McKinsey Global Institute(2012)는 IDC 추정을 바탕으로 지식노동자가 근무시간의 19%를 정보 탐색·수집에 쓴다고 했다([McKinsey 2012](https://www.mckinsey.com/industries/technology-media-and-telecommunications/our-insights/the-social-economy)). PatVal-EU 조사(EPO 특허 9,017건)에서 특허의 35.9%가 쓰이지 않았다(대기업 37%)([PatVal 최종보고서 2005](https://www.lem.sssup.it/projects/resfiles/Patval_Final_Report_July_2005FINAL.pdf), [WIPO 발표](https://www.wipo.int/meetings/en/2004/statistics_workshop/presentations/statistics_workshop_gambardella.pdf)). McKinsey는 신사업 실패 원인으로 모회사 자산 활용 부족을 꼽는다(A2 참조).
- 한계: 19%라는 수치는 2012년 자료이고 원 출처가 IDC 추정이다. 널리 인용되는 "하루 1.8시간"은 원 보고서에서 확인되지 않는다는 지적이 있어 쓰지 않았다. 특허가 쓰이지 않는 것이 "찾지 못해서"인지는 PatVal이 말해 주지 않는다.

**B8 — 지지(간접, 약)**
- 근거: CB Insights의 실패 스타트업 회고 분석에서 실패 원인 1위는 "시장 수요 없음"(42%)이다([CB Insights](https://www.cbinsights.com/research/startup-failure-reasons-top/)). Blank은 기업의 아이디에이션 활동이 검증으로 이어지지 않으면 "검증 안 된 추측"만 남는다고 비판한다(A5 참조).
- 한계: CB Insights는 회고글에서 원인을 골라 센 것이라 통계 표본이 아니고, 발표 연도가 2014·2017·2021 판으로 엇갈린다. 대상도 스타트업이다. VOC, 도입 사례, 자사 조건 같은 질문이 "빠진 채" 남는다는 과정을 직접 관찰한 자료는 아니다. 확신도가 "강"이므로 확인 행이 필요하다.

### C. AI·에이전트 사용 방식

**C1 — 지지(간접)**
- 근거: OpenAI 커뮤니티 포럼에는 "비슷한 주제의 대화가 기록에서 뒤섞인다", "사이드바가 시간이 지나면 관리할 수 없게 된다"는 폴더·태그 요청 스레드가 여러 해에 걸쳐 수십 개 있다([예 1](https://community.openai.com/t/feature-request-folder-based-organization-for-chatgpt-conversations/672115), [예 2](https://community.openai.com/t/feature-request-organize-chats-into-folders-or-with-tags/1252319)). OpenAI는 2024년 12월 대화와 파일을 묶는 Projects를 출시했다([VentureBeat 2024](https://venturebeat.com/ai/openai-launches-chatgpt-projects-letting-you-organize-files-chats-in-groups/)).
- 한계: 일반 사용자의 VoC다. 대화가 흩어진다는 불편은 확인되지만, 그 결과 "탐색 상태를 이어가지 못한다"는 부분은 추론이다.

**C2 — 지지**
- 근거: TechCrunch(2026-01-12)는 Anthropic이 Claude Code를 코딩 외 업무에 쓰는 구독자가 늘어난 데서 착안해 Cowork를 만들었다고 보도했다([TechCrunch 2026](https://www.techcrunch.com/2026/01/12/anthropics-new-cowork-tool-offers-claude-code-without-the-code/)). Anthropic의 Claude Code 세션 분석(2025년 10월~2026년 4월)에서 세션의 13%가 분석·글쓰기를 만들었고, 글쓰기와 데이터 분석의 비중은 약 10%에서 20%로 늘었다([Anthropic 2026](https://www.anthropic.com/research/claude-code-expertise)). Anthropic의 법무·마케팅 등 비개발 조직도 Claude Code를 쓴다([Anthropic](https://www.anthropic.com/news/how-anthropic-teams-use-claude-code)).
- 한계: 모두 Anthropic 측 자료다. Codex 사용자에 대한 자료는 찾지 못했다. 신사업 실무자에 한정된 자료가 아니다.

**C3 — 근거 부족**
- 근거(시장 흐름): Anthropic은 2025년 10월 반복 가능한 작업 흐름을 지시문·스크립트·리소스 폴더로 묶는 Agent Skills를 출시했고, 2025년 12월 공개 표준으로 냈다([Anthropic](https://www.anthropic.com/news/skills)). 프롬프트 개발자 20명 인터뷰에서는 수십 개의 프롬프트를 반복해 다듬은 사람도 신뢰할 만한 멘탈 모델을 세우기 어려워했다([Liang et al. 2024](https://arxiv.org/abs/2409.12447)).
- 한계: 시장 흐름은 가정과 맞지만, "잘 된 세션을 다시 찾아 프롬프트를 긁어오지 않으면 품질이 재현되지 않는다"는 사용자 경험을 직접 보여 주는 자료가 아니다. 인터뷰 대상도 개발자다. 확신도가 "강"이라 확인 행이 필요하다.

**C5 — 지지(간접)**
- 근거: Graphologue(UIST 2023)는 형성 연구(10명)를 바탕으로 LLM 인터페이스의 긴 텍스트 응답과 선형 대화 구조가 브레인스토밍 같은 비선형 탐색을 방해한다고 보고하고, 응답을 노드-링크 다이어그램으로 바꾸는 대안을 만들었다([Jiang et al. 2023](https://arxiv.org/abs/2305.11473)).
- 한계: 연구자가 설계한 시스템의 동기 연구이고 표본이 작다(형성 10명, 평가 7명). 신사업 실무자가 "어디까지 펼쳤고 어디가 비었는지" 보지 못해 불편하다는 직접 VoC는 아니다.

**C6 — 근거 부족**
- 사람마다 프롬프트, 스킬, 훅 구성이 달라 검증 안 된 빈 영역이 생긴다는 자료를 찾지 못했다. 대한상의 관련 보도에 "상황에 맞게 프롬프트를 잘 쓰는 고급 사용자는 13.6%"라는 수치가 있었으나 원 조사를 확인하지 못해 쓰지 않았다.

**C7 — 근거 부족**
- 대체 근거: METR의 RCT(숙련 오픈소스 개발자 16명, 과제 246개)에서 AI를 쓴 과제가 19% 더 오래 걸렸다. 참가자들은 오히려 20% 빨라졌다고 믿었다. 시간이 늘어난 원인으로는 프롬프트 작성, 대기, 출력 검토가 꼽혔다([METR 2025](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)).
- 한계: AI를 쓰는지 여부의 효과를 잰 것이지 "구성 차이"의 효과를 잰 것이 아니다. 대상도 코딩 작업이다.

**C8 — 지지(간접)**
- 근거: workslop을 받은 사람은 한 건을 처리하는 데 평균 1시간 56분을 썼다고 답했다([HBR 2025](https://hbr.org/2025/09/ai-generated-workslop-is-destroying-productivity), [Axios](https://www.axios.com/2025/09/24/ai-workslop-workplace-efficiency-study)). 지식노동자 319명 조사에서 AI 출력을 검증·통합하는 일이 새 업무로 나타났다([Lee et al., CHI 2025](https://www.microsoft.com/en-us/research/publication/the-impact-of-generative-ai-on-critical-thinking-self-reported-reductions-in-cognitive-effort-and-confidence-effects-from-a-survey-of-knowledge-workers/)). McKinsey 2025에서는 AI가 기업 이익에 영향을 줬다고 답한 비율이 39%에 그친다([McKinsey 2025](https://www.mckinsey.com/capabilities/quantumblack/our-insights/the-state-of-ai-2025)).
- 한계: workslop은 남이 만든 결과물을 받은 경우이고, 자기가 쓴 에이전트 결과물을 다듬는 경우가 아니다. 시간 수치는 자기 보고다.

**C9 — 근거 부족(앞부분은 지지)**
- 근거: Meincke·Mollick·Terwiesch(2024)는 GPT-4에 주는 프롬프트에 따라 아이디어 다양성이 크게 달라지고, 단계별(chain-of-thought) 프롬프트가 인간 집단에 가까운 다양성을 낸다고 보고했다([SSRN 2024](https://papers.ssrn.com/abstract=4708466)). Terwiesch는 서로 다른 아이디어를 명시적으로 요청하라고 권한다.
- 한계: "탐색 공간을 명시하면 결과가 좋아진다"는 부분은 실험으로 뒷받침된다. "그 명시와 확장을 매번 사람이 지시한다"는 행동 부분은 자료가 없다.

**C10 — 지지(간접)**
- 근거: 15개 모델, 20만 건 이상의 시뮬레이션 대화에서 멀티턴의 성능이 단일턴보다 평균 39% 낮았다. 모델은 초기 턴에서 가정을 세우고 그 답에 과하게 기댄다([Laban et al. 2025](https://arxiv.org/abs/2505.06120)). Chroma는 18개 모델에서 입력이 길어질수록 단순 과제의 성능도 불안정해진다고 보고했다([Chroma 2025](https://research.trychroma.com/context-rot)). AbsenceBench(NeurIPS 2025)에서는 원문과 수정본을 함께 줘도 빠진 내용을 찾는 F1이 약 70%에 그쳤다([Fu et al. 2025](https://arxiv.org/abs/2506.11440)).
- 한계: 모두 벤치마크다. 실무자가 고쳐 쓰는 중에 앞 내용이 빠지는 일을 겪고 누락 금지를 따로 지시하는지는 관찰 자료가 없다. 장문 문서 편집 중 내용 손상을 다룬 DELEGATE-52(arXiv 2604.15597)는 2차 요약만 확인해 근거에서 뺐다.

**C11 — 근거 부족**
- 같은 근거를 피치, 근거표, 엑셀처럼 목적별 산출물로 바꾸는 지시를 턴마다 사람이 한다는 자료를 찾지 못했다. Agent Skills가 문서 형식 스킬을 기본 제공한다는 사실(A3)은 형식 변환 수요의 간접 신호일 뿐이다.

**C12 — 근거 부족**
- 대체 근거: 지시를 여러 턴에 나눠 주면 LLM 성능이 떨어진다([Laban et al. 2025](https://arxiv.org/abs/2505.06120)). 단계별 멀티턴 진행이 품질 면에서 불리하다는 신호다.
- 한계: 실무자가 탐색 플로우를 알고 실제로 따르는지, 느린 것이 멀티턴 때문인지는 행동·인식에 관한 가정이라 인터뷰가 필요하다.

## 검증 기준 표로 보낼 '미검증' 확인 행

근거 부족 판정:

- A2, A3, A6, A7, B3, C3, C6, C7, C9, C11, C12

간접 근거만 있고 소유자 확신도가 "강"인 가정:

- A1, A5, B8
