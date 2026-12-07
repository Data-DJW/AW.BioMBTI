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

const MOD_TRAIT = { sleep: "sleep", activity: "activity", nutrition: "diet", mind: "mind", substances: "substance", body: "aware", appearance: "diet", health: "aware", fitness: "activity" };

/**
 * 페르소나 → 답변. noiseSeed를 바꾸면 같은 사람이 다른 날 다시 답한 것처럼 흔들린다(재검사).
 * deep=false면 핵심 검사까지만.
 */
export function answerAs(P, data, { deep = true, noiseSeed = 0, now = new Date(2026, 10, 30) } = {}) {
  const R = rng(P.seed * 7919 + noiseSeed * 104729 + 13);
  const { tr, truth, age, sex } = P;
  const a = A(age);
  const ans = {};
  const bio = Object.fromEntries(data.bio.questions.map((q) => [q.id, q]));

  ans.sex = sex;
  ans.age = age;
  if (age === "10") ans.age14 = "yes";
  // 키·몸무게 (BMI는 fat 특성으로)
  const hMean = sex === "m" ? [172, 174, 174, 172, 170, 167][a] : [160, 162, 162, 160, 158, 155][a];
  const height = Math.round(R.norm(hMean, 5.5));
  const bmi = Math.max(15.5, Math.min(40, R.norm(22.3 + (1 - tr.fat) * 6 - 1.5 + (age === "10" ? -1.5 : 0), 1.3)));
  ans.body = "given";
  ans.height = height;
  ans.weight = Math.round(bmi * (height / 100) ** 2);
  const dx = ["htn", "dm", "lipid", "heart", "liver"].filter((k) => truth[k]);
  ans.dx = dx.length ? dx : ["none"];
  ans.ex_flag = truth.heart || (a >= 4 && R.chance(0.08)) ? "yes" : "no";
  ans.smoke = truth.smoker ? (R.chance(0.75) ? "daily" : "sometimes") : a >= 3 && sex === "m" && R.chance(0.3) ? "quit" : "none";
  if (E.evalCond(bio.pregnant.show_if, ans)) ans.pregnant = truth.pregnant ? R.pick(["pregnant", "nursing"]) : "no";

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
  if (P.shift) ans.shift_type = R.chance(0.7) ? "rotating" : "night";
  if (P.job === "student") ans.exam_gap = byIndex(bio.exam_gap, tr.regular, R);
  if (["freelance", "none"].includes(P.job)) ans.schedule_var = tr.regular > 0.5 ? "similar" : "varies";
  // 관심사: 나이대별 경향 (10·20대 외모, 40대 이상 건강, 체력은 고르게)
  const it = [];
  if (R.chance([0.75, 0.65, 0.45, 0.3, 0.2, 0.12][a] + (sex === "f" ? 0.12 : -0.05))) it.push("appearance");
  if (R.chance([0.15, 0.25, 0.5, 0.7, 0.85, 0.9][a])) it.push("health");
  if (R.chance(0.35 + tr.activity * 0.3 - (a >= 5 ? 0.05 : 0))) it.push("fitness");
  ans.interests = it.length && !R.chance(0.08) ? it : ["none"];

  // 핵심 24문항
  const core = Object.fromEntries(data.core.questions.map((q) => [q.id, q]));
  ans.c2 = byIndex(core.c2, 1 - tr.chrono, R);
  ans.c4 = byIndex(core.c4, 1 - tr.chrono, R);
  ans.c5 = byIndex(core.c5, tr.regular, R);
  ans.c6 = byIndex(core.c6, c01(1 - sjl / 180), R);
  ans.c7 = byIndex(core.c7, tr.sleep, R, { noise: 0.2 });
  ans.c8 = tr.regular > 0.7 && !P.shift ? "none" : P.shift ? "shift" : R.weighted([["work", P.job === "employee" ? 3 : 1], ["phone", 1 + (1 - tr.sleep) * 3 - a * 0.3], ["social", 1], ["none", tr.regular * 2]]);
  const exDays = c01(tr.activity + R.norm(0, 0.12));
  ans.c9 = core.c9.options[Math.min(3, Math.floor(exDays * 4))].value;
  ans.c10 = ans.c9 === "0" ? (R.chance(0.7) ? "none" : "<20") : core.c10.options[1 + Math.min(2, Math.floor(c01(tr.activity + R.norm(0, 0.2)) * 3))].value;
  const sitBase = { office: 0.85, field: 0.25, shift: 0.45, other: 0.5 }[P.job_sub] ?? { student: 0.85, freelance: 0.7, none: 0.45, other: 0.5 }[P.job];
  ans.c11 = core.c11.options[Math.min(4, Math.floor(c01(sitBase - tr.activity * 0.2 + R.norm(0, 0.15)) * 5))].value;
  ans.c12 = core.c12.options[Math.min(2, Math.floor(c01(tr.activity - 0.15 + R.norm(0, 0.2)) * 3))].value;
  ans.c13 = byIndex(core.c13, tr.diet * 0.6 + (1 - tr.chrono) * 0.4, R, { good: false });
  ans.c14 = byIndex(core.c14, tr.diet, R, { good: false });
  ans.c15 = byIndex(core.c15, tr.diet * 0.6 + (1 - tr.chrono) * 0.4, R);
  ans.c16 = byIndex(core.c16, tr.diet, R, { good: false });
  ans.r1 = byIndex(core.r1, tr.sleep * 0.6 + tr.mind * 0.4, R);
  ans.r2 = byIndex(core.r2, tr.sleep * 0.5 + (1 - a * 0.08) * 0.5, R);
  ans.r3 = byIndex(core.r3, truth.depressed ? 0.15 : tr.mind, R);
  ans.r4 = byIndex(core.r4, tr.sleep * 0.7 + tr.mind * 0.3, R);
  // 안전 신호 확인: 실제 문제가 있어도 다 고르지는 않는다(코골이는 본인이 모르기도, 섭식 문제는 숨기기도 한다)
  const r5 = [];
  if (truth.apnea ? R.chance(0.75) : R.chance(0.04)) r5.push("snore_doze");
  if (truth.pain ? R.chance(0.9) : R.chance(0.03)) r5.push("pain");
  if (truth.eating ? R.chance(0.6) : R.chance(0.01)) r5.push("eating");
  ans.r5 = r5.length ? r5 : ["none"];
  // 핵심으로 옮긴 문항(술·물·기분·걱정·기댈 사람)은 원래 영역의 성향대로 답한다
  const MOVED_MOD = { d_walk: "activity", f_alcohol: "substances", d_water: "nutrition", f_mood: "mind", d_anxiety: "mind", d_social: "mind" };
  for (const [id, module] of Object.entries(MOVED_MOD)) ans[id] = detailAnswer({ ...core[id], module }, P, ans, R, data);

  if (!deep) return ans;

  // 정밀: 엔진이 실제로 묻는 순서대로 답한다
  let q, guard = 0;
  while ((q = E.nextDetail(ans, data, now)) && guard++ < 200) ans[q.id] = detailAnswer(q, P, ans, R, data);
  return ans;
}

