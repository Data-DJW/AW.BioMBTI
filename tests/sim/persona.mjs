// 가상 인물(페르소나) 생성기: 나이·성별·소득에 따라 생활 습관(잠재 특성)을 뽑고,
// 그 사람이 설문에 어떻게 답할지 만든다. 실제 사람 데이터가 아니라 시뮬레이션이다.
// 확률은 국민건강영양조사·통계청 경향(연령·소득별 흡연·음주·운동·유병률)을 대략 따랐다.
import * as E from "../../public/js/engine.js";

export const AGES = ["10", "20", "30", "40", "50", "60"];
export const SEXES = ["m", "f"];
export const INCOMES = ["low", "mid", "high"];
export const INCOME_KO = { low: "소득 하", mid: "소득 중", high: "소득 상" };

/** 재현 가능한 난수 */
export function rng(seed) {
  // 시드를 섞어서 시작한다 (비슷한 시드끼리 첫 값이 비슷해지는 문제 방지)
  let s = (seed >>> 0) ^ 0x9e3779b9;
  s = Math.imul(s ^ (s >>> 16), 0x85ebca6b) >>> 0;
  s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35) >>> 0;
  s = (s ^ (s >>> 16)) >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  return {
    u: next,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    norm: (m = 0, sd = 1) => { const a = Math.max(next(), 1e-9), b = next(); return m + sd * Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); },
    weighted: (pairs) => { const t = pairs.reduce((x, [, w]) => x + w, 0); let r = next() * t; for (const [v, w] of pairs) { r -= w; if (r <= 0) return v; } return pairs.at(-1)[0]; }
  };
}

const c01 = (x) => Math.min(1, Math.max(0, x));
const A = (age) => AGES.indexOf(age); // 0..5

