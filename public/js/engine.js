// HBTI 계산·규칙 엔진 — 순수 함수만 둔다 (DOM, 네트워크, 저장소 접근 없음).
// data = { bio, core, followups, types, insights, recs, safety, summary } (public/data/hbti/*.json)

export const DAY = 1440;

/* ---------- 시간 유틸 ---------- */

export function parseTime(s) {
  const [h, m] = String(s).split(":").map(Number);
  return h * 60 + m;
}

export function norm(min) {
  return ((min % DAY) + DAY) % DAY;
}

export function fmtTime(min) {
  const m = norm(Math.round(min));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** 화면용 시각: "오전 7:30", "밤 11:30", "새벽 1:00", "자정" */
export function fmtKo(min) {
  const m = norm(Math.round(min));
  const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0");
  if (m === 0) return "자정";
  if (h === 0) return `밤 12:${mm}`;
  if (h < 5) return `새벽 ${h}:${mm}`;
  if (h < 12) return `오전 ${h}:${mm}`;
  if (h === 12) return `낮 12:${mm}`;
  if (h < 18) return `오후 ${h - 12}:${mm}`;
  if (h < 21) return `저녁 ${h - 12}:${mm}`;
  return `밤 ${h - 12}:${mm}`;
}

/** from → to 구간(자정 넘김 허용)의 step분 간격 시각 목록 (분 단위) */
export function timeOptions(from, to, step = 30) {
  const a = parseTime(from);
  const span = norm(parseTime(to) - a);
  const out = [];
  for (let d = 0; d <= span; d += step) out.push(norm(a + d));
  return out;
}

/** 취침→기상 수면시간(분). 자정을 넘겨도 된다. */
export function sleepDuration(bed, wake) {
  return norm(wake - bed);
}

/** 수면 중간점(분). 18:00 이후는 전날로 보고 음수로 표현해 [-360, 1080) 범위로 맞춘다. */
export function midSleep(bed, durMin) {
  let m = norm(bed + durMin / 2);
  if (m >= 18 * 60) m -= DAY;
  return m;
}

/** Bio 계산값: SD_w, SD_f(시간), MSW, MSF, MSFsc(분), SJL(시간), SD_avg(시간) */
export function sleepMetrics({ bed_w, wake_w, bed_f, wake_f }) {
  const dw = sleepDuration(bed_w, wake_w);
  const df = sleepDuration(bed_f, wake_f);
  const MSW = midSleep(bed_w, dw);
  const MSF = midSleep(bed_f, df);
  const signed = (MSF - MSW) / 60;
  const MSFsc = df > dw ? MSF - (df - dw) / 2 : MSF;
  return {
    SD_w: dw / 60,
    SD_f: df / 60,
    SD_avg: (dw * 5 + df * 2) / 7 / 60,
    MSW, MSF, MSFsc,
    SJL: Math.abs(signed),
    SJL_signed: signed
  };
}

/** 마지막 카페인이 취침 6시간 전보다 늦은지. caffeine은 06:00~24:00 (00:00은 자정으로 본다). */
export function caffeineGapHours(bedMin, caffeineMin) {
  const bed = bedMin < 12 * 60 ? bedMin + DAY : bedMin;
  const caf = caffeineMin < 6 * 60 ? caffeineMin + DAY : caffeineMin;
  return (bed - caf) / 60;
}

/* ---------- 숫자 유틸 ---------- */

export const clamp = (x, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, x));
const round1 = (x) => Math.round(x * 10) / 10;
const mean = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/* ---------- 조건식 / 템플릿 ---------- */

function val(x, f) {
  if (typeof x === "string" && x.startsWith("$")) return f[x.slice(1)];
  return x;
}

/**
 * 조건식 평가. 형식: true | [조건...] (모두) | {all|any:[...]} | {not: 조건}
 * | {eq|ne|gt|gte|lt|lte: [a, b]} | {in: [a, [목록]]} | {has: "$이름"}
 * "$이름"은 facts 값. 값이 없으면 비교는 false.
 */
