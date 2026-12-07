// HBTI 화면. 계산은 engine.js, 저장·계측은 firebase.js가 담당한다.
// 흐름: 서론(인트로) → 본론(챕터 페이지들) → 결론(30일 할 일 + 결과지)
import * as E from "./engine.js";
import { initAnalytics, track, saveToFirestore, requestDeletion } from "./firebase.js";

const $app = document.getElementById("app");
const DATA_FILES = {
  bio: "questions.bio", core: "questions.core", modules: "modules", types: "types", insights: "insights",
  recs: "recommendations", safety: "safety", summary: "summary", labs: "labs", screenings: "screenings",
  cohort: "cohort", lifestage: "lifestage"
};
const DRAFT_KEY = "hbti.draft";
let pillTimer = 0; // 선택지 탭 → 넘어가기 예약(중복 방지)
const INTEREST_LABEL = { appearance: "외모·다이어트", health: "건강", fitness: "체력" };
const HISTORY_KEY = "hbti.history";
const MISSION_KEY = "hbti.missions";
const PID_KEY = "hbti.pid";
const DAY_MS = 86400000;

let D = null;
const S = {
  mode: "intro", answers: {}, chapter: 0, consent: null, deepMode: false,
  vs: null, result: null, prev: null, justDeep: false, savedCore: false
};

/* ---------- 유틸 ---------- */

