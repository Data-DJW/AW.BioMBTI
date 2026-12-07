# HBTI 유입 전략: 검색 + 입소문

## 1. 입소문(공유)으로 들어오는 길
| 장치 | 어떻게 퍼지나 |
|---|---|
| 유형별 공유 링크 `types/CODE.html` | 카톡·인스타에 링크를 보내면 **그 유형 전용 미리보기 이미지와 제목**이 뜬다(og:image). 누르면 유형 소개 → "나도 해 보기" |
| 친구 비교 `?vs=` | 친구가 검사를 끝내면 두 사람의 막대를 겹쳐 보여 준다. 받은 사람이 다시 다른 친구에게 보낸다 |
| 유형 카드 이미지(9:16) | 인스타 스토리용 |
| 운동 메이트 궁합 | 유형 페이지마다 "나와 잘 맞는 유형" 링크 → 친구 태그 유도 |
| 매달 다시 하기 | "12월의 할 일" → 다음 달 다시 와서 비교. 재방문이 곧 재공유 |

카카오톡 미리보기는 카카오 서버가 페이지의 og 태그를 읽어 만든다. 이미지가 바뀌었는데 예전 미리보기가 뜨면 [카카오 공유 디버거](https://developers.kakao.com/tool/debugger/sharing)에서 캐시를 지운다.

## 2. 검색으로 들어오는 길
- **크롤러가 읽을 수 있는 정적 HTML:** 첫 화면 안에 서비스 설명, 16유형 목록, 자주 묻는 질문이 HTML로 들어 있다. 자바스크립트가 돌면 앱으로 바뀐다.
- **유형별 정적 페이지 16개 + 목록 페이지:** "SMBR 유형", "규칙형 건강 유형" 같은 롱테일 검색을 받는다.
- **구조화 데이터(JSON-LD):** WebApplication, FAQPage.
- **sitemap.xml, robots.txt:** 대표 주소는 `https://aw-personal-bio-mbti.web.app`. GitHub Pages는 같은 내용이라 canonical로 대표 주소를 가리킨다.

## 3. 사람이 직접 해야 하는 등록 (5분)
1. [구글 서치 콘솔](https://search.google.com/search-console): 속성 추가 → `https://aw-personal-bio-mbti.web.app` → 소유 확인 → 사이트맵 `sitemap.xml` 제출
2. [네이버 서치어드바이저](https://searchadvisor.naver.com): 사이트 등록 → 소유 확인(HTML 메타 태그를 `public/index.html`의 `naver-site-verification` 자리에 넣고 배포) → 사이트맵 제출
3. [카카오 공유 디버거](https://developers.kakao.com/tool/debugger/sharing): 대표 주소와 유형 페이지 하나를 넣고 미리보기 확인

## 4. 앞으로
- 자체 도메인(예: hbti.kr): 공유 링크 신뢰도와 기억하기 쉬움.
- 카카오 공유 SDK: 앱 키가 필요하다. 받으면 "카톡으로 공유" 버튼을 붙인다.
- 블로그형 콘텐츠: "주말 시차란?", "30대 혈당 관리" 같은 글로 검색 유입을 늘린다.
