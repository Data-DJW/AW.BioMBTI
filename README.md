# HBTI · 건강 행동 유형 검사 (가칭)

쉬운 질문으로 "나도 몰랐던" 생활 패턴을 찾아주고 30일 플랜을 주는 설문 페이지.
유형은 성격이 아니라 **지금 상태**이며, 30일 뒤 재검사로 변화를 확인한다.

## 구조

```
public/
  index.html                 화면 뼈대 + 스타일
  js/engine.js               점수·규칙 엔진 (순수 함수, 테스트 대상)
  js/app.js                  화면 흐름: 서론(3단계 안내) → 본론(챕터 페이지) → 결론(30일 할 일 + 결과지)
  js/firebase.js             Analytics 이벤트 + 동의 시 Firestore 저장
  firebase-config.js         Firebase 웹 설정 (공개 값)
  data/hbti/
    questions.bio.json       Bio 입력 + 직업별 꼬리 질문
    questions.core.json      핵심 24문항 + 네 글자 설정 + 몸 시계 배지 (version 필드)
    modules.json             정밀 결과지 6개 영역: 질문, 점수 가중치, 추천 행동
    labs.json                건강검진 수치 기준 (혈압·혈당·지질·비타민D, 대사증후군)
    types.json               16유형: 별명, 설명, 첫 번째 레버, 운동 메이트
    insights.json            인사이트 규칙 + 근거 등급 + 출처
    recommendations.json     행동(영역·효과·난이도·성공 기준·타임라인), 음식 더하기/줄이기, 영양제
    safety.json              상담 권유, 영양제 안전 게이트, 고정 문구
    summary.json             결과 화면 문구 (패턴, 잘하는 것, 바꾸면 좋은 것)
    cohort.json              또래 비교용 공식 통계(국민건강영양조사 등, 출처 포함)
    lifestage.json           나이대별 건강 포인트
    screenings.json          나이·성별별 국가 암검진·예방접종
  types/                     유형 페이지 16개 + 목록 (검색·공유용, 자동 생성)
  og/                        공유 미리보기 이미지 1200×630 (자동 생성)
  icons/, manifest.json      앱 아이콘, 홈 화면 추가
  sitemap.xml, robots.txt    검색엔진용 (자동 생성)
scripts/
  build-pages.mjs            유형 페이지·sitemap·robots 생성
  render-og.mjs              미리보기 이미지·아이콘 생성 (Playwright 필요)
docs/
  research.md                참여 심리·나이대별 건강 데이터 조사
  growth-seo.md              검색·입소문 유입 전략, 사람이 해야 할 등록
  business-model.md          수익 모델(성격검사 서비스 벤치마크)
  privacy.html               개인정보 처리방침 (삭제 요청 방법 포함)
tests/engine.test.mjs        스펙 15장 필수 케이스 + 가상 인물 360명 + 무작위 응답 1,000명 오류 0건
tests/sim/persona.mjs        가상 인물 생성기 (나이 6 × 성별 2 × 소득 3, 숨은 문제 정답지 포함)
tests/sim/run.mjs            시뮬레이션: 결과 오류 검사, 도움 점수, 재검사 안정성, 문항 기여도
tests/sim/report.mjs         나이·성별·소득·직업별 요약표
tests/sim/fuzz.mjs           무작위 응답(경계값 포함) 검사: 멈춤·빈칸·금지 표현·나이에 안 맞는 내용
tests/e2e/personas.mjs       브라우저에서 가상 인물이 끝까지 눌러 보고 화면 결과 = 엔진 결과, 화면 문장 말투까지 확인
tests/tone/lint.mjs          말투 검사: 어려운 말·번역투·AI 단골어·합쇼체·세대 갈리는 유행어
tests/tone/readers.mjs       가상 독자 검사: 나이·성별·소득별로 실제 보게 되는 문장에서 모를 말·깨진 조사 세기
docs/persona-test-report.md  가상 인물 테스트 보고서
docs/tone-guide.md           말투 가이드와 말투 점검 결과
```

유형 데이터(`types.json`)를 바꾸면 아래 두 개를 다시 실행하고 결과를 커밋한다. 테스트가 오래된 페이지를 잡아낸다.

```bash
node scripts/build-pages.mjs
```

```bash
node scripts/render-og.mjs
```

조건식은 JSON으로 쓴다: `{"gte": ["$SJL", 1]}`, `{"all": [...]}`, `{"in": ["$a_f_sun", ["none", "lt30"]]}`.
`$이름`은 엔진이 만든 facts 값(예: `SJL`, `SD_avg`, `c11_idx`, `a_f_snore`, `letter_time`, `chrono`).

## 네 글자 (core-2)

| 글자 | 이름 | 무엇을 보나 | 계산 |
|---|---|---|---|
| S / W | 시간: 규칙형 / 불규칙형 | 매일 비슷한 시각에 자고 깨는지, 잠이 충분한지 | 몸 기록(주말 시차·잠 시간) 50% + 문항(기상 일정, 몰아 자기, 낮잠, 잠드는 시간, 깨는 날, 개운함) 50%. 교대근무는 40점 이하 |
| M / C | 활동: 활동형 / 좌식형 | 운동, 걷기, 근력, 앉아 있는 시간 | 운동 점수(주 150분 = 60점) 50% + 하루 걷는 시간 50% + 앉아 있는 시간·근력 보정 |
| B / G | 식습관: 균형형 / 즉흥형 | 아침, 단백질, 야식, 채소·과일, 물 + 술·담배 | 식사 문항 평균에서 술·담배만큼 깎음: (100 − 점수) × 0.25 |
| R / T | 마음: 여유형 / 긴장형 | 버거움, 가라앉은 기분, 걱정, 기댈 사람 | 네 문항 평균 |