const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 불가 환경 */ } }
};
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDate = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일`;
const daysSince = (iso) => Math.floor((Date.now() - new Date(iso).getTime()) / DAY_MS);

function pid() {
  let p = store.get(PID_KEY, null);
  if (!p) {
    p = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    store.set(PID_KEY, p);
  }
  return p;
}

function render(html, after, { keepScroll = false } = {}) {
  const apply = () => {
    $app.innerHTML = html;
    if (!keepScroll) window.scrollTo({ top: 0 });
    after?.();
  };
  // 화면이 바뀔 때만 프레지식 줌: 누른 지점으로 들어가고(in), 뒤로 가면 빠져나온다(out)
  const zoom = !keepScroll && S.zoom !== false && document.startViewTransition && !reduceMotion();
  document.documentElement.dataset.zoom = S.zoomDir || "in";
  S.zoom = true; S.zoomDir = "in";
  if (zoom) document.startViewTransition(apply); else apply();
}

function on(sel, ev, fn, root = $app) {
  root.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));
}

function gradeBadge(g, label = "근거") {
  return `<span class="grade grade-${h(g)}" title="${h(D.recs.grades[g] || "")}">${h(label)} ${h(g)}</span>`;
}

/** 인사이트는 '사실의 근거', 행동은 '효과의 근거' */
function why(source, grade, kind = "fact") {
  const label = kind === "action" ? "효과 근거" : "근거";
  return `<details class="why"><summary>근거 보기 ${gradeBadge(grade, label)}</summary><p>${h(source)}</p></details>`;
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

/* ---------- 챕터 구성 ---------- */

function chapters() {
  const list = [{ id: "bio", kind: "bio", icon: "👤", title: "기본 정보", subtitle: "잠자는 시간과 생활 패턴을 간단히 알려 주세요." }];
  for (const c of D.core.chapters) list.push({ id: c.id, kind: "core", icon: c.icon, title: c.title, subtitle: c.subtitle, items: c.items, did: c.did_you_know });
  if (S.deepMode) {
    const facts = E.analyze(S.answers, D).facts;
    for (const m of D.modules.modules) {
      if (m.focus && !E.evalCond(m.trigger, facts)) continue;
      list.push({ id: m.id, kind: "module", icon: m.icon, title: m.focus ? `관심사: ${m.name}` : m.name, subtitle: m.intro, minutes: m.minutes, did: m.did_you_know });
    }
  }
  return list;
}

function chapterQuestions(ch) {
  if (ch.kind === "bio") return E.visibleBio(S.answers, D);
  if (ch.kind === "core") return ch.items.map((id) => D.core.questions.find((q) => q.id === id));
  return E.chapterQuestions(ch.id, S.answers, D);
}

const answered = (q) => q.id in S.answers;

function journeyProgress() {
  const chs = chapters();
  let total = 0, done = 0;
  for (const ch of chs) {
    const qs = chapterQuestions(ch);
    total += qs.length;
    done += qs.filter(answered).length;
  }
  if (!S.deepMode) total += 40; // 전체 결과지를 고르기 전에는 전체 여정의 일부로 보여준다
  const p = Math.min(1, done / Math.max(1, total));
  // 진행률 막대 연구(Villar 외 2013): 처음에 빠르게 차오르는 막대가 이탈을 줄인다.
  // 시작하면 8%를 미리 채운다(부여된 진척 효과, Nunes·Drèze 2006). 끝은 정확히 100%.
  return Math.min(100, Math.round(8 + 92 * (1 - Math.pow(1 - p, 1.6))));
}

function setAnswer(id, value, extra = {}) {
  S.answers = E.pruneAnswers({ ...S.answers, [id]: value, ...extra }, D);
  saveDraft();
}

/** 중간에 나가도 이어서 할 수 있게, 답을 이 기기에 임시 저장(결과가 나오면 지운다) */
function saveDraft() {
  store.set(DRAFT_KEY, { v: D.core.version, at: new Date().toISOString(), answers: S.answers, chapter: S.chapter, deepMode: S.deepMode, consent: S.consent });
}

function loadDraft() {
  const d = store.get(DRAFT_KEY, null);
  if (!d || !d.answers || !Object.keys(d.answers).length) return null;
  if (daysSince(d.at) > 14 || d.v !== D.core.version) { clearDraft(); return null; } // 질문이 바뀐 예전 답은 이어 하지 않는다
  return d;
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* 무시 */ }
}

/* ---------- 서론: 인트로 ---------- */

const MONTH = (d = new Date()) => `${d.getMonth() + 1}월`;
/** 30일 할 일 기간의 대부분이 속한 달 (예: 11월 30일에 시작하면 12월) */
const MISSION_MONTH = (start = new Date()) => MONTH(new Date(new Date(start).getTime() + 15 * DAY_MS));

function missionTracker() {
  const t = store.get(MISSION_KEY, null);
  if (!t) return null;
  const day = daysSince(t.start) + 1;
  return day <= 40 ? { ...t, day } : null;
}

/** 오늘을 포함해 하루도 빠짐없이 체크한 연속 일수 */
function streakOf(checks) {
  let n = 0;
  const d = new Date();
  if (!(checks[ymd(d)] || []).length) d.setDate(d.getDate() - 1); // 오늘 아직 안 했으면 어제부터 센다
  while ((checks[ymd(d)] || []).length) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

function trackerCard(t) {
  const today = ymd();
  const done = new Set(t.checks[today] || []);
  const openList = t.missions.filter((m) => (m.startDay || 1) <= t.day);
  const open = openList.length || 1;
  const rate = Math.round(E.missionRate(t.checks, open, Math.min(t.day, 30)) * 100);
  const streak = streakOf(t.checks);
  const allDone = openList.length > 0 && openList.every((m) => done.has(m.id));
  const monthEnd = t.day >= 28;
  return `
    <section class="card tracker${allDone ? " cheer" : ""}">
      <div class="tracker-head">
        <div><div class="eyebrow">${h(t.month || MISSION_MONTH(t.start))}의 할 일 · ${Math.min(t.day, 30)}일째</div><h3>오늘의 할 일</h3></div>
        ${streak ? `<span class="streak" aria-label="${streak}일 연속">🔥 ${streak}일 연속</span>` : ""}
      </div>
      ${allDone ? `<p class="done-msg">🎉 오늘 할 일 완료! 내일도 이어 가 봐요.</p>` : ""}
      <div class="checks">${t.missions.map((m, i) => (m.startDay || 1) > t.day ? `
        <div class="check locked"><span class="box" aria-hidden="true">🔒</span>
          <span><b>${h(m.title)}</b><small>${(m.startDay || 1) - t.day}일 뒤에 열려요</small></span></div>` : `
        <button class="check${done.has(m.id) ? " on" : ""}" data-mission="${h(m.id)}" aria-pressed="${done.has(m.id)}">
          <span class="box" aria-hidden="true">${done.has(m.id) ? "✓" : ""}</span>
          <span><b>${i === 0 ? "핵심 · " : ""}${h(m.title)}</b><small>${h(m.cue ? m.cue + " · " : "")}${h(m.goal)}</small></span>
        </button>`).join("")}
      </div>
      <div class="meter" role="img" aria-label="달성률 ${rate}%"><div style="width:${rate}%"></div></div>
      <p class="muted small">이번 달 달성률 ${rate}%</p>
      <div class="row remind no-print"><button class="btn ghost small" data-remind="ics">⏰ 매일 밤 9시 알림 받기</button><a class="btn ghost small" data-remind="gcal" target="_blank" rel="noopener" href="${h(missionReminder(t).gcal)}">구글 캘린더로</a></div>
      ${monthEnd ? `<button class="btn primary" id="nextmonth">다음 달 할 일 받기</button><p class="muted small center">다시 답하면 이번 달과 비교하고, 새 할 일을 골라 드려요.</p>` : ""}
    </section>`;
}

function bindTracker() {
  on('[data-remind="ics"]', "click", () => {
    const t = store.get(MISSION_KEY, null);
    if (!t) return;
    downloadBlob(new Blob([missionReminder(t).ics], { type: "text/calendar" }), "hbti-missions.ics");
    track("hbti_reminder_set", { via: "ics" });
    toast("캘린더 파일을 열면 매일 알림이 들어가요");
  });
  on('[data-remind="gcal"]', "click", () => track("hbti_reminder_set", { via: "gcal" }));
  on("[data-mission]", "click", (e) => {
    const id = e.currentTarget.dataset.mission;
    const t = store.get(MISSION_KEY, null);
    if (!t) return;
    const today = ymd();
    const set = new Set(t.checks[today] || []);
    if (set.has(id)) set.delete(id); else set.add(id);
    t.checks[today] = [...set];
    store.set(MISSION_KEY, t);
    track("hbti_mission_check", { mission: id, on: set.has(id) ? 1 : 0 });
    S.zoom = false;
    const y = window.scrollY;
    draw();
    window.scrollTo({ top: y });
  });
  on("#nextmonth", "click", () => { track("hbti_next_month"); startJourney(true); });
}

const SAMPLE_TYPES = ["SMBR", "WMGT", "SCBT", "WCGR"];

function resumeJourney(d) {
  S.answers = d.answers; S.chapter = d.chapter || 0; S.deepMode = !!d.deepMode; S.consent = d.consent ?? null;
  S.result = null; S.prev = null; S.prevTracker = null; S.draftMulti = {}; S.savedCore = false;
  track("hbti_resume", { chapter: S.chapter });
  S.mode = "chapter";
  draw();
}

function startJourney(isRetest) {
  clearDraft();
  S.answers = {}; S.chapter = 0; S.deepMode = false; S.consent = null; S.savedCore = false;
  S.result = null; S.prev = null; S.prevTracker = null; S.draftMulti = {}; S.justDeep = false;
  track("hbti_start", { retest: isRetest ? 1 : 0, invited: S.vs ? 1 : 0 });
  S.mode = "chapter";
  draw();
}

function drawIntro() {
  const t = missionTracker();
  const draft = loadDraft();
  const hs = store.get(HISTORY_KEY, []);
  const last = hs.at(-1);
  const P = D.modules.pillars;
  const vsHtml = S.vs ? `
    <div class="card invite">
      <div class="eyebrow">친구의 초대</div>
      <p>친구는 <b>${h(S.vs.code)} · ${h(D.types.types[S.vs.code].nickname)}</b> 유형이에요.<br>나는 뭐가 나올까요? 끝나면 둘을 비교해 드려요.</p>
    </div>` : "";
  render(`
    <section class="hero">
      <div class="logo" aria-hidden="true"><svg viewBox="0 0 48 48" width="40" height="40"><path d="M24 3 42 13.5v21L24 45 6 34.5v-21Z" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="5" fill="currentColor"/><circle cx="24" cy="11" r="2.5" fill="currentColor"/><circle cx="35" cy="31" r="2.5" fill="currentColor"/><circle cx="13" cy="31" r="2.5" fill="currentColor"/><path d="M24 13.5V19M33 29.5l-4.5-3M15 29.5l4.5-3" stroke="currentColor" stroke-width="2"/></svg></div>
      <h1>HBTI</h1>
      <p class="sub">건강 행동 유형 검사<br><small>Health Behavior Type Indicator</small></p>
      <p class="lead"><b>나를 아는 15분, 달라지는 30일</b><br>내 습관을 살펴보고, 이번 달에 해 볼 일 3~5가지를 챙겨 가세요.</p>
      <div class="pillars">${Object.values(P).map((p) => `<span class="pillar"><i aria-hidden="true">${p.icon}</i>${h(p.name)}</span>`).join("")}</div>
    </section>
    ${t ? trackerCard(t) : ""}
    ${vsHtml}
    ${draft ? `<section class="card resume">
      <div class="eyebrow">하던 검사가 있어요</div>
      <h3>${Object.keys(draft.answers).length}개 답한 곳부터 이어서 할까요?</h3>
      <button class="btn primary" id="resume">이어서 하기</button>
    </section>` : ""}
    <button class="btn ${draft ? "ghost" : "primary"} big" id="start">${draft ? "처음부터 다시" : last ? "다시 하기" : "시작하기"}</button>
    <p class="muted center small">핵심 질문 5분 · 전체 결과지까지 15분쯤</p>
    <ol class="steps">
      <li class="step s1"><span class="step-no">1단계</span><b>답하기</b><p>쉬운 객관식이에요. 누르면 다음 질문으로 넘어가요.</p></li>
      <li class="step s2"><span class="step-no">2단계</span><b>나를 알기</b><p>16가지 유형과 영역별 결과지로 지금 내 상태를 보여 드려요.</p></li>
      <li class="step s3"><span class="step-no">3단계</span><b>이달의 할 일</b><p>나한테 가장 효과 있을 습관 3~5개를, 언제·얼마나 할지까지 정해 드려요.</p></li>
    </ol>
    <section class="samples" aria-label="유형 예시">
      <div class="eyebrow center">나는 어떤 유형일까?</div>
      <div class="sample-row">${SAMPLE_TYPES.map((c) => `<div class="sample"><b>${h(c)}</b><span>${h(D.types.types[c].nickname)}</span></div>`).join("")}</div>
    </section>
    ${last && daysSince(last.date) >= 7 ? `<p class="muted center small">지난 결과는 <b>${h(last.code)}</b>, ${daysSince(last.date)}일 전이에요. 다시 하면 달라진 점을 보여 드려요.</p>` : ""}
    <p class="note center">${h(D.safety.state_note)} 바뀌는 게 목표예요.</p>
    <p class="fine center">${h(D.safety.disclaimer)}</p>
    ${last || t ? `<p class="center"><button class="linkish" id="wipe">이 기기에서 기록 지우기</button></p>` : ""}
  `, () => {
    bindTracker();
    on("#wipe", "click", wipeLocal);
    on("#start", "click", () => startJourney(!!last));
    on("#resume", "click", () => resumeJourney(draft));
  });
}

/* ---------- 본론: 챕터 페이지 ---------- */

function qCard(q, idx, activeId) {
  const v = S.answers[q.id];
  const isDone = q.id in S.answers;
  const cls = `qitem${isDone ? " done" : ""}${q.id === activeId ? " active" : ""}`;
  const hint = q.hint ? `<p class="hint">${h(q.hint)}</p>` : "";
  const em = (o) => (o.emoji ? `<span class="em" aria-hidden="true">${o.emoji}</span>` : "");
  const react = q.type === "choice" && isDone ? q.options.find((o) => o.value === v)?.react : null;
  let body = "";
  if (q.type === "choice") {
    body = `<div class="pills">${q.options.map((o) => `
      <button class="pill${v === o.value ? " on" : ""}" data-q="${h(q.id)}" data-v="${h(o.value)}">${em(o)}${h(o.label)}</button>`).join("")}</div>
      ${react ? `<p class="react">${h(react)}</p>` : ""}`;
  } else if (q.type === "multi") {
    const sel = Array.isArray(v) ? v : (S.draftMulti?.[q.id] || []);
    const facts = q.options.some((o) => o.recommend_if) ? E.analyze(S.answers, D).facts : null;
    const rich = q.options.some((o) => o.desc);
    body = `<div class="${rich ? "cards" : "pills"}">${q.options.map((o) => {
      const rec = facts && o.recommend_if && E.evalCond(o.recommend_if, facts);
      return `<button class="${rich ? "pick" : "pill"}${sel.includes(o.value) ? " on" : ""}" data-multi="${h(q.id)}" data-mv="${h(o.value)}" data-excl="${o.exclusive ? 1 : 0}" aria-pressed="${sel.includes(o.value)}">
        ${rich ? `<span class="pick-box" aria-hidden="true">${sel.includes(o.value) ? "✓" : ""}</span>${em(o)}<span class="pick-text"><b>${h(o.label)}${rec ? ` <em class="rec-tag">추천</em>` : ""}</b>${o.desc ? `<small>${h(o.desc)}</small>` : ""}</span>`
        : `${sel.includes(o.value) ? "✓ " : em(o)}${h(o.label)}`}</button>`;
    }).join("")}</div>
      <div class="inline" style="margin-top:8px"><button class="pill ok${isDone ? " on" : ""}" data-multiok="${h(q.id)}">${isDone ? "✓ 확인됨" : "선택 완료"}</button></div>`;
  } else if (q.type === "time") {
    const opts = E.timeOptions(q.range[0], q.range[1]);
    const cur = typeof v === "number" && v >= 0 ? v : E.parseTime(q.default);
    body = `<div class="inline">
      <select class="timesel" data-time="${h(q.id)}" aria-label="${h(q.prompt)}">${opts.map((t) => `<option value="${t}"${t === cur ? " selected" : ""}>${E.fmtKo(t)}</option>`).join("")}</select>
      <button class="pill ok${isDone && v >= 0 ? " on" : ""}" data-timeok="${h(q.id)}">${isDone && v >= 0 ? "✓ 확인됨" : "이 시각이에요"}</button>
      ${q.none_option ? `<button class="pill${v === -1 ? " on" : ""}" data-q="${h(q.id)}" data-num="-1">${h(q.none_option)}</button>` : ""}
    </div>`;
  } else if (q.type === "body") {
    body = `<div class="inline">
      <label class="numfield">키<input type="number" inputmode="decimal" data-h="1" placeholder="170" value="${h(S.answers.height ?? "")}">cm</label>
      <label class="numfield">몸무게<input type="number" inputmode="decimal" data-w="1" placeholder="65" value="${h(S.answers.weight ?? "")}">kg</label>
      <button class="pill ok${v === "given" ? " on" : ""}" data-body="ok">${v === "given" ? "✓ 확인됨" : "확인"}</button>
      <button class="pill${v === "skip" ? " on" : ""}" data-body="skip">건너뛰기</button>
    </div><p class="err" hidden>키는 100~230cm, 몸무게는 25~250kg 사이로 적어 주세요.</p>`;
  } else if (q.type === "number") {
    body = `<div class="inline">
      <label class="numfield"><input type="number" inputmode="decimal" data-numin="${h(q.id)}" placeholder="${h(q.placeholder)}" value="${typeof v === "number" && v > 0 ? v : ""}">${h(q.unit)}</label>
      <button class="pill ok${typeof v === "number" && v > 0 ? " on" : ""}" data-numok="${h(q.id)}" data-min="${q.min}" data-max="${q.max}">${typeof v === "number" && v > 0 ? "✓ 확인됨" : "확인"}</button>
      <button class="pill${v === -1 ? " on" : ""}" data-q="${h(q.id)}" data-num="-1">잘 모르겠어요</button>
    </div><p class="err" hidden>${q.min}~${q.max} 사이로 적어 주세요.</p>`;
  } else if (q.type === "labs") {
    const when = S.answers.lab_when ?? "<1y";
    body = `<label class="labwhen">검진 받은 시기
      <select data-labwhen="1">${D.labs.when_options.map((o) => `<option value="${h(o.value)}"${o.value === when ? " selected" : ""}>${h(o.label)}</option>`).join("")}</select></label>
      <div class="labs-grid">${D.labs.fields.map((f) => `
      <label class="labfield"><span>${h(f.label)}</span>
        <span class="lab-in"><input type="number" inputmode="decimal" data-lab="${h(f.id)}" data-min="${f.min}" data-max="${f.max}" placeholder="${h(f.placeholder)}" value="${h(S.answers[f.id] ?? "")}"><em>${h(f.unit)}</em></span>
      </label>`).join("")}</div>
      <p class="err" hidden>범위를 벗어난 값이 있어요. 검진 결과표 숫자를 다시 확인해 주세요.</p>
      <div class="inline"><button class="pill ok${v === "given" ? " on" : ""}" data-labs="ok">${v === "given" ? "✓ 저장됨" : "이대로 저장"}</button>
      <button class="pill${v === "skip" ? " on" : ""}" data-labs="skip">건너뛰기</button></div>`;
  }
  return `<article class="${cls}" id="q-${h(q.id)}" data-qid="${h(q.id)}">
    <div class="qnum">${idx + 1}</div>
    <div class="qbody"><h3 class="qtext">${h(q.prompt)}${q.type === "multi" ? ` <span class="multi-tag">여러 개 OK</span>` : ""}</h3>${hint}${body}</div>
  </article>`;
}

function drawChapter({ focusNext = false, keep = false } = {}) {
  const chs = chapters();
  S.chapter = Math.min(S.chapter, chs.length - 1);
  const ch = chs[S.chapter];
  const qs = chapterQuestions(ch);
  const firstOpen = qs.find((q) => !answered(q));
  const allDone = !firstOpen;
  const pct = journeyProgress();
  render(`
    <header class="bar">
      <button class="icon" id="back" aria-label="이전">‹</button>
      <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div style="width:${pct}%"></div></div>
      <span class="pct">${pct}%</span>
    </header>
    <section class="chapter-head">
      <div class="eyebrow">챕터 ${S.chapter + 1} / ${chs.length}${S.deepMode ? "" : " · 핵심 질문"}</div>
      <h2><span class="ch-icon" aria-hidden="true">${ch.icon || ""}</span>${h(ch.title)}</h2>
      <p class="muted">${h(ch.subtitle)}</p>
    </section>
    <section class="qlist">${qs.map((q, i) => qCard(q, i, firstOpen?.id)).join("")}</section>
    <div class="sticky-next">
      <span class="muted small">${qs.filter(answered).length} / ${qs.length}</span>
      <button class="btn primary" id="next" ${allDone ? "" : "disabled"}>${allDone ? "다음 챕터" : "남은 질문에 답해 주세요"}</button>
    </div>
  `, () => {
    bindChapter();
    if (focusNext && firstOpen) {
      document.getElementById("q-" + firstOpen.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (focusNext && allDone) {
      document.getElementById("next")?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, { keepScroll: focusNext || keep });
  if (!focusNext && !keep) track("hbti_chapter_view", { chapter: ch.id });
}

function answerAndAdvance(id, value, extra) {
  setAnswer(id, value, extra);
  if (S.answers.age14 === "no") { S.mode = "blocked"; track("hbti_underage"); return draw(); }
  drawChapter({ focusNext: true });
}

function bindChapter() {
  on("#back", "click", () => {
    S.zoomDir = "out";
    if (S.chapter === 0) { S.mode = "intro"; return draw(); }
    S.chapter -= 1;
    draw();
  });
  on(".pill[data-v]", "click", (e) => {
    const b = e.currentTarget;
    b.closest(".pills").querySelectorAll(".pill").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    // 빠르게 두 번 누르면 넘어가기가 두 번 예약돼, 다음 카드에 입력하던 값(예: 혈압)이 다시 그리기로 지워졌다.
    // 예약은 하나만 두고 마지막 선택으로 넘어간다.
    clearTimeout(pillTimer);
    pillTimer = setTimeout(() => answerAndAdvance(b.dataset.q, b.dataset.v), 120);
  });
  on("[data-num]", "click", (e) => answerAndAdvance(e.currentTarget.dataset.q, Number(e.currentTarget.dataset.num)));
  on("[data-mv]", "click", (e) => {
    const b = e.currentTarget, id = b.dataset.multi, v = b.dataset.mv;
    S.draftMulti = S.draftMulti || {};
    let cur = S.draftMulti[id] || (Array.isArray(S.answers[id]) ? [...S.answers[id]] : []);
    if (b.dataset.excl === "1") cur = cur.includes(v) ? [] : [v];
    else {
      const qq = E.allQuestions(D).find((q) => q.id === id);
      cur = cur.filter((x) => !qq.options.find((o) => o.value === x)?.exclusive);
      cur = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    }
    S.draftMulti[id] = cur;
    if (id in S.answers) { const a = { ...S.answers }; delete a[id]; S.answers = a; }
    drawChapter({ focusNext: false, keep: true });
  });
  on("[data-multiok]", "click", (e) => {
    const id = e.currentTarget.dataset.multiok;
    const cur = S.draftMulti?.[id] || (Array.isArray(S.answers[id]) ? S.answers[id] : []);
    if (!cur.length) { toast("하나 이상 골라 주세요"); return; }
    answerAndAdvance(id, cur);
  });
  on("[data-time]", "change", (e) => answerAndAdvance(e.currentTarget.dataset.time, Number(e.currentTarget.value)));
  on("[data-timeok]", "click", (e) => {
    const id = e.currentTarget.dataset.timeok;
    answerAndAdvance(id, Number($app.querySelector(`[data-time="${id}"]`).value));
  });
  on("[data-body]", "click", (e) => {
    const card = e.currentTarget.closest(".qitem");
    if (e.currentTarget.dataset.body === "skip") return answerAndAdvance("body", "skip");
    const ht = Number(card.querySelector("[data-h]").value), wt = Number(card.querySelector("[data-w]").value);
    if (!(ht >= 100 && ht <= 230 && wt >= 25 && wt <= 250)) { card.querySelector(".err").hidden = false; return; }
    answerAndAdvance("body", "given", { height: ht, weight: wt });
  });
  on("[data-numok]", "click", (e) => {
    const b = e.currentTarget, card = b.closest(".qitem");
    const v = Number(card.querySelector("[data-numin]").value);
    if (!(v >= Number(b.dataset.min) && v <= Number(b.dataset.max))) { card.querySelector(".err").hidden = false; return; }
    answerAndAdvance(b.dataset.numok, v);
  });
  on("[data-labs]", "click", (e) => {
    const card = e.currentTarget.closest(".qitem");
    if (e.currentTarget.dataset.labs === "skip") {
      const extra = Object.fromEntries([...D.labs.fields.map((f) => [f.id, undefined]), ["lab_when", undefined]]);
      const a = { ...S.answers }; for (const k of Object.keys(extra)) delete a[k]; S.answers = a;
      return answerAndAdvance("labs", "skip");
    }
    const extra = { lab_when: card.querySelector("[data-labwhen]").value };
    let bad = false;
    card.querySelectorAll("[data-lab]").forEach((inp) => {
      if (inp.value === "") return;
      const v = Number(inp.value);
      if (!(v >= Number(inp.dataset.min) && v <= Number(inp.dataset.max))) bad = true;
      else extra[inp.dataset.lab] = v;
    });
    if (bad) { card.querySelector(".err").hidden = false; return; }
    answerAndAdvance("labs", Object.keys(extra).length > 1 ? "given" : "skip", extra);
  });
  on("#next", "click", finishChapter);
}

function finishChapter() {
  const chs = chapters();
  const ch = chs[S.chapter];
  track("hbti_chapter_done", { chapter: ch.id });
  if (ch.id === D.core.chapters.at(-1).id && !S.deepMode) { S.mode = "checkpoint"; return draw(); }
  if (S.chapter === chs.length - 1) return finishJourney();
  S.chapter += 1;
  saveDraft();
  S.mode = "interlude";
  draw();
}

/* ---------- 챕터 사이 안내 ---------- */

function drawInterlude() {
  const chs = chapters();
  const ch = chs[S.chapter];
  const qs = chapterQuestions(ch);
  const pct = journeyProgress();
  let teaser = "";
  const prev = chs[S.chapter - 1];
  const prevId = prev?.id;
  const prevLetter = prev?.kind === "core" ? D.core.chapters.find((c) => c.id === prevId)?.letter : null;
  if (prevLetter) {
    const a = E.analyze(S.answers, D);
    const L = E.AXES.map((k) => a.letters[k] || "");
    const shown = E.AXES.indexOf(prevLetter) + 1;
    const nextAx = D.core.axes[E.AXES[shown]];
    track("hbti_reveal", { letters: shown });
    teaser = `<section class="card reveal-code">
      <div class="eyebrow">나의 유형이 드러나는 중</div>
      <div class="code-reveal">${L.map((c, i) => i < shown ? `<span style="--i:${i}">${h(c)}</span>` : `<span class="hidden-slot" aria-label="아직 비공개">?</span>`).join("")}</div>
      <p class="muted center">${shown < 4 ? `${h(D.core.axes[prevLetter].name)} 글자가 나왔어요. 다음 글자는 ${h(nextAx.name)} 챕터에서 공개돼요.` : "네 글자가 모두 나왔어요!"}</p>
    </section>`;
  }
  if (prevId === "bio") {
    const p = E.previewInsight(S.answers, D);
    track("hbti_preview_shown", { insight: p?.id || "none" });
    if (p) teaser = `<article class="insight big teaser"><div class="eyebrow">벌써 하나 찾았어요</div><h3>${h(p.title)}</h3><p class="insight-text">${h(p.text)}</p>${why(p.source, p.grade)}</article>`;
  }
  const cheers = ["좋아요, 계속 가 볼까요?", "잘하고 있어요!", "절반 넘게 왔어요!", "거의 다 왔어요!"];
  const cheer = pct >= 85 ? cheers[3] : pct >= 50 ? cheers[2] : pct >= 25 ? cheers[1] : cheers[0];
  render(`
    <section class="interlude">
      <div class="ring" style="--p:${pct}"><span>${pct}%</span></div>
      <p class="cheer">${cheer}</p>
      ${teaser}
      <div class="card next-chapter">
        <div class="eyebrow">다음 · 챕터 ${S.chapter + 1} / ${chs.length}</div>
        <h2><span class="ch-icon" aria-hidden="true">${ch.icon || ""}</span>${h(ch.title)}</h2>
        <p class="muted">${h(ch.subtitle)}</p>
        <p class="small muted mono">질문 ${qs.length}개 · ${ch.minutes ? `${ch.minutes}분쯤` : "1~2분"}</p>
        ${ch.did ? `<div class="dyk"><span class="eyebrow">알고 있었나요?</span><p>${h(ch.did.text)}</p><small>${h(ch.did.source)}</small></div>` : ""}
        <button class="btn primary big" id="go">시작</button>
      </div>
    </section>`, () => {
    on("#go", "click", () => { S.mode = "chapter"; draw(); });
  });
}

/* ---------- 갈림길: 핵심 질문 끝 ---------- */

function drawCheckpoint() {
  const a = E.analyze(S.answers, D);
  const t = D.types.types[a.code];
  render(`
    <section class="interlude">
      <div class="eyebrow center">핵심 질문 끝!</div>
      <div class="code-reveal">${a.code.split("").map((c, i) => `<span style="--i:${i}">${h(c)}</span>`).join("")}</div>
      <p class="split-line num center">${h(E.splitLine(a.axes, D))}</p>
      <h2 class="center">${h(t.nickname)}</h2>
      ${typeScore(a.score, true)}
      <p class="muted center">유형이 나왔어요. 여기서 결과를 봐도 되고, 조금 더 답하고 훨씬 정확한 결과지를 받아도 돼요.</p>
      <div class="choice-cards">
        <button class="choice-card primary" id="deep">
          <span class="tag">추천</span>
          <b>전체 결과지까지 받기</b>
          <span>${(() => { const it = (Array.isArray(S.answers.interests) ? S.answers.interests : []).filter((x) => INTEREST_LABEL[x]); return it.length ? `관심사(${it.map((x) => INTEREST_LABEL[x]).join("·")}) 맞춤 질문 · ` : ""; })()}6개 영역 점수 · 검진 수치 해석 · 할 일 최대 5개</span>
          <em>질문 35~45개 · 10분쯤</em>
        </button>
        <button class="choice-card" id="quick">
          <b>여기서 결과 보기</b>
          <span>유형 · 나도 몰랐던 것 · 할 일 3개</span>
          <em>지금 바로</em>
        </button>
      </div>
    </section>`, () => {
    on("#deep", "click", () => { track("hbti_checkpoint", { choice: "deep" }); startDeep(); });
    on("#quick", "click", () => { track("hbti_checkpoint", { choice: "quick" }); S.mode = "consent"; draw(); });
  });
}

function startDeep() {
  S.deepMode = true;
  S.analyzed = false;
  S.chapter = D.core.chapters.length + 1; // bio + core 다음
  S.mode = "interlude";
  track("hbti_deep_start");
  draw();
}

/* ---------- 저장 동의 ---------- */

function drawConsent() {
  render(`
    <section class="card qcard">
      <div class="eyebrow">마지막 단계</div>
      <h2 class="q">결과가 나왔어요</h2>
      <label class="consent">
        <input type="checkbox" id="consent" ${S.consent ? "checked" : ""}>
        <span><b>(선택) 응답 저장에 동의해요</b><br>
        잠·운동·식사·스트레스 응답과 건강검진 수치는 법으로 보호하는 <b>민감정보</b>예요. 동의하면 이름이나 연락처 없이 무작위 번호로만 저장하고, 서비스를 더 좋게 만드는 데만 써요. 동의하지 않아도 결과는 똑같이 볼 수 있어요. <a href="privacy.html" target="_blank" rel="noopener">개인정보 처리방침</a></span>
      </label>
      <button class="btn primary big" id="finish">결과 보기</button>
    </section>`, () => {
    on("#consent", "change", (e) => { S.consent = e.target.checked; });
    on("#finish", "click", () => { S.consent = !!S.consent; showResult(); });
  });
}

function finishJourney() {
  if (S.consent === null) { S.mode = "consent"; return draw(); }
  showResult();
}

function drawBlocked() {
  render(`
    <section class="card center">
      <div class="logo" aria-hidden="true"><svg viewBox="0 0 48 48" width="40" height="40"><path d="M24 3 42 13.5v21L24 45 6 34.5v-21Z" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="5" fill="currentColor"/><circle cx="24" cy="11" r="2.5" fill="currentColor"/><circle cx="35" cy="31" r="2.5" fill="currentColor"/><circle cx="13" cy="31" r="2.5" fill="currentColor"/><path d="M24 13.5V19M33 29.5l-4.5-3M15 29.5l4.5-3" stroke="currentColor" stroke-width="2"/></svg></div>
      <h2>조금만 기다려 주세요</h2>
      <p>${h(D.safety.min_age_message)}</p>
      <button class="btn ghost" id="home">처음으로</button>
    </section>`, () => on("#home", "click", () => { S.mode = "intro"; S.answers = {}; draw(); }));
}

/* ---------- 결과 계산·저장 ---------- */

function snapshot(r) {
  return {
    date: new Date().toISOString(), version: r.version, code: r.code, axes: r.axes, score: r.score, recovery: r.recovery,
    metrics: r.metrics, season: r.facts.season, leverTitle: r.plan.core.title
  };
}

function showResult() {
  if (!S.analyzed) return drawAnalyzing();
  S.analyzed = false;
  clearDraft();
  return showResultNow();
}

function drawAnalyzing() {
  const steps = [
    "평일·주말 수면 시각으로 주말 시차 계산",
    "시간·활동·식습관·마음 4가지 점수 계산",
    "16가지 유형 중 나의 유형 찾기",
    S.deepMode ? "6개 영역 점수와 검진 수치 해석" : "회복 게이지 계산",
    "효과·근거·난이도로 이달의 할 일 고르기"
  ];
  render(`
    <section class="analyzing">
      <div class="scan" aria-hidden="true"><span></span></div>
      <h2>결과지를 만드는 중이에요</h2>
      <ol class="an-steps">${steps.map((t, i) => `<li style="--d:${i * 0.45}s"><span class="an-dot" aria-hidden="true"></span>${h(t)}</li>`).join("")}</ol>
    </section>`);
  const ms = reduceMotion() ? 400 : 2600;
  setTimeout(() => { S.analyzed = true; showResult(); }, ms);
}

function showResultNow() {
  S.answers = E.pruneDetail(S.answers, D); // 더는 묻지 않는 문항(예: 해제한 관심사)의 답은 지운다
  seenSections.clear();
  const hs = store.get(HISTORY_KEY, []);
  const isUpdate = S.result && S.deepMode && S.result.deep === false;
  if (!S.result) {
    S.prev = [...hs].reverse().find((x) => daysSince(x.date) >= 7 && x.version === D.core.version) || null;
  }
  S.justDeep = !!isUpdate;
  S.result = E.buildResult(S.answers, D);
  const snap = snapshot(S.result);
  if (isUpdate && hs.length) hs[hs.length - 1] = snap; else hs.push(snap);
  store.set(HISTORY_KEY, hs.slice(-10));
  track(S.result.deep ? "hbti_deep_complete" : "hbti_complete", { code: S.result.code, consent: S.consent ? 1 : 0 });
  if (S.prev && !isUpdate) track("hbti_retest_done", { from: S.prev.code, to: S.result.code });
  if (S.consent) {
    if (!S.savedCore) {
      saveToFirestore({ result: S.result, answers: S.answers, pid: pid(), stage: "core" });
      S.savedCore = true;
    }
    if (S.result.deep) saveToFirestore({ result: S.result, answers: S.answers, pid: pid(), stage: "deep" });
  }
  if (!isUpdate) S.prevTracker = store.get(MISSION_KEY, null); // 지난달 달성률 비교용
  startMissions(S.result, false);
  S.mode = "result";
  draw();
}

/** 결과가 나오면 30일 할 일 기록을 새로 시작(같은 날 다시 하면 할 일만 교체) */
function startMissions(r, announce) {
  const old = store.get(MISSION_KEY, null);
  const sameDay = old && ymd(new Date(old.start)) === ymd();
  const t = {
    start: sameDay ? old.start : new Date().toISOString(), code: r.code,
    month: MISSION_MONTH(), missions: r.missions.map((m) => ({ id: m.id, title: m.title, goal: m.goal, cue: m.cue, startDay: m.startDay })),
    checks: sameDay ? old.checks : {}
  };
  store.set(MISSION_KEY, t);
  if (announce) toast("할 일을 시작했어요. 내일 다시 들어와서 체크해 보세요!");
}

/* ---------- 결론: 결과 화면 ---------- */

function axisRow(key, score, border, friend) {
  const ax = D.core.axes[key];
  const first = score >= 50;
  const [la, lb] = ax.letters;
  const [na, nb] = ax.labels;
  return `
    <div class="axis">
      <div class="axis-head">
        <span class="axis-name">${h(ax.name)}</span>
        ${border ? `<em class="border-chip">거의 반반이에요</em>` : ""}
      </div>
      <div class="split-labels">
        <span class="${first ? "win" : ""}"><b>${h(la)}</b> ${h(na)} <span class="pct">${score}%</span></span>
        <span class="${first ? "" : "win"}"><span class="pct">${100 - score}%</span> ${h(nb)} <b>${h(lb)}</b></span>
      </div>
      <div class="split-rail" role="img" aria-label="${h(ax.name)}: ${h(na)} ${score}%, ${h(nb)} ${100 - score}%">
        <div class="fill ${first ? "win" : ""}" style="width:${score}%"></div>
        ${friend !== undefined ? `<div class="dot friend" style="left:${friend}%" title="친구 ${friend}%"></div>` : ""}
      </div>
    </div>`;
}

/** HBTI 점수: 네 글자 점수 평균 */
function typeScore(score, small = false) {
  if (typeof score !== "number") return "";
  return `<div class="type-score${small ? " small" : ""}">
    <div><span class="axis-name">HBTI 점수</span><div class="ts-num"><b class="num">${score}</b><small>/100</small></div></div>
    ${(() => { const [, key, label] = D.core.score_bands.find(([min]) => score >= min); return statusChip({ key, label }); })()}
    ${small ? "" : `<p class="ts-note">네 글자 비율을 평균 낸 점수예요. 규칙형·활동형·균형형·여유형 쪽일수록 높아요.</p>`}
  </div>`;
}

function battery(v) {
  const level = v >= 70 ? "잘 충전돼 있어요" : v >= 40 ? "절반쯤 충전됐어요" : "충전이 필요해요";
  const cls = v >= 70 ? "good" : v >= 40 ? "fair" : "care";
  return `
    <div class="recovery">
      <div class="rc-top"><span class="axis-name">🔋 회복 게이지</span><span class="status ${cls}">${level}</span></div>
      <div class="m-val"><b class="num">${v}</b><small>/100</small></div>
      ${gauge(v, "회복 게이지")}
    </div>`;
}

const STATUS_ICON = { good: "✓", fair: "–", care: "!" };
const LOGO_SMALL = `<svg class="rh-logo" viewBox="0 0 48 48" width="36" height="36" aria-hidden="true"><path d="M24 3 42 13.5v21L24 45 6 34.5v-21Z" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="5" fill="currentColor"/></svg>`;
const icon = (id) => { const m = D.modules.modules.find((x) => x.id === id); return m?.icon ? `<i class="dicon" aria-hidden="true">${m.icon}</i>` : ""; };
const pillarOf = (domain) => D.modules.modules.find((x) => x.id === domain)?.pillar;

function statusChip(st) {
  if (!st) return `<span class="status none">답 없음</span>`;
  return `<span class="status ${h(st.key)}"><i aria-hidden="true">${STATUS_ICON[st.key]}</i>${h(st.label)}</span>`;
}

function gauge(v, label) {
  return `<div class="gauge" role="img" aria-label="${h(label)} ${v}점"><span class="g-mark" style="left:${Math.max(2, Math.min(98, v))}%"></span></div>
    <div class="g-scale mono"><span>0</span><span>50</span><span>75</span><span>100</span></div>`;
}

/** 영역 지표 카드: 파스텔 아이콘, 큰 숫자, 상태 칩, 범위 막대 */
function domainBars(domains, lite) {
  return `<div class="mgrid">${Object.values(domains).map((d) => {
    const m = D.modules.modules.find((x) => x.id === d.id);
    const head = `<div class="m-top"><span class="m-icon" aria-hidden="true">${m?.icon || ""}</span><span class="m-name">${h(d.name)}</span></div>`;
    if (d.score === null) {
      return `<div class="metric tone-${h(d.id)} locked">${head}<p class="m-lock">${lite ? "전체 결과지에서 볼 수 있어요" : "답변이 부족해요"}</p></div>`;
    }
    if (d.display === "status") {
      return `<div class="metric tone-${h(d.id)}" data-goto="${h(d.id)}" role="button" tabindex="0" aria-label="${h(d.name)} 상세 보기">${head}<div class="m-val m-state">${h(d.status.label)}</div><p class="m-note">마음은 점수 대신 상태로 보여 드려요</p></div>`;
    }
    return `<div class="metric tone-${h(d.id)}" data-goto="${h(d.id)}" role="button" tabindex="0" aria-label="${h(d.name)} 상세 보기">${head}
      <div class="m-val"><b class="num">${d.score}</b><small>/100</small></div>
      ${statusChip(d.status)}
      ${gauge(d.score, d.name)}
    </div>`;
  }).join("")}</div>`;
}

function insightCard(i, big) {
  return `
    <article class="insight${big ? " big" : ""}">
      <h3>${h(i.title)}</h3>
      <p class="insight-text">${h(i.text)}</p>
      <div class="insight-foot">
        ${why(i.source, i.grade)}
        <button class="chip new" data-new="${h(i.id)}">👍 몰랐어요</button>
      </div>
    </article>`;
}

function missionCard(m, i) {
  const pil = pillarOf(m.domain);
  const cost = D.recs.items[m.id]?.cost ? ` <span class="int-tag cost-tag">준비물 조금 필요</span>` : "";
  const head = `<div class="mhead"><span class="mno">${i + 1}</span><div><div class="eyebrow">${m.main ? "핵심 할 일 · 1주차부터" : `할 일 ${i + 1} · ${m.startWeek}주차부터`}${pil ? ` <span class="pillar-tag p-${pil}">${D.modules.pillars[pil].icon} ${h(D.modules.pillars[pil].name)}</span>` : ""}${(m.interest || []).map((x) => ` <span class="int-tag">${h(INTEREST_LABEL[x])}</span>`).join("")}${cost}</div><h3>${h(m.title)}</h3></div></div>`;
  const body = `
      ${m.why ? `<p class="mwhy"><b>왜 나에게?</b> ${h(m.why)}</p>` : ""}
      ${m.cue ? `<p class="mcue"><b>언제</b> ${h(m.cue)}</p>` : ""}
      <p class="mhow"><b>이렇게</b> ${h(m.action)}</p>
      <p class="mgoal"><b>목표</b> ${h(m.goal)}</p>
      ${m.planB ? `<p class="mplanb"><b>못 한 날엔</b> ${h(m.planB)}</p>` : ""}
      ${why(m.source, m.grade, "action")}`;
  // 핵심 할 일만 펼쳐 두고, 나머지는 제목·목표만 (모바일 결과 길이 줄이기)
  if (m.main) return `<article class="mission main">${head}${body}</article>`;
  return `<details class="mission mfold"><summary>${head}<p class="mgoal-s">${h(m.goal)} · <span class="more">자세히</span></p></summary>${body}</details>`;
}

function recCard(r, label) {
  return `
    <article class="rec">
      ${label ? `<div class="eyebrow">${h(label)}</div>` : ""}
      <h3>${h(r.title)}</h3>
      <p>${h(r.action)}</p>
      ${why(r.source, r.grade, "action")}
    </article>`;
}

function retestDate() {
  const d = new Date(Date.now() + 30 * DAY_MS);
  d.setHours(20, 0, 0, 0);
  return d;
}

const icsStamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const icsEsc = (t) => String(t).replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");

/** 캘린더 일정(.ics) + 구글 캘린더 링크. rrule이 있으면 반복 일정 */
function icsFile(d, { title = "HBTI 30일 뒤 다시 해 보기", desc = "내 유형이 바뀌었는지 확인해 보세요", rrule = null, minutes = 15 } = {}) {
  const end = new Date(d.getTime() + minutes * 60000);
  const s = icsStamp(d), e = icsStamp(end);
  const url = location.origin + location.pathname;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HBTI//KO", "BEGIN:VEVENT",
    `UID:hbti-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@hbti`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`, `DTSTART:${s}`, `DTEND:${e}`,
    ...(rrule ? [`RRULE:${rrule}`] : []),
    `SUMMARY:${icsEsc(title)}`, `DESCRIPTION:${icsEsc(desc + " " + url)}`, `URL:${url}`,
    "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", `DESCRIPTION:${icsEsc(title)}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"
  ].join("\r\n");
  const rec = rrule ? `&recur=${encodeURIComponent("RRULE:" + rrule)}` : "";
  return { ics, gcal: `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${s}/${e}&details=${encodeURIComponent(desc + " " + url)}${rec}` };
}

/** 매일 밤 9시 할 일 체크 알림 (이달 남은 날만큼 반복) */
function missionReminder(t) {
  const d = new Date();
  d.setHours(21, 0, 0, 0);
  if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
  const left = Math.max(1, 30 - Math.min(t.day, 30) + 1);
  const list = t.missions.map((m, i) => `${i + 1}. ${m.title}`).join("\n");
  return icsFile(d, { title: "HBTI 오늘의 할 일 체크", desc: `오늘 할 일을 했나요? 체크하고 연속 기록을 이어 가세요.\n${list}\n`, rrule: `FREQ=DAILY;COUNT=${left}`, minutes: 10 });
}

const SEASON = { spring: "봄", summer: "여름", autumn: "가을", winter: "겨울" };
// 첫 화면은 '유형 → 핵심 발견 → 상담 권유 → 할 일'만. 나머지는 접어 둔다 (모바일 결과 길이 줄이기)
const FOLD = new Set(["timeline", "focus", "domains", "lifestage", "screenings", "pattern", "strengths", "improvements", "dashboard_lite", "supplements"]);
const TAIL = new Set(["share", "retest", "feedback"]);
const FOLD_NAME = { timeline: "하루 일정", focus: "관심사", domains: "영역별", lifestage: "나이대", screenings: "검진", strengths: "잘하는 점", supplements: "영양제" };
const NAV = { type: "유형", peers: "또래", missions: "할 일", timeline: "하루", focus: "관심사", domains: "결과지", lifestage: "나이대", screenings: "검진", share: "공유" };

function retestSection(r) {
  const c = E.compareResults(S.prev, r);
  if (!c) return "";
  const days = daysSince(S.prev.date);
  const hl = c.highlight;
  const fmt = (v, u) => `${Number.isInteger(v) ? v : v.toFixed(1)}${u}`;
  const t = S.prevTracker;
  const rate = t ? Math.round(E.missionRate(t.checks, t.missions.length, Math.min(days, 30)) * 100) : null;
  return `
    <section class="card retest-hero">
      <div class="eyebrow">${days}일 만에 다시 했어요</div>
      ${hl ? `<h2>${h(hl.label)}</h2><div class="delta"><span>${fmt(hl.from, hl.unit)}</span><span class="arrow">→</span><b>${fmt(hl.to, hl.unit)}</b></div>`
    : `<h2>숫자는 크게 안 바뀌었어요</h2><p class="muted">괜찮아요. 한 달만 더 같은 행동을 이어 가 봐요.</p>`}
      <p>${c.codeChanged ? `유형이 바뀌었어요! <b>${h(c.fromCode)} → ${h(c.toCode)}</b>` : `유형은 <b>${h(c.toCode)}</b> 그대로예요.`}</p>
      ${c.score ? `<p>HBTI 점수 <b>${c.score.from} → ${c.score.to}</b>${c.score.to > c.score.from ? ` (${c.score.to - c.score.from}점 올랐어요)` : c.score.to < c.score.from ? ` (${c.score.from - c.score.to}점 내려갔어요)` : ""}</p>` : ""}
      ${c.codeChanged ? (() => {
        // 경계(40~60점) 근처에 있던 글자는 습관이 그대로여도 바뀔 수 있다 (가상 인물 재검사 시뮬레이션: 경계 글자 바뀜 25~56%)
        const K = E.AXES;
        const [lo, hi] = D.core.border;
        const changed = K.filter((k, i) => c.fromCode[i] !== c.toCode[i]);
        const soft = changed.filter((k) => S.prev.axes && S.prev.axes[k] >= lo && S.prev.axes[k] <= hi);
        if (!soft.length) return `<p class="muted small">바뀐 글자는 지난번에 경계가 아니었어요. 습관이 실제로 달라졌다는 신호예요.</p>`;
        return `<p class="muted small">${soft.map((k) => h(D.core.axes[k].name)).join("·")} 글자는 지난번에 경계(${lo}~${hi}점)에 있었어요. 경계 글자는 답이 조금만 달라져도 바뀔 수 있으니, 아래 숫자 변화를 함께 보세요.</p>`;
      })() : ""}
      <div class="mini-axes">${Object.entries(c.axes).map(([k, v]) => {
    const d = v.to - v.from;
    return `<div><span>${h(D.core.axes[k].name)}</span><b>${v.from} → ${v.to}</b>${d < 0 ? `<em class="muted">이번 달엔 여기가 흔들렸어요</em>` : ""}</div>`;
  }).join("")}</div>
      ${rate !== null ? `<p class="muted">지난달 할 일 달성률 ${rate}%</p>` : ""}
      ${c.seasonChanged ? `<p class="muted">계절이 바뀌었어요(${h(SEASON[c.fromSeason])} → ${h(SEASON[c.toSeason])}). 햇빛과 활동량도 계절에 맞춰 다시 봤어요.</p>` : ""}
    </section>`;
}

function reportHead(r) {
  const d = new Date();
  const no = `HBTI-${ymd(d).replace(/-/g, "").slice(2)}-${(store.get(PID_KEY, "000000") || "000000").slice(-4).toUpperCase()}`;
  const n = Object.keys(S.answers).filter((k) => !/^(height|weight|lab_when)$/.test(k)).length;
  return `
    <section class="report-head">
      <div>
        <h1>나의 건강 결과지</h1>
        <p class="rh-date">${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 · ${r.deep ? "전체 결과지" : "핵심 질문"}</p>
      </div>
      <div class="rh-chips">
        <span class="chip-s mono">${h(no)}</span>
        <span class="chip-s">응답 ${n}개</span>
      </div>
    </section>`;
}

function domainSection(d, open) {
  return `
    <details class="domain" id="dom-${h(d.id)}"${open ? " open" : ""}>
      <summary>
        <span class="dtitle">${icon(d.id)}${h(d.name)}</span>
        ${d.display === "status" ? "" : `<span class="dscore">${d.score === null ? "–" : d.score}</span>`}
        ${statusChip(d.status)}
      </summary>
      <div class="dbody">
        ${d.explain ? `<div class="explain"><p><b>쉽게 말하면</b> ${h(d.explain.easy)}</p>
          <details><summary>조금 더 자세히</summary><p>${h(d.explain.more)}</p></details></div>` : `<p class="muted small">${h(d.intro)}</p>`}
        ${d.findings.filter((x) => !x.sensitive).length ? `<h4>지금 상태</h4>${d.findings.filter((x) => !x.sensitive).map((x) => `<div class="finding"><b>${h(x.title)}</b><p>${h(x.text)}</p>${why(x.source, x.grade)}</div>`).join("")}` : ""}
        ${d.findings.some((x) => x.sensitive) ? `<details class="sensitive"><summary>몸무게·허리둘레 결과 보기</summary>${d.findings.filter((x) => x.sensitive).map((x) => `<div class="finding"><b>${h(x.title)}</b><p>${h(x.text)}</p>${why(x.source, x.grade)}</div>`).join("")}</details>` : ""}
        ${d.labs.length ? `<h4>건강검진 수치</h4>
          <table class="labs"><thead><tr><th>항목</th><th>수치</th><th>참고 범위 비교</th></tr></thead><tbody>
          ${d.labs.map((l) => `<tr><td>${h(l.name)}</td><td>${h(l.value)} <small>${h(l.unit)}</small></td><td><span class="lab ${h(l.status)}">${h(l.label)}</span></td></tr>
            <tr class="labtext"><td colspan="3">${h(l.text)} <small class="muted">· ${h(l.source)}</small></td></tr>`).join("")}
          </tbody></table>
          ${d.labsOld ? `<p class="note-box">${h(D.labs.old_note)}</p>` : ""}
          ${d.labNotes.map((n) => `<p class="note-box">${h(n)}</p>`).join("")}
          <p class="fine">${h(D.labs.note)} ${h(D.labs.notice || "")}</p>` : ""}
        ${d.good.length ? `<h4>잘하고 있는 점</h4><ul class="lines good">${d.good.map((x) => `<li>${h(x.text)}</li>`).join("")}</ul>` : ""}
        ${d.actions.length ? `<h4>추천 행동</h4>${d.actions.map((a) => `<div class="finding"><b>${h(a.title)}</b><p>${h(a.action)}</p>${why(a.source, a.grade, "action")}</div>`).join("")}` : ""}
        ${!d.findings.length && !d.labs.length && !d.actions.length ? `<p>이 영역은 지금처럼만 유지하면 돼요.</p>` : ""}
      </div>
    </details>`;
}

function suppSection(s) {
  if (!s || s.status === "hidden" || s.status === "need_deep") return "";
  let body = "";
  if (s.status === "gated") body = `<p>${h(s.message)}</p>`;
  else {
    body = s.items.length
      ? s.items.map((x) => `<article class="rec"><h3>${h(x.name)}</h3><p>${h(x.text)}</p>${why(x.source, x.grade, "action")}</article>`).join("")
      : `<p class="muted">지금 답변으로는 꼭 필요한 영양제가 없어요. 음식이 먼저예요.</p>`;
    body += s.notes.map((n) => `<p class="note-box">${h(n.text)}</p>`).join("");
    body += `<p class="muted small">${h(s.dose_note)}</p>`;
  }
  return `<section class="block"><h2 class="sec">영양제</h2>${body}</section>`;
}

function drawResult() {
  const r = S.result;
  const t = r.type;
  const vs = S.vs;
  const lowest = Object.values(r.domains).filter((d) => d.score !== null).sort((a, b) => a.score - b.score)[0];
  const parts = {
    type: `
      <section class="card type-card">
        <div class="eyebrow">나의 건강 행동 유형${r.deep ? " · 전체 결과지" : ""}</div>
        <div class="code">${h(r.code)}</div>
        <div class="split-line num">${h(E.splitLine(r.axes, D))}</div>
        <h2>${h(t.nickname)}</h2>
        <p>${h(t.desc)}</p>
        ${typeScore(r.score)}
        ${r.facts.chrono_label ? `<p class="chrono-badge">${r.facts.chrono === "L" ? "🐦" : "🦉"} <b>${h(r.facts.chrono_label)}</b> · ${r.facts.chrono === "L" ? "아침에 컨디션이 좋은 편이에요" : "저녁에 컨디션이 좋은 편이에요"} <span class="muted small">타고난 성향이라 점수에는 넣지 않았어요.</span></p>` : ""}
        <div class="axes">${E.AXES.map((k) => axisRow(k, r.axes[k], r.border[k], vs?.axes[k])).join("")}</div>
        ${vs ? `<p class="legend"><span class="dot-s me"></span>나 <span class="dot-s friend"></span>친구(${h(vs.code)})</p>` : ""}
        ${battery(r.recovery)}
        ${r.shiftNote ? `<p class="shift-note">${h(r.shiftNote)}</p>` : ""}
        <p class="note">${h(D.safety.state_note)}</p>
      </section>`,
    dashboard: `
      <section class="card dashboard">
        <div class="overall">
          <div><div class="eyebrow">생활 습관 점수</div><div class="big-num">${r.overall ?? "–"}<small>/100</small></div>
            ${r.overall != null ? statusChip(E.statusOf(r.overall, D)) : ""}</div>
          <p class="muted small">마음 영역을 뺀 5개 영역의 평균이에요. 내가 답한 내용으로 계산한 참고 점수이고, 건강 상태를 진단하지 않아요.</p>
        </div>
        ${domainBars(r.domains)}
        <p class="ref-note mono">기준선 50 · 75 &nbsp;|&nbsp; 75 이상 좋음 · 50~74 보통 · 50 미만 관리 필요</p>
      </section>`,
    dashboard_lite: `
      <section class="card dashboard">
        <div class="eyebrow">영역별 점수</div>
        ${domainBars(r.domains, true)}
        <p class="muted small">전체 결과지를 받으면 6개 영역과 생활 습관 점수를 모두 볼 수 있어요.</p>
      </section>`,
    top: r.top.length ? `
      <section class="block">
        <h2 class="sec">나도 몰랐던 것</h2>
        ${r.top.map((i, n) => insightCard(i, n === 0)).join("")}
      </section>` : "",
    safety: `
      <section class="block">
        <h2 class="sec">먼저 확인해 주세요</h2>
        ${r.safety.map((s, n) => {
          const contacts = s.contacts.length ? `<div class="contacts">${s.contacts.map((c) => `<a class="btn ghost small" href="tel:${h(c.tel)}">${h(c.label)} ${h(c.tel)}</a>`).join("")}</div>` : "";
          // 안내가 여러 개면 첫 번째와 상담 전화가 있는 안내만 펼치고, 나머지는 제목만 보여 준다(경고 피로 줄이기)
          if (n === 0 || s.contacts.length) return `<article class="safety"><h3>${h(s.title)}</h3><p>${h(s.message)}</p>${contacts}</article>`;
          return `<details class="safety sfold"><summary><h3>${h(s.title)}</h3></summary><p>${h(s.message)}</p>${contacts}</details>`;
        }).join("")}
      </section>`,
    missions: `
      <section class="block missions">
        <div class="keyword"><span class="eyebrow">${MISSION_MONTH()}의 키워드</span><b>${h(D.modules.keywords[r.missions[0].domain] || r.missions[0].title)}</b></div>
        <h2 class="sec">${MISSION_MONTH()}의 할 일 ${r.missions.length}가지</h2>
        <div class="balance" aria-label="이달의 균형">${Object.entries(D.modules.pillars).map(([k, p]) => {
          const n = r.missions.filter((m) => pillarOf(m.domain) === k).length;
          return `<span class="bal${n ? "" : " zero"}">${p.icon} ${h(p.name)} <b>${n}</b></span>`;
        }).join("")}</div>
        <p class="muted">효과가 가장 클 행동만 골랐어요. <b>1주차엔 핵심 할 일 하나만</b>, 한 주에 하나씩 더해요. 못 한 날이 있어도 다음 날 다시 하면 돼요.</p>
        ${r.missions.map(missionCard).join("")}
        ${r.plan.food ? `<details class="pair"><summary class="eyebrow">덤: 음식 하나 더하고, 하나 줄이기</summary>
          <div class="pair-row">${recCard(r.plan.food.add, "더하기")}${recCard(r.plan.food.reduce, "줄이기")}</div></details>` : ""}
        ${r.plan.next?.length ? `<details class="nextsteps"><summary>여유가 되면, 다음 단계 ${r.plan.next.length}가지</summary>${r.plan.next.map((x) => recCard(x)).join("")}</details>` : ""}
        <div class="card cta-inline">
          <p><b>내일부터 체크해 보세요.</b> 다시 들어오면 첫 화면에 '오늘의 할 일'이 떠요.</p>
        </div>
      </section>`,
    timeline: `
      <section class="block">
        <h2 class="sec">나의 하루 시간표</h2>
        <p class="muted">내가 일어나고 잠드는 시각에 맞춰 할 일을 하루에 넣어 뒀어요.</p>
        <ol class="timeline">${r.timeline.map((x) => `<li class="${x.kind}"><time>${h(x.time)}</time><span>${h(x.label)}</span></li>`).join("")}</ol>
      </section>`,
    domains: `
      <section class="block">
        <h2 class="sec">영역별 결과지</h2>
        ${r.domainDetails.map((d) => domainSection(d, lowest && d.id === lowest.id)).join("")}
      </section>`,
    focus: `
      <section class="block">
        <h2 class="sec">관심사 결과지</h2>
        ${(r.focusDetails || []).map((d) => `
          <article class="card focus">
            <div class="eyebrow">${icon(d.id)}관심사: ${h(d.name)}</div>
            ${d.findings.length ? d.findings.map((x) => `<div class="finding"><b>${h(x.title)}</b><p>${h(x.text)}</p>${why(x.source, x.grade)}</div>`).join("") : `<p>지금 습관으로 잘하고 있어요. 아래 영역별 결과지도 확인해 보세요.</p>`}
            ${d.actions.length ? `<h4>추천 행동</h4>${d.actions.map((a) => `<div class="finding"><b>${h(a.title)}</b><p>${h(a.action)}</p>${why(a.source, a.grade, "action")}</div>`).join("")}` : ""}
          </article>`).join("")}
      </section>`,
    peers: `
      <section class="block">
        <h2 class="sec">또래와 비교하면</h2>
        <p class="muted">공식 통계와 내 답을 나란히 놓았어요.</p>
        <div class="peers">${(r.peers || []).map((p) => `
          <article class="peer">
            <div class="peer-stat"><b class="num">${h(p.stat)}</b><span>${h(p.label)}</span></div>
            <p>${h(p.text)}</p>
            <small class="muted">${h(p.source)}</small>
          </article>`).join("")}</div>
      </section>`,
    lifestage: r.stage ? `
      <section class="block">
        <h2 class="sec">${h(r.stage.title)}</h2>
        <div class="stage">${r.stage.points.map((p) => `
          <article class="stage-item"><span class="stage-icon" aria-hidden="true">${p.icon}</span><div><b>${h(p.title)}</b><p>${h(p.text)}</p></div></article>`).join("")}</div>
      </section>` : "",
    screenings: `
      <section class="block">
        <h2 class="sec">내 나이에 챙길 검진·예방접종</h2>
        <p class="muted">${h(D.screenings.note)}</p>
        <ul class="screen-list">${(r.screenings || []).map((x) => `
          <li><span class="kind ${x.kind === "검진" ? "k1" : "k2"}">${h(x.kind)}</span><div><b>${h(x.name)}</b> <span class="muted small">· ${h(x.when)}</span><p>${h(x.text)}</p></div></li>`).join("")}
        </ul>
      </section>`,
    pattern: `
      <section class="block">
        <h2 class="sec">나는 이런 사람</h2>
        <ul class="lines">${r.patterns.map((p) => `<li>${h(p)}</li>`).join("")}</ul>
        <h4 class="subsec">잘하고 있는 것</h4>
        <ul class="lines good">${r.strengths.map((s) => `<li>${h(s.text)}</li>`).join("")}</ul>
      </section>`,
    strengths: "",
    improvements: `
      <section class="block">
        <h2 class="sec">바꾸면 좋은 것</h2>
        <ul class="lines soft">${r.improvements.map((s) => `<li>${h(s.text)}</li>`).join("")}</ul>
      </section>`,
    supplements: suppSection(r.supplements),
    deep: `
      <section class="card cta">
        <div class="eyebrow">2단계 · 더 정확하게</div>
        <h3>전체 결과지 받기 <span class="muted">· 10분쯤</span></h3>
        <p class="muted">수면, 활동·체력, 영양, 마음, 음주·흡연, 몸 상태까지 6개 영역을 보고 할 일을 최대 5개로 늘려 드려요. 건강검진 수치도 해석해 드려요.</p>
        <button class="btn primary" id="deep">이어서 하기</button>
      </section>`,
    share: `
      <section class="block">
        <h2 class="sec">친구와 함께</h2>
        <article class="rec mate">
          <div class="eyebrow">같이 운동하면 좋은 유형</div>
          <h3>${h(r.mate.code)} · ${h(r.mate.nickname)}</h3>
          <p>${h(r.mate.reason)}</p>
        </article>
        ${vs ? `<article class="rec"><div class="eyebrow">친구와 비교</div><h3>나 ${h(r.code)} · 친구 ${h(vs.code)}</h3>
          <p>둘의 주말 시차 차이는 <b>${Math.abs((r.metrics.SJL ?? 0) - vs.SJL).toFixed(1)}시간</b>이에요. 위 막대에서 회색 점이 친구예요.</p></article>` : ""}
        <div class="row">
          <button class="btn primary" id="card">유형 카드 저장</button>
          <button class="btn ghost" id="invite">친구랑 비교하기</button>
        </div>
        <p class="muted small">카드에는 유형과 HBTI 점수만 들어가요. 키, 몸무게, 영역별 점수는 들어가지 않아요.</p>
      </section>`,
    retest: (() => {
      const d = retestDate();
      return `
      <section class="card cta">
        <h3>30일 뒤 ${fmtDate(d)}에 다시 해 보기</h3>
        <p class="muted">캘린더에 알림을 넣어 드려요. 같은 기기에서 다시 하면 달라진 점을 비교해 드려요.</p>
        <div class="row">
          <button class="btn primary" id="ics">캘린더에 추가</button>
          <a class="btn ghost" id="gcal" target="_blank" rel="noopener" href="${h(icsFile(d).gcal)}">구글 캘린더</a>
        </div>
      </section>`;
    })(),
    feedback: `
      <section class="block center">
        <h2 class="sec">이 결과, 나랑 잘 맞나요?</h2>
        <div class="chips" id="empathy">${[1, 2, 3, 4, 5].map((n) => `<button class="chip" data-emp="${n}">${n}</button>`).join("")}</div>
        <p class="muted small">1 전혀 아니다 · 5 딱 나다</p>
      </section>`
  };

  render(`
    ${S.justDeep ? `<p class="toast">전체 결과지를 반영했어요. 할 일도 다시 골랐어요.</p>` : ""}
    ${reportHead(r)}
    ${retestSection(r)}
    <nav class="rnav" aria-label="결과 바로가기">${r.sections.filter((s) => NAV[s] && parts[s]).map((s) => `<a href="#sec-${s}" data-nav="${s}">${NAV[s]}</a>`).join("")}</nav>
    <div class="rlayout">
      <aside class="rside"><div id="sec-type" class="anchor">${parts.type}</div></aside>
      <div class="rmain">${(() => {
        const sec = (s) => parts[s] ? `<div id="sec-${s}" class="anchor">${parts[s]}</div>` : "";
        const rest = r.sections.filter((s) => s !== "type");
        const tail = rest.filter((s) => TAIL.has(s));
        const folded = rest.filter((s) => FOLD.has(s) && parts[s]);
        const head = rest.filter((s) => !TAIL.has(s) && !FOLD.has(s));
        return head.map(sec).join("")
          + (folded.length ? `<div class="fold" id="fold"><button class="btn ghost fold-btn" id="unfold" aria-expanded="false" aria-controls="fold-body">📖 자세한 결과지 펼치기 <small>${folded.map((s) => FOLD_NAME[s]).filter(Boolean).join(" · ")}</small></button><div class="fold-body" id="fold-body" hidden>${folded.map(sec).join("")}</div></div>` : "")
          + tail.map(sec).join("");
      })()}</div>
    </div>
    <footer class="foot">
      <p><b>${h(D.safety.disclaimer)}</b></p>
      <p class="fine">근거 등급 · A ${h(D.recs.grades.A)} · B ${h(D.recs.grades.B)} · C ${h(D.recs.grades.C)}<br>'근거'는 그 사실이 맞다는 근거, '효과 근거'는 그 행동이 효과가 있다는 근거예요.</p>
      <div class="row no-print">
        <button class="btn ghost small" id="print">결과지 PDF로 저장</button>
        <button class="btn ghost small" id="home">처음으로</button>
        <button class="btn ghost small" id="wipe">이 기기에서 기록 지우기</button>
      </div>
      <p class="fine"><a href="privacy.html">개인정보 처리방침</a></p>
    </footer>`, bindResult);
  S.justDeep = false;
}

function bindResult() {
  const r = S.result;
  on("[data-new]", "click", (e) => {
    track("hbti_insight_new", { insight: e.currentTarget.dataset.new });
    e.currentTarget.textContent = "👍 고마워요";
    e.currentTarget.disabled = true;
  });
  on(".why", "toggle", (e) => { if (e.currentTarget.open) track("hbti_evidence_open"); });
  on(".domain", "toggle", (e) => { if (e.currentTarget.open) track("hbti_domain_open"); });
  on("#deep", "click", startDeep);
  const unfold = (silent) => {
    const body = document.getElementById("fold-body");
    if (!body || !body.hidden) return;
    body.hidden = false;
    const b = document.getElementById("unfold");
    b.setAttribute("aria-expanded", "true");
    b.hidden = true;
    revealOnScroll();
    trackSectionViews();
    if (!silent) track("hbti_unfold");
  };
  const reveal = (el) => { if (el && el.closest(".fold-body")) unfold(true); zoomTo(el); };
  on("#unfold", "click", () => { unfold(); zoomTo(document.querySelector("#fold-body .anchor")); });
  on("[data-nav]", "click", (e) => {
    e.preventDefault();
    track("hbti_nav", { to: e.currentTarget.dataset.nav });
    reveal(document.getElementById("sec-" + e.currentTarget.dataset.nav));
  });
  // 영역 카드 → 그 영역 상세로. 핵심 질문만 한 경우엔 상세가 없으니 '전체 결과지 받기'로
  trackSectionViews();
  const gotoDomain = (id) => reveal(document.getElementById("dom-" + id) || document.getElementById("sec-deep"));
  on("[data-goto]", "click", (e) => gotoDomain(e.currentTarget.dataset.goto));
  on("[data-goto]", "keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); gotoDomain(e.currentTarget.dataset.goto); } });
  revealOnScroll();
  on("#home", "click", () => { S.zoomDir = "out"; S.mode = "intro"; draw(); });
  on("#wipe", "click", wipeLocal);
  on("#print", "click", () => { track("hbti_print"); unfold(true); $app.querySelectorAll("details").forEach((d) => { d.open = true; }); window.print(); });
  on("#card", "click", () => shareCard(r));
  on("#invite", "click", async () => {
    // 유형 페이지로 공유하면 카톡·SNS 미리보기에 그 유형 전용 이미지가 뜬다. 받은 사람은 페이지에서 바로 비교 검사로 들어온다.
    const base = `${location.origin}${location.pathname.replace(/[^/]*$/, "")}`;
    const url = `${base}types/${r.code}.html?vs=${encodeURIComponent(E.encodeVs(r))}`;
    const text = `내 건강 유형은 ${r.code} · ${r.type.nickname} (${E.splitLine(r.axes, D)}, HBTI 점수 ${r.score}점)! 너는 뭐 나와? 같이 비교해 보자`;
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
    $app.querySelector("#empathy").innerHTML = `<p>고마워요!</p>`;
  });
}

function wipeLocal() {
  if (!confirm("이 기기에 저장된 결과와 할 일 기록을 모두 지울까요? 되돌릴 수 없어요.")) return;
  try { [HISTORY_KEY, MISSION_KEY, PID_KEY].forEach((k) => localStorage.removeItem(k)); } catch { /* 무시 */ }
  S.result = null; S.prev = null; S.answers = {}; S.mode = "intro";
  track("hbti_wipe");
  toast("이 기기의 기록을 지웠어요");
  draw();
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
  g.addColorStop(0, "#2e2e30"); g.addColorStop(1, "#3d3a36");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const font = '"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';
  x.fillStyle = "#f6d6a8"; x.font = `600 44px ${font}`; x.textAlign = "center";
  x.fillText("HBTI · 나의 건강 행동 유형", W / 2, 220);
  x.fillStyle = "#ffffff"; x.font = `800 230px ${font}`;
  x.fillText(r.code, W / 2, 520);
  x.font = `700 76px ${font}`;
  x.fillText(r.type.nickname, W / 2, 660);
  x.fillStyle = "#e9e2d8"; x.font = `400 44px ${font}`;
  let y = wrapText(x, r.type.desc, W / 2, 760, 860, 64);
  y = Math.max(y + 40, 920);
  if (typeof r.score === "number") {
    x.textAlign = "center"; x.fillStyle = "#f6d6a8"; x.font = `700 48px ${font}`;
    x.fillText(`HBTI 점수 ${r.score}점`, W / 2, y); y += 90;
  }
  for (const k of E.AXES) {
    const ax = D.core.axes[k];
    const v = r.axes[k];
    const first = v >= 50;
    x.font = `700 44px ${font}`;
    x.textAlign = "left"; x.fillStyle = first ? "#ffffff" : "rgba(255,255,255,.55)";
    x.fillText(`${ax.letters[0]} ${ax.labels[0]} ${v}%`, 120, y);
    x.textAlign = "right"; x.fillStyle = first ? "rgba(255,255,255,.55)" : "#ffffff";
    x.fillText(`${100 - v}% ${ax.labels[1]} ${ax.letters[1]}`, W - 120, y);
    x.fillStyle = "rgba(255,255,255,.22)";
    x.beginPath(); x.roundRect(120, y + 30, W - 240, 24, 12); x.fill();
    x.fillStyle = "#e3a23b";
    x.beginPath(); x.roundRect(120, y + 30, Math.max(24, (W - 240) * v / 100), 24, 12); x.fill();
    y += 170;
  }
  x.textAlign = "center"; x.fillStyle = "#f6d6a8"; x.font = `400 40px ${font}`;
  x.fillText("유형은 지금 상태예요. 30일 뒤엔 바뀔 수 있어요.", W / 2, H - 260);
  x.fillStyle = "#ffffff"; x.font = `700 48px ${font}`;
  x.fillText("나도 해 보기 →", W / 2, H - 160);
  x.fillStyle = "#e9e2d8"; x.font = `400 36px ${font}`;
  x.fillText(location.host + location.pathname, W / 2, H - 100);
  const blob = await new Promise((res) => c.toBlob(res, "image/png"));
  track("hbti_share", { kind: "card", code: r.code });
  const file = new File([blob], `hbti-${r.code}.png`, { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: "HBTI" }); return; }
  } catch { /* 취소 시 다운로드로 */ }
  downloadBlob(blob, file.name);
}

/* ---------- 왼쪽 메뉴(모바일은 아래 탭)와 메뉴 화면 ---------- */

const TAB_OF = { intro: "intro", result: "result", missions: "missions", history: "history", settings: "settings" };
const FOCUS_MODES = new Set(["chapter", "interlude", "checkpoint", "consent", "blocked"]);

function goTab(tab) {
  if (S.mode === tab) return;
  const order = ["intro", "result", "missions", "history", "settings"];
  S.zoomDir = order.indexOf(tab) < order.indexOf(TAB_OF[S.mode] || "intro") ? "out" : "in";
  track("hbti_tab", { tab });
  S.mode = tab;
  draw();
}

function syncNav() {
  document.body.classList.toggle("focus", FOCUS_MODES.has(S.mode));
  document.querySelectorAll("[data-tab]").forEach((b) => {
    if (b.dataset.tab === TAB_OF[S.mode]) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
}

function pageHead(title, sub) {
  return `<section class="report-head"><div><h1>${h(title)}</h1>${sub ? `<p class="rh-date">${h(sub)}</p>` : ""}</div></section>`;
}

function emptyState(icon, title, text, cta = "시작하기") {
  return `<section class="card empty">
    <div class="empty-icon" aria-hidden="true">${icon}</div>
    <h2>${h(title)}</h2><p class="muted">${h(text)}</p>
    <button class="btn primary" id="go-start">${h(cta)}</button>
  </section>`;
}

function bindEmpty() {
  on("#go-start", "click", () => startJourney(!!store.get(HISTORY_KEY, []).length));
}

function drawReportEmpty() {
  const last = store.get(HISTORY_KEY, []).at(-1);
  if (!last) {
    return render(pageHead("나의 건강 결과지") + emptyState("📋", "아직 결과지가 없어요", "질문에 답하면 유형, 영역별 점수, 이달의 할 일이 담긴 결과지를 만들어 드려요."), bindEmpty);
  }
  const t = D.types.types[last.code];
  const d = new Date(last.date);
  render(`
    ${pageHead("나의 건강 결과지", `마지막 검사 ${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`)}
    <section class="card type-card">
      <div class="eyebrow">지난 결과</div>
      <div class="code">${h(last.code)}</div>
      ${t && last.axes ? `<div class="split-line num">${h(E.splitLine(last.axes, D))}</div>` : ""}
      <h2>${h(t?.nickname || "예전 기준 유형")}</h2>
      ${t ? typeScore(last.score, true) : ""}
      <p>${h(t?.desc || "")}</p>
      ${typeof last.recovery === "number" ? battery(last.recovery) : ""}
    </section>
    <p class="muted small">답한 내용은 이 기기에 남기지 않아요. 다시 하면 새 결과지를 받고, 지난 결과와 비교해 드려요.</p>
    <button class="btn primary big" id="go-start">다시 하기</button>`, bindEmpty);
}

function drawMissions() {
  const t = missionTracker();
  if (!t) {
    return render(pageHead("이달의 할 일") + emptyState("🎯", "아직 할 일이 없어요", "검사를 마치면 나에게 효과가 가장 큰 행동 3~5개를 이달의 할 일로 드려요."), bindEmpty);
  }
  const counts = {};
  for (const ids of Object.values(t.checks)) for (const id of ids) counts[id] = (counts[id] || 0) + 1;
  render(`
    ${pageHead(`${t.month || MISSION_MONTH(t.start)}의 할 일`, `${Math.min(t.day, 30)}일째 · 한 주에 하나씩 열려요`)}
    ${trackerCard(t)}
    <section class="block">
      <h2 class="sec">할 일별 기록</h2>
      ${t.missions.map((m, i) => {
        const locked = (m.startDay || 1) > t.day;
        const days = Math.max(1, Math.min(t.day, 30) - (m.startDay || 1) + 1);
        const n = counts[m.id] || 0;
        const pct = locked ? 0 : Math.min(100, Math.round((n / days) * 100));
        return `<article class="mission${i === 0 ? " main" : ""}${locked ? " locked-m" : ""}">
          <div class="mhead"><span class="mno">${i + 1}</span><div><div class="eyebrow">${i === 0 ? "핵심 할 일" : `할 일 ${i + 1}`} · ${locked ? `${(m.startDay || 1) - t.day}일 뒤 시작` : `${n}번 체크`}</div><h3>${h(m.title)}</h3></div></div>
          ${m.cue ? `<p class="mcue"><b>언제</b> ${h(m.cue)}</p>` : ""}
          <p class="mgoal"><b>목표</b> ${h(m.goal)}</p>
          <div class="meter" role="img" aria-label="${h(m.title)} 달성률 ${pct}%"><div style="width:${pct}%"></div></div>
        </article>`;
      }).join("")}
    </section>`, bindTracker);
}

function trendChart(points) {
  // 단일 지표(회복 게이지) 추이. 점마다 날짜·값 툴팁
  const W = 320, H = 120, P = 24;
  const xs = points.map((_, i) => P + (points.length === 1 ? (W - 2 * P) / 2 : (i * (W - 2 * P)) / (points.length - 1)));
  const ys = points.map((p) => H - P - (p.v / 100) * (H - 2 * P));
  const line = xs.map((x, i) => `${x},${ys[i]}`).join(" ");
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="회복 게이지 추이">
    ${[25, 50, 75].map((g) => `<line x1="${P}" x2="${W - P}" y1="${H - P - (g / 100) * (H - 2 * P)}" y2="${H - P - (g / 100) * (H - 2 * P)}" class="tg"/>`).join("")}
    <polyline points="${line}" class="tl"/>
    ${xs.map((x, i) => `<g class="tp"><circle cx="${x}" cy="${ys[i]}" r="9" class="hit"/><circle cx="${x}" cy="${ys[i]}" r="4.5"/><title>${h(points[i].label)} · ${points[i].v}점</title></g>`).join("")}
    ${xs.map((x, i) => `<text x="${x}" y="${H - 6}" class="tx">${h(points[i].short)}</text>`).join("")}
  </svg>`;
}