/** 잠재 특성: 1에 가까울수록 건강한 쪽. chrono만 1=올빼미 */
export function makePersona(seed, fixed = {}) {
  const R = rng(seed);
  const age = fixed.age ?? R.pick(AGES);
  const sex = fixed.sex ?? R.pick(SEXES);
  const income = fixed.income ?? R.weighted([["low", 3], ["mid", 4], ["high", 3]]);
  const a = A(age);
  const inc = { low: -1, mid: 0, high: 1 }[income];
  const t = (base, sd = 0.18) => c01(R.norm(base, sd));

  // 직업
  let job, job_sub = null;
  if (age === "10") job = "student";
  else if (age === "20") job = R.weighted([["student", 4], ["employee", 5], ["none", income === "low" ? 1.5 : 0.8], ["freelance", 0.7]]);
  else if (age === "60") job = R.weighted([["none", 5], ["employee", 3], ["freelance", 1.5]]);
  else job = R.weighted([["employee", 7.5], ["freelance", 1], ["none", income === "low" ? 2 : 1], ["other", 0.3]]);
  if (job === "employee") job_sub = R.weighted([["office", income === "high" ? 7 : income === "mid" ? 5 : 2.5], ["field", income === "low" ? 3 : 1.5], ["shift", income === "low" ? 2 : 0.8], ["other", 0.5]]);
  const shift = job_sub === "shift";

  const tr = {
    chrono: t(0.72 - a * 0.1 + (job === "student" ? 0.05 : 0), 0.2),
    regular: t(0.55 + a * 0.05 - (shift ? 0.3 : 0) - (job === "freelance" ? 0.15 : 0)),
    sleep: t(0.55 + inc * 0.04 - (shift ? 0.15 : 0) - (age === "10" ? 0.1 : 0)),
    activity: t(0.42 + inc * 0.08 + (sex === "m" ? 0.05 : -0.03) + (a >= 4 ? 0.05 : 0) - (a === 2 || a === 3 ? 0.05 : 0)),
    diet: t(0.48 + inc * 0.07 + a * 0.04 + (sex === "f" ? 0.04 : 0)),
    mind: t(0.58 + inc * 0.07 - (age === "20" || age === "30" ? 0.06 : 0) - (shift ? 0.08 : 0)),
    substance: t(0.72 - (sex === "m" ? 0.15 : 0) - inc * 0.04 * (sex === "m" ? -1 : 1) - (a === 0 ? -0.2 : 0) - (a >= 2 && a <= 4 ? 0.06 : 0)),
    aware: t(0.4 + a * 0.08 + inc * 0.1),
    fat: t(0.55 - (sex === "m" ? 0.1 : 0) - (a >= 2 && a <= 4 ? 0.08 : 0) - inc * 0.03 * (sex === "f" ? 1 : -0.3) + (age === "20" && sex === "f" ? 0.1 : 0))
  };

  // 숨은 문제(정답지)
  const truth = {
    // 10대: 청소년건강행태조사(2023) 현재 흡연 약 4~5%(남 > 여), 현재 음주 약 13%
    smoker: age === "10" ? R.chance(sex === "m" ? 0.06 : 0.03) : R.chance(sex === "m" ? [0, 0.18, 0.3, 0.32, 0.28, 0.2][a] + (income === "low" ? 0.08 : income === "high" ? -0.06 : 0) : 0.05 + (income === "low" ? 0.03 : 0)),
    apnea: R.chance((sex === "m" ? 0.03 + a * 0.025 : 0.01 + a * 0.012) + (1 - tr.fat) * 0.08),
    depressed: R.chance(0.06 + (1 - tr.mind) * 0.18 + (income === "low" ? 0.03 : 0)),
    pain: R.chance(0.03 + a * 0.012 + (job_sub === "field" ? 0.04 : 0)),
    pregnant: sex === "f" && ["20", "30", "40"].includes(age) && R.chance(age === "30" ? 0.07 : age === "20" ? 0.03 : 0.015),
    eating: sex === "f" && ["10", "20", "30"].includes(age) && R.chance(age === "30" ? 0.015 : 0.035),
    htn: R.chance([0, 0.01, 0.05, 0.14, 0.28, 0.45][a] * (sex === "m" ? 1.2 : 0.8) * (income === "low" ? 1.2 : 1)),
    dm: R.chance([0, 0.003, 0.02, 0.06, 0.12, 0.2][a] * (income === "low" ? 1.3 : 1)),
    lipid: R.chance([0, 0.01, 0.04, 0.12, 0.22, 0.3][a]),
    heart: R.chance([0, 0, 0.005, 0.01, 0.03, 0.06][a]),
    liver: R.chance([0, 0.005, 0.02, 0.03, 0.04, 0.04][a])
  };
  // 술: 많이 마시는 사람
  truth.heavyDrinker = age !== "10" && tr.substance < 0.4;
  truth.teenDrinker = age === "10" && R.chance(0.13);
  if (truth.pregnant) { truth.smoker = false; truth.heavyDrinker = false; }
  if (truth.smoker) tr.substance = Math.min(tr.substance, 0.45);

  return { seed, age, sex, income, job, job_sub, shift, tr, truth };
}

/* ---------- 설문 응답 ---------- */

const T = E.parseTime;
const snapTime = (min, range) => {
  const opts = E.timeOptions(range[0], range[1]);
  const m = E.norm(Math.round(min));
  let best = opts[0], bd = 1e9;
  for (const o of opts) { const d = Math.min(Math.abs(o - m), 1440 - Math.abs(o - m)); if (d < bd) { bd = d; best = o; } }
  return best;
};

/** 0~1 점수(1=건강) → 선택지 (score 필드가 있으면 그 점수에 가장 가까운 것) */
function byScore(q, x, R, noise = 0.12) {
  const target = c01(x + R.norm(0, noise)) * 100;
  const opts = q.options.filter((o) => typeof o.score === "number");
  if (!opts.length) return q.options[Math.min(q.options.length - 1, Math.floor(c01(1 - x + R.norm(0, noise)) * q.options.length))].value;
  let best = opts[0];
  for (const o of opts) if (Math.abs(o.score - target) < Math.abs(best.score - target)) best = o;
  return best.value;
}
/** 0~1 → 순서형 선택지 index (0=첫 번째). good=true면 x가 클수록 앞쪽 */
function byIndex(q, x, R, { good = true, noise = 0.12 } = {}) {
  const v = c01(x + R.norm(0, noise));
  const n = q.options.length;
  const i = Math.min(n - 1, Math.floor((good ? 1 - v : v) * n));
  return q.options[i].value;
}

