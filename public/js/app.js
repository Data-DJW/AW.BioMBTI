// HBTI 화면. 계산은 engine.js, 저장·계측은 firebase.js가 담당한다.
import * as E from "./engine.js";
import { initAnalytics, track, saveToFirestore } from "./firebase.js";

const $app = document.getElementById("app");
const DATA_FILES = {
  bio: "questions.bio", core: "questions.core", followups: "questions.followups",
  types: "types", insights: "insights", recs: "recommendations", safety: "safety", summary: "summary"
};
const HISTORY_KEY = "hbti.history";
const PID_KEY = "hbti.pid";
const DAY_MS = 86400000;

let D = null;
const S = {
  mode: "intro", answers: {}, pos: 0, deepOrder: [], consent: false,
  vs: null, result: null, prev: null, savedCore: false
};

/* ---------- 유틸 ---------- */

const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 불가 환경 */ } }
};
const GRADE_TIP = () => D.recs.grades;
const fmtDate = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일`;
const pad = (n) => String(n).padStart(2, "0");

function pid() {
  let p = store.get(PID_KEY, null);
  if (!p) {
    p = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    store.set(PID_KEY, p);
  }
  return p;
}

function render(html, after) {
  $app.innerHTML = html;
  window.scrollTo({ top: 0 });
  after?.();
}

function on(sel, ev, fn) {
  $app.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));
}

function gradeBadge(g) {
  return `<span class="grade grade-${h(g)}" title="${h(GRADE_TIP()[g] || "")}">근거 ${h(g)}</span>`;
}

/* ---------- 흐름 ---------- */

function mainSteps() {
  const bio = E.visibleBio(S.answers, D).map((q) => ({ kind: "q", q }));
  return [...bio, { kind: "preview" }, ...D.core.questions.map((q) => ({ kind: "q", q })), { kind: "consent" }];
}

function sectionLabel(q) {
  if (q.section === "bio") return "기본 정보";
  if (q.section === "recovery") return "회복";
  if (q.axis) return `${D.core.axes[q.axis].name}`;
  return "더 정확하게";
}

function setAnswer(id, value, extra = {}) {
  S.answers = E.pruneAnswers({ ...S.answers, [id]: value, ...extra }, D);
}

function advanceMain() {
  if (S.answers.age14 === "no") { S.mode = "blocked"; track("hbti_underage"); return draw(); }
  S.pos = Math.min(S.pos + 1, mainSteps().length - 1);
  draw();
}

function backMain() {
  if (S.pos === 0) { S.mode = "intro"; return draw(); }
  S.pos -= 1;
  draw();
}

/* ---------- 화면: 인트로 ---------- */

function lastHistory() {
  const hs = store.get(HISTORY_KEY, []);
  return hs.length ? hs[hs.length - 1] : null;
}

function drawIntro() {
  const last = lastHistory();
  const ageDays = last ? (Date.now() - new Date(last.date).getTime()) / DAY_MS : null;
  const lastCheck = last?.checkins?.length ? new Date(last.checkins.at(-1).date).getTime() : 0;
  const showCheckin = last && ageDays >= 1 && ageDays <= 45 && (Date.now() - lastCheck) / DAY_MS >= 6;
  const vsHtml = S.vs ? `
    <div class="card invite">
      <div class="eyebrow">친구의 초대</div>
      <p>친구는 <b>${h(S.vs.code)}</b> · ${h(D.types.types[S.vs.code].nickname)}이(가) 나왔어요.<br>나는 어떤 유형일까요? 끝나면 둘을 비교해 드려요.</p>
    </div>` : "";
  const checkinHtml = showCheckin ? `
    <div class="card checkin">
      <div class="eyebrow">${Math.floor(ageDays)}일 차 체크인</div>
      <h3>이번 주 핵심 행동, 몇 번 했어요?</h3>
      <p class="muted">${h(last.leverTitle || "")}</p>
      <div class="chips">${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `<button class="chip" data-checkin="${n}">${n}</button>`).join("")}</div>
    </div>` : "";
  const retestHtml = last && ageDays >= 7 ? `<p class="muted center">지난 결과 <b>${h(last.code)}</b> · ${Math.floor(ageDays)}일 전. 다시 검사하면 변화를 비교해 드려요.</p>` : "";
  render(`
    <section class="hero">
      <div class="logo" aria-hidden="true">H</div>
      <h1>HBTI</h1>
      <p class="sub">건강 행동 유형 검사</p>
      <p class="lead">쉬운 질문으로, 나도 몰랐던 내 생활 패턴을 찾아드려요.</p>
      <ul class="facts">
        <li><b>8분</b><span>핵심 검사</span></li>
        <li><b>+5분</b><span>선택 심화</span></li>
        <li><b>30일</b><span>나만의 플랜</span></li>
      </ul>
    </section>
    ${vsHtml}${checkinHtml}
    <button class="btn primary big" id="start">${last ? "다시 검사하기" : "시작하기"}</button>
    ${retestHtml}
    <p class="note center">유형은 성격이 아니라 지금 상태예요. 30일 뒤에 바뀔 수 있고, 바뀌는 게 목표예요.</p>
    <p class="fine center">${h(D.safety.disclaimer)}</p>
  `, () => {
    on("#start", "click", () => {
      S.answers = {}; S.pos = 0; S.deepOrder = []; S.mode = "main"; S.savedCore = false;
      track("hbti_start", { retest: last ? 1 : 0, invited: S.vs ? 1 : 0 });
      draw();
    });
    on("[data-checkin]", "click", (e) => {
      const n = Number(e.currentTarget.dataset.checkin);
      const hs = store.get(HISTORY_KEY, []);
      const cur = hs[hs.length - 1];
      cur.checkins = [...(cur.checkins || []), { date: new Date().toISOString(), count: n }];
      store.set(HISTORY_KEY, hs);
      track("hbti_checkin", { count: n, day: Math.floor(ageDays) });
      e.currentTarget.closest(".checkin").innerHTML = `<div class="eyebrow">체크인 완료</div><h3>${n === 0 ? "괜찮아요, 이번 주는 쉬어간 주예요." : `${n}번! 잘하고 있어요.`}</h3><p class="muted">7·14·21일 차에 한 번씩 물어볼게요.</p>`;
    });
  });
}

/* ---------- 화면: 질문 ---------- */

function questionHtml(q, value) {
  const hint = q.hint ? `<p class="hint">${h(q.hint)}</p>` : "";
  if (q.type === "choice") {
    return `<h2 class="q">${h(q.prompt)}</h2>${hint}
      <div class="options">${q.options.map((o) => `
        <button class="opt${value === o.value ? " on" : ""}" data-value="${h(o.value)}">${h(o.label)}</button>`).join("")}
      </div>`;
  }
  if (q.type === "time") {
    const opts = E.timeOptions(q.range[0], q.range[1]);
    const cur = typeof value === "number" && value >= 0 ? value : E.parseTime(q.default);
    return `<h2 class="q">${h(q.prompt)}</h2>${hint}
      <label class="timepick"><span class="sr">시각 선택</span>
        <select id="time">${opts.map((t) => `<option value="${t}"${t === cur ? " selected" : ""}>${E.fmtTime(t) === "00:00" && q.range[1] === "00:00" ? "자정(24:00)" : E.fmtTime(t)}</option>`).join("")}</select>
      </label>
      <button class="btn primary" id="next">다음</button>
      ${q.none_option ? `<button class="btn ghost" id="none">${h(q.none_option)}</button>` : ""}`;
  }
  if (q.type === "body") {
    return `<h2 class="q">${h(q.prompt)}</h2>${hint}
      <div class="body-inputs">
        <label>키<span><input id="height" type="number" inputmode="decimal" min="100" max="230" placeholder="170" value="${h(S.answers.height ?? "")}">cm</span></label>
        <label>몸무게<span><input id="weight" type="number" inputmode="decimal" min="25" max="250" placeholder="65" value="${h(S.answers.weight ?? "")}">kg</span></label>
      </div>
      <p class="err" id="err" hidden>키는 100~230cm, 몸무게는 25~250kg 사이로 입력해 주세요.</p>
      <button class="btn primary" id="next">다음</button>
      <button class="btn ghost" id="skip">건너뛰기</button>`;
  }
  return "";
}

function bindQuestion(q, done) {
  if (q.type === "choice") {
    on(".opt", "click", (e) => {
      $app.querySelectorAll(".opt").forEach((b) => b.classList.remove("on"));
      e.currentTarget.classList.add("on");
      const v = e.currentTarget.dataset.value;
      setTimeout(() => done(v), 140);
    });
  } else if (q.type === "time") {
    on("#next", "click", () => done(Number($app.querySelector("#time").value)));
    on("#none", "click", () => done(-1));
  } else if (q.type === "body") {
    on("#next", "click", () => {
      const ht = Number($app.querySelector("#height").value);
      const wt = Number($app.querySelector("#weight").value);
      if (!(ht >= 100 && ht <= 230 && wt >= 25 && wt <= 250)) { $app.querySelector("#err").hidden = false; return; }
      done("given", { height: ht, weight: wt });
    });
    on("#skip", "click", () => done("skip"));
  }
}

function frame({ pct, label, body, backId = "back" }) {
  return `
    <header class="bar">
      <button class="icon" id="${backId}" aria-label="이전">‹</button>
      <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div style="width:${pct}%"></div></div>
      <span class="pct">${pct}%</span>
    </header>
    <div class="step-label">${h(label)}</div>
    <section class="card qcard">${body}</section>`;
}

function drawMain() {
  const steps = mainSteps();
  S.pos = Math.min(S.pos, steps.length - 1);
  const st = steps[S.pos];
  const pct = Math.round((S.pos / steps.length) * 100);

  if (st.kind === "preview") {
    const p = E.previewInsight(S.answers, D);
    track("hbti_preview_shown", { insight: p?.id || "none" });
    return render(frame({
      pct, label: "미리보기",
      body: `
        <div class="eyebrow">벌써 하나 찾았어요</div>
        ${p ? `<h2 class="q">${h(p.title)}</h2><p class="insight-text">${h(p.text)}</p>
          <details class="why"><summary>근거 보기 ${gradeBadge(p.grade)}</summary><p>${h(p.source)}</p></details>` : ""}
        <p class="muted">이런 발견이 결과에서 더 나와요. 이제 생활 습관 질문 20개만 남았어요.</p>
        <button class="btn primary" id="next">계속하기</button>`
    }), () => { on("#back", "click", backMain); on("#next", "click", advanceMain); });
  }

  if (st.kind === "consent") {
    return render(frame({
      pct: 99, label: "거의 다 왔어요",
      body: `
        <h2 class="q">결과를 볼 준비가 됐어요</h2>
        <label class="consent">
          <input type="checkbox" id="consent" ${S.consent ? "checked" : ""}>
          <span><b>(선택) 건강 관련 응답 저장에 동의해요</b><br>
          수면·운동·식사·스트레스 응답은 개인정보보호법상 <b>민감정보</b>예요. 동의하면 서비스 개선과 통계를 위해 이름·연락처 없이 무작위 번호로만 저장해요. 동의하지 않아도 결과는 똑같이 볼 수 있어요.</span>
        </label>
        <button class="btn primary big" id="finish">결과 보기</button>`
    }), () => {
      on("#back", "click", backMain);
      on("#consent", "change", (e) => { S.consent = e.target.checked; });
      on("#finish", "click", finishMain);
    });
  }

  const q = st.q;
  track("hbti_step", { step: q.id, index: S.pos });
  render(frame({ pct, label: sectionLabel(q), body: questionHtml(q, S.answers[q.id]) }), () => {
    on("#back", "click", backMain);
    bindQuestion(q, (v, extra) => { setAnswer(q.id, v, extra); advanceMain(); });
  });
}

function drawBlocked() {
  render(`
    <section class="card center">
      <div class="logo" aria-hidden="true">H</div>
      <h2>조금만 기다려 주세요</h2>
      <p>${h(D.safety.min_age_message)}</p>
      <button class="btn ghost" id="home">처음으로</button>
    </section>`, () => on("#home", "click", () => { S.mode = "intro"; S.answers = {}; draw(); }));
}

/* ---------- 심화 ---------- */

function drawDeep() {
  const q = E.nextFollowup(S.answers, D);
  if (!q) return finishDeep();
  const est = Math.max(S.deepOrder.length + 1, 9);
  const pct = Math.min(95, Math.round((S.deepOrder.length / est) * 100));
  track("hbti_step", { step: q.id, index: S.deepOrder.length, deep: 1 });
  render(frame({ pct, label: "더 정확하게", body: questionHtml(q, S.answers[q.id]) }), () => {
    on("#back", "click", () => {
      const last = S.deepOrder.pop();
      if (!last) { S.mode = "result"; return draw(); }
      const a = { ...S.answers }; delete a[last]; S.answers = a;
      draw();
    });
    bindQuestion(q, (v) => {
      S.answers = { ...S.answers, [q.id]: v };
      S.deepOrder.push(q.id);
      draw();
    });
  });
}

/* ---------- 결과 계산·저장 ---------- */

function snapshot(r) {
  return {
    date: new Date().toISOString(), version: r.version, code: r.code, axes: r.axes, recovery: r.recovery,
    metrics: r.metrics, season: r.facts.season, leverTitle: r.plan.core.title, checkins: []
  };
}

function finishMain() {
  const hs = store.get(HISTORY_KEY, []);
  const older = [...hs].reverse().find((x) => (Date.now() - new Date(x.date).getTime()) / DAY_MS >= 7 && x.version === D.core.version);
  S.prev = older || null;
  S.result = E.buildResult(S.answers, D);
  hs.push(snapshot(S.result));
  store.set(HISTORY_KEY, hs.slice(-10));
  track("hbti_complete", { code: S.result.code, consent: S.consent ? 1 : 0 });
  if (S.prev) track("hbti_retest_done", { from: S.prev.code, to: S.result.code });
  if (S.consent) saveToFirestore({ result: S.result, answers: S.answers, pid: pid(), stage: "core" });
  S.mode = "result";
  draw();
}

function finishDeep() {
  S.result = E.buildResult(S.answers, D);
  const hs = store.get(HISTORY_KEY, []);
  if (hs.length) { hs[hs.length - 1] = { ...snapshot(S.result), checkins: hs[hs.length - 1].checkins }; store.set(HISTORY_KEY, hs); }
  track("hbti_deep_complete", { code: S.result.code, n: S.deepOrder.length });
  if (S.consent) saveToFirestore({ result: S.result, answers: S.answers, pid: pid(), stage: "deep" });
  S.mode = "result";
  S.justDeep = true;
  draw();
}

/* ---------- 결과 화면 ---------- */

function axisRow(key, score, border, friend) {
  const ax = D.core.axes[key];
  const first = score >= 50;
  const letter = first ? ax.letters[0] : ax.letters[1];
  const label = first ? ax.labels[0] : ax.labels[1];
  const strength = first ? score : 100 - score;
  return `
    <div class="axis">
      <div class="axis-head">
        <span class="axis-name">${h(ax.name)}</span>
        <span class="axis-val"><b>${h(letter)}</b> ${h(label)} ${strength}%${border ? ` <em class="border-chip">${h(letter)}에 가까운 경계형</em>` : ""}</span>
      </div>
      <div class="track" aria-label="${h(ax.name)} ${h(ax.letters[0])} ${score}점">
        <span class="end">${h(ax.letters[0])}</span>
        <div class="rail">
          <div class="mid"></div>
          <div class="dot me" style="left:${100 - score}%"></div>
          ${friend !== undefined ? `<div class="dot friend" style="left:${100 - friend}%"></div>` : ""}
        </div>
        <span class="end">${h(ax.letters[1])}</span>
      </div>
    </div>`;
}

function battery(v) {
  const level = v >= 70 ? "충전 잘 되는 중" : v >= 40 ? "절반쯤 충전됨" : "충전이 필요해요";
  const cls = v >= 70 ? "hi" : v >= 40 ? "mid" : "lo";
  return `
    <div class="battery-wrap">
      <div class="battery ${cls}" role="img" aria-label="회복 게이지 ${v}점"><div style="width:${v}%"></div></div>
      <div><div class="axis-name">회복 게이지</div><b>${v}</b> <span class="muted">${level}</span></div>
    </div>`;
}

function insightCard(i, big) {
  return `
    <article class="insight${big ? " big" : ""}">
      <h3>${h(i.title)}</h3>
      <p class="insight-text">${h(i.text)}</p>
      <div class="insight-foot">
        <details class="why"><summary>근거 보기 ${gradeBadge(i.grade)}</summary><p>${h(i.source)}</p></details>
        <button class="chip new" data-new="${h(i.id)}">👍 몰랐어요</button>
      </div>
    </article>`;
}

function recCard(r, label) {
  return `
    <article class="rec">
      ${label ? `<div class="eyebrow">${h(label)}</div>` : ""}
      <h3>${h(r.title)}</h3>
      <p>${h(r.action)}</p>
      <details class="why"><summary>근거 보기 ${gradeBadge(r.grade)}</summary><p>${h(r.source)}</p></details>
    </article>`;
}

function retestDate() {
  const d = new Date(Date.now() + 30 * DAY_MS);
  d.setHours(20, 0, 0, 0);
  return d;
}

function icsFile(d) {
  const s = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  const e = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes() + 15)}00`;
  const url = location.origin + location.pathname;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HBTI//KO", "BEGIN:VEVENT",
    `UID:hbti-${Date.now()}@hbti`, `DTSTAMP:${s}`, `DTSTART:${s}`, `DTEND:${e}`,
    "SUMMARY:HBTI 30일 재검사", `DESCRIPTION:내 유형이 바뀌었는지 확인해보세요 ${url}`, `URL:${url}`,
    "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", "DESCRIPTION:HBTI 재검사", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"
  ].join("\r\n");
  return { ics, gcal: `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent("HBTI 30일 재검사")}&dates=${s}/${e}&details=${encodeURIComponent("내 유형이 바뀌었는지 확인해보세요 " + url)}` };
}