function drawHistory() {
  const hs = store.get(HISTORY_KEY, []);
  if (!hs.length) {
    return render(pageHead("나의 기록") + emptyState("📈", "아직 기록이 없어요", "매달 다시 하면 유형과 점수가 어떻게 바뀌는지 여기에 쌓여요."), bindEmpty);
  }
  const pts = hs.filter((x) => typeof x.recovery === "number").map((x) => {
    const d = new Date(x.date);
    return { v: x.recovery, label: `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`, short: `${d.getMonth() + 1}/${d.getDate()}` };
  });
  render(`
    ${pageHead("나의 기록", `검사 ${hs.length}회`)}
    ${pts.length >= 2 ? `<section class="card"><div class="eyebrow">회복 게이지 추이</div>${trendChart(pts.slice(-8))}<p class="muted small">점에 마우스를 올리거나 길게 누르면 날짜와 점수가 보여요.</p></section>`
      : `<section class="card"><div class="eyebrow">회복 게이지 추이</div><p class="muted">다음 달에 한 번 더 하면 추이 그래프가 그려져요.</p></section>`}
    <section class="block">
      <h2 class="sec">지난 결과</h2>
      <ul class="hist">${[...hs].reverse().map((x) => {
        const d = new Date(x.date);
        const t = D.types.types[x.code];
        return `<li class="card hist-item">
          <div class="hi-code num">${h(x.code)}</div>
          <div class="hi-body"><b>${h(t?.nickname || "")}</b><span class="muted small">${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}</span></div>
          <div class="hi-scores">${typeof x.metrics?.overall === "number" ? `<span class="chip-s">생활 ${x.metrics.overall}</span>` : ""}${typeof x.score === "number" ? `<span class="chip-s">HBTI ${x.score}</span>` : ""}<span class="chip-s">회복 ${x.recovery}</span></div>
        </li>`;
      }).join("")}</ul>
    </section>`);
}