- 50점 이상이면 앞 글자. 40~60점은 '거의 반반'으로 표시한다.
- 화면에는 글자마다 양쪽 비율을 보여 준다(예: `S 70% · W 30%`). 유형 코드 아래 한 줄 요약은 `S70 · C55 · B64 · R73`.
- **HBTI 점수** = 네 글자 점수 평균(0~100). 규칙형·활동형·균형형·여유형 쪽일수록 높다.
- HBTI 점수 구간(`score_bands`): 65점 이상 "좋아요"(약 20%), 45점 이상 "보통이에요", 그 아래 "챙길 게 많아요"(약 30%).
- 가상 인물 3,600명 기준 앞 글자 비율: 규칙형 49%, 활동형 40%, 균형형 57%, 여유형 76%. 활동형은 국민건강영양조사 2023(유산소 신체활동 52.5%, 걷기 44.5%)에 맞췄다.
- 아침형/저녁형(몸 시계)은 성향이라 좋고 나쁨이 없어서 글자에서 뺐다. 결과 카드에 배지(🐦 아침형 / 🦉 저녁형)로만 보여 준다.
- 걷기(`d_walk`), 술(`f_alcohol`), 물(`d_water`), 기분(`f_mood`), 걱정(`d_anxiety`), 기댈 사람(`d_social`)은 정밀 영역에서 핵심으로 옮겼다. id는 그대로라 영역 점수·인사이트 조건은 바뀌지 않는다(`CORE_MOVED`).
- 예전(core-1, L/O로 시작하는 코드) 결과는 버전이 달라 재검사 비교를 하지 않고, 옛 유형 페이지는 새 목록으로 안내한다.

## 흐름

1. **서론**: 3단계 안내 (답하기 → 나를 알기 → 30일 할 일)
2. **본론**: 챕터 페이지. 답하면 다음 질문으로 자동 스크롤.
   - 기본 정보 → 시간 → 활동 → 식습관 → 마음 (핵심 검사, 챕터마다 유형 글자 하나씩 공개)
   - 갈림길: 여기서 결과 보기 / 정밀 결과지 받기
   - 정밀: 수면 → 활동·체력 → 영양 → 마음·스트레스 → 음주·흡연·카페인 → 몸 상태·예방관리
3. **결론**: 유형 카드, 종합·영역 점수, 나도 몰랐던 것, (상담 권유), 30일 할 일 3~5개, 하루 타임라인, 영역별 결과지, 영양제, 공유, 재검사
   - 할 일 우선순위 = 효과 × 근거 등급 × 영역 점수가 낮을수록 가중 ÷ 난이도 (+ 심각도 가산점)
   - 첫 화면에서 '오늘의 할 일'을 체크하면 달성률이 쌓이고, 재검사 때 비교에 쓴다.

## 테스트

```bash
node --test tests/*.test.mjs
```

가상 인물 시뮬레이션 (칸당 40명 = 1,440명) 과 요약표:

```bash
node tests/sim/run.mjs 40 1 /tmp/sim.json
```

```bash
node tests/sim/report.mjs /tmp/sim.json
```

무작위 응답 검사 (5,000명):

```bash
node tests/sim/fuzz.mjs 5000 1
```

말투 검사와 가상 독자 검사 (칸당 20명 = 720명):

```bash
node tests/tone/lint.mjs
```

```bash
node tests/tone/readers.mjs 20 1
```

브라우저 E2E (Playwright 필요, Firebase 요청은 모두 차단):

```bash
node tests/e2e/personas.mjs 6 1 390 2
```

배포 워크플로는 단위 테스트와 브라우저 E2E(3명)를 통과해야 배포한다.

## 배포

`main`에 푸시하면 자동으로 두 곳에 배포된다.

| 대상 | 주소 |
|---|---|
| GitHub Pages | https://data-djw.github.io/AW.BioMBTI/ |
| Firebase Hosting | https://aw-personal-bio-mbti.web.app |

Firestore 보안 규칙(`firestore.rules`)은 서비스 계정 권한 문제로 자동 배포가 안 되므로,
바꿀 때마다 Firebase 콘솔 → Firestore → 규칙 탭에 붙여넣는다.

## 저장 데이터 (동의한 경우만)

- `hbti_results`: 가명 pid, 유형 코드, 축 점수, 회복 게이지, 나이대·성별·직업 형태, 계절
- `hbti_answers`: 가명 pid, 원 답변 (단계별)
- `hbti_deletion_requests`: 삭제 요청한 가명 pid. 운영자가 콘솔에서 같은 pid의 `hbti_results`·`hbti_answers` 문서를 지운다.

## 출시 전 확인할 것

- 개인정보 처리방침의 보호책임자·연락처 기입, 법률 검토
- `firestore.rules`를 콘솔에 다시 붙여넣기 (삭제 요청 컬렉션 추가됨)

- 상담 전화번호(1577-0199, 109), 국민건강영양조사 수치, 식약처 웰니스 제품 기준
- 계정 기능 도입 시: 로그인 기반 저장·재검사 푸시/이메일 알림, 계정 삭제 시 건강 데이터 삭제
- 저장소 이름과 Firebase 프로젝트 ID에 남아 있는 상표 표현 정리