const SEASON = { spring: "봄", summer: "여름", autumn: "가을", winter: "겨울" };

function retestSection(r) {
  const c = E.compareResults(S.prev, r);
  if (!c) return "";
  const days = Math.round((Date.now() - new Date(S.prev.date).getTime()) / DAY_MS);
  const rate = Math.round(E.checkinRate(S.prev.checkins, days) * 100);
  const hl = c.highlight;
  const fmt = (v, u) => `${Number.isInteger(v) ? v : v.toFixed(1)}${u}`;
  return `
    <section class="card retest-hero">
      <div class="eyebrow">${days}일 만의 재검사</div>
      ${hl ? `<h2>${h(hl.label)}</h2><div class="delta"><span>${fmt(hl.from, hl.unit)}</span><span class="arrow">→</span><b>${fmt(hl.to, hl.unit)}</b></div>`
    : `<h2>큰 변화보다 꾸준함이 중요해요</h2><p class="muted">이번 달은 숫자가 크게 움직이지 않았어요. 한 달 더 같은 행동을 이어가 봐요.</p>`}
      <p>${c.codeChanged ? `유형이 <b>${h(c.fromCode)}</b> → <b>${h(c.toCode)}</b>로 바뀌었어요!` : `유형은 <b>${h(c.toCode)}</b> 그대로예요.`}</p>
      <div class="mini-axes">${Object.entries(c.axes).map(([k, v]) => {
    const d = v.to - v.from;
    return `<div><span>${h(D.core.axes[k].name)}</span><b>${v.from} → ${v.to}</b>${d < 0 ? `<em class="muted"> 이번 달은 여기가 흔들렸네요</em>` : ""}</div>`;
  }).join("")}</div>
      ${S.prev.checkins?.length ? `<p class="muted">체크인 달성률 ${rate}%</p>` : ""}
      ${c.seasonChanged ? `<p class="muted">${h(SEASON[c.fromSeason])}에서 ${h(SEASON[c.toSeason])}으로 계절이 바뀌었어요. 햇빛·활동량 해석도 계절에 맞게 바뀌었어요.</p>` : ""}
    </section>`;
}