function drawSettings() {
  const hasPid = !!store.get(PID_KEY, null);
  render(`
    ${pageHead("설정")}
    <section class="card setting">
      <h3>🔒 내 기록</h3>
      <p class="muted">결과 요약과 할 일 기록은 이 기기의 브라우저에만 저장돼요. 저장에 동의한 경우에만 이름·연락처 없이 무작위 번호로 서버에 저장해요.</p>
      <div class="row"><button class="btn ghost" id="wipe">이 기기에서 기록 지우기</button>
      ${hasPid ? `<button class="btn ghost" id="erase">서버 응답도 삭제 요청</button>` : ""}</div>
      <p class="muted small"><a href="privacy.html">개인정보 처리방침</a></p>
    </section>
    <section class="card setting">
      <h3>📦 기록 옮기기</h3>
      <p class="muted">폰을 바꾸거나 브라우저 기록을 지우면 할 일 기록이 사라져요. 백업 코드를 메모해 두면 다른 기기에서 그대로 불러올 수 있어요.</p>
      <div class="row"><button class="btn ghost" id="backup">백업 코드 복사</button><button class="btn ghost" id="restore">백업 코드 붙여넣기</button></div>
    </section>
    <section class="card setting">
      <h3>📚 근거 등급</h3>
      <p class="muted">A ${h(D.recs.grades.A)} · B ${h(D.recs.grades.B)} · C ${h(D.recs.grades.C)}</p>
      <p class="muted small">'근거'는 그 사실이 맞다는 근거, '효과 근거'는 그 행동이 효과가 있다는 근거예요.</p>
    </section>
    <section class="card setting">
      <h3>ℹ️ HBTI 소개</h3>
      <p class="muted">${h(D.safety.disclaimer)} ${h(D.safety.state_note)}</p>
      <p class="muted small mono">데이터 버전 ${h(D.core.version)} · ${h(D.modules.version)}</p>
    </section>`, () => {
    on("#wipe", "click", wipeLocal);
    on("#erase", "click", eraseServer);
    on("#backup", "click", backupCode);
    on("#restore", "click", restoreCode);
  });
}

