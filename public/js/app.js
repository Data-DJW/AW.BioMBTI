// HBTI 화면. 계산은 engine.js, 저장·계측은 firebase.js가 담당한다.
// 흐름: 홈 → 질문(기본 정보 + 네 영역) → 결과(건강 습관 점수 → 유형 → 3개월 플랜) → 12주 체크 → 재검사
import * as E from "./engine.js";
import { initAnalytics, track, saveToFirestore, requestDeletion } from "./firebase.js";

const $app = document.getElementById("app");
const DATA_FILES = { bio: "questions.bio", core: "questions.core", types: "types", habits: "habits", safety: "safety" };
const DRAFT_KEY = "hbti.draft";
const HISTORY_KEY = "hbti.history";
const PLAN_KEY = "hbti.plan";
const PID_KEY = "hbti.pid";
const OLD_KEYS = ["hbti.missions"]; // 예전 30일 할 일 기록
const DAY_MS = 86400000;
const WEEKS = 12;
let pillTimer = 0; // 선택지 탭 → 넘어가기 예약(중복 방지)

let D = null;
const S = { mode: "intro", answers: {}, chapter: 0, consent: null, result: null, prev: null, savedCore: false, planKept: false };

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
const addDays = (iso, n) => new Date(new Date(iso).getTime() + n * DAY_MS);
const signed = (n) => (n > 0 ? `+${n}` : String(n));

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
  // 화면이 바뀔 때만 줌: 누른 지점으로 들어가고(in), 뒤로 가면 빠져나온다(out)
  const zoom = !keepScroll && S.zoom !== false && document.startViewTransition && !reduceMotion();
  document.documentElement.dataset.zoom = S.zoomDir || "in";
  S.zoom = true; S.zoomDir = "in";
  if (zoom) document.startViewTransition(apply); else apply();
}

function on(sel, ev, fn, root = $app) {
  root.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));
}

function gradeBadge(g, label = "효과 근거") {
  return `<span class="grade grade-${h(g)}" title="${h(D.habits.grades[g] || "")}">${h(label)} ${h(g)}</span>`;
}

function why(source, grade) {
  return `<details class="why"><summary>근거 보기 ${gradeBadge(grade)}</summary><p>${h(source)}</p></details>`;
}

function toast(msg) {
  const t = document.createElement("p");
  t.className = "toast float";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2400);
}

function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

const tagName = (t) => D.habits.tags[t] || t;
const areaName = (k) => D.core.axes[k].name;
const AREA_ICON = { time: "⏰", move: "🏃", fuel: "🍽️", mind: "🧘" };

/* ---------- 챕터 구성 ---------- */

function chapters() {
  const list = [{ id: "bio", kind: "bio", icon: "👤", title: "기본 정보", subtitle: "자고 일어나는 시각과 요즘 컨디션을 알려 주세요." }];
  for (const c of D.core.chapters) list.push({ id: c.id, kind: "core", icon: c.icon, title: c.title, subtitle: c.subtitle, items: c.items, did: c.did_you_know, letter: c.letter });
  return list;
}

function chapterQuestions(ch) {
  if (ch.kind === "bio") return E.visibleBio(S.answers, D);
  return ch.items.map((id) => D.core.questions.find((q) => q.id === id));
}

const answered = (q) => q.id in S.answers;

function journeyProgress() {
  let total = 0, done = 0;
  for (const ch of chapters()) {
    const qs = chapterQuestions(ch);
    total += qs.length;
    done += qs.filter(answered).length;
  }
  const p = Math.min(1, done / Math.max(1, total));
  // 처음에 빠르게 차오르는 막대가 이탈을 줄인다(Villar 외 2013). 시작하면 8%를 미리 채운다.
  return Math.min(100, Math.round(8 + 92 * (1 - Math.pow(1 - p, 1.6))));
}

function setAnswer(id, value) {
  S.answers = E.pruneAnswers({ ...S.answers, [id]: value }, D);
  saveDraft();
}

