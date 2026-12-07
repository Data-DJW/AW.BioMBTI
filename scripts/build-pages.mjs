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
const recs = load("recommendations").items;

export const SITE = "https://aw-personal-bio-mbti.web.app";
const NAME = "HBTI 건강 행동 유형 검사";
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const AX = ["time", "move", "fuel", "mind"];
const LETTER_INFO = {
  S: ["규칙형", "매일 비슷한 시각에 자고 일어나고, 잠도 충분히 자요."], W: ["불규칙형", "자고 일어나는 시각이 들쭉날쭉하거나 잠이 부족한 편이에요."],
  M: ["활동형", "운동이나 걷기를 꾸준히 하고, 오래 앉아 있지 않아요."], C: ["좌식형", "앉아 있는 시간이 길고, 운동할 틈이 적은 편이에요."],
  B: ["균형형", "끼니를 잘 챙기고 물도 자주 마시고, 술·담배는 멀리해요."], G: ["즉흥형", "식사를 그때그때 정하거나, 술·담배를 즐기는 편이에요."],
  R: ["여유형", "요즘 마음이 편한 편이고, 힘들 때 기댈 사람이 있어요."], T: ["긴장형", "요즘 걱정이나 스트레스가 많아 마음이 지쳐 있어요."]
};
// 예전(core-1) 유형 코드: 공유된 옛 링크가 끊기지 않게 유형 목록으로 안내한다
const OLD_CODES = [];
for (const a of "LO") for (const b of "SW") for (const c of "MC") for (const d of "BG") OLD_CODES.push(a + b + c + d);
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
<footer class="foot"><p>HBTI는 의료 진단이 아니에요. 생활 습관을 돌아보는 참고용이에요.</p><p><a href="${up}">검사하러 가기</a> · <a href="${up}types/">16가지 유형 보기</a> · <a href="${up}privacy.html">개인정보 처리방침</a></p></footer>
</body>
</html>
`;
}

function typePage(code) {
  const t = types[code];
  const lever = recs[t.lever];
  const mate = types[t.mate];
  const title = `${code} ${t.nickname} | 건강 행동 유형 HBTI`;
  const desc = `${code} ${t.nickname}: ${t.desc} 나의 건강 유형과 이달의 할 일을 무료로 확인해 보세요.`;
  const letters = code.split("").map((c, i) => {
    const [name, info] = LETTER_INFO[c];
    return `<li><b class="lt">${c}</b><div><strong>${h(core.axes[AX[i]].name)} · ${h(name)}</strong><p>${h(info)}</p></div></li>`;
  }).join("");
  const body = `
<section class="hero">
  <p class="eyebrow">건강 행동 유형</p>
  <h1><span class="code">${code}</span><br>${h(t.nickname)}</h1>
  <p class="lead">${h(t.desc)}</p>
  <a class="cta" id="cta" href="../?from=${code}">나도 검사하기 · 무료 5분</a>
  <p class="note" id="vs-note" hidden>친구가 이 유형이 나왔어요. 검사를 마치면 둘을 비교해 드려요.</p>
</section>
<section class="card">
  <h2>${code}의 네 글자</h2>
  <ul class="letters">${letters}</ul>
</section>
<section class="card">
  <h2>이 유형이 가장 먼저 바꾸면 좋은 것</h2>
  <h3>${h(lever.title)}</h3>
  <p>${h(lever.action.replace(/\{[^}]+\}/g, "정해진 시각"))}</p>
  <p class="muted">실제 할 일은 내 답변(기상 시각, 운동량 등)에 맞춰 시각과 횟수까지 정해 드려요.</p>
</section>
<section class="card">
  <h2>같이 운동하면 좋은 유형</h2>
  <p><a href="${t.mate}.html"><b>${t.mate}</b> ${h(mate.nickname)}</a> · ${h(t.mate_reason)}</p>
</section>
<section class="card">
  <h2>유형은 성격이 아니라 지금 상태예요</h2>
  <p>HBTI는 잠, 운동, 식습관, 마음 같은 생활 습관으로 지금의 유형을 알려 줘요. 습관이 바뀌면 30일 뒤 유형도 바뀔 수 있어요. 모든 인사이트에는 근거 등급과 출처가 붙어 있어요.</p>
  <a class="cta ghost" href="../?from=${code}">내 유형 알아보기</a>
</section>
<script>
// 친구 비교 링크(?vs=)로 들어왔으면 검사 링크에 그대로 넘긴다
(function () {
  var vs = new URLSearchParams(location.search).get("vs");
  if (!vs || !/^[SWMCBGRT.0-9]+$/.test(vs)) return;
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
  const groups = [["S", "규칙형(S)으로 시작하는 유형"], ["W", "불규칙형(W)으로 시작하는 유형"]];
  const body = `
<section class="hero">
  <p class="eyebrow">HBTI 16가지 건강 행동 유형</p>
  <h1>나는 어떤 건강 유형일까?</h1>
  <p class="lead">시간(S/W), 활동(M/C), 식습관(B/G), 마음(R/T) 네 가지로 지금의 생활 습관을 16가지 유형으로 나눠요.</p>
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
    title: "16가지 건강 행동 유형 | HBTI", desc: "HBTI 16가지 건강 행동 유형을 한눈에 보세요. 나의 잠·운동·식습관·마음 유형과 이달의 할 일을 무료로 알아보세요.",
    path: "/types/", og: "/og/default.png", body,
    jsonld: { "@context": "https://schema.org", "@type": "CollectionPage", name: "16가지 건강 행동 유형", url: `${SITE}/types/` }
  });
}

mkdirSync(join(pub, "types"), { recursive: true });
for (const code of Object.keys(types)) writeFileSync(join(pub, "types", `${code}.html`), typePage(code));
for (const code of OLD_CODES) writeFileSync(join(pub, "types", `${code}.html`), `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>유형 기준이 바뀌었어요 | HBTI</title><meta http-equiv="refresh" content="3; url=./"><link rel="canonical" href="${SITE}/types/">
<link rel="stylesheet" href="../assets/pages.css"></head>
<body><main><section class="card"><h1>유형 기준이 새로워졌어요</h1><p>${code}는 예전 기준의 유형이에요. 이제는 시간·활동·식습관·마음 네 글자로 나눠요. 잠시 뒤 새 유형 목록으로 넘어가요.</p><p><a href="./">새 16가지 유형 보기</a> · <a href="../">다시 검사하기</a></p></section></main></body></html>
`);
writeFileSync(join(pub, "types", "index.html"), indexPage());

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