const BACKUP_KEYS = [HISTORY_KEY, MISSION_KEY, PID_KEY];

async function backupCode() {
  const payload = Object.fromEntries(BACKUP_KEYS.map((k) => [k, store.get(k, null)]));
  const code = "HBTI1." + btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  try { await navigator.clipboard.writeText(code); toast("백업 코드를 복사했어요. 메모장에 붙여 두세요"); }
  catch { prompt("아래 코드를 복사해 두세요", code); }
  track("hbti_backup");
}

function restoreCode() {
  const code = (prompt("백업 코드를 붙여 넣어 주세요") || "").trim();
  if (!code) return;
  try {
    if (!code.startsWith("HBTI1.")) throw new Error("bad");
    const payload = JSON.parse(decodeURIComponent(escape(atob(code.slice(6)))));
    if (typeof payload !== "object" || !payload) throw new Error("bad");
    for (const k of BACKUP_KEYS) if (payload[k] != null) store.set(k, payload[k]);
    S.prev = (store.get(HISTORY_KEY, []) || []).at(-1) || null;
    toast("기록을 불러왔어요");
    track("hbti_restore");
    goTab("missions");
  } catch { toast("코드를 읽지 못했어요. 처음부터 끝까지 그대로 붙여 넣어 주세요"); }
}