/** 중간에 나가도 이어서 할 수 있게, 답을 이 기기에 임시 저장(결과가 나오면 지운다) */
function saveDraft() {
  store.set(DRAFT_KEY, { v: D.core.version, at: new Date().toISOString(), answers: S.answers, chapter: S.chapter, consent: S.consent });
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

/* ---------- 12주 플랜 기록 ---------- */

/** 이 기기에 저장된 3개월 플랜 (+ 지금 몇 주째인지) */
function planTracker() {
  const t = store.get(PLAN_KEY, null);
  if (!t || !t.months?.length) return null;
  const week = Math.max(1, E.weekOf(t.start));
  return { ...t, week };
}

function savePlan(t) {
  const { week, ...rest } = t;
  store.set(PLAN_KEY, rest);
}

const CHECK_LABEL = [["2", "다 했어요"], ["1", "반만 했어요"], ["0", "못 했어요"]];

/** 이번 주 체크 카드 (홈·플랜 화면 공용) */
function weekCard(t) {
  const w = Math.min(t.week, WEEKS);
  const act = E.activeHabits(t, w);
  const cur = t.checks?.[w] || {};
  const done = act.every((m) => cur[m.id] !== undefined);
  const rate = Math.round(E.weeklyRate(t, t.checks, Math.max(1, w - (done ? 0 : 1))) * 100);
  const last = t.checkpoints?.at(-1);
  const scoreNow = last ? last.score : t.now;
  const checkpoint = t.week >= WEEKS ? "final" : (t.week === 5 || t.week === 9) && !(t.checkpoints || []).some((c) => c.week >= t.week - 1) ? "mid" : null;
  return `
    <section class="card tracker${done ? " cheer" : ""}">
      <div class="tracker-head">
        <div><div class="eyebrow">3개월 플랜 · ${w}주차 / ${WEEKS}주</div><h3>이번 주 체크</h3></div>
        <span class="goal-chip num">${scoreNow} → <b>${t.target}</b>점</span>
      </div>
      <div class="weekstrip" aria-label="12주 기록">${Array.from({ length: WEEKS }, (_, i) => {
        const wk = i + 1;
        const a = E.activeHabits(t, wk);
        const got = a.reduce((s, m) => s + (t.checks?.[wk]?.[m.id] ?? 0), 0);
        const has = a.some((m) => t.checks?.[wk]?.[m.id] !== undefined);
        const lv = !has ? "" : got >= a.length * 2 ? " l3" : got >= a.length ? " l2" : " l1";
        return `<span class="wk${lv}${wk === w ? " now" : ""}${wk % 4 === 0 ? " mend" : ""}" title="${wk}주차"></span>`;
      }).join("")}</div>
      ${done ? `<p class="done-msg">🎉 이번 주 체크 끝! 다음 주에 또 만나요.</p>` : ""}
      <div class="wchecks">${act.map((m) => `
        <div class="wcheck">
          <div class="wc-title"><span class="mno">${m.month}</span><span><b>${h(m.title)}</b><small>${h(m.goal)}</small></span></div>
          <div class="seg" role="group" aria-label="${h(m.title)} 이번 주">${CHECK_LABEL.map(([v, l]) => `<button class="segb${String(cur[m.id]) === v ? " on" : ""}" data-wk="${w}" data-habit="${h(m.id)}" data-val="${v}" aria-pressed="${String(cur[m.id]) === v}">${l}</button>`).join("")}</div>
        </div>`).join("")}
      </div>
      ${t.months.filter((m) => !act.includes(m)).map((m) => `<p class="muted small">🔒 ${m.month}개월 차 습관은 ${(m.month - 1) * 4 + 1}주차에 열려요</p>`).join("")}
      <p class="muted small">지금까지 달성률 ${rate}%</p>
      ${checkpoint ? `<div class="card cta-inline"><p><b>${checkpoint === "final" ? "12주를 다 채웠어요! 최종 재검사로 얼마나 올랐는지 확인해 봐요." : `${t.week - 1}주가 지났어요. 5분 중간 점검으로 지금 점수를 확인해 봐요.`}</b></p><button class="btn primary" id="recheck">${checkpoint === "final" ? "최종 재검사 하기" : "중간 점검 하기"}</button></div>` : ""}
    </section>`;
}

function bindWeek() {
  on("[data-habit]", "click", (e) => {
    const b = e.currentTarget;
    const t = planTracker();
    if (!t) return;
    const w = Number(b.dataset.wk);
    t.checks = t.checks || {};
    t.checks[w] = { ...(t.checks[w] || {}), [b.dataset.habit]: Number(b.dataset.val) };
    savePlan(t);
    track("hbti_week_check", { week: w, habit: b.dataset.habit, val: Number(b.dataset.val) });
    S.zoom = false;
    const y = window.scrollY;
    draw();
    window.scrollTo({ top: y });
  });
  on("#recheck", "click", () => { track("hbti_recheck_start"); startJourney(true); });
}

/* ---------- 홈 ---------- */

const SAMPLE_TYPES = ["RABC", "IAFT", "RSBT", "ISFC"];
const CONCERN_ICON = { fatigue: "🔋", brainfog: "🌫️", focus: "🎯", metabolism: "🔥", stress: "🌀" };
const LOGO = `<svg viewBox="0 0 48 48" width="40" height="40"><path d="M24 3 42 13.5v21L24 45 6 34.5v-21Z" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="5" fill="currentColor"/><circle cx="24" cy="11" r="2.5" fill="currentColor"/><circle cx="35" cy="31" r="2.5" fill="currentColor"/><circle cx="13" cy="31" r="2.5" fill="currentColor"/><path d="M24 13.5V19M33 29.5l-4.5-3M15 29.5l4.5-3" stroke="currentColor" stroke-width="2"/></svg>`;

function resumeJourney(d) {
  S.answers = d.answers; S.chapter = d.chapter || 0; S.consent = d.consent ?? null;
  S.result = null; S.prev = null; S.draftMulti = {}; S.savedCore = false;
  track("hbti_resume", { chapter: S.chapter });
  S.mode = "chapter";
  draw();
}

function startJourney(isRetest) {
  clearDraft();
  S.answers = {}; S.chapter = 0; S.consent = null; S.savedCore = false;
  S.result = null; S.prev = null; S.draftMulti = {};
  track("hbti_start", { retest: isRetest ? 1 : 0 });
  S.mode = "chapter";
  draw();
}

function drawIntro() {
  const t = planTracker();
  const draft = loadDraft();
  const last = store.get(HISTORY_KEY, []).at(-1);
  render(`
    <section class="hero">
      <div class="logo" aria-hidden="true">${LOGO}</div>
      <div class="eyebrow">5분 바이오해킹 검사</div>
      <h1>HBTI</h1>
      <p class="sub">건강 습관 점수 · 16가지 유형 · 3개월 플랜</p>
      <p class="lead"><b>내 습관을 숫자로 보고, 3개월 뒤 점수를 올려요</b><br>잠·움직임·식사·마음 습관을 100점 만점으로 매겨요. 그리고 점수를 가장 많이 올릴 습관을 한 달에 하나씩 골라 드려요.</p>
      <div class="pillars">${E.CONCERNS.map((c) => `<span class="pillar"><i aria-hidden="true">${CONCERN_ICON[c]}</i>${h(tagName(c))}</span>`).join("")}</div>
      <p class="muted small">요즘 신경 쓰이는 컨디션에 맞춰 습관을 골라 드려요</p>
    </section>
    ${t ? weekCard(t) : ""}
    ${draft ? `<section class="card resume">
      <div class="eyebrow">하다 만 검사가 있어요</div>
      <h3>${Object.keys(draft.answers).length}개까지 답했어요. 이어서 할까요?</h3>
      <button class="btn primary" id="resume">이어서 하기</button>
    </section>` : ""}
    <button class="btn ${draft || t ? "ghost" : "primary"} big" id="start">${draft ? "처음부터 다시" : t ? "다시 검사하기" : last ? "다시 하기" : "시작하기"}</button>
    <p class="muted center small">질문 30개 남짓 · 5분 · 무료</p>
    <ol class="steps">
      <li class="step s1"><span class="step-no">1</span><b>답하기</b><p>잠, 움직임, 식사, 마음 습관을 5분 동안 짚어 봐요.</p></li>
      <li class="step s2"><span class="step-no">2</span><b>확인하기</b><p>건강 습관 점수(100점 만점)와 16가지 중 내 유형이 나와요.</p></li>
      <li class="step s3"><span class="step-no">3</span><b>바꾸기</b><p>3개월 동안 한 달에 습관 하나씩. 지키면 몇 점 오르는지도 알려 드려요.</p></li>
    </ol>
    <section class="card about-bh">
      <div class="eyebrow">바이오해킹이 뭐예요?</div>
      <p>내 몸과 습관을 숫자로 확인하고, 연구로 효과가 확인된 습관을 골라 컨디션을 끌어올리는 방법이에요. 비싼 장비가 없어도 잠, 햇빛, 움직임, 식사 시간만 바꿔서 피로와 브레인포그를 줄일 수 있어요.</p>
    </section>
    <section class="samples" aria-label="유형 예시">
      <div class="eyebrow center">나는 어떤 유형일까?</div>
      <div class="sample-row">${SAMPLE_TYPES.map((c) => `<div class="sample"><b>${h(c)}</b><span>${h(D.types.types[c].nickname)}</span></div>`).join("")}</div>
    </section>
    ${last && !t && daysSince(last.date) >= 7 ? `<p class="muted center small">${daysSince(last.date)}일 전 점수는 <b>${h(last.score)}점</b>이었어요. 다시 하면 무엇이 달라졌는지 보여 드려요.</p>` : ""}
    <p class="note center">${h(D.safety.state_note)}</p>
    <p class="fine center">${h(D.safety.disclaimer)}</p>
    ${last || t ? `<p class="center"><button class="linkish" id="wipe">이 기기에서 기록 지우기</button></p>` : ""}
  `, () => {
    bindWeek();
    on("#wipe", "click", wipeLocal);
    on("#start", "click", () => startJourney(!!last));
    on("#resume", "click", () => resumeJourney(draft));
  });
}

/* ---------- 질문 ---------- */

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
    const rich = q.options.some((o) => o.desc);
    body = `<div class="${rich ? "cards" : "pills"}">${q.options.map((o) => `<button class="${rich ? "pick" : "pill"}${sel.includes(o.value) ? " on" : ""}" data-multi="${h(q.id)}" data-mv="${h(o.value)}" data-excl="${o.exclusive ? 1 : 0}" aria-pressed="${sel.includes(o.value)}">
        ${rich ? `<span class="pick-box" aria-hidden="true">${sel.includes(o.value) ? "✓" : ""}</span>${em(o)}<span class="pick-text"><b>${h(o.label)}</b>${o.desc ? `<small>${h(o.desc)}</small>` : ""}</span>`
        : `${sel.includes(o.value) ? "✓ " : em(o)}${h(o.label)}`}</button>`).join("")}</div>
      <div class="inline" style="margin-top:8px"><button class="pill ok${isDone ? " on" : ""}" data-multiok="${h(q.id)}">${isDone ? "✓ 골랐어요" : "다 골랐어요"}</button></div>`;
  } else if (q.type === "time") {
    const opts = E.timeOptions(q.range[0], q.range[1]);
    const cur = typeof v === "number" ? v : E.parseTime(q.default);
    body = `<div class="inline">
      <select class="timesel" data-time="${h(q.id)}" aria-label="${h(q.prompt)}">${opts.map((t) => `<option value="${t}"${t === cur ? " selected" : ""}>${E.fmtKo(t)}</option>`).join("")}</select>
      <button class="pill ok${isDone ? " on" : ""}" data-timeok="${h(q.id)}">${isDone ? "✓ 맞아요" : "이 시각이에요"}</button>
    </div>`;
  }
  return `<article class="${cls}" id="q-${h(q.id)}" data-qid="${h(q.id)}">
    <div class="qnum">${idx + 1}</div>
    <div class="qbody"><h3 class="qtext">${h(q.prompt)}${q.type === "multi" ? ` <span class="multi-tag">여러 개 선택</span>` : ""}</h3>${hint}${body}</div>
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
      <div class="eyebrow">챕터 ${S.chapter + 1} / ${chs.length}</div>
      <h2><span class="ch-icon" aria-hidden="true">${ch.icon || ""}</span>${h(ch.title)}</h2>
      <p class="muted">${h(ch.subtitle)}</p>
    </section>
    <section class="qlist">${qs.map((q, i) => qCard(q, i, firstOpen?.id)).join("")}</section>
    <div class="sticky-next">
      <span class="muted small">${qs.filter(answered).length} / ${qs.length}</span>
      <button class="btn primary" id="next" ${allDone ? "" : "disabled"}>${allDone ? (S.chapter === chs.length - 1 ? "결과 보기" : "다음 챕터") : "남은 질문에 답해 주세요"}</button>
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

function answerAndAdvance(id, value) {
  setAnswer(id, value);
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
    // 빠르게 두 번 누르면 넘어가기가 두 번 예약된다. 예약은 하나만 두고 마지막 선택으로 넘어간다.
    clearTimeout(pillTimer);
    pillTimer = setTimeout(() => answerAndAdvance(b.dataset.q, b.dataset.v), 120);
  });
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
  on("#next", "click", finishChapter);
}

function finishChapter() {
  const chs = chapters();
  track("hbti_chapter_done", { chapter: chs[S.chapter].id });
  if (S.chapter === chs.length - 1) return finishJourney();
  S.chapter += 1;
  saveDraft();
  S.mode = "interlude";
  draw();
}

/* ---------- 챕터 사이 ---------- */

function drawInterlude() {
  const chs = chapters();
  const ch = chs[S.chapter];
  const qs = chapterQuestions(ch);
  const pct = journeyProgress();
  const prev = chs[S.chapter - 1];
  let teaser = "";
  if (prev?.letter) {
    const a = E.analyze(S.answers, D);
    const L = E.AXES.map((k) => a.letters[k] || "");
    const shown = E.AXES.indexOf(prev.letter) + 1;
    const ax = D.core.axes[prev.letter];
    const sp = E.splits(a.axes, D)[prev.letter];
    track("hbti_reveal", { letters: shown });
    teaser = `<section class="card reveal-code">
      <div class="eyebrow">내 유형이 하나씩 공개되는 중</div>
      <div class="code-reveal">${L.map((c, i) => i < shown ? `<span style="--i:${i}">${h(c)}</span>` : `<span class="hidden-slot" aria-label="아직 비공개">?</span>`).join("")}</div>
      ${sp ? `<p class="center"><b>${h(sp.letter)}</b> ${h(ax.labels[ax.letters.indexOf(sp.letter)])} ${sp.pct}%</p>` : ""}
      <p class="muted center">${shown < 4 ? `다음 글자는 ${h(D.core.axes[E.AXES[shown]].name)} 챕터에서 나와요.` : "네 글자가 모두 나왔어요!"}</p>
    </section>`;
  }
  if (prev?.id === "bio") {
    const f = E.analyze(S.answers, D).facts;
    const bits = [];
    if (f.concerns.length) bits.push(`<p>고른 컨디션: <b>${f.concerns.map(tagName).join(" · ")}</b><br><span class="muted">여기에 맞는 습관부터 골라 드릴게요.</span></p>`);
    if (f.SJL >= 1) bits.push(`<p>평일과 쉬는 날의 잠자는 시간대가 <b>${f.SJL}시간</b> 어긋나 있어요. 주말마다 서울에서 ${h(f.jetlag_city)}까지 비행기를 타는 것과 같은 시차예요.</p>`);
    else if (typeof f.SJL === "number") bits.push(`<p>평일과 쉬는 날 잠 시각이 거의 같아요. 생체 리듬이 안정적인 편이에요.</p>`);
    if (bits.length) teaser = `<article class="insight big teaser"><div class="eyebrow">첫 번째 발견</div>${bits.join("")}</article>`;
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
        <p class="small muted mono">질문 ${qs.length}개 · 1분쯤</p>
        ${ch.did ? `<div class="dyk"><span class="eyebrow">알고 있었나요?</span><p>${h(ch.did.text)}</p><small>${h(ch.did.source)}</small></div>` : ""}
        <button class="btn primary big" id="go">시작하기</button>
      </div>
    </section>`, () => {
    on("#go", "click", () => { S.mode = "chapter"; draw(); });
  });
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
        잠·운동·식사·스트레스 응답은 법으로 보호받는 <b>민감정보</b>예요. 동의하면 이름이나 연락처 없이 무작위 번호로만 저장하고, 서비스를 더 좋게 만드는 데만 써요. 동의하지 않아도 결과는 똑같이 볼 수 있어요. <a href="privacy.html" target="_blank" rel="noopener">개인정보 처리방침</a></span>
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
      <div class="logo" aria-hidden="true">${LOGO}</div>
      <h2>만 14세가 되면 다시 만나요</h2>
      <p>${h(D.safety.min_age_message)}</p>
      <button class="btn ghost" id="home">처음으로</button>
    </section>`, () => on("#home", "click", () => { S.mode = "intro"; S.answers = {}; draw(); }));
}

/* ---------- 결과 계산·저장 ---------- */

function snapshot(r, plan) {
  return { date: new Date().toISOString(), version: r.version, code: r.code, axes: r.axes, areas: r.areas, score: r.score, target: plan.target };
}

function showResult() {
  if (!S.analyzed) return drawAnalyzing();
  S.analyzed = false;
  clearDraft();
  return showResultNow();
}

function drawAnalyzing() {
  const steps = [
    "평일·쉬는 날 잠 시각으로 생체 리듬 계산",
    "시간·활동·식습관·마음 네 영역 점수 계산",
    "100점 만점 건강 습관 점수 매기기",
    "16가지 중 내 유형 찾기",
    `습관 ${Object.keys(D.habits.habits).length}가지를 하나씩 대입해 3개월 뒤 점수 예측`
  ];
  render(`
    <section class="analyzing">
      <div class="scan" aria-hidden="true"><span></span></div>
      <h2>답변을 분석하는 중이에요</h2>
      <ol class="an-steps">${steps.map((t, i) => `<li style="--d:${i * 0.45}s"><span class="an-dot" aria-hidden="true"></span>${h(t)}</li>`).join("")}</ol>
    </section>`);
  const ms = reduceMotion() ? 400 : 2600;
  setTimeout(() => { S.analyzed = true; showResult(); }, ms);
}

function showResultNow() {
  const hs = store.get(HISTORY_KEY, []);
  const old = planTracker();
  S.result = E.buildResult(S.answers, D);
  // 비교 대상: 플랜을 하는 중이면 플랜을 시작할 때 점수, 아니면 7일 넘은 지난 검사
  S.prev = old && old.version === D.core.version && daysSince(old.start) >= 7
    ? { version: old.version, code: old.code, areas: old.areas, score: old.now, target: old.target, date: old.start }
    : [...hs].reverse().find((x) => daysSince(x.date) >= 7 && x.version === D.core.version) || null;
  // 플랜 12주 중간이면 플랜은 그대로 이어 가고 점수만 기록한다(중간 점검). 12주가 지났거나 없으면 새 플랜.
  S.planKept = !!(old && old.version === D.core.version && old.week < WEEKS && daysSince(old.start) >= 7);
  if (S.planKept) {
    old.checkpoints = [...(old.checkpoints || []), { week: old.week, score: S.result.score, date: new Date().toISOString() }];
    savePlan(old);
  } else {
    startPlan(S.result);
  }
  const plan = S.planKept ? old : S.result.plan;
  hs.push(snapshot(S.result, plan));
  store.set(HISTORY_KEY, hs.slice(-24));
  track("hbti_complete", { code: S.result.code, score: S.result.score, consent: S.consent ? 1 : 0, kept: S.planKept ? 1 : 0 });
  if (S.prev) track("hbti_retest_done", { from: S.prev.score, to: S.result.score });
  if (S.consent && !S.savedCore) {
    saveToFirestore({ result: S.result, answers: S.answers, pid: pid() });
    S.savedCore = true;
  }
  S.mode = "result";
  draw();
}

/** 결과가 나오면 3개월 플랜 기록을 새로 시작 */
function startPlan(r) {
  const months = r.plan.months.map(({ month, id, area, title, action, goal, cue, planB, gain, matched, grade, source }) => ({ month, id, area, title, action, goal, cue, planB, gain, matched, grade, source }));
  store.set(PLAN_KEY, {
    start: new Date().toISOString(), version: r.version, code: r.code, areas: r.areas,
    now: r.plan.now, target: r.plan.target, maintain: r.plan.maintain, months, checks: {}, checkpoints: []
  });
  OLD_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch { /* 무시 */ } });
}

/* ---------- 결과 화면 ---------- */

function axisRow(key, score, border) {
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
      </div>
    </div>`;
}