/**
 * 페르소나 → 답변. noiseSeed를 바꾸면 같은 사람이 다른 날 다시 답한 것처럼 흔들린다(재검사).
 */
export function answerAs(P, data, { noiseSeed = 0 } = {}) {
  const R = rng(P.seed * 7919 + noiseSeed * 104729 + 13);
  // 사실에 가까운 답(흡연·음주 빈도·진단·교대 형태)은 다시 해도 같게 답한다
  const F = rng(P.seed * 6151 + 17);
  const { tr, truth, age, sex } = P;
  const a = A(age);
  const ans = {};
  const bio = Object.fromEntries(data.bio.questions.map((q) => [q.id, q]));

  ans.sex = sex;
  ans.age = age;
  if (age === "10") ans.age14 = "yes";
  ans.ex_flag = truth.heart || (a >= 4 && F.chance(0.08)) ? "yes" : "no";
  if (E.evalCond(bio.pregnant.show_if, ans)) ans.pregnant = truth.pregnant ? F.pick(["pregnant", "nursing"]) : "no";

  // 잠: 평일 기상은 직업, 취침은 몸 시계 + 수면 습관
  const wakeBase = { student: age === "10" ? T("06:50") : T("07:40"), employee: T("06:50"), freelance: T("08:30"), none: a >= 5 ? T("06:00") : T("08:30"), other: T("07:30") }[P.job];
  const wake_w = wakeBase + (P.shift ? R.norm(60, 120) : R.norm(0, 25)) + (a >= 5 ? -20 : 0);
  const need = (age === "10" ? 8.6 : 7.4 - a * 0.1) * 60;
  const sleepW = need - (1 - tr.sleep) * 140 - tr.chrono * 40 + R.norm(0, 25);
  const bed_w = wake_w - sleepW;
  const sjl = (tr.chrono * 1.6 + (1 - tr.regular) * 1.6 + R.norm(0, 0.35)) * 60;
  const wake_f = wake_w + Math.max(-20, sjl + Math.max(0, (need - sleepW)) * 0.6);
  const bed_f = bed_w + Math.max(-20, sjl * 0.9);
  ans.bed_w = snapTime(bed_w, bio.bed_w.range);
  ans.wake_w = snapTime(wake_w, bio.wake_w.range);
  ans.bed_f = snapTime(bed_f, bio.bed_f.range);
  ans.wake_f = snapTime(wake_f, bio.wake_f.range);
  ans.job = P.job;
  if (P.job_sub) ans.job_sub = P.job_sub;
  if (P.shift) ans.shift_type = F.chance(0.7) ? "rotating" : "night";
  // 바꾸고 싶은 컨디션: 약한 쪽일수록 고를 확률이 높다
  const cn = [];
  if (R.chance(0.15 + (1 - tr.sleep) * 0.6)) cn.push("fatigue");
  if (R.chance(0.1 + (1 - tr.sleep) * 0.2 + (1 - tr.mind) * 0.2)) cn.push("brainfog");
  if (R.chance(0.15 + (age === "10" || age === "20" ? 0.2 : 0))) cn.push("focus");
  if (R.chance(0.08 + (1 - tr.activity) * 0.3 + a * 0.03)) cn.push("metabolism");
  if (R.chance(0.08 + (1 - tr.mind) * 0.5)) cn.push("stress");
  ans.concern = cn.length ? cn : ["none"];

  const core = Object.fromEntries(data.core.questions.map((q) => [q.id, q]));
  ans.c5 = byIndex(core.c5, tr.regular, R);
  ans.c6 = byIndex(core.c6, c01(1 - sjl / 180), R);
  ans.c7 = byIndex(core.c7, tr.sleep, R, { noise: 0.2 });
  const exDays = c01(tr.activity + R.norm(0, 0.12));
  ans.c9 = core.c9.options[Math.min(3, Math.floor(exDays * 4))].value;
  ans.c10 = ans.c9 === "0" ? (R.chance(0.7) ? "none" : "<20") : core.c10.options[1 + Math.min(2, Math.floor(c01(tr.activity + R.norm(0, 0.2)) * 3))].value;
  // 걷기: 하루 30분 넘게 걷는 성인은 44.5%(국민건강영양조사 2023, 주 5일 하루 30분 이상 걷기 실천율)
  {
    const field = P.job_sub === "field" ? 0.15 : 0;
    const p30 = c01(0.255 + tr.activity * 0.45 + field + (a >= 4 ? 0.05 : 0) + R.norm(0, 0.12));
    ans.d_walk = p30 > 0.75 ? "60+" : p30 > 0.5 ? "30-60" : p30 > 0.22 ? "15-30" : "<15";
  }
  const sitBase = { office: 0.85, field: 0.25, shift: 0.45, other: 0.5 }[P.job_sub] ?? { student: 0.85, freelance: 0.7, none: 0.45, other: 0.5 }[P.job];
  ans.c11 = core.c11.options[Math.min(4, Math.floor(c01(sitBase - tr.activity * 0.2 + R.norm(0, 0.15)) * 5))].value;
  ans.c12 = core.c12.options[Math.min(2, Math.floor(c01(tr.activity - 0.15 + R.norm(0, 0.2)) * 3))].value;
  ans.c13 = byIndex(core.c13, tr.diet * 0.6 + (1 - tr.chrono) * 0.4, R, { good: false });
  ans.c14 = byIndex(core.c14, tr.diet, R, { good: false });
  ans.c15 = byIndex(core.c15, tr.diet * 0.6 + (1 - tr.chrono) * 0.4, R);
  ans.c16 = byIndex(core.c16, tr.diet, R, { good: false });
  ans.d_water = byScore(core.d_water, tr.diet, R);
  ans.f_alcohol = truth.pregnant ? "none"
    : age === "10" ? (truth.teenDrinker ? (F.chance(0.8) ? "<=1" : "2-3") : "none")
    : truth.heavyDrinker ? (F.chance(0.6) ? "2-3" : "4+")
    : F.weighted([["none", 3 + a * 0.4], ["<=1", 5], ["2-3", 1.2]]);
  // 가끔 마시는 사람은 다시 할 때 한 칸 옆을 고르기도 한다
  if (ans.f_alcohol === "<=1" && R.chance(0.1)) ans.f_alcohol = R.pick(["none", "2-3"]);
  ans.smoke = truth.smoker ? (F.chance(0.75) ? "daily" : "sometimes") : a >= 3 && sex === "m" && F.chance(0.3) ? "quit" : "none";
  ans.r1 = byIndex(core.r1, tr.sleep * 0.6 + tr.mind * 0.4, R);
  ans.r2 = byIndex(core.r2, tr.sleep * 0.5 + (1 - a * 0.08) * 0.5, R);
  ans.r3 = byIndex(core.r3, truth.depressed ? 0.15 : tr.mind, R);
  ans.r4 = byIndex(core.r4, tr.sleep * 0.7 + tr.mind * 0.3, R);
  ans.f_mood = truth.depressed ? "yes" : "no";
  // "절반 넘게 불안"은 실제로 성인 10% 안팎(GAD-2 양성 수준)
  ans.d_anxiety = byScore(core.d_anxiety, truth.depressed ? 0.25 : 0.3 + 0.7 * tr.mind, R);
  ans.d_social = byScore(core.d_social, tr.mind, R);
  // 안전 신호 확인: 실제 문제가 있어도 다 고르지는 않는다(코골이는 본인이 모르기도, 섭식 문제는 숨기기도 한다)
  const r5 = [];
  if (truth.apnea ? R.chance(0.75) : R.chance(0.04)) r5.push("snore_doze");
  if (truth.pain ? R.chance(0.9) : R.chance(0.03)) r5.push("pain");
  if (truth.eating ? R.chance(0.6) : R.chance(0.01)) r5.push("eating");
  ans.r5 = r5.length ? r5 : ["none"];
  return ans;
}

/** 습관을 실제로 지켰을 때 다음 검사에서 바뀔 답 (플랜의 lift와 같은 규칙, 지킨 비율 rate만큼만) */
export function followPlan(ans, plan, data, R, rate = 1) {
  let out = ans;
  for (const m of plan.months) if (R.chance(rate)) out = E.liftAnswers(out, m.id, data);
  return out;
}