async function eraseServer() {
  const p = store.get(PID_KEY, null);
  if (!p || !confirm("서버에 저장된 내 응답(무작위 번호로 저장된 것)의 삭제를 요청할까요? 운영자가 확인 후 지우고, 이 기기의 기록도 함께 지워요.")) return;
  const ok = await requestDeletion(p);
  if (!ok) return toast("요청을 보내지 못했어요. 잠시 뒤 다시 해 주세요");
  try { BACKUP_KEYS.forEach((k) => localStorage.removeItem(k)); } catch { /* 무시 */ }
  S.result = null; S.prev = null; S.answers = {}; S.mode = "intro";
  track("hbti_erase_request");
  toast(`삭제를 요청했어요 (번호 ${p.slice(-6)})`);
  draw();
}

/* ---------- 프레지식 줌 ---------- */

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** 결과 안에서 특정 요소로 날아가 확대 강조 */
function zoomTo(el) {
  if (!el) return;
  if (el.tagName === "DETAILS") el.open = true;
  el.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
  if (reduceMotion()) return;
  el.classList.remove("zoom-focus");
  void el.offsetWidth;
  el.classList.add("zoom-focus");
  setTimeout(() => el.classList.remove("zoom-focus"), 1100);
}

/** 스크롤하면 섹션이 하나씩 떠오르게 */
function revealOnScroll() {
  const els = $app.querySelectorAll(".anchor, .metric");
  if (reduceMotion() || !("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
  }, { rootMargin: "0px 0px -8% 0px" });
  els.forEach((e) => { e.classList.add("reveal"); io.observe(e); });
}

