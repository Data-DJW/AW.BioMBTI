// 검색·공유용 정적 페이지 생성: 유형 페이지 16개, 유형 목록, sitemap.xml, robots.txt
// 사용법: node scripts/build-pages.mjs  (데이터를 바꾸면 다시 실행하고 결과를 커밋)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(root, "public");
const load = (n) => JSON.parse(readFileSync(join(pub, "data/hbti", n + ".json"), "utf8"));
const types = load("types").types;
const core = load("questions.core");
const habits = load("habits").habits;

export const SITE = "https://aw-personal-bio-mbti.web.app";
const NAME = "HBTI 바이오해킹 검사";
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const AX = ["time", "move", "fuel", "mind"];
const LETTER_INFO = {
  R: ["규칙형", "매일 비슷한 시각에 자고 일어나고, 잠도 넉넉히 자요."], I: ["불규칙형", "자고 일어나는 시각이 들쭉날쭉하거나 잠이 모자란 편이에요."],
  A: ["활동형", "운동이나 걷기를 꾸준히 하고, 오래 앉아 있지 않아요."], S: ["좌식형", "앉아 있는 시간이 길고, 움직일 틈이 적은 편이에요."],
  B: ["균형형", "끼니와 채소·단백질을 챙기고, 술·담배는 멀리해요."], F: ["자유형", "끼니를 그때그때 해결하거나, 술·담배를 즐기는 편이에요."],
  C: ["여유형", "요즘 마음이 편한 편이고, 힘들 때 기댈 사람이 있어요."], T: ["긴장형", "요즘 걱정이나 스트레스가 많아 마음이 지쳐 있어요."]
};
// 글자마다 점수를 올리기 쉬운 대표 습관(실제 플랜은 내 답변으로 계산한다)
const LEVER = { I: "wake_anchor", S: "move_step", F: "protein_anchor", T: "stress_relief" };
const AREA_KO = { time: "시간", move: "활동", fuel: "식습관", mind: "마음" };
// 예전 유형 코드: 공유된 옛 링크가 끊기지 않게 한다
// L/O 시절 코드는 목록으로, S/W 시절 코드는 같은 뜻의 새 코드로 보낸다
const OLD_LO = [];
for (const a of "LO") for (const b of "SW") for (const c of "MC") for (const d of "BG") OLD_LO.push(a + b + c + d);
const OLD_SW = [];
for (const a of "SW") for (const b of "MC") for (const c of "BG") for (const d of "RT") OLD_SW.push(a + b + c + d);
const modern = (old) => old.split("").map((c, i) => ({ 0: { S: "R", W: "I" }, 1: { M: "A", C: "S" }, 2: { B: "B", G: "F" }, 3: { R: "C", T: "T" } }[i][c])).join("");
const today = new Date().toISOString().slice(0, 10);

function page({ title, desc, path, og, body, jsonld }) {
  const up = "../"; // 유형 페이지는 모두 types/ 아래에 있다 (GitHub Pages 하위 경로에서도 동작)
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(title)}</title>
<meta name="description" content="${h(desc)}">
<link rel="canonical" href="${SITE}${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${h(title)}">
<meta property="og:description" content="${h(desc)}">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:image" content="${SITE}${og}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${h(title)}">
<meta name="twitter:description" content="${h(desc)}">
<meta name="twitter:image" content="${SITE}${og}">
<meta name="theme-color" content="#f7f3ee">
<link rel="icon" href="${up}icons/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}assets/pages.css">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : ""}
</head>
<body>
<header class="top"><a href="${up}" class="brand">HBTI <span>LAB</span></a><a href="${up}types/" class="toplink">16가지 유형</a></header>
<main>
${body}
</main>
<footer class="foot"><p>HBTI는 의학적 진단이 아니에요. 내 생활 습관을 돌아보고 바꿔 보는 참고용이에요.</p><p><a href="${up}">검사하러 가기</a> · <a href="${up}types/">16가지 유형 보기</a> · <a href="${up}privacy.html">개인정보 처리방침</a></p></footer>
</body>
</html>
`;
}

function typePage(code) {
  const t = types[code];
  const title = `${code} ${t.nickname} | 바이오해킹 유형 HBTI`;
  const desc = `${code} ${t.nickname}: ${t.desc} 내 건강 습관 점수와 3개월 플랜을 무료로 확인해 보세요.`;
  const letters = code.split("").map((c, i) => {
    const [name, info] = LETTER_INFO[c];
    return `<li><b class="lt">${c}</b><div><strong>${h(core.axes[AX[i]].name)} · ${h(name)}</strong><p>${h(info)}</p></div></li>`;
  }).join("");
  // 이 유형이 점수를 올리기 쉬운 영역: 두 번째(아쉬운 쪽) 글자
  const weak = code.split("").map((c, i) => [c, AX[i]]).filter(([c, k]) => c !== core.axes[k].letters[0]);
  const levers = (weak.length ? weak : [["", "move"]]).slice(0, 3).map(([c, k]) => {
    const hb = habits[LEVER[c] || "keep_strength"];
    return `<li><b>${h(AREA_KO[k])}</b> · ${h(hb.title.replace(/\{[^}]+\}/g, "정해진 시각"))}</li>`;
  }).join("");
  const body = `