const STATUS_ICON = { good: "✓", fair: "–", care: "↑" };
function bandChip(b) {
  return `<span class="status ${h(b.key)}"><i aria-hidden="true">${STATUS_ICON[b.key]}</i>${h(b.label)}</span>`;
}

function scoreCard(r) {
  const max = D.core.score.area_max;
  return `
    <section class="card score-card">
      <div class="eyebrow">① 내 습관은 몇 점일까</div>
      <div class="score-top">
        <div class="big-score"><b class="num">${r.score}</b><small>/100</small></div>
        <div><h2>건강 습관 점수</h2>${bandChip(r.band)}</div>
      </div>
      <div class="areas">${E.AXES.map((k) => `
        <div class="area-row">
          <span class="area-name">${AREA_ICON[k]} ${h(areaName(k))}</span>
          <div class="area-rail" role="img" aria-label="${h(areaName(k))} ${r.areas[k]}점 / ${max}점"><div style="width:${(r.areas[k] / max) * 100}%"></div></div>
          <span class="area-num num"><b>${r.areas[k]}</b>/${max}</span>
        </div>`).join("")}
        ${r.penalties.map((p) => `
        <div class="area-row minus">
          <span class="area-name">🚫 ${h(p.label)}</span>
          <span class="area-note">${h(p.answer)}</span>
          <span class="area-num num"><b>−${p.points}</b></span>
        </div>`).join("")}
      </div>
      <p class="muted small">네 영역(25점씩)을 더하고 흡연·잦은 음주만큼 빼요. 키·몸무게 같은 몸 수치 없이 <b>습관</b>만 본 점수예요.</p>
    </section>`;
}

