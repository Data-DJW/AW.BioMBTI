# AW.BioMBTI

누구나 참여할 수 있는 건강 MBTI 서베이 페이지.

- 사이트 파일: `public/` (질문은 `public/questions.js`, Firebase 설정은 `public/firebase-config.js`)
- 응답 저장: Firebase Firestore `responses` 컬렉션 (참여자는 추가만 가능, 조회는 콘솔에서)

## 배포
`main`에 푸시하면 자동으로 두 곳에 배포됩니다.

| 대상 | 주소 | 워크플로 |
|---|---|---|
| GitHub Pages | https://data-djw.github.io/AW.BioMBTI/ | `.github/workflows/deploy-pages.yml` |
| Firebase Hosting | https://aw-personal-bio-mbti.web.app | `.github/workflows/deploy-firebase.yml` |

Firebase 배포는 저장소 Secret `FIREBASE_SERVICE_ACCOUNT`가 있어야 동작합니다 (없으면 건너뜀).
Firebase 프로젝트: `AW-PERSONAL-BIO-MBTI` (ID `aw-personal-bio-mbti`, `.firebaserc`)