<section class="hero">
  <p class="eyebrow">바이오해킹 유형</p>
  <h1><span class="code">${code}</span><br>${h(t.nickname)}</h1>
  <p class="lead">${h(t.desc)}</p>
  <a class="cta" id="cta" href="../?from=${code}">나도 검사하기 · 무료 5분</a>
  <p class="note" id="vs-note" hidden>친구의 유형이에요. 나도 검사를 마치면 둘을 비교해 드려요.</p>
</section>
<section class="card">
  <h2>${code}의 네 글자</h2>
  <ul class="letters">${letters}</ul>
</section>
<section class="card">
  <h2>${weak.length ? "3개월 동안 점수를 올리기 쉬운 곳" : "이 유형이 3개월 동안 지키면 좋은 것"}</h2>
  <ul>${levers}</ul>
  <p class="muted">실제 플랜은 내 답변(일어나는 시각, 운동량 등)으로 점수를 다시 계산해서, 가장 많이 오르는 습관을 한 달에 하나씩 골라 드려요.</p>
</section>
<section class="card">
  <h2>유형은 타고나는 게 아니라 지금 습관이에요</h2>
  <p>HBTI는 잠, 움직임, 식사, 마음 습관으로 건강 습관 점수(100점)와 유형을 알려 줘요. 피로, 브레인포그, 집중력처럼 신경 쓰이는 컨디션을 고르면 거기에 맞는 습관부터 골라 드려요. 3개월 뒤 다시 하면 점수와 유형이 얼마나 바뀌었는지 볼 수 있어요.</p>
  <a class="cta ghost" href="../?from=${code}">내 점수 알아보기</a>
</section>
<script>
// 친구 비교 링크(?vs=)로 들어왔으면 검사 링크에 그대로 넘긴다
(function () {
  var vs = new URLSearchParams(location.search).get("vs");
  if (!vs || !/^[RIASBFCT.0-9]+$/.test(vs)) return;
  document.querySelectorAll('a[href^="../?from="]').forEach(function (a) { a.href += "&vs=" + encodeURIComponent(vs); });
  document.getElementById("vs-note").hidden = false;
  document.getElementById("cta").textContent = "친구와 비교하기 · 무료 5분";
})();
</script>`;
  const jsonld = {
    "@context": "https://schema.org", "@type": "WebPage", name: title, description: desc, url: `${SITE}/types/${code}.html`,
    isPartOf: { "@type": "WebSite", name: NAME, url: SITE }
  };
  return page({ title, desc, path: `/types/${code}.html`, og: `/og/${code}.png`, body, jsonld });
}

function indexPage() {
  const groups = [["R", "규칙형(R)으로 시작하는 유형"], ["I", "불규칙형(I)으로 시작하는 유형"]];
  const body = `