/** 어떤 결과 섹션을 실제로 봤는지 (섹션당 1번). 결과 화면 압축의 근거 데이터 */
const seenSections = new Set();
function trackSectionViews() {
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const id = en.target.id.replace(/^sec-/, "");
      io.unobserve(en.target);
      if (seenSections.has(id)) continue;
      seenSections.add(id);
      track("hbti_section_view", { section: id, deep: S.result?.deep ? 1 : 0 });
    }
  }, { threshold: 0.35 });
  $app.querySelectorAll(".anchor[id^='sec-']").forEach((e) => io.observe(e));
}

/* ---------- 시작 ---------- */

function draw() {
  document.body.classList.toggle("wide", S.mode === "result");
  syncNav();
  if (S.mode === "result" && !S.result) return drawReportEmpty();
  if (S.mode === "missions") return drawMissions();
  if (S.mode === "history") return drawHistory();
  if (S.mode === "settings") return drawSettings();
  if (S.mode === "intro") return drawIntro();
  if (S.mode === "chapter") return drawChapter();
  if (S.mode === "interlude") return drawInterlude();
  if (S.mode === "checkpoint") return drawCheckpoint();
  if (S.mode === "consent") return drawConsent();
  if (S.mode === "blocked") return drawBlocked();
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
  } catch {
    render(`<section class="card center"><h2>불러오지 못했어요</h2><p class="muted">잠시 뒤 새로고침해 주세요.</p></section>`);
    return;
  }
  const qs = new URLSearchParams(location.search);
  S.vs = E.parseVs(qs.get("vs"));
  const from = qs.get("from");
  if (from && D.types.types[from]) track("hbti_from_type_page", { type: from, invited: S.vs ? 1 : 0 });
  document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => goTab(b.dataset.tab)));
  document.addEventListener("pointerdown", (e) => {
    const r = document.documentElement;
    r.style.setProperty("--ox", `${e.clientX}px`);
    r.style.setProperty("--oy", `${e.clientY}px`);
  }, { passive: true });
  draw();
}

boot();