function drawResult() {
  const r = S.result;
  const t = r.type;
  const vs = S.vs;
  const parts = {
    type: `
      <section class="card type-card">
        <div class="eyebrow">나의 건강 행동 유형${r.deep ? " · 심화 반영" : ""}</div>
        <div class="code">${h(r.code)}</div>
        <h2>${h(t.nickname)}</h2>
        <p>${h(t.desc)}</p>
        <div class="axes">${["clock", "rhythm", "move", "fuel"].map((k) => axisRow(k, r.axes[k], r.border[k], vs?.axes[k])).join("")}</div>
        ${vs ? `<p class="legend"><span class="dot-s me"></span>나 <span class="dot-s friend"></span>친구 ${h(vs.code)}</p>` : ""}
        ${battery(r.recovery)}
        ${r.shiftNote ? `<p class="shift-note">${h(r.shiftNote)}</p>` : ""}
        <p class="note">${h(D.safety.state_note)}</p>
      </section>`,
    top: r.top.length ? `
      <section class="block">
        <h2 class="sec">나도 몰랐던 것</h2>
        ${r.top.map((i, n) => insightCard(i, n === 0)).join("")}
      </section>` : "",
    pattern: `
      <section class="block">
        <h2 class="sec">당신의 패턴</h2>
        <ul class="lines">${r.patterns.map((p) => `<li>${h(p)}</li>`).join("")}</ul>
      </section>`,
    strengths: `
      <section class="block">
        <h2 class="sec">잘하고 있는 것</h2>
        <ul class="lines good">${r.strengths.map((s) => `<li>${h(s.text)}</li>`).join("")}</ul>
      </section>`,
    improvements: `
      <section class="block">
        <h2 class="sec">바꾸면 좋은 것</h2>
        <ul class="lines soft">${r.improvements.map((s) => `<li>${h(s.text)}</li>`).join("")}</ul>
      </section>`,
    safety: `
      <section class="block">
        <h2 class="sec">먼저 확인해 주세요</h2>
        ${r.safety.map((s) => `
          <article class="safety">
            <h3>${h(s.title)}</h3><p>${h(s.message)}</p>
            ${s.contacts.length ? `<div class="contacts">${s.contacts.map((c) => `<a class="btn ghost small" href="tel:${h(c.tel)}">${h(c.label)} ${h(c.tel)}</a>`).join("")}</div>` : ""}
          </article>`).join("")}
      </section>`,
    plan: `
      <section class="block">
        <h2 class="sec">30일 플랜</h2>
        <p class="muted">핵심 하나는 30일 동안 꼭 지키고, 보조 두 개는 할 수 있는 만큼만.</p>
        ${recCard(r.plan.core, "핵심 행동 · 30일 동안 이것만은")}
        ${r.plan.supports.map((s, i) => recCard(s, `보조 ${i + 1}`)).join("")}
        ${r.plan.food ? `<div class="pair"><div class="eyebrow">음식: 하나 더하고, 하나 줄이기</div>
          <div class="pair-row">${recCard(r.plan.food.add, "더하기")}${recCard(r.plan.food.reduce, "줄이기")}</div></div>` : ""}
        <p class="muted small">7일·14일·21일 차에 다시 들어오면 "이번 주 몇 번 했어요?" 한 번만 물어볼게요.</p>
      </section>`,
    supplements: suppSection(r.supplements),
    deep: `
      <section class="card cta">
        <h3>더 정확하게 보기 <span class="muted">· 약 5분</span></h3>
        <p class="muted">카페인, 코골이, 햇빛, 스트레스 해소법 같은 질문 몇 개로 인사이트와 플랜이 더 구체적으로 바뀌어요.</p>
        <button class="btn primary" id="deep">심화 질문 시작</button>
      </section>`,
    share: `
      <section class="block">
        <h2 class="sec">공유하고 함께하기</h2>
        <article class="rec mate">
          <div class="eyebrow">잘 맞는 운동 메이트</div>
          <h3>${h(r.mate.code)} · ${h(r.mate.nickname)}</h3>
          <p>${h(r.mate.reason)}</p>
        </article>
        ${vs ? `<article class="rec"><div class="eyebrow">친구와 비교</div><h3>나 ${h(r.code)} · 친구 ${h(vs.code)}</h3>
          <p>우리 둘의 사회적 시차 차이는 <b>${Math.abs((r.metrics.SJL ?? 0) - vs.SJL).toFixed(1)}시간</b>이에요. 위 막대에서 친구 점(회색)과 비교해 보세요.</p></article>` : ""}
        <div class="row">
          <button class="btn primary" id="card">유형 카드 저장</button>
          <button class="btn ghost" id="invite">친구와 비교하기</button>
        </div>
        <p class="muted small">카드에는 키·몸무게·회복 게이지 같은 민감한 정보가 들어가지 않아요.</p>
      </section>`,
    retest: (() => {
      const d = retestDate();
      return `
      <section class="card cta">
        <h3>30일 뒤 ${fmtDate(d)}, 내 유형이 바뀌었는지 확인하기</h3>
        <p class="muted">캘린더에 알림을 넣어 드려요. 같은 기기로 다시 검사하면 변화를 비교해 보여드려요.</p>
        <div class="row">
          <button class="btn primary" id="ics">캘린더에 추가</button>
          <a class="btn ghost" id="gcal" target="_blank" rel="noopener" href="${h(icsFile(d).gcal)}">Google 캘린더</a>
        </div>
      </section>`;
    })(),
    feedback: `
      <section class="block center">
        <h2 class="sec">이 결과가 나를 잘 설명하나요?</h2>
        <div class="chips" id="empathy">${[1, 2, 3, 4, 5].map((n) => `<button class="chip" data-emp="${n}">${n}</button>`).join("")}</div>
        <p class="muted small">1 전혀 아니다 · 5 딱 나다</p>
      </section>`
  };

  const legend = `<p class="fine">근거 등급 — A: ${h(D.recs.grades.A)} · B: ${h(D.recs.grades.B)} · C: ${h(D.recs.grades.C)}</p>`;
  render(`
    ${S.justDeep ? `<p class="toast">심화 답변을 반영해 결과를 업데이트했어요.</p>` : ""}
    ${retestSection(r)}
    ${r.sections.map((s) => parts[s] || "").join("")}
    <footer class="foot">
      <p><b>${h(D.safety.disclaimer)}</b></p>
      ${legend}
      <button class="btn ghost small" id="home">처음으로</button>
    </footer>`, bindResult);
  S.justDeep = false;
}