export function evalCond(c, f) {
  if (c === undefined || c === null || c === true) return true;
  if (c === false) return false;
  if (Array.isArray(c)) return c.every((x) => evalCond(x, f));
  const op = Object.keys(c)[0];
  const a = c[op];
  switch (op) {
    case "all": return a.every((x) => evalCond(x, f));
    case "any": return a.some((x) => evalCond(x, f));
    case "not": return !evalCond(a, f);
    case "has": { const v = val(a, f); return v !== undefined && v !== null && v !== ""; }
    case "in": { const v = val(a[0], f); return v !== undefined && a[1].includes(v); }
    case "ne": { const v = val(a[0], f); return v !== val(a[1], f); }
    case "eq": { const v = val(a[0], f); return v !== undefined && v === val(a[1], f); }
    default: {
      const x = val(a[0], f), y = val(a[1], f);
      if (typeof x !== "number" || typeof y !== "number") return false;
      if (op === "gt") return x > y;
      if (op === "gte") return x >= y;
      if (op === "lt") return x < y;
      if (op === "lte") return x <= y;
      throw new Error(`unknown op: ${op}`);
    }
  }
}

export function fill(template, f) {
  return String(template ?? "").replace(/\{(\w+)\}/g, (_, k) => {
    const v = f[k];
    if (v === undefined || v === null) return "";
    if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(round1(v));
    return String(v);
  });
}

/* ---------- 문항 ---------- */

export function allQuestions(data) {
  return [...data.bio.questions, ...data.core.questions, ...data.followups.questions];
}

function questionMap(data) {
  if (!data._qmap) {
    Object.defineProperty(data, "_qmap", { value: Object.fromEntries(allQuestions(data).map((q) => [q.id, q])), enumerable: false });
  }
  return data._qmap;
}

export function visibleBio(answers, data) {
  return data.bio.questions.filter((q) => evalCond(q.show_if, answers));
}

/** 숨겨진 Bio 꼬리 문항의 답을 지운다 (예: 직업을 바꾸면 교대근무 답 삭제) */
export function pruneAnswers(answers, data) {
  const out = { ...answers };
  for (const q of data.bio.questions) {
    if (q.show_if && !evalCond(q.show_if, out)) delete out[q.id];
  }
  if (!out.body) { delete out.height; delete out.weight; }
  return out;
}

/* ---------- 분석 ---------- */

const JETLAG = [
  [1.5, "서울↔베이징"],
  [2.5, "서울↔방콕"],
  [Infinity, "서울↔뉴델리"]
];

function sjlBioScore(sjl, cut) {
  if (sjl < cut) return 100 - (sjl / cut) * 45;
  return clamp(45 - (sjl - cut) * 30);
}

export function isWinter(now) {
  const m = now.getMonth() + 1;
  return m >= 10 || m <= 3;
}

export function seasonOf(now) {
  const m = now.getMonth() + 1;
  if (m >= 3 && m <= 5) return "spring";
  if (m >= 6 && m <= 8) return "summer";
  if (m >= 9 && m <= 11) return "autumn";
  return "winter";
}

/**
 * 답변 → facts, 축 점수(0~100), 회복 게이지, 유형 코드.
 * 답이 덜 채워져 있어도 계산 가능한 것만 계산한다 (미리보기 인사이트용).
 */