function typeCard(r) {
  const t = r.type;
  return `
    <section class="card type-card">
      <div class="eyebrow">② 나는 어떤 유형일까</div>
      <div class="code">${h(r.code)}</div>
      <div class="split-line num">${h(E.splitLine(r.axes, D))}</div>
      <h2>${h(t.nickname)}</h2>
      <p>${h(t.desc)}</p>
      <div class="axes">${E.AXES.map((k) => axisRow(k, r.axes[k], r.border[k])).join("")}</div>
      <p class="legend-letters">${E.AXES.map((k) => { const ax = D.core.axes[k]; return `<span><b>${ax.letters[0]}</b> ${h(ax.en[0])} · <b>${ax.letters[1]}</b> ${h(ax.en[1])}</span>`; }).join("")}</p>
      ${r.shiftNote ? `<p class="shift-note">${h(r.shiftNote)}</p>` : ""}
      <p class="note">${h(D.safety.state_note)}</p>
    </section>`;
}

function monthCard(m, open) {
  const weeks = `${(m.month - 1) * 4 + 1}~${m.month * 4}주`;
  const tags = (m.matched || []).map((t) => `<span class="int-tag">${CONCERN_ICON[t] || ""} ${h(tagName(t))}</span>`).join("");
  const head = `<div class="mhead"><span class="mno">${m.month}</span><div>
      <div class="eyebrow">${m.month}개월 차 · ${weeks} · ${AREA_ICON[m.area]} ${h(areaName(m.area))} ${tags}</div>
      <h3>${h(m.title)}</h3></div>
      <span class="gain num">${m.gain > 0 ? `+${m.gain}점` : "유지"}</span></div>`;
  const body = `
      ${m.cue ? `<p class="mcue"><b>언제</b> ${h(m.cue)}</p>` : ""}
      <p class="mhow"><b>이렇게</b> ${h(m.action)}</p>
      <p class="mgoal"><b>목표</b> ${h(m.goal)}</p>
      ${m.planB ? `<p class="mplanb"><b>못 한 날엔</b> ${h(m.planB)}</p>` : ""}
      ${why(m.source, m.grade)}`;
  if (open) return `<article class="mission main">${head}${body}</article>`;
  return `<details class="mission mfold"><summary>${head}<p class="mgoal-s">${h(m.goal)} · <span class="more">자세히</span></p></summary>${body}</details>`;
}