function suppSection(s) {
  if (!s || s.status === "hidden") return "";
  let body = "";
  if (s.status === "gated") body = `<p>${h(s.message)}</p>`;
  else if (s.status === "ok") {
    body = s.items.length
      ? s.items.map((x) => `<article class="rec"><h3>${h(x.name)}</h3><p>${h(x.text)}</p><details class="why"><summary>근거 보기 ${gradeBadge(x.grade)}</summary><p>${h(x.source)}</p></details></article>`).join("")
      : `<p class="muted">지금 답변 기준으로는 꼭 필요한 영양제가 없어요. 음식이 먼저예요.</p>`;
    body += s.notes.map((n) => `<p class="note-box">${h(n.text)}</p>`).join("");
    body += `<p class="muted small">${h(s.dose_note)}</p>`;
  }
  return `<section class="block"><h2 class="sec">영양제</h2>${body}</section>`;
}

function bindResult() {
  const r = S.result;
  on("[data-new]", "click", (e) => {
    track("hbti_insight_new", { insight: e.currentTarget.dataset.new });
    e.currentTarget.textContent = "👍 반영했어요";
    e.currentTarget.disabled = true;
  });
  on(".why", "toggle", (e) => { if (e.currentTarget.open) track("hbti_evidence_open"); });
  on("#deep", "click", () => { S.mode = "deep"; track("hbti_deep_start"); draw(); });
  on("#home", "click", () => { S.mode = "intro"; draw(); });
  on("#card", "click", () => shareCard(r));
  on("#invite", "click", async () => {
    const url = `${location.origin}${location.pathname}?vs=${encodeURIComponent(E.encodeVs(r))}`;
    const text = `내 건강 행동 유형은 ${r.code} · ${r.type.nickname}! 너는 뭐 나와? 우리 둘 비교해 보자`;
    track("hbti_share", { kind: "invite", code: r.code });
    try {
      if (navigator.share) await navigator.share({ title: "HBTI", text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); toast("링크를 복사했어요"); }
    } catch { /* 사용자가 취소 */ }
  });
  on("#ics", "click", () => {
    const { ics } = icsFile(retestDate());
    downloadBlob(new Blob([ics], { type: "text/calendar" }), "hbti-retest.ics");
    track("hbti_retest_booked", { via: "ics" });
  });
  on("#gcal", "click", () => track("hbti_retest_booked", { via: "gcal" }));
  on("[data-emp]", "click", (e) => {
    const n = Number(e.currentTarget.dataset.emp);
    track("hbti_empathy", { score: n, code: r.code });
    $app.querySelector("#empathy").innerHTML = `<p>고마워요! (${n}점)</p>`;
  });
}