function detailAnswer(q, P, ans, R, data) {
  const { tr, truth, age, sex } = P;
  const a = A(age);
  const x = tr[MOD_TRAIT[q.module]] ?? 0.5;
  switch (q.id) {
    case "f_caffeine": {
      if (age === "10" && R.chance(0.6)) return -1;
      if (R.chance(0.12)) return -1;
      const last = T("10:00") + (1 - tr.sleep) * 8 * 60 + tr.chrono * 120 + R.norm(0, 60);
      return snapTime(last, q.range);
    }
    case "f_snore": return truth.apnea ? "yes" : R.chance(0.12 + (1 - tr.fat) * 0.15) ? "yes" : R.chance(0.15) ? "unknown" : "no";
    case "f_dozing": return truth.apnea || R.chance((1 - tr.sleep) * 0.15) ? "yes" : "no";
    // 걷기: 하루 30분 넘게 걷는 성인은 44.5%(국민건강영양조사 2023, 주 5일 하루 30분 이상 걷기 실천율)
    case "d_walk": {
      const field = P.job_sub === "field" ? 0.15 : 0;
      const p30 = c01(0.255 + tr.activity * 0.45 + field + (a >= 4 ? 0.05 : 0) + R.norm(0, 0.12));
      return p30 > 0.75 ? "60+" : p30 > 0.5 ? "30-60" : p30 > 0.22 ? "15-30" : "<15";
    }
    case "f_mood": return truth.depressed ? "yes" : "no";
    // "절반 넘게 불안"은 실제로 성인 10% 안팎(GAD-2 양성 수준). 우울·불안이 없는 사람은 대부분 "거의 없어요/며칠"로 답한다
    case "d_anxiety": return byScore(q, truth.depressed ? 0.25 : 0.3 + 0.7 * tr.mind, R);
    case "d_pain": return truth.pain ? (R.chance(0.6) ? "daily" : "often") : byScore(q, 0.85 - a * 0.06, R);
    case "f_alcohol": {
      if (truth.pregnant) return "none";
      if (age === "10") return truth.teenDrinker ? (R.chance(0.8) ? "<=1" : "2-3") : "none";
      if (truth.heavyDrinker) return R.chance(0.6) ? "2-3" : "4+";
      return R.weighted([["none", 3 + a * 0.4], ["<=1", 5], ["2-3", 1.2]]);
    }
    case "f_alcohol_amt": return truth.heavyDrinker ? R.pick(["half", "bottle", "more"]) : R.pick(["1-2", "1-2", "half"]);
    case "d_binge": return truth.heavyDrinker ? R.pick(["monthly", "weekly"]) : R.pick(["never", "<monthly"]);
    case "d_caffeine_cups": return byScore(q, age === "10" ? 0.9 : 0.7 - (1 - tr.sleep) * 0.3, R);
    case "d_waist": {
      if (R.chance(0.45)) return -1;
      const bmi = ans.weight / (ans.height / 100) ** 2;
      return Math.round((sex === "m" ? 2.6 : 2.4) * bmi + (sex === "m" ? 26 : 20) + R.norm(0, 3));
    }
    case "d_labs_have": return a >= 2 && R.chance(0.25 + tr.aware * 0.45) ? "yes" : "no";
    case "labs": {
      const bmi = ans.weight / (ans.height / 100) ** 2;
      const over = Math.max(0, bmi - 23);
      ans.lab_when = R.pick(["<1y", "<1y", "1-2y"]);
      ans.lab_sbp = Math.round(R.norm(112 + a * 3 + over * 1.5 + (truth.htn ? 14 : 0), 9));
      ans.lab_dbp = Math.round(R.norm(72 + a * 1.5 + over + (truth.htn ? 8 : 0), 6));
      ans.lab_glucose = Math.round(R.norm(88 + a * 2 + over * 1.2 + (truth.dm ? 40 : 0), 8));
      if (R.chance(0.8)) ans.lab_tg = Math.max(30, Math.round(R.norm(90 + over * 12 + (truth.heavyDrinker ? 50 : 0), 40)));
      if (R.chance(0.8)) ans.lab_hdl = Math.round(R.norm(sex === "m" ? 50 : 60, 10) - over * 1.2);
      if (R.chance(0.7)) ans.lab_ldl = Math.round(R.norm(105 + a * 6 + (truth.lipid ? 35 : 0), 25));
      if (R.chance(0.3)) ans.lab_vitd = Math.round(Math.max(5, R.norm(18, 7)));
      if (R.chance(0.6)) { ans.lab_ast = Math.round(R.norm(24 + (truth.heavyDrinker ? 12 : 0), 6)); ans.lab_alt = Math.round(R.norm(22 + over * 3 + (truth.liver ? 25 : 0), 8)); }
      if (R.chance(0.5)) ans.lab_ggt = Math.round(Math.max(8, R.norm(25 + (truth.heavyDrinker ? 45 : 0) + (sex === "m" ? 10 : 0), 12)));
      return "given";
    }
    case "f_meds": return ans.dx?.some((d) => d !== "none") || (a >= 4 && R.chance(0.2)) ? "meds" : "none";
    case "f_period": return R.weighted([["no", 6], ["yes", 2], ["skip", 1]]);
    case "f_bf_reason": return R.pick(["appetite", "time", ...(tr.fat > 0.7 && sex === "f" ? ["diet"] : []), "never"]);
    case "f_noex": return [R.pick(["time", "lazy", "knowhow", "stamina", ...(truth.pain ? ["pain"] : [])])];
    // 관심사 모듈 (점수 필드 없음)
    case "a_goal": { const g = [R.pick(["shape", "skin", "tone", "puffy"])]; if (R.chance(0.4)) g.push(R.pick(["shape", "skin", "tone"])); return [...new Set(g)]; }
    case "a_diet": return truth.eating ? R.pick(["skip", "mono", "pill"]) : R.weighted([["no", 5], ["meal", 3], ["skip", 0.8], ["pill", 0.3], ["mono", 0.3]]);
    case "a_control": return truth.eating ? "often" : R.weighted([["no", 6], ["sometimes", 2], ["often", 0.4]]);
    case "a_purge": return truth.eating ? "yes" : R.chance(0.1) ? "skip" : "no";
    case "n_purge": return truth.eating ? (R.chance(0.85) ? "yes" : "skip") : R.chance(0.1) ? "skip" : "no";
    case "a_skin": { const s = []; if (a <= 1 && R.chance(0.5)) s.push("acne"); if (R.chance(0.35)) s.push("dry"); if (a >= 2 && R.chance(0.4)) s.push("aging"); return s.length ? s : ["none"]; }
    case "a_sun": return R.weighted([["daily", sex === "f" ? 4 : 1], ["out", 3], ["rare", sex === "m" ? 4 : 1.5]]);
    case "a_puffy": return R.pick(["rare", "sometimes", "often"]);
    case "h_bp": return truth.htn ? "high" : R.chance(0.2 - tr.aware * 0.15) ? "never" : "normal";
    case "h_sugar": return truth.dm ? "yes" : R.chance(0.15) ? "unknown" : "no";
    case "h_liver": return truth.liver || (truth.heavyDrinker && R.chance(0.3)) ? "yes" : R.chance(0.2) ? "unknown" : "no";
    case "h_nocturia": return R.chance(0.25 + (a - 4) * 0.1) ? "yes" : "no";
    case "h_period": return R.weighted([["no", 6], ["yes", 2], ["skip", 0.5]]);
    case "h_meno": return age === "50" ? R.pick(["no", "sometimes", "often"]) : R.weighted([["no", 4], ["sometimes", 1.5], ["often", 0.5]]);
    case "h_bone": return tr.aware > 0.5 ? "yes" : "no";
    case "h_screen": return tr.aware > 0.6 ? "yes" : tr.aware > 0.4 ? "some" : R.pick(["no", "unknown"]);
    case "p_goal": { const g = [R.pick(["breath", "strength", "tired", "stiff", ...(a >= 4 ? ["balance"] : [])])]; if (R.chance(0.4)) g.push(R.pick(["strength", "tired"])); return [...new Set(g)]; }
    case "p_pushup": return q.options[Math.min(3, Math.floor(c01(tr.activity + (sex === "m" ? 0.15 : -0.15) + R.norm(0, 0.15)) * 4))].value;
    case "p_chair": return q.options[Math.min(3, Math.floor(c01(tr.activity - (a - 4) * 0.1 + R.norm(0, 0.15)) * 4))].value;
    case "p_balance": return R.chance(0.6 + tr.activity * 0.3 - (a - 4) * 0.1) ? "yes" : "no";
    case "p_slump": return byIndex(q, tr.sleep * 0.5 + tr.activity * 0.5, R);
  }
  if (q.type === "multi") {
    const excl = q.options.find((o) => o.exclusive);
    const bad = q.options.filter((o) => !o.exclusive && ((o.penalty ?? 0) > 0 || (typeof o.score === "number" && o.score < 60)));
    const good = q.options.filter((o) => !o.exclusive && !bad.includes(o));
    const sel = [];
    for (const o of bad) if (R.chance((1 - x) * 0.55)) sel.push(o.value);
    for (const o of good) if (R.chance(x * 0.5)) sel.push(o.value);
    if (!sel.length) return excl ? [excl.value] : [(good[0] || q.options[0]).value];
    return sel;
  }
  if (q.type === "time") return snapTime(T(q.default || "12:00"), q.range);
  if (q.type === "number") return -1;
  return byScore(q, x, R);
}