function planSection(r) {
  const t = planTracker();
  const plan = S.planKept && t ? t : r.plan;
  const now = S.planKept ? r.score : plan.now;
  const target = plan.target;
  const end = addDays(S.planKept && t ? t.start : new Date().toISOString(), WEEKS * 7);
  const left = Math.max(0, target - now);
  return `
    <section class="block plan" id="plan">
      <div class="eyebrow">③ 3개월 뒤 점수를 올리려면</div>
      <h2 class="sec">3개월 바이오해킹 플랜</h2>
      <div class="target">
        <div class="t-now"><span>지금</span><b class="num">${now}</b></div>
        <div class="t-arrow" aria-hidden="true">→</div>
        <div class="t-goal"><span>${fmtDate(end)} 목표</span><b class="num">${Math.max(target, now)}</b></div>
      </div>
      ${S.planKept ? `<p class="note-box">중간 점검 결과예요. 플랜은 ${t.week}주차부터 그대로 이어 가요. ${left > 0 ? `목표까지 ${left}점 남았어요.` : "벌써 목표 점수를 달성했어요!"}</p>`
        : plan.maintain && plan.gain <= 0 ? `<p class="muted">이미 상위권이에요. 지금 점수를 지키면서 컨디션을 다듬을 습관으로 골랐어요.</p>`
        : `<p class="muted">습관 ${Object.keys(D.habits.habits).length}가지를 하나씩 대입해 보고, 내 점수를 가장 많이 올리는 순서대로 골랐어요. <b>한 달에 하나씩</b> 더하고, 지난달 습관은 계속 이어 가요.</p>`}
      ${plan.months.map((m, i) => monthCard(m, i === 0)).join("")}
      <div class="card how-check">
        <h3>이렇게 체크해요</h3>
        <ul class="lines">
          <li><b>매주</b> 일요일에 습관마다 '다 했어요 · 반만 했어요 · 못 했어요'를 눌러요. 10초면 끝나요.</li>
          <li><b>4주·8주 뒤</b> 5분 중간 점검으로 점수가 잘 오르고 있는지 봐요.</li>
          <li><b>12주 뒤</b> 최종 재검사로 지금 점수와 비교해요.</li>
        </ul>
        <p class="muted small">습관이 그대로여도 답할 때마다 점수가 ±${D.core.score.noise}점쯤 오르내려요. 그보다 크게 올랐다면 진짜 달라진 거예요.</p>
        <div class="row">
          <button class="btn primary" id="ics-week">매주 체크 알림 받기</button>
          <button class="btn ghost" id="ics-retest">4·8·12주 점검 알림 받기</button>
        </div>
        <p class="muted small">파일을 열면 캘린더에 알림이 등록돼요. <a href="#" id="gcal-week" target="_blank" rel="noopener">구글 캘린더에 추가</a></p>
      </div>
      <div class="card backup-cta">
        <h3>📦 3개월 기록, 잃어버리지 않으려면</h3>
        <p class="muted">기록은 이 기기의 브라우저에만 저장돼요. 폰을 바꾸거나 인터넷 기록을 지우면 사라지니, 백업 코드를 메모장이나 '나에게 보내기'로 보관해 두세요.</p>
        <button class="btn ghost" id="backup">백업 코드 복사</button>
      </div>
    </section>`;
}

function retestSection(r) {
  const c = E.compareResults(S.prev, r, D);
  if (!c) return "";
  const days = daysSince(S.prev.date);
  const d = c.score.delta;
  const head = c.trend === "up" ? `<h2>건강 습관 점수가 올랐어요 🎉</h2>`
    : c.trend === "down" ? `<h2>이번엔 점수가 내려갔어요</h2>`
    : d > 0 ? `<h2>조금 올랐어요</h2>` : `<h2>점수가 비슷해요</h2>`;
  const note = c.trend === "up" ? `흔들림 범위(±${c.noise}점)보다 크게 올랐어요. 습관이 진짜 달라졌다는 신호예요.`
    : c.trend === "down" ? `어느 영역에서 내려갔는지 아래에서 확인하고, 거기부터 다시 잡아 봐요.`
    : `±${c.noise}점 안쪽은 답할 때마다 생기는 차이예요. 같은 습관을 몇 주 더 이어 가면 변화가 확실히 보일 거예요.`;
  return `
    <section class="card retest-hero">
      <div class="eyebrow">${days}일 전과 비교</div>
      ${head}
      <div class="delta"><span>${c.score.from}</span><span class="arrow">→</span><b>${c.score.to}</b><em class="num">${signed(d)}점</em></div>
      <p class="muted">${note}</p>
      ${c.target != null ? `<p>${c.targetHit ? `🎯 목표 점수 ${c.target}점을 달성했어요!` : `목표 ${c.target}점까지 ${c.target - c.score.to}점 남았어요.`}</p>` : ""}
      <p>${c.codeChanged ? `유형도 바뀌었어요. <b>${h(c.fromCode)} → ${h(c.toCode)}</b>` : `유형은 <b>${h(c.toCode)}</b> 그대로예요.`}</p>
      <div class="mini-axes">${E.AXES.filter((k) => c.areas[k].from != null).map((k) => {
        const v = c.areas[k];
        return `<div><span>${h(areaName(k))}</span><b>${v.from} → ${v.to}</b></div>`;
      }).join("")}</div>
    </section>`;
}

function safetySection(r) {
  if (!r.safety.length) return "";
  return `
    <section class="block">
      <h2 class="sec">먼저 확인해 주세요</h2>
      ${r.safety.map((s, n) => {
        const contacts = s.contacts.length ? `<div class="contacts">${s.contacts.map((c) => `<a class="btn ghost small" href="tel:${h(c.tel)}">${h(c.label)} ${h(c.tel)}</a>`).join("")}</div>` : "";
        // 여러 개면 첫 번째와 상담 전화가 있는 안내만 펼친다(경고 피로 줄이기)
        if (n === 0 || s.contacts.length) return `<article class="safety"><h3>${h(s.title)}</h3><p>${h(s.message)}</p>${contacts}</article>`;
        return `<details class="safety sfold"><summary><h3>${h(s.title)}</h3></summary><p>${h(s.message)}</p>${contacts}</details>`;
      }).join("")}
    </section>`;
}