<section class="hero">
  <p class="eyebrow">HBTI 16가지 바이오해킹 유형</p>
  <h1>나는 어떤 건강 유형일까?</h1>
  <p class="lead">시간(R/I), 활동(A/S), 식습관(B/F), 마음(C/T) 네 가지로 지금 습관을 16가지 유형으로 나눠요. 건강 습관 점수(100점)와 3개월 플랜도 함께 알려 드려요.</p>
  <a class="cta" href="../">무료로 검사하기 · 5분</a>
</section>
${groups.map(([L, label]) => `
<section class="card">
  <h2>${label}</h2>
  <ul class="tlist">${Object.entries(types).filter(([c]) => c[0] === L).map(([c, t]) => `
    <li><a href="${c}.html"><b>${c}</b><span>${h(t.nickname)}</span><small>${h(t.desc)}</small></a></li>`).join("")}
  </ul>
</section>`).join("")}`;
  return page({
    title: "16가지 바이오해킹 유형 | HBTI", desc: "HBTI 16가지 유형을 한눈에 보세요. 잠·운동·식사·마음 습관으로 내 유형과 건강 습관 점수, 3개월 플랜을 무료로 알아보세요.",
    path: "/types/", og: "/og/default.png", body,
    jsonld: { "@context": "https://schema.org", "@type": "CollectionPage", name: "16가지 바이오해킹 유형", url: `${SITE}/types/` }
  });
}

mkdirSync(join(pub, "types"), { recursive: true });
for (const code of Object.keys(types)) writeFileSync(join(pub, "types", `${code}.html`), typePage(code));
for (const code of OLD_LO) writeFileSync(join(pub, "types", `${code}.html`), `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>유형 기준이 바뀌었어요 | HBTI</title><meta http-equiv="refresh" content="3; url=./"><link rel="canonical" href="${SITE}/types/">
<link rel="stylesheet" href="../assets/pages.css"></head>
<body><main><section class="card"><h1>유형 기준이 새로워졌어요</h1><p>${code}는 예전 기준의 유형이에요. 이제는 시간·활동·식습관·마음 네 글자로 나눠요. 잠시 뒤 새 유형 목록으로 넘어가요.</p><p><a href="./">새 16가지 유형 보기</a> · <a href="../">다시 검사하기</a></p></section></main></body></html>
`);
for (const code of OLD_SW) {
  const to = modern(code);
  if (types[code]) continue; // 새 코드와 겹치면 새 페이지가 우선
  writeFileSync(join(pub, "types", `${code}.html`), `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${to}로 이름이 바뀌었어요 | HBTI</title><meta http-equiv="refresh" content="0; url=${to}.html"><link rel="canonical" href="${SITE}/types/${to}.html">
<link rel="stylesheet" href="../assets/pages.css"></head>
<body><main><section class="card"><h1>${code} → ${to}</h1><p>유형 글자가 바뀌었어요. <a href="${to}.html">${to} 유형 보기</a></p></section></main></body></html>
`);
}
writeFileSync(join(pub, "types", "index.html"), indexPage());

// 메인 페이지의 정적 유형 목록(검색 로봇용)도 새 유형으로 맞춘다
const idxPath = join(pub, "index.html");
const list = Object.entries(types).map(([c, t]) => `<li><a href="types/${c}.html">${c} · ${h(t.nickname)}</a></li>`).join("");
writeFileSync(idxPath, readFileSync(idxPath, "utf8").replace(/<ul id="seo-types">[\s\S]*?<\/ul>/, `<ul id="seo-types">${list}</ul>`));

const urls = ["/", "/types/", ...Object.keys(types).map((c) => `/types/${c}.html`)];
writeFileSync(join(pub, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${SITE}${u}</loc><lastmod>${today}</lastmod><changefreq>${u === "/" ? "weekly" : "monthly"}</changefreq><priority>${u === "/" ? "1.0" : "0.7"}</priority></url>`).join("\n")}
</urlset>
`);
writeFileSync(join(pub, "robots.txt"), `User-agent: *
Allow: /

Sitemap: ${SITE}/sitemap.xml
`);
console.log(`built ${Object.keys(types).length} type pages, index, sitemap (${urls.length} urls), robots`);