export function analyze(answers, data, now = new Date()) {
  const qmap = questionMap(data);
  const core = data.core;
  const f = {};

  // 원 답변, 선택지 순서(_idx), 선택지 문구(_label), 시각 문자열(_str)
  for (const [id, v] of Object.entries(answers)) {
    f[id] = v;
    f["a_" + id] = v;
    const q = qmap[id];
    if (!q) continue;
    if (q.options) {
      const i = q.options.findIndex((o) => o.value === v);
      if (i >= 0) {
        f[id + "_idx"] = i;
        f[id + "_label"] = q.options[i].label;
        f[id + "_say"] = q.options[i].say ?? q.options[i].label; // 문장에 끼워 넣는 용도
      }
    } else if (q.type === "time" && typeof v === "number") {
      f[id + "_str"] = v < 0 ? "" : fmtKo(v);
      f[id + "_label"] = v < 0 ? q.none_option : fmtKo(v);
    }
  }

  // Bio
  f.female = answers.sex === "f";
  f.isTeen = answers.age === "10";
  f.age20s = answers.age === "20";
  if (answers.height > 0 && answers.weight > 0) {
    f.bmi = round1(answers.weight / (answers.height / 100) ** 2);
    f.bmiHigh = f.bmi >= 25;
    f.bmiUnder = f.bmi < 18.5;
    f.bmiLow = f.bmi < 17;
  }
  f.shift = answers.job_sub === "shift" || answers.c8 === "shift";
  f.indoor = ["student", "freelance", "none"].includes(answers.job) || answers.job_sub === "office";
  f.winter = isWinter(now);
  f.season = seasonOf(now);
  f.deep = Object.keys(answers).some((k) => k.startsWith("f_"));

  const times = ["bed_w", "wake_w", "bed_f", "wake_f"];
  if (times.every((k) => typeof answers[k] === "number")) {
    const s = sleepMetrics(answers);
    Object.assign(f, {
      SD_w: round1(s.SD_w), SD_f: round1(s.SD_f), SD_avg: round1(s.SD_avg),
      SJL: round1(s.SJL), SJL_signed: round1(s.SJL_signed),
      MSW: s.MSW, MSF: s.MSF, MSFsc: s.MSFsc,
      MSW_str: fmtKo(s.MSW), MSF_str: fmtKo(s.MSF), MSFsc_str: fmtKo(s.MSFsc)
    });
    f.SJL_dir_word = s.SJL_signed >= 0 ? "늦게" : "일찍";
    f.SJL_dir_verb = s.SJL_signed >= 0 ? "늦어져요" : "빨라져요";
    f.jetlag_city = JETLAG.find(([lim]) => s.SJL < lim)[1];
    f.chrono_word = s.MSFsc < parseTime(core.axes.clock.msfsc_center) ? "아침형(종달새)" : "저녁형(올빼미)";
    f.bed_w_str = fmtKo(answers.bed_w);
    f.wake_w_str = fmtKo(answers.wake_w);
    f.bed_f_str = fmtKo(answers.bed_f);
    f.wake_f_str = fmtKo(answers.wake_f);
    f.weekend_wake_target = fmtKo(answers.wake_w + 60);
    f.light_time = fmtKo(answers.wake_w + 30);
    f.caffeine_cutoff = fmtKo(answers.bed_w - 360);
    f.last_meal_cutoff = fmtKo(answers.bed_w - 180);
    f.phone_down = fmtKo(answers.bed_w - 60);
  }

  // 카페인
  if (typeof answers.f_caffeine === "number" && answers.f_caffeine >= 0 && typeof answers.bed_w === "number") {
    f.caffeine_gap = round1(caffeineGapHours(answers.bed_w, answers.f_caffeine));
    f.caffeine_late = f.caffeine_gap < 6;
  }

  // 움직임 원재료
  const opt = (id) => qmap[id]?.options?.find((o) => o.value === answers[id]);
  if (opt("c9") && opt("c10")) {
    f.exMin = Math.round(opt("c9").num * opt("c10").num);
    if (f.c9_idx === 0 || f.c10_idx === 0) f.exMin = 0;
  }

  // 축 점수
  const axes = {};
  const border = {};
  const letters = {};
  const [bLo, bHi] = core.border;
  const scoreOf = (id) => {
    const q = qmap[id];
    const v = answers[id];
    if (v === undefined) return null;
    if (q.type === "time") {
      const c = parseTime(q.scoring.center);
      return clamp(50 + ((c - v) / 60) * q.scoring.per_hour);
    }
    return opt(id)?.score ?? null;
  };

  // 시계: MSFsc 50% + 문항 50%
  {
    const ax = core.axes.clock;
    const q = mean(ax.items.map(scoreOf));
    const bio = f.MSFsc !== undefined
      ? clamp(50 + ((parseTime(ax.msfsc_center) - f.MSFsc) / 60) * ax.msfsc_per_hour)
      : null;
    axes.clock = q === null ? null : bio === null ? q : ax.bio_weight * bio + (1 - ax.bio_weight) * q;
  }
  // 리듬: SJL 50% + 문항 50%, 교대근무는 W로 판정
  {
    const ax = core.axes.rhythm;
    const q = mean(ax.items.map(scoreOf));
    const bio = f.SJL !== undefined ? sjlBioScore(f.SJL, ax.sjl_cut_hours) : null;
    let s = q === null ? null : bio === null ? q : ax.bio_weight * bio + (1 - ax.bio_weight) * q;
    if (s !== null && f.shift) s = Math.min(s, ax.shift_cap);
    axes.rhythm = s;
  }
  // 움직임: 주간 운동 시간 + 앉아 있는 시간·근력 보정
  {
    const ax = core.axes.move;
    if (f.exMin !== undefined && opt("c11") && opt("c12")) {
      const t = ax.target_minutes;
      const e = f.exMin >= t ? 55 + Math.min(45, (f.exMin - t) / 4) : (f.exMin / t) * 50;
      axes.move = clamp(e + opt("c11").adj + opt("c12").adj);
    } else axes.move = null;
  }
  // 연료: 문항 평균
  axes.fuel = mean(core.axes.fuel.items.map(scoreOf));

  for (const k of Object.keys(axes)) {
    if (axes[k] === null) continue;
    axes[k] = Math.round(axes[k]);
    const L = core.axes[k].letters;
    letters[k] = axes[k] >= 50 ? L[0] : L[1];
    border[k] = axes[k] >= bLo && axes[k] <= bHi;
    f["axis_" + k] = axes[k];
    f["letter_" + k] = letters[k];
  }

  const order = ["clock", "rhythm", "move", "fuel"];
  const code = order.every((k) => letters[k]) ? order.map((k) => letters[k]).join("") : null;
  f.code = code;

  // 회복 게이지
  let recovery = mean(core.recovery.items.map(scoreOf));
  if (recovery !== null) {
    if (f.SD_avg !== undefined && f.SD_avg < core.recovery.short_sleep_hours) recovery -= core.recovery.short_sleep_penalty;
    recovery = Math.round(clamp(recovery));
    f.recovery = recovery;
  }

  return { facts: f, axes, letters, border, code, recovery };
}