function drawResult() {
  const r = S.result;
  const d = new Date();
  render(`
    <section class="report-head">
      <div>
        <h1>내 HBTI 결과</h1>
        <p class="rh-date">${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일${r.concerns.length ? ` · 관심 컨디션 ${h(r.concerns.map(tagName).join("·"))}` : ""}</p>
      </div>
    </section>
    ${retestSection(r)}
    <nav class="rnav" aria-label="결과 바로가기"><a href="#sec-score" data-nav="score">점수</a><a href="#sec-type" data-nav="type">유형</a><a href="#sec-plan" data-nav="plan">3개월 플랜</a><a href="#sec-share" data-nav="share">공유</a></nav>
    ${safetySection(r)}
    <div id="sec-score" class="anchor">${scoreCard(r)}</div>
    <div id="sec-type" class="anchor">${typeCard(r)}</div>
    <div id="sec-plan" class="anchor">${planSection(r)}</div>
    <div id="sec-share" class="anchor">
      <section class="block">
        <h2 class="sec">공유하기</h2>
        <div class="row">
          <button class="btn primary" id="card">결과 카드 저장</button>
          <button class="btn ghost" id="share">링크 보내기</button>
        </div>
        <p class="muted small">카드에는 유형과 건강 습관 점수만 들어가요. 답한 내용은 들어가지 않아요.</p>
      </section>
      <section class="block center">
        <h2 class="sec">이 결과, 나와 얼마나 비슷한가요?</h2>
        <div class="chips" id="empathy">${[1, 2, 3, 4, 5].map((n) => `<button class="chip" data-emp="${n}">${n}</button>`).join("")}</div>
        <p class="muted small">1 전혀 아니에요 · 5 완전 나예요</p>
      </section>
    </div>
    <footer class="foot">
      <p><b>${h(D.safety.disclaimer)}</b></p>
      <p class="fine">효과 근거 · A ${h(D.habits.grades.A)} · B ${h(D.habits.grades.B)} · C ${h(D.habits.grades.C)}</p>
      <div class="row no-print">
        <button class="btn ghost small" id="print">PDF로 저장</button>
        <button class="btn ghost small" id="home">처음으로</button>
        <button class="btn ghost small" id="wipe">이 기기에서 기록 지우기</button>
      </div>
      <p class="fine"><a href="privacy.html">개인정보 처리방침</a></p>
    </footer>`, bindResult);
}

function weeklyReminder(t) {
  // 다음 일요일 밤 9시부터 남은 주만큼 매주
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  d.setHours(21, 0, 0, 0);
  if (d.getTime() < Date.now()) d.setDate(d.getDate() + 7);
  const left = Math.max(1, WEEKS - Math.min(WEEKS, t ? t.week : 1) + 1);
  const list = (t?.months || []).map((m) => `${m.month}개월 차: ${m.title}`).join("\n");
  return icsFile(d, { title: "HBTI 이번 주 체크", desc: `이번 주 습관을 체크해요. 10초면 끝나요.\n${list}\n`, rrule: `FREQ=WEEKLY;COUNT=${left}`, minutes: 10 });
}

function retestReminder(t) {
  const d = addDays(t ? t.start : new Date().toISOString(), 28);
  d.setHours(20, 0, 0, 0);
  return icsFile(d, { title: "HBTI 4주 점검", desc: "5분 검사로 건강 습관 점수가 얼마나 올랐는지 확인해요.", rrule: "FREQ=WEEKLY;INTERVAL=4;COUNT=3", minutes: 15 });
}

function bindResult() {
  const r = S.result;
  on(".why", "toggle", (e) => { if (e.currentTarget.open) track("hbti_evidence_open"); });
  on("[data-nav]", "click", (e) => {
    e.preventDefault();
    track("hbti_nav", { to: e.currentTarget.dataset.nav });
    zoomTo(document.getElementById("sec-" + e.currentTarget.dataset.nav));
  });
  trackSectionViews();
  revealOnScroll();
  on("#home", "click", () => { S.zoomDir = "out"; S.mode = "intro"; draw(); });
  on("#wipe", "click", wipeLocal);
  on("#print", "click", () => { track("hbti_print"); $app.querySelectorAll("details").forEach((d) => { d.open = true; }); window.print(); });
  on("#card", "click", () => shareCard(r));
  on("#backup", "click", backupCode);
  on("#share", "click", async () => {
    // 유형 페이지로 공유하면 카톡·SNS 미리보기에 그 유형 전용 이미지가 뜬다
    const base = `${location.origin}${location.pathname.replace(/[^/]*$/, "")}`;
    const url = `${base}types/${r.code}.html`;
    const text = `나 건강 습관 점수 ${r.score}점, 유형은 ${r.code} '${r.type.nickname}' 나왔어 (${E.splitLine(r.axes, D)}). 너는 몇 점이야?`;
    track("hbti_share", { kind: "link", code: r.code });
    try {
      if (navigator.share) await navigator.share({ title: "HBTI", text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); toast("링크를 복사했어요"); }
    } catch { /* 사용자가 취소 */ }
  });
  on("#ics-week", "click", () => {
    downloadBlob(new Blob([weeklyReminder(planTracker()).ics], { type: "text/calendar" }), "hbti-weekly.ics");
    track("hbti_reminder_set", { via: "ics", kind: "weekly" });
    toast("파일을 열면 매주 알림이 캘린더에 등록돼요");
  });
  const g = document.getElementById("gcal-week");
  if (g) g.href = weeklyReminder(planTracker()).gcal;
  on("#gcal-week", "click", () => track("hbti_reminder_set", { via: "gcal", kind: "weekly" }));
  on("#ics-retest", "click", () => {
    downloadBlob(new Blob([retestReminder(planTracker()).ics], { type: "text/calendar" }), "hbti-retest.ics");
    track("hbti_reminder_set", { via: "ics", kind: "retest" });
    toast("파일을 열면 4주마다 점검 알림이 등록돼요");
  });
  on("[data-emp]", "click", (e) => {
    track("hbti_empathy", { score: Number(e.currentTarget.dataset.emp), code: r.code });
    $app.querySelector("#empathy").innerHTML = `<p>알려 줘서 고마워요!</p>`;
  });
}

const pad2 = pad;
const icsStamp = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;
const icsEsc = (t) => String(t).replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");

/** 캘린더 일정(.ics) + 구글 캘린더 링크. rrule이 있으면 반복 일정 */
function icsFile(d, { title, desc, rrule = null, minutes = 15 }) {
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

function wipeLocal() {
  if (!confirm("이 기기에 저장된 결과와 플랜 기록을 모두 지울까요? 되돌릴 수 없어요.")) return;
  try { [HISTORY_KEY, PLAN_KEY, PID_KEY, ...OLD_KEYS].forEach((k) => localStorage.removeItem(k)); } catch { /* 무시 */ }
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
  x.textAlign = "center";
  x.fillStyle = "#f6d6a8"; x.font = `600 44px ${font}`;
  x.fillText("HBTI · 내 건강 습관 점수", W / 2, 200);
  x.fillStyle = "#ffffff"; x.font = `800 300px ${font}`;
  x.fillText(String(r.score), W / 2, 520);
  x.fillStyle = "#e9e2d8"; x.font = `500 48px ${font}`;
  x.fillText("/ 100점", W / 2, 600);
  x.fillStyle = "#f6d6a8"; x.font = `800 150px ${font}`;
  x.fillText(r.code, W / 2, 820);
  x.fillStyle = "#ffffff"; x.font = `700 72px ${font}`;
  x.fillText(r.type.nickname, W / 2, 930);
  x.fillStyle = "#e9e2d8"; x.font = `400 42px ${font}`;
  let y = wrapText(x, r.type.desc, W / 2, 1020, 860, 62);
  y = Math.max(y + 30, 1180);
  for (const k of E.AXES) {
    const ax = D.core.axes[k];
    const v = r.axes[k];
    const first = v >= 50;
    x.font = `700 40px ${font}`;
    x.textAlign = "left"; x.fillStyle = first ? "#ffffff" : "rgba(255,255,255,.55)";
    x.fillText(`${ax.letters[0]} ${ax.labels[0]} ${v}%`, 120, y);
    x.textAlign = "right"; x.fillStyle = first ? "rgba(255,255,255,.55)" : "#ffffff";
    x.fillText(`${100 - v}% ${ax.labels[1]} ${ax.letters[1]}`, W - 120, y);
    x.fillStyle = "rgba(255,255,255,.22)";
    x.beginPath(); x.roundRect(120, y + 24, W - 240, 20, 10); x.fill();
    x.fillStyle = "#e3a23b";
    x.beginPath(); x.roundRect(120, y + 24, Math.max(20, (W - 240) * v / 100), 20, 10); x.fill();
    y += 120;
  }
  x.textAlign = "center"; x.fillStyle = "#f6d6a8"; x.font = `400 40px ${font}`;
  x.fillText(`3개월 뒤 목표 ${r.plan.target}점 · 바이오해킹 중`, W / 2, H - 230);
  x.fillStyle = "#ffffff"; x.font = `700 48px ${font}`;
  x.fillText("나도 검사해 보기 →", W / 2, H - 150);
  x.fillStyle = "#e9e2d8"; x.font = `400 34px ${font}`;
  x.fillText(location.host + location.pathname, W / 2, H - 92);
  const blob = await new Promise((res) => c.toBlob(res, "image/png"));
  track("hbti_share", { kind: "card", code: r.code });
  const file = new File([blob], `hbti-${r.code}.png`, { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: "HBTI" }); return; }
  } catch { /* 취소 시 다운로드로 */ }
  downloadBlob(blob, file.name);
}