function toast(msg) {
  const t = document.createElement("p");
  t.className = "toast float";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------- 공유 카드 (9:16) ---------- */

function wrapText(ctx, text, x, y, maxW, lh) {
  let line = "";
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) { ctx.fillText(line, x, y); line = ch; y += lh; }
    else line += ch;
  }
  ctx.fillText(line, x, y);
  return y + lh;
}

async function shareCard(r) {
  const W = 1080, H = 1920;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#0f3d2e"); g.addColorStop(1, "#14532d");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const font = '"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
  x.fillStyle = "#bbf7d0"; x.font = `600 44px ${font}`; x.textAlign = "center";
  x.fillText("HBTI · 나의 건강 행동 유형", W / 2, 220);
  x.fillStyle = "#ffffff"; x.font = `800 230px ${font}`;
  x.fillText(r.code, W / 2, 520);
  x.font = `700 76px ${font}`;
  x.fillText(r.type.nickname, W / 2, 660);
  x.fillStyle = "#d1fae5"; x.font = `400 44px ${font}`;
  let y = wrapText(x, r.type.desc, W / 2, 760, 860, 64);
  y = Math.max(y + 40, 920);
  for (const k of ["clock", "rhythm", "move", "fuel"]) {
    const ax = D.core.axes[k];
    const s = r.axes[k];
    x.textAlign = "left"; x.fillStyle = "#ffffff"; x.font = `700 44px ${font}`;
    x.fillText(`${ax.letters[0]} ${ax.labels[0]}`, 120, y);
    x.textAlign = "right";
    x.fillText(`${ax.labels[1]} ${ax.letters[1]}`, W - 120, y);
    x.fillStyle = "rgba(255,255,255,.22)";
    x.beginPath(); x.roundRect(120, y + 30, W - 240, 24, 12); x.fill();
    x.fillStyle = "#4ade80";
    const px = 120 + (W - 240) * (100 - s) / 100;
    x.beginPath(); x.arc(px, y + 42, 26, 0, Math.PI * 2); x.fill();
    y += 190;
  }
  x.textAlign = "center"; x.fillStyle = "#bbf7d0"; x.font = `400 40px ${font}`;
  x.fillText("유형은 지금 상태예요. 30일 뒤 바뀔 수 있어요.", W / 2, H - 260);
  x.fillStyle = "#ffffff"; x.font = `700 48px ${font}`;
  x.fillText("나도 해보기 →", W / 2, H - 160);
  x.fillStyle = "#d1fae5"; x.font = `400 36px ${font}`;
  x.fillText(location.host + location.pathname, W / 2, H - 100);
  const blob = await new Promise((res) => c.toBlob(res, "image/png"));
  track("hbti_share", { kind: "card", code: r.code });
  const file = new File([blob], `hbti-${r.code}.png`, { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: "HBTI" }); return; }
  } catch { /* 취소 시 다운로드로 */ }
  downloadBlob(blob, file.name);
}

/* ---------- 시작 ---------- */

function draw() {
  if (S.mode === "intro") return drawIntro();
  if (S.mode === "main") return drawMain();
  if (S.mode === "blocked") return drawBlocked();
  if (S.mode === "deep") return drawDeep();
  if (S.mode === "result") return drawResult();
}

async function boot() {
  initAnalytics();
  try {
    const entries = await Promise.all(Object.entries(DATA_FILES).map(async ([k, n]) => {
      const res = await fetch(`data/hbti/${n}.json`);
      if (!res.ok) throw new Error(n);
      return [k, await res.json()];
    }));
    D = Object.fromEntries(entries);
  } catch (e) {
    render(`<section class="card center"><h2>불러오지 못했어요</h2><p class="muted">잠시 후 새로고침해 주세요.</p></section>`);
    return;
  }
  const vs = new URLSearchParams(location.search).get("vs");
  S.vs = E.parseVs(vs);
  draw();
}

boot();