/* ---------- 인사이트 ---------- */

export function matchInsights(facts, data, { preview = false } = {}) {
  return data.insights.insights
    .filter((r) => (preview ? r.preview : !r.preview_only))
    .filter((r) => evalCond(r.condition, facts))
    .map((r) => {
      const boost = (r.boosts || []).reduce((s, b) => s + (evalCond(b.condition, facts) ? b.add : 0), 0);
      return {
        id: r.id, title: r.title, text: fill(r.template, facts),
        grade: r.evidence_grade, source: r.source, plan: r.plan ?? null,
        praise: !!r.praise, surprise: r.surprise_score + boost
      };
    })
    .sort((a, b) => b.surprise - a.surprise);
}

/** Bio 직후 보여줄 맛보기 인사이트 1개 */
export function previewInsight(answers, data, now = new Date()) {
  const { facts } = analyze(answers, data, now);
  return matchInsights(facts, data, { preview: true })[0] ?? null;
}

/* ---------- 추천 / 플랜 ---------- */

export function resolveRec(id, facts, data) {
  const item = data.recs.items[id];
  if (!item) return null;
  const v = (item.variants || []).find((x) => evalCond(x.condition, facts)) || {};
  return {
    id, category: item.category, group: item.group,
    title: fill(v.title ?? item.title, facts),
    action: fill(v.action ?? item.action, facts),
    grade: item.evidence_grade, source: item.source
  };
}

export function safetyFlags(facts, data) {
  return data.safety.rules
    .filter((r) => evalCond(r.condition, facts))
    .map((r) => ({ id: r.id, title: r.title, message: r.message, contacts: r.contacts || [], hide: r.hide || [] }));
}

export function pickRules(list, facts, n, hidden = []) {
  return list
    .filter((r) => !hidden.includes(r.category) && evalCond(r.condition, facts))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, n)
    .map((r) => ({ id: r.id, text: fill(r.text, facts), plan: r.plan ?? null }));
}