/* ---------- 메뉴 화면 ---------- */

const TAB_OF = { intro: "intro", result: "result", missions: "missions", history: "history", settings: "settings" };
const FOCUS_MODES = new Set(["chapter", "interlude", "consent", "blocked"]);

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
    return render(pageHead("내 결과") + emptyState("📋", "아직 결과가 없어요", "5분만 답하면 건강 습관 점수, 16가지 유형, 3개월 플랜을 만들어 드려요."), bindEmpty);
  }
  const code = E.modernCode(last.code, D);
  const t = code ? D.types.types[code] : null;
  const d = new Date(last.date);
  render(`
    ${pageHead("내 결과", `마지막 검사 ${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`)}
    <section class="card score-card">
      <div class="eyebrow">지난 결과</div>
      <div class="score-top"><div class="big-score"><b class="num">${typeof last.score === "number" ? last.score : "–"}</b><small>/100</small></div>
      <div><h2>${h(code || last.code)}</h2><p>${h(t?.nickname || "예전 기준 유형")}</p></div></div>
      ${t && last.axes ? `<div class="split-line num">${h(E.splitLine(last.axes, D))}</div>` : ""}
    </section>
    <p class="muted small">답한 내용은 이 기기에 남기지 않아요. 다시 검사하면 지난 점수와 비교해 드려요.</p>
    <button class="btn primary big" id="go-start">다시 하기</button>`, bindEmpty);
}

function drawPlan() {
  const t = planTracker();
  if (!t) {
    return render(pageHead("3개월 플랜") + emptyState("🎯", "아직 플랜이 없어요", "검사를 마치면 내 점수를 가장 많이 올릴 습관 3가지를 한 달에 하나씩 골라 드려요."), bindEmpty);
  }
  const end = addDays(t.start, WEEKS * 7);
  render(`
    ${pageHead("3개월 플랜", `${fmtDate(new Date(t.start))} 시작 · ${fmtDate(end)} 끝`)}
    ${weekCard(t)}
    <section class="block">
      <h2 class="sec">한 달에 하나씩</h2>
      ${t.months.map((m) => {
        const locked = (m.month - 1) * 4 + 1 > t.week;
        let done = 0, max = 0;
        for (let w = (m.month - 1) * 4 + 1; w <= Math.min(t.week, WEEKS); w++) for (const x of E.activeHabits(t, w)) if (x.id === m.id) { max += 2; done += t.checks?.[w]?.[m.id] ?? 0; }
        const pct = max ? Math.round((done / max) * 100) : 0;
        return `<article class="mission${locked ? " locked-m" : ""}">
          <div class="mhead"><span class="mno">${m.month}</span><div><div class="eyebrow">${m.month}개월 차 · ${locked ? `${(m.month - 1) * 4 + 1}주차에 시작` : `달성률 ${pct}%`}</div><h3>${h(m.title)}</h3></div><span class="gain num">${m.gain > 0 ? `+${m.gain}점` : "유지"}</span></div>
          ${m.cue ? `<p class="mcue"><b>언제</b> ${h(m.cue)}</p>` : ""}
          <p class="mhow"><b>이렇게</b> ${h(m.action)}</p>
          <p class="mgoal"><b>목표</b> ${h(m.goal)}</p>
          ${locked ? "" : `<div class="meter" role="img" aria-label="${h(m.title)} 달성률 ${pct}%"><div style="width:${pct}%"></div></div>`}
        </article>`;
      }).join("")}
    </section>
    ${(t.checkpoints || []).length ? `<section class="card"><div class="eyebrow">점검 기록</div><ul class="lines">${[{ week: 0, score: t.now }, ...t.checkpoints].map((c) => `<li>${c.week ? `${c.week}주차` : "시작"} · <b>${c.score}점</b></li>`).join("")}</ul></section>` : ""}
    <div class="row"><button class="btn ghost" id="ics-week">매주 체크 알림 받기</button><button class="btn ghost" id="backup">백업 코드 복사</button></div>`, () => {
    bindWeek();
    on("#ics-week", "click", () => {
      downloadBlob(new Blob([weeklyReminder(planTracker()).ics], { type: "text/calendar" }), "hbti-weekly.ics");
      track("hbti_reminder_set", { via: "ics", kind: "weekly" });
      toast("파일을 열면 매주 알림이 캘린더에 등록돼요");
    });
    on("#backup", "click", backupCode);
  });
}

