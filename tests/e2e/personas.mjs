// 브라우저 E2E: 가상 인물이 실제 화면을 눌러 검사를 끝까지 하고,
// 화면에 나온 점수·유형·3개월 플랜이 엔진 계산과 같은지, 오류·가로 스크롤·빈칸이 없는지 확인한다.
// Firebase(서버 저장·통계)는 모두 차단한다. 실서비스 DB에 테스트 데이터가 들어가지 않는다.
// 사용법: node tests/e2e/personas.mjs [인원=6] [시드=1] [폭=390] [동시 실행=1]
import { createServer } from "node:http";
import { RULES } from "../tone/lint.mjs";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import * as E from "../../public/js/engine.js";
import { data } from "../sim/run.mjs";
import { makePersona, answerAs, AGES, SEXES, INCOMES } from "../sim/persona.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "../../public");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

function serve() {
  const srv = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const f = join(root, p);
    if (!f.startsWith(root) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream" });
    res.end(readFileSync(f));
  });
  return new Promise((ok) => srv.listen(0, () => ok(srv)));
}

async function answerCard(p, qid, v, log) {
  const Q = `#q-${qid}`;
  const has = async (sel) => (await p.locator(`${Q} ${sel}`).count()) > 0;
  const click = (sel) => p.locator(`${Q} ${sel}`).first().click();
  const fillv = (sel, x) => p.locator(`${Q} ${sel}`).first().fill(String(x));
  if (await has("[data-body]")) {
    await fillv("[data-h]", v.height);
    await fillv("[data-w]", v.weight);
    return click('[data-body="ok"]');
  }
  if (await has("[data-labs]")) {
    if (v.answer === "skip") return click('[data-labs="skip"]');
    if (v.lab_when) await p.locator(`${Q} [data-labwhen]`).selectOption(v.lab_when);
    for (const [k, x] of Object.entries(v.labs)) await fillv(`[data-lab="${k}"]`, x);
    return click('[data-labs="ok"]');
  }
  if (await has("[data-multiok]")) {
    const want = Array.isArray(v.answer) ? v.answer : [v.answer];
    for (const x of want) {
      if (!(await has(`[data-mv="${x}"]`))) { log.push(`missing option ${qid}=${x}`); continue; }
      await click(`[data-mv="${x}"]`);
    }
    return click("[data-multiok]");
  }
  if (await has("[data-timeok]")) {
    if (v.answer === -1) return click('[data-num="-1"]');
    await p.locator(`${Q} [data-time]`).selectOption(String(v.answer));
    return click("[data-timeok]");
  }
  if (await has("[data-numok]")) {
    if (v.answer === -1) return click('[data-num="-1"]');
    await fillv("[data-numin]", v.answer);
    return click("[data-numok]");
  }
  if (!(await has(`.pill[data-v="${v.answer}"]`))) { log.push(`missing option ${qid}=${v.answer}`); await click(".pill[data-v]"); }
  else await click(`.pill[data-v="${v.answer}"]`);
  // 선택지는 120ms 뒤에 넘어간다. 그 전에 다음 카드에 입력하면 다시 그리기로 지워지므로, 넘어갈 때까지 기다린다(사람은 이보다 느리다).
  await p.waitForSelector(`${Q}.done, ${Q}:not(:has(.pill.on))`, { timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(150);
}

export async function runPersona(browser, base, P, width = 390, { reloadAt = [], keepText = false, shots = null } = {}) {
  const ans = answerAs(P, data, { noiseSeed: 1 });
  const expect = E.buildResult(ans, data, new Date());
  const page = await browser.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: 1 });
  const errs = [], log = [];
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_|Failed to (load|fetch)|net::/.test(m.text())) errs.push("console: " + m.text()); });
  await page.route(/^https?:\/\/([^/]+\.)?(gstatic\.com|googletagmanager\.com|google-analytics\.com|googleapis\.com|firebaseio\.com|firebaseapp\.com)\//, (r) => r.abort());
  // 처음 한 번만 비운다(중간에 새로고침해도 임시 저장은 남아 있어야 한다)
  await page.addInitScript(() => { try { if (!sessionStorage.getItem("__e2e")) { localStorage.clear(); sessionStorage.setItem("__e2e", "1"); } } catch {} });
  await page.goto(base);
  await page.waitForSelector("#start");
  await page.click("#start");
  const asked = [];
  let reloads = 0;
  const t0 = Date.now();
  for (let guard = 0; guard < 600; guard++) {
    await page.waitForTimeout(90);
    if (await page.$(".type-card")) break;
    if (await page.$(".analyzing")) { await page.waitForTimeout(400); continue; }
    const tryClick = async (sel) => { try { await page.locator(sel).first().click({ timeout: 3000 }); return true; } catch { return false; } };
    if (await page.$("#finish")) { await tryClick("#finish"); continue; }
    if (await page.$("#go")) {
      if (shots && await page.$(".reveal-code")) { await page.waitForTimeout(900); await page.screenshot({ path: `${shots}/reveal-${(await page.locator(".code-reveal span:not(.hidden-slot)").count())}.png` }); }
      await tryClick("#go"); continue;
    }
    if (await page.$("#next:not([disabled])")) { await tryClick("#next:not([disabled])"); continue; }
    const card = await page.$(".qitem:not(.done)");
    if (!card) continue;
    const qid = await card.getAttribute("data-qid");
    asked.push(qid);
    let v;
    if (qid in ans) v = { answer: ans[qid] };
    else { log.push(`asked but not in persona: ${qid}`); v = { answer: null }; }
    await answerCard(page, qid, v, log);
    // 중간에 나갔다 돌아오기: 새로고침 → "이어서 하기"
    if (reloadAt.includes(asked.length)) {
      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForSelector("#start, #resume", { timeout: 10000 }).catch(() => {});
      if (await page.$("#resume")) { await page.click("#resume"); reloads++; }
      else errs.push(`resume missing after ${asked.length} answers`);
    }
    if (Date.now() - t0 > 300000) { errs.push("timeout"); break; }
  }
  await page.waitForSelector(".type-card", { timeout: 15000 }).catch(() => errs.push("no result"));
  await page.waitForTimeout(500);
  if (shots) {
    await page.screenshot({ path: `${shots}/result-full.png`, fullPage: true }).catch(() => {});
    await page.locator(".score-card").screenshot({ path: `${shots}/result-score.png` }).catch(() => {});
    await page.locator(".type-card").screenshot({ path: `${shots}/result-type.png` }).catch(() => {});
    await page.locator("#sec-plan").screenshot({ path: `${shots}/result-plan.png` }).catch(() => {});
  }
  const ui = await page.evaluate(() => ({
    code: document.querySelector(".type-card .code")?.textContent || "",
    score: document.querySelector(".score-card .big-score b")?.textContent || "",
    target: document.querySelector(".plan .t-goal b")?.textContent || "",
    plan: [...document.querySelectorAll("#sec-plan .mission h3")].map((e) => e.textContent.trim()),
    text: document.body.innerText,
    wide: document.documentElement.scrollWidth > window.innerWidth + 1,
    height: document.documentElement.scrollHeight,
    safety: [...document.querySelectorAll(".safety h3")].length
  }));
  const fullText = ui.text;
  const problems = [];
  if (!ui.code.includes(expect.code)) problems.push(`code ui="${ui.code.trim().slice(0, 20)}" engine=${expect.code}`);
  if (ui.score.trim() !== String(expect.score)) problems.push(`score ui=${ui.score} engine=${expect.score}`);
  if (ui.target.trim() !== String(expect.plan.target)) problems.push(`target ui=${ui.target} engine=${expect.plan.target}`);
  const exTitles = expect.plan.months.map((m) => m.title);
  if (JSON.stringify(ui.plan) !== JSON.stringify(exTitles)) problems.push(`plan ui=${JSON.stringify(ui.plan)} engine=${JSON.stringify(exTitles)}`);
  if (ui.wide) problems.push("horizontal scroll");
  if (/\{\w+\}|undefined|NaN|\[object/.test(fullText)) problems.push("template leak: " + (fullText.match(/.{0,30}(\{\w+\}|undefined|NaN|\[object).{0,30}/) || [""])[0]);
  if (expect.safety.length !== ui.safety) problems.push(`safety ui=${ui.safety} engine=${expect.safety.map((s) => s.id)}`);
  if (/MBTI/i.test(fullText)) problems.push("MBTI 단어");
  // 화면에 실제로 보이는 문장 말투 검사 (앱이 조합한 문장까지)
  for (const line of fullText.split("\n").filter((l) => /[가-힣]/.test(l) && !/(19|20)\d{2}\s?[(,)]|\bet al|외\s?\(/.test(l))) for (const [re, why] of RULES) { const m = line.match(re); if (m) problems.push(`tone(${why}): ${m[0]} :: ${line.slice(0, 80)}`); }
  // 플랜 탭: 이번 주 체크를 누르면 저장되고 다시 그려진다
  await page.click('[data-tab="missions"]');
  await page.waitForSelector(".tracker", { timeout: 5000 }).catch(() => problems.push("plan tab: no tracker"));
  const first = expect.plan.months[0].id;
  await page.locator(`[data-habit="${first}"][data-val="2"]`).first().click().catch(() => problems.push("plan tab: no check button"));
  await page.waitForTimeout(300);
  const saved = await page.evaluate((id) => JSON.parse(localStorage.getItem("hbti.plan") || "{}").checks?.[1]?.[id], first);
  if (saved !== 2) problems.push(`week check not saved: ${saved}`);
  if (shots) await page.screenshot({ path: `${shots}/plan-tab.png`, fullPage: true }).catch(() => {});
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) problems.push("plan tab horizontal scroll");
  // 기록 탭
  await page.click('[data-tab="history"]');
  await page.waitForTimeout(300);
  if (!(await page.evaluate((sc) => document.body.innerText.includes(`${sc}점`), expect.score))) problems.push("history: score missing");
  const notAsked = Object.keys(ans).filter((k) => !asked.includes(k));
  if (notAsked.length) log.push("persona answered but UI never asked: " + notAsked.join(","));
  await page.close();
  return { reloads, seed: P.seed, age: P.age, sex: P.sex, income: P.income, asked: new Set(asked).size, code: expect.code, score: expect.score, target: expect.plan.target, height: ui.height, problems, errs, log, secs: Math.round((Date.now() - t0) / 1000), ...(keepText ? { text: fullText } : {}) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = Number(process.argv[2] || 6), seed = Number(process.argv[3] || 1), width = Number(process.argv[4] || 390);
  const srv = await serve();
  const base = `http://localhost:${srv.address().port}/`;
  const browser = await chromium.launch();
  const out = [];
  const par = Number(process.argv[5] || 1); // 동시에 돌릴 인원
  let next = 0;
  const worker = async () => {
    while (next < n) {
      const i = next++;
      // 36칸(나이 6 × 성별 2 × 소득 3)을 한 번씩 돈다
      const age = AGES[i % 6], sex = SEXES[Math.floor(i / 6) % 2], income = INCOMES[Math.floor(i / 12) % 3];
      const P = makePersona(seed * 10007 + i * 13, { age, sex, income });
      // 4명 중 1명은 중간에 새로고침하고 이어서 한다(기본 정보 직후, 검사 중간)
      const r = await runPersona(browser, base, P, width, { reloadAt: i % 4 === 3 ? [9, 20] : [] });
      out.push(r);
      console.log(JSON.stringify(r));
    }
  };
  await Promise.all(Array.from({ length: par }, worker));
  await browser.close();
  srv.close();
  const bad = out.filter((r) => r.problems.length || r.errs.length);
  console.log(`E2E ${out.length}명 중 문제 ${bad.length}명`);
  process.exit(bad.length ? 1 : 0);
}
