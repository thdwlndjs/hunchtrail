'use strict';
// 시안의 예시 데이터. 처음 실행할 때와 "예시 데이터로 되돌리기"에서만 쓴다.
const mk = (id, kind, parent, title, fields, o) =>
  Object.assign({ id, kind, parent, title, fields: fields || {}, origin: 'human', status: 'accepted', prov: { by: 'human' } }, o || {});
const S = { origin: 'sample', prov: { by: 'sample' } };

function sampleNodes() {
  return [
    mk('s', 'seed', null, '해상 연결성 변화', { main: '해상 상시 연결이 새로운 서비스를 가능하게 할까?' }),
    mk('p1', 'perspective', 's', '선원 생활 변화', { main: '연결성 · 복지 · 접근성' }),
    mk('p2', 'perspective', 's', '선박 운영비', { main: '유지관리 · 인력 · 비용', why: '선주가 가장 직접적으로 체감하는 비용 항목' }),
    mk('p3', 'perspective', 's', '원격 설비 관리', { main: '장애 대응 · 작업 가능성' }),
    mk('h1', 'hypothesis', 'p1', '선원 대상 유료 서비스 수요가 있다', { main: '선원 복지 예산으로 유료 연결 서비스를 구매할 선사가 있다', falsify: '선사 5곳 중 복지 예산 증액 의향 1곳 이하' }, S),
    mk('h2', 'hypothesis', 'p2', '원격 정비가 출장·대응 비용을 줄인다', { main: '원격 진단으로 현장 출동 횟수와 비용이 줄어든다', link: '선주가 가장 직접 체감하는 비용이라 원격 전환 동기가 된다', falsify: '연 절감액 < 도입·구독 비용' }, S),
    mk('h3', 'hypothesis', 'p3', '상시 점검 서비스에 지불 의사가 있다', { main: '연결 가능한 장비에 대해 상시 점검 구독 수요가 있다' }, S),
    mk('q1', 'question', 'h1', '기존 선원 복지 서비스 경쟁 분석', { main: '공급사 · 가격 · 고객 사례 조사' }, S),
    mk('q2', 'question', 'h2', '유지관리 계약·비용 구조', { main: '인건비 · 출동비 · 계약 구조 확인', source: '선박관리사 계약서 샘플' }, S),
    mk('e1', 'evidence', 'q2', '예시: 선박관리사 정비 계약 구조', { main: '출동비가 정비 비용의 상당 부분을 차지한다는 예시 데이터', num: '정비비 중 출동비 비중 (예시 수치)', source: '예시 데이터(실제 조사 아님)', link: '출동비 비중이 크면 원격 정비의 절감 여지가 커진다', limit: '예시 데이터라 실제 비중은 미확인' }, Object.assign({ stance: 'supports' }, S)),
    mk('e2', 'evidence', 'q2', '예시: 원격 진단 도입 사례', { main: '원격 진단 도입 후 현장 출동이 줄었다는 사례', source: '예시 데이터(실제 조사 아님)' }, Object.assign({ stance: 'supports' }, S)),
  ];
}

function emptyBrief() {
  return { title: '', s: ['', '', '', '', '', '', ''], pitch: '', updated: '', atMut: 0 };
}

function sampleBrief() {
  return {
    title: '선박 원격 운영 서비스',
    s: [
      '(예시) 선박 유지관리 비용 문제는 예시 데이터로만 확인돼요. 실제 조사가 아니에요.',
      '확인 가능한 정량 근거 없음',
      '확인 가능한 정량 근거 없음',
      '확인 가능한 정량 근거 없음',
      '확인 가능한 정량 근거 없음',
      '시장 근거 부족 (예시 데이터 단계)',
      '(예시) 원격 정비가 출장·대응 비용을 줄이는지 추가 검증이 필요해요.',
    ],
    pitch: '(예시) 해상 통신 인프라 발전으로 선박 유지관리의 일부를 원격으로 전환할 가능성이 있다. 실제 근거는 아직 없다.',
    updated: '', atMut: 0,
  };
}

module.exports = { sampleNodes, sampleBrief, emptyBrief, mk };
