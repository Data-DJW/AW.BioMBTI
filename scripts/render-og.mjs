// 공유 미리보기 이미지(1200×630)와 앱 아이콘 생성. Playwright가 필요하다.
// 사용법: node scripts/render-og.mjs  (유형 데이터를 바꾸면 다시 실행하고 결과를 커밋)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pub = join(root, "public");
const types = JSON.parse(readFileSync(join(pub, "data/hbti/types.json"), "utf8")).types;
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const MARK = `<svg viewBox="0 0 32 32" width="56" height="56"><path d="M16 4c-4 0-7 3-7 7 0 3 2 5 7 9 5-4 7-6 7-9 0-4-3-7-7-7Z" fill="none" stroke="#e3a23b" stroke-width="2.4"/><path d="M16 28c4 0 7-3 7-7 0-3-2-5-7-9-5 4-7 6-7 9 0 4 3 7 7 7Z" fill="none" stroke="#e07a6f" stroke-width="2.4"/></svg>`;
const BASE = `
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; font-family: "Noto Sans KR", "Noto Sans CJK KR", sans-serif; background: #f7f3ee; color: #2b2a29; display: flex; overflow: hidden; }
  .left { flex: 1; padding: 64px 0 56px 72px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 14px; font-size: 30px; font-weight: 800; letter-spacing: .06em; }
  .brand span { color: #e3a23b; }
  .panel { width: 430px; margin: 40px 40px 40px 0; border-radius: 36px; background: #2e2e30; color: #fff; padding: 48px 44px; display: flex; flex-direction: column; justify-content: center; }
  .eyebrow { color: #e3a23b; font-size: 26px; font-weight: 700; }
  .code { font-size: 104px; font-weight: 900; letter-spacing: .04em; line-height: 1.05; margin-top: 10px; white-space: nowrap; }
  .pill { display: inline-block; padding: 10px 22px; border-radius: 999px; background: #fff; box-shadow: 0 6px 24px rgba(70,50,30,.08); font-size: 24px; font-weight: 700; margin-right: 10px; }
  .foot { margin-top: auto; font-size: 24px; color: #8b857e; }
  .bars { margin-top: 26px; display: grid; gap: 14px; }
  .bar { height: 14px; border-radius: 999px; background: linear-gradient(90deg, #f4a5a0 0%, #f6c27a 40%, #f2dc7c 55%, #9fd8b8 75%, #7cc7c9 100%); position: relative; }
  .bar i { position: absolute; top: 50%; width: 26px; height: 26px; border-radius: 50%; background: #2e2e30; border: 5px solid #fff; transform: translate(-50%, -50%); }
`;

function typeHtml(code) {
  const t = types[code];
  const pos = { R: 75, I: 25, A: 80, S: 20, B: 72, F: 28, C: 75, T: 25 }; // 잘 지키는 쪽 글자가 초록 끝에 오게
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}
    h1 { font-size: 64px; line-height: 1.2; margin-top: 54px; font-weight: 900; }
    p.desc { font-size: 30px; color: #6f6a64; margin-top: 18px; line-height: 1.5; max-width: 640px; }
  </style></head><body>
  <div class="left">
    <div class="brand">${MARK}HBTI <span>LAB</span></div>
    <h1>${h(t.nickname)}</h1>
    <p class="desc">${h(t.desc)}</p>
    <p class="foot">내 건강 습관 점수는? · 무료 5분 바이오해킹 검사</p>
  </div>
  <div class="panel">
    <div class="eyebrow">바이오해킹 유형</div>
    <div class="code">${code}</div>
    <div class="bars">${code.split("").map((c) => `<div class="bar"><i style="left:${pos[c]}%"></i></div>`).join("")}</div>
  </div>
  </body></html>`;
}

function defaultHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}
    h1 { font-size: 60px; line-height: 1.2; margin-top: 40px; font-weight: 900; }
    p.desc { font-size: 32px; color: #6f6a64; margin-top: 18px; }
    .pills { margin-top: 34px; }
  </style></head><body>
  <div class="left">
    <div class="brand">${MARK}HBTI <span>LAB</span></div>
    <h1>5분 검사로<br>내 건강 점수,<br>3개월 플랜까지</h1>
    <p class="desc">바이오해킹 검사 · 100점 · 16가지 유형</p>
    <div class="pills"><span class="pill">🔋 피로</span><span class="pill">🧠 브레인포그</span><span class="pill">🎯 집중력</span></div>
  </div>
  <div class="panel">
    <div class="eyebrow">나는 어떤 유형?</div>
    <div class="code">????</div>
    <div class="bars"><div class="bar"><i style="left:30%"></i></div><div class="bar"><i style="left:65%"></i></div><div class="bar"><i style="left:45%"></i></div><div class="bar"><i style="left:80%"></i></div></div>
  </div>
  </body></html>`;
}

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2e2e30"/><path d="M32 12c-7 0-12 5-12 12 0 6 4 10 12 17 8-7 12-11 12-17 0-7-5-12-12-12Z" fill="none" stroke="#e3a23b" stroke-width="4.5"/><path d="M32 52c7 0 12-5 12-12 0-6-4-10-12-17-8 7-12 11-12 17 0 7 5 12 12 12Z" fill="none" stroke="#e07a6f" stroke-width="4.5"/></svg>`;

const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
mkdirSync(join(pub, "og"), { recursive: true });
mkdirSync(join(pub, "icons"), { recursive: true });
await p.setContent(defaultHtml()); await p.screenshot({ path: join(pub, "og/default.png") });
for (const code of Object.keys(types)) {
  await p.setContent(typeHtml(code));
  await p.screenshot({ path: join(pub, `og/${code}.png`) });
}
writeFileSync(join(pub, "icons/icon.svg"), ICON_SVG);
for (const size of [180, 192, 512]) {
  const ip = await b.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await ip.setContent(`<html><body style="margin:0">${ICON_SVG.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await ip.screenshot({ path: join(pub, `icons/icon-${size}.png`), omitBackground: true });
  await ip.close();
}
await b.close();
console.log(`rendered ${Object.keys(types).length + 1} og images and icons`);