function trendChart(points) {
  // 건강 습관 점수 추이. 점마다 날짜·값 툴팁
  const W = 320, H = 120, P = 24;
  const xs = points.map((_, i) => P + (points.length === 1 ? (W - 2 * P) / 2 : (i * (W - 2 * P)) / (points.length - 1)));
  const ys = points.map((p) => H - P - (p.v / 100) * (H - 2 * P));
  const line = xs.map((x, i) => `${x},${ys[i]}`).join(" ");
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="건강 습관 점수 변화">
    ${[25, 50, 75].map((g) => `<line x1="${P}" x2="${W - P}" y1="${H - P - (g / 100) * (H - 2 * P)}" y2="${H - P - (g / 100) * (H - 2 * P)}" class="tg"/>`).join("")}
    <polyline points="${line}" class="tl"/>
    ${xs.map((x, i) => `<g class="tp"><circle cx="${x}" cy="${ys[i]}" r="9" class="hit"/><circle cx="${x}" cy="${ys[i]}" r="4.5"/><title>${h(points[i].label)} · ${points[i].v}점</title></g>`).join("")}
    ${xs.map((x, i) => `<text x="${x}" y="${H - 6}" class="tx">${h(points[i].short)}</text>`).join("")}
  </svg>`;
}

function drawHistory() {
  const hs = store.get(HISTORY_KEY, []).filter((x) => typeof x.score === "number");
  if (!hs.length) {
    return render(pageHead("내 기록") + emptyState("📈", "아직 기록이 없어요", "4주마다 다시 검사하면 점수 변화가 여기에 차곡차곡 쌓여요."), bindEmpty);
  }
  const pts = hs.map((x) => {
    const d = new Date(x.date);
    return { v: x.score, label: `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`, short: `${d.getMonth() + 1}/${d.getDate()}` };
  });
  render(`
    ${pageHead("내 기록", `검사 ${hs.length}회`)}
    <section class="card"><div class="eyebrow">건강 습관 점수 변화</div>
      ${pts.length >= 2 ? `${trendChart(pts.slice(-8))}<p class="muted small">점에 마우스를 올리거나 길게 누르면 날짜와 점수가 보여요.</p>`
        : `<p class="muted">4주 뒤에 한 번 더 검사하면 점수 변화 그래프가 그려져요.</p>`}
    </section>
    <section class="block">
      <h2 class="sec">지난 결과</h2>
      <ul class="hist">${[...hs].reverse().map((x) => {
        const d = new Date(x.date);
        const code = E.modernCode(x.code, D);
        const t = code ? D.types.types[code] : null;
        return `<li class="card hist-item">
          <div class="hi-code num">${h(code || x.code)}</div>
          <div class="hi-body"><b>${h(t?.nickname || "")}</b><span class="muted small">${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}</span></div>
          <div class="hi-scores"><span class="chip-s">${x.score}점</span>${typeof x.target === "number" ? `<span class="chip-s">목표 ${x.target}</span>` : ""}</div>
        </li>`;
      }).join("")}</ul>
    </section>`);
}

function drawSettings() {
  const hasPid = !!store.get(PID_KEY, null);
  render(`
    ${pageHead("설정")}
    <section class="card setting">
      <h3>📦 기록 옮기기</h3>
      <p class="muted">3개월 플랜과 점수 기록은 이 기기의 브라우저에만 있어요. 폰을 바꾸거나 브라우저 기록을 지우면 사라져요. 백업 코드를 메모해 두면 다른 기기에서 그대로 불러올 수 있어요.</p>
      <div class="row"><button class="btn primary" id="backup">백업 코드 복사</button><button class="btn ghost" id="restore">백업 코드로 불러오기</button></div>
    </section>
    <section class="card setting">
      <h3>🔒 개인정보</h3>
      <p class="muted">저장에 동의한 경우에만 이름·연락처 없이 무작위 번호로 서버에 저장해요.</p>
      <div class="row"><button class="btn ghost" id="wipe">이 기기에서 기록 지우기</button>
      ${hasPid ? `<button class="btn ghost" id="erase">서버에 저장된 응답 삭제 요청</button>` : ""}</div>
      <p class="muted small"><a href="privacy.html">개인정보 처리방침</a></p>
    </section>
    <section class="card setting">
      <h3>📚 효과 근거 등급</h3>
      <p class="muted">A ${h(D.habits.grades.A)} · B ${h(D.habits.grades.B)} · C ${h(D.habits.grades.C)}</p>
    </section>
    <section class="card setting">
      <h3>ℹ️ HBTI 소개</h3>
      <p class="muted">${h(D.safety.disclaimer)} ${h(D.safety.state_note)}</p>
      <p class="muted small mono">데이터 버전 ${h(D.core.version)} · ${h(D.habits.version)}</p>
    </section>`, () => {
    on("#wipe", "click", wipeLocal);
    on("#erase", "click", eraseServer);
    on("#backup", "click", backupCode);
    on("#restore", "click", restoreCode);
  });
}

const BACKUP_KEYS = [HISTORY_KEY, PLAN_KEY, PID_KEY];

async function backupCode() {
  const payload = Object.fromEntries(BACKUP_KEYS.map((k) => [k, store.get(k, null)]));
  const code = "HBTI2." + btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  try { await navigator.clipboard.writeText(code); toast("백업 코드를 복사했어요. 메모장에 붙여 넣어 두세요"); }
  catch { prompt("아래 코드를 복사해 두세요", code); }
  track("hbti_backup");
}

function restoreCode() {
  const code = (prompt("백업 코드를 붙여 넣어 주세요") || "").trim();
  if (!code) return;
  try {
    const m = /^HBTI([12])\.(.+)$/.exec(code);
    if (!m) throw new Error("bad");
    const payload = JSON.parse(decodeURIComponent(escape(atob(m[2]))));
    if (typeof payload !== "object" || !payload) throw new Error("bad");
    for (const k of BACKUP_KEYS) if (payload[k] != null) store.set(k, payload[k]);
    toast("기록을 불러왔어요");
    track("hbti_restore");
    goTab("missions");
  } catch { toast("코드를 읽지 못했어요. 처음부터 끝까지 그대로 붙여 넣어 주세요"); }
}

async function eraseServer() {
  const p = store.get(PID_KEY, null);
  if (!p || !confirm("서버에 무작위 번호로 저장된 내 응답을 지워 달라고 요청할까요? 운영자가 확인한 뒤 지우고, 이 기기의 기록도 함께 지워요.")) return;
  const ok = await requestDeletion(p);
  if (!ok) return toast("요청을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요");
  try { [...BACKUP_KEYS, ...OLD_KEYS].forEach((k) => localStorage.removeItem(k)); } catch { /* 무시 */ }
  S.result = null; S.prev = null; S.answers = {}; S.mode = "intro";
  track("hbti_erase_request");
  toast(`삭제를 요청했어요 (번호 ${p.slice(-6)})`);
  draw();
}

/* ---------- 움직임 ---------- */

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function zoomTo(el) {
  if (!el) return;
  el.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
  if (reduceMotion()) return;
  el.classList.remove("zoom-focus");
  void el.offsetWidth;
  el.classList.add("zoom-focus");
  setTimeout(() => el.classList.remove("zoom-focus"), 1100);
}

function revealOnScroll() {
  const els = $app.querySelectorAll(".anchor");
  if (reduceMotion() || !("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
  }, { rootMargin: "0px 0px -8% 0px" });
  els.forEach((e) => { e.classList.add("reveal"); io.observe(e); });
}

/** 어떤 결과 섹션을 실제로 봤는지 (섹션당 1번) */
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
      track("hbti_section_view", { section: id });
    }
  }, { threshold: 0.35 });
  $app.querySelectorAll(".anchor[id^='sec-']").forEach((e) => io.observe(e));
}

/* ---------- 시작 ---------- */

function draw() {
  syncNav();
  if (S.mode === "result" && !S.result) return drawReportEmpty();
  if (S.mode === "missions") return drawPlan();
  if (S.mode === "history") return drawHistory();
  if (S.mode === "settings") return drawSettings();
  if (S.mode === "intro") return drawIntro();
  if (S.mode === "chapter") return drawChapter();
  if (S.mode === "interlude") return drawInterlude();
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
  const from = new URLSearchParams(location.search).get("from");
  if (from && D.types.types[from]) track("hbti_from_type_page", { type: from });
  document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => goTab(b.dataset.tab)));
  document.addEventListener("pointerdown", (e) => {
    const r = document.documentElement;
    r.style.setProperty("--ox", `${e.clientX}px`);
    r.style.setProperty("--oy", `${e.clientY}px`);
  }, { passive: true });
  draw();
}

boot();
