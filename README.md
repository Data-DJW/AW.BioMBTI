# HBTI · 건강 행동 유형 검사 (가칭)

쉬운 질문으로 "나도 몰랐던" 생활 패턴을 찾아주고 30일 플랜을 주는 설문 페이지.
유형은 성격이 아니라 **지금 상태**이며, 30일 뒤 재검사로 변화를 확인한다.

## 구조

```
public/
  index.html                 화면 뼈대 + 스타일
  js/engine.js               점수·규칙 엔진 (순수 함수, 테스트 대상)
  js/app.js                  화면 흐름 (인트로 → Bio → 미리보기 → 핵심 20문항 → 결과 → 심화)
  js/firebase.js             Analytics 이벤트 + 동의 시 Firestore 저장
  firebase-config.js         Firebase 웹 설정 (공개 값)
  data/hbti/
    questions.bio.json       Bio 입력 + 직업별 꼬리 질문
    questions.core.json      고정 20문항 + 축 설정 (version 필드)
    questions.followups.json 심화 꼬리 질문 규칙 (최대 12개)
    types.json               16유형: 별명, 설명, 첫 번째 레버, 운동 메이트
    insights.json            인사이트 규칙 + 근거 등급 + 출처
    recommendations.json     플랜 행동, 음식 더하기/줄이기, 영양제 규칙
    safety.json              상담 권유, 영양제 안전 게이트, 고정 문구
    summary.json             결과 화면 문구 (패턴, 잘하는 것, 바꾸면 좋은 것)
tests/engine.test.mjs        스펙 15장 필수 케이스 포함
```

조건식은 JSON으로 쓴다: `{"gte": ["$SJL", 1]}`, `{"all": [...]}`, `{"in": ["$a_f_sun", ["none", "lt30"]]}`.
`$이름`은 엔진이 만든 facts 값(예: `SJL`, `SD_avg`, `c11_idx`, `a_f_snore`, `letter_clock`).

## 테스트

```bash
node --test tests/*.test.mjs
```

배포 워크플로는 테스트를 통과해야 배포한다.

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

## 출시 전 확인할 것

- 상담 전화번호(1577-0199, 109), 국민건강영양조사 수치, 식약처 웰니스 제품 기준
- 계정 기능 도입 시: 로그인 기반 저장·재검사 푸시/이메일 알림, 계정 삭제 시 건강 데이터 삭제
- 저장소 이름과 Firebase 프로젝트 ID에 남아 있는 상표 표현 정리