export function buildPlan(facts, code, insights, improvements, hidden, data) {
  const t = data.types.types[code];
  const coreId = facts.shift ? "shift_anchor" : t.lever;
  const core = resolveRec(coreId, facts, data);
  const usedGroups = new Set([core.group]);
  const used = new Set([coreId]);
  const supports = [];
  const candidates = [
    ...insights.filter((i) => !i.praise).map((i) => i.plan),
    ...improvements.map((i) => i.plan),
    ...data.recs.fallback_supports
  ].filter(Boolean);
  for (const id of candidates) {
    if (supports.length >= 2) break;
    if (used.has(id)) continue;
    const r = resolveRec(id, facts, data);
    if (!r || hidden.includes(r.category) || usedGroups.has(r.group)) continue;
    if (!evalCond(data.recs.items[id].condition, facts)) continue; // 해당하는 사람에게만
    // 교대근무자에게는 기상 시각 고정·아침 햇빛을 권하지 않는다
    if (facts.shift && (r.group === "wake" || r.group === "light")) continue;
    supports.push(r); used.add(id); usedGroups.add(r.group);
  }
  let food = null;
  if (!hidden.includes("food")) {
    // 보조 행동과 겹치지 않는 첫 번째 항목
    const pick = (list) => list.find((x) => !used.has(x.id) && evalCond(x.condition, facts))?.id;
    food = {
      add: resolveRec(pick(data.recs.food_pair.add), facts, data),
      reduce: resolveRec(pick(data.recs.food_pair.reduce), facts, data)
    };
  }
  return { core, supports, food };
}

export function supplements(facts, hidden, data) {
  const cfg = data.recs.supplements;
  if (hidden.includes("supplements")) return { status: "hidden" };
  if (facts.isTeen || evalCond(data.safety.supplement_gate, facts)) {
    return { status: "gated", message: cfg.gate_message };
  }
  if (facts.a_f_meds === undefined) return { status: "need_deep" };
  const items = cfg.items.filter((s) => evalCond(s.condition, facts)).slice(0, cfg.max)
    .map((s) => ({ id: s.id, name: s.name, text: s.text, grade: s.evidence_grade, source: s.source }));
  const notes = cfg.notes.filter((n) => evalCond(n.condition, facts)).map((n) => ({ id: n.id, text: n.text }));
  return { status: "ok", items, notes, dose_note: cfg.dose_note };
}

/* ---------- 꼬리 질문 ---------- */

/** 다음에 물을 꼬리 질문. 없으면 null. 최대 max_total개, final 문항은 항상 마지막. */
export function nextFollowup(answers, data, now = new Date()) {
  const fu = data.followups;
  const { facts } = analyze(answers, data, now);
  const finals = fu.questions.filter((q) => q.final);
  const askedNonFinal = fu.questions.filter((q) => !q.final && q.id in answers).length;
  const budget = fu.max_total - finals.length;
  if (askedNonFinal < budget) {
    for (const q of fu.questions) {
      if (q.final || q.id in answers) continue;
      if (evalCond(q.trigger, facts)) return q;
    }
  }
  return finals.find((q) => !(q.id in answers)) ?? null;
}

/* ---------- 결과 모델 ---------- */

export function buildResult(answers, data, now = new Date()) {
  const a = analyze(answers, data, now);
  const f = a.facts;
  if (!a.code) throw new Error("핵심 문항이 모두 채워지지 않았어요");
  const type = data.types.types[a.code];
  const safety = safetyFlags(f, data);
  const hidden = [...new Set(safety.flatMap((s) => s.hide))];
  const insights = matchInsights(f, data);
  const top = insights.filter((i) => !i.praise).slice(0, 2);
  const praise = insights.filter((i) => i.praise);
  const strengths = [
    ...praise.map((p) => ({ id: p.id, text: p.text })),
    ...pickRules(data.summary.strengths, f, 3)
  ].slice(0, 3);
  // 칭찬은 최소 2개 (마지막 보편 문구까지 포함)
  if (strengths.length < 2) {
    const all = pickRules(data.summary.strengths, f, 99);
    for (const s of all) if (strengths.length < 2 && !strengths.some((x) => x.id === s.id)) strengths.push(s);
  }
  const improvements = pickRules(data.summary.improvements, f, 3, hidden);
  const patterns = data.summary.patterns.filter((p) => evalCond(p.condition, f)).slice(0, 4).map((p) => fill(p.template, f));
  const plan = buildPlan(f, a.code, insights, improvements, hidden, data);
  const supp = supplements(f, hidden, data);
  const sections = ["type", "top", "pattern", "strengths", "improvements"];
  if (safety.length) sections.push("safety"); // 상담 권유가 플랜보다 먼저
  sections.push("plan");
  if (f.deep) sections.push("supplements"); else sections.push("deep");
  sections.push("share", "retest", "feedback");
  return {
    version: data.core.version,
    code: a.code, axes: a.axes, letters: a.letters, border: a.border, recovery: a.recovery,
    type, mate: { code: type.mate, reason: type.mate_reason, nickname: data.types.types[type.mate].nickname },
    shift: !!f.shift, shiftNote: f.shift ? data.types.shift_note : null,
    insights, top, strengths, improvements, patterns, safety, hidden, plan, supplements: supp,
    deep: !!f.deep, facts: f, sections,
    metrics: { SJL: f.SJL, exMin: f.exMin, SD_avg: f.SD_avg, recovery: a.recovery }
  };
}

/* ---------- 재검사 비교 ---------- */

const METRICS = [
  { key: "SJL", label: "사회적 시차", unit: "시간", better: "down", scale: 2 },
  { key: "exMin", label: "주간 운동 시간", unit: "분", better: "up", scale: 150 },
  { key: "recovery", label: "회복 게이지", unit: "점", better: "up", scale: 50 },
  { key: "SD_avg", label: "주 평균 수면", unit: "시간", better: "toward", target: 7.5, scale: 1.5 }
];

/** prev/cur: { code, axes, metrics, version, date, season } */
export function compareResults(prev, cur) {
  if (!prev || prev.version !== cur.version) return null;
  let best = null;
  for (const m of METRICS) {
    const a = prev.metrics?.[m.key], b = cur.metrics?.[m.key];
    if (typeof a !== "number" || typeof b !== "number") continue;
    let gain;
    if (m.better === "down") gain = a - b;
    else if (m.better === "up") gain = b - a;
    else gain = Math.abs(a - m.target) - Math.abs(b - m.target);
    const g = gain / m.scale;
    if (g > 0.1 && (!best || g > best.g)) best = { g, key: m.key, label: m.label, unit: m.unit, from: a, to: b };
  }
  const axes = Object.fromEntries(Object.keys(cur.axes).map((k) => [k, { from: prev.axes[k], to: cur.axes[k] }]));
  return {
    highlight: best ? { key: best.key, label: best.label, unit: best.unit, from: best.from, to: best.to } : null,
    codeChanged: prev.code !== cur.code, fromCode: prev.code, toCode: cur.code,
    axes, seasonChanged: prev.season && cur.season && prev.season !== cur.season,
    fromSeason: prev.season, toSeason: cur.season
  };
}

export function checkinRate(checkins = [], days) {
  const total = checkins.reduce((s, c) => s + (c.count || 0), 0);
  const possible = Math.max(7, Math.round(days));
  return Math.min(1, total / possible);
}

/* ---------- 친구 비교 링크 ---------- */

export function encodeVs(result) {
  const { clock, rhythm, move, fuel } = result.axes;
  const sjl = typeof result.metrics.SJL === "number" ? result.metrics.SJL : 0;
  return `${result.code}.${clock}.${rhythm}.${move}.${fuel}.${sjl}`;
}

export function parseVs(s) {
  const m = /^([LO][SW][MC][BG])\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,2}(?:\.\d)?)$/.exec(String(s || ""));
  if (!m) return null;
  const n = m.slice(2, 6).map(Number);
  if (n.some((x) => x > 100)) return null;
  return { code: m[1], axes: { clock: n[0], rhythm: n[1], move: n[2], fuel: n[3] }, SJL: Number(m[6]) };
}
