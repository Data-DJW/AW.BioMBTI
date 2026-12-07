// HBTI 계산·규칙 엔진 — 순수 함수만 둔다 (DOM, 네트워크, 저장소 접근 없음).
// data = { bio, core, types, habits, safety } (public/data/hbti/*.json)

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
    case "includes": { const v = val(a[0], f); return Array.isArray(v) && v.includes(a[1]); }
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
  return [...data.bio.questions, ...data.core.questions];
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

/** 숨겨진 기본 정보 꼬리 문항의 답을 지운다 (예: 직업을 바꾸면 교대근무 답 삭제) */
export function pruneAnswers(answers, data) {
  const out = { ...answers };
  for (const q of data.bio.questions) {
    if (q.show_if && !evalCond(q.show_if, out)) delete out[q.id];
  }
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

/** 평균 잠 시간 점수 (10대는 권장 수면이 1시간 더 길다) */
function sleepDurScore(sdAvg, teen) {
  const d = teen ? sdAvg - 1 : sdAvg;
  return d < 5 ? 10 : d < 6 ? 35 : d < 6.5 ? 60 : d < 7 ? 80 : d <= 9 ? 100 : d <= 10 ? 75 : 50;
}

export function seasonOf(now) {
  const m = now.getMonth() + 1;
  if (m >= 3 && m <= 5) return "spring";
  if (m >= 6 && m <= 8) return "summer";
  if (m >= 9 && m <= 11) return "autumn";
  return "winter";
}

/** 네 글자 순서: 시간 · 활동 · 식습관 · 마음 */
export const AXES = ["time", "move", "fuel", "mind"];

/** 바이오해킹 관심 컨디션 */
export const CONCERNS = ["fatigue", "brainfog", "focus", "metabolism", "stress"];

/**
 * 답변 → facts, 네 영역 점수(0~100), 글자, 건강 습관 점수(100점 만점).
 * 답이 덜 채워져 있어도 계산 가능한 것만 계산한다 (챕터 사이 글자 공개용).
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
    if (q.type === "multi" && Array.isArray(v)) {
      const sel = q.options.filter((o) => v.includes(o.value));
      f[id + "_label"] = sel.map((o) => o.label).join(", ");
      f[id + "_count"] = sel.filter((o) => !o.exclusive).length;
    } else if (q.options) {
      const i = q.options.findIndex((o) => o.value === v);
      if (i >= 0) {
        f[id + "_idx"] = i;
        f[id + "_label"] = q.options[i].label;
        f[id + "_say"] = q.options[i].say ?? q.options[i].label;
      }
    } else if (q.type === "time" && typeof v === "number") {
      f[id + "_str"] = fmtKo(v);
      f[id + "_label"] = fmtKo(v);
    }
  }

  // 기본 정보
  f.female = answers.sex === "f";
  f.isTeen = answers.age === "10";
  f.pregnant = answers.pregnant === "pregnant" || answers.pregnant === "nursing";
  f.shift = answers.job_sub === "shift";
  f.season = seasonOf(now);
  f.concerns = Array.isArray(answers.concern) ? answers.concern.filter((x) => CONCERNS.includes(x)) : [];

  const times = ["bed_w", "wake_w", "bed_f", "wake_f"];
  if (times.every((k) => typeof answers[k] === "number")) {
    const s = sleepMetrics(answers);
    Object.assign(f, {
      SD_w: round1(s.SD_w), SD_f: round1(s.SD_f), SD_avg: round1(s.SD_avg),
      SJL: round1(s.SJL), SJL_signed: round1(s.SJL_signed),
      MSW: s.MSW, MSF: s.MSF, MSFsc: s.MSFsc
    });
    // 나이별 권장 수면: 10대 8~10시간, 성인 7~9시간 (미국수면의학회)
    const need = f.isTeen ? 8 : 7;
    f.short_sleep = f.SD_avg < need - 0.5;
    f.short_sleep_soft = f.SD_avg < need;
    f.jetlag_city = JETLAG.find(([lim]) => s.SJL < lim)[1];
    f.cs_sleep_dur = sleepDurScore(f.SD_avg, f.isTeen);
    f.bed_w_str = fmtKo(answers.bed_w);
    f.wake_w_str = fmtKo(answers.wake_w);
    f.weekend_wake_target = fmtKo(answers.wake_w + 60);
    f.light_time = fmtKo(answers.wake_w + 30);
    f.caffeine_cutoff = fmtKo(answers.bed_w - 360);
    f.last_meal_cutoff = fmtKo(answers.bed_w - 180);
    f.phone_down = fmtKo(answers.bed_w - 60);
    f.bed_target = fmtKo(answers.bed_w - 30);
    f.bed_target_minus = fmtKo(answers.bed_w - 60);
  }

  // 주간 운동 시간(분)
  const opt = (id) => qmap[id]?.options?.find((o) => o.value === answers[id]);
  if (opt("c9") && opt("c10")) {
    f.exMin = Math.round(opt("c9").num * opt("c10").num);
    if (f.c9_idx === 0 || f.c10_idx === 0) f.exMin = 0;
  }

  const scoreOf = (id) => (answers[id] === undefined ? null : opt(id)?.score ?? null);
  const axes = {};
  // 시간(규칙): 몸 기록(평일·주말 시차, 잠 시간) 50% + 문항 50%, 교대근무는 상한
  {
    const ax = core.axes.time;
    const q = mean(ax.items.map(scoreOf));
    const bio = mean([f.SJL !== undefined ? sjlBioScore(f.SJL, ax.sjl_cut_hours) : null, f.cs_sleep_dur ?? null]);
    let s = q === null ? null : bio === null ? q : ax.bio_weight * bio + (1 - ax.bio_weight) * q;
    if (s !== null && f.shift) s = Math.min(s, ax.shift_cap);
    axes.time = s;
  }
  // 활동: 주간 운동 시간 + 걷기, 앉아 있는 시간·근력 보정
  {
    const ax = core.axes.move;
    if (f.exMin !== undefined && opt("c11") && opt("c12")) {
      const t = ax.target_minutes;
      const e = f.exMin >= t ? 60 + Math.min(40, (f.exMin - t) / 5) : (f.exMin / t) * 60;
      const w = scoreOf(ax.walk_item);
      const base = w === null ? e : ax.exercise_weight * e + ax.walk_weight * w;
      axes.move = clamp(base + opt("c11").adj + opt("c12").adj);
    } else axes.move = null;
  }
  // 식습관: 끼니·채소·단백질·물 − 술·담배
  {
    const ax = core.axes.fuel;
    const food = mean(ax.items.map(scoreOf));
    const penalty = ax.substance_items.reduce((t, id) => t + (100 - (scoreOf(id) ?? 100)) * ax.substance_penalty, 0);
    axes.fuel = food === null ? null : clamp(food - penalty);
  }
  // 마음: 버거움·기분·걱정·기댈 사람
  axes.mind = mean(core.axes.mind.items.map(scoreOf));

  const letters = {};
  const border = {};
  const [bLo, bHi] = core.border;
  for (const k of AXES) {
    if (axes[k] === null || axes[k] === undefined) { axes[k] = null; continue; }
    axes[k] = Math.round(axes[k]);
    const L = core.axes[k].letters;
    letters[k] = axes[k] >= 50 ? L[0] : L[1];
    border[k] = axes[k] >= bLo && axes[k] <= bHi;
    f["axis_" + k] = axes[k];
  }
  const code = AXES.every((k) => letters[k]) ? AXES.map((k) => letters[k]).join("") : null;
  f.code = code;

  // 건강 습관 점수: 네 영역을 25점 만점으로 더하고, 흡연·잦은 음주를 따로 뺀다
  const sc = core.score;
  const areas = {};
  for (const k of AXES) if (axes[k] !== null) areas[k] = Math.round((axes[k] * sc.area_max) / 100);
  const penalties = [];
  for (const p of sc.penalties) {
    const pts = p.points[answers[p.item]];
    if (pts) penalties.push({ item: p.item, label: p.label, points: pts, answer: f[p.item + "_label"] });
  }
  const score = code ? Math.max(0, AXES.reduce((t, k) => t + areas[k], 0) - penalties.reduce((t, p) => t + p.points, 0)) : null;
  f.score = score;

  return { facts: f, axes, letters, border, code, areas, penalties, score };
}

/** 점수 구간: { key: good|fair|care, label } */
export function scoreBand(score, data) {
  const b = data.core.score.bands.find(([min]) => score >= min);
  return { key: b[1], label: b[2] };
}

/** 글자별 비율: { time: { letter: "R", pct: 70, other: "I", otherPct: 30 }, ... } — 50점 이상이면 앞 글자 */
export function splits(axes, data) {
  const out = {};
  for (const k of AXES) {
    const v = axes?.[k];
    if (typeof v !== "number") continue;
    const [a, b] = data.core.axes[k].letters;
    out[k] = v >= 50 ? { letter: a, pct: v, other: b, otherPct: 100 - v } : { letter: b, pct: 100 - v, other: a, otherPct: v };
  }
  return out;
}

/** "R70 · S55 · B64 · C73" */
export function splitLine(axes, data) {
  const sp = splits(axes, data);
  return AXES.filter((k) => sp[k]).map((k) => `${sp[k].letter}${sp[k].pct}`).join(" · ");
}

/** 예전 글자(S/W·M/C·B/G·R/T)로 된 코드를 지금 글자로. 이미 지금 글자면 그대로 */
export function modernCode(code, data) {
  if (!code || data.types.types[code]) return code;
  const map = data.types.old_codes;
  const out = String(code).split("").map((c) => map[c] ?? c).join("");
  return data.types.types[out] ? out : null;
}

/* ---------- 안전 ---------- */

export function safetyFlags(facts, data) {
  return data.safety.rules
    .filter((r) => evalCond(r.condition, facts))
    .map((r) => ({ id: r.id, title: r.title, message: r.message, contacts: r.contacts || [], hide: r.hide || [] }));
}

/* ---------- 습관 ---------- */

export function resolveHabit(id, facts, data) {
  const item = data.habits.habits[id];
  if (!item) return null;
  const v = (item.variants || []).find((x) => evalCond(x.condition, facts)) || {};
  const tags = item.tags || [];
  return {
    id, area: item.area, group: item.group, tags,
    matched: tags.filter((t) => (facts.concerns || []).includes(t)),
    title: fill(v.title ?? item.title, facts),
    action: fill(v.action ?? item.action, facts),
    goal: v.goal ?? item.goal ?? "",
    cue: fill(v.cue ?? item.cue ?? "", facts),
    planB: fill(v.plan_b ?? item.plan_b ?? "", facts),
    grade: item.grade, source: item.source
  };
}

/** 이 사람의 플랜에 넣어도 되는 습관인지 (안전 안내로 숨긴 범주, 해당 조건, 교대근무 예외) */
export function habitAllowed(id, facts, hidden, data) {
  const item = data.habits.habits[id];
  if (!item) return false;
  if (item.intense && hidden.includes("intense")) return false;
  if (item.diet && hidden.includes("diet")) return false;
  if (item.weight && hidden.includes("weight")) return false;
  if (!evalCond(item.condition, facts)) return false;
  if (facts.shift && id !== "shift_anchor" && (item.group === "wake" || item.group === "light")) return false;
  return true;
}

/** 자정을 넘나드는 두 시각의 차이(분, -720~720): a − b */
function signedDiff(a, b) {
  let d = norm(a - b);
  if (d > DAY / 2) d -= DAY;
  return d;
}

/** 선택지 하나의 '좋은 정도' (score → adj → num 순서) */
const optMetric = (o) => o.score ?? o.adj ?? o.num ?? 0;

/**
 * 습관을 3개월 동안 지켰을 때 바뀔 답. 지금보다 한 칸만 좋아진다고 본다(보수적으로).
 * lift 형식: [문항, "better"] · [문항, "min:값"] · [문항, 값] · ["sjl"] · ["bed_earlier"]
 */
export function liftAnswers(answers, habitId, data) {
  const qmap = questionMap(data);
  const out = { ...answers };
  for (const [k, how] of data.habits.habits[habitId]?.lift || []) {
    if (k === "sjl") {
      for (const [fk, wk] of [["bed_f", "bed_w"], ["wake_f", "wake_w"]]) {
        if (typeof out[fk] !== "number" || typeof out[wk] !== "number") continue;
        const d = signedDiff(out[fk], out[wk]);
        if (Math.abs(d) > 30) out[fk] = norm(out[wk] + Math.sign(d) * 30);
      }
      continue;
    }
    if (k === "bed_earlier") {
      for (const b of ["bed_w", "bed_f"]) if (typeof out[b] === "number") out[b] = norm(out[b] - 30);
      continue;
    }
    const q = qmap[k];
    if (!q?.options || out[k] === undefined) continue;
    const cur = q.options.find((o) => o.value === out[k]);
    if (!cur) continue;
    if (how === "better") {
      const up = q.options.filter((o) => optMetric(o) > optMetric(cur)).sort((a, b) => optMetric(a) - optMetric(b))[0];
      if (up) out[k] = up.value;
    } else if (String(how).startsWith("min:")) {
      const want = q.options.find((o) => o.value === how.slice(4));
      if (want && optMetric(cur) < optMetric(want)) out[k] = want.value;
    } else if (q.options.some((o) => o.value === how)) {
      out[k] = how;
    }
  }
  return out;
}

const GRADE_TIE = { A: 0.03, B: 0.02, C: 0.01 };

/**
 * 3개월 플랜: 한 달에 습관 하나씩. 습관마다 '지키면 오를 점수'를 실제로 다시 계산해서
 * 가장 많이 오르는 것부터 고른다(앞 달 습관을 지킨다고 보고 누적). 고른 컨디션(피로·집중력 등)에
 * 맞는 습관은 순위를 조금 올린다. 매일 흡연은 무조건 첫 달.
 */
export function buildPlan(answers, data, hidden = [], now = new Date()) {
  const base = analyze(answers, data, now);
  const f = base.facts;
  const cfg = data.habits.plan;
  const ids = Object.keys(data.habits.habits).filter((id) => habitAllowed(id, f, hidden, data));
  const usedGroups = new Set();
  const perArea = {};
  const months = [];
  let cur = answers;
  let curScore = base.score;
  const canUse = (id) => {
    const it = data.habits.habits[id];
    return !usedGroups.has(it.group) && (perArea[it.area] || 0) < cfg.max_per_area;
  };
  const take = (id, nextAnswers, nextScore) => {
    const it = data.habits.habits[id];
    months.push({ month: months.length + 1, ...resolveHabit(id, f, data), gain: nextScore - curScore, before: curScore, after: nextScore });
    usedGroups.add(it.group);
    perArea[it.area] = (perArea[it.area] || 0) + 1;
    cur = nextAnswers; curScore = nextScore;
  };
  const critical = ids.find((id) => data.habits.habits[id].critical_if && evalCond(data.habits.habits[id].critical_if, f));
  if (critical) {
    const next = liftAnswers(cur, critical, data);
    take(critical, next, analyze(next, data, now).score);
  }
  while (months.length < cfg.months) {
    let best = null;
    for (const id of ids) {
      if (!canUse(id)) continue;
      const next = liftAnswers(cur, id, data);
      const s = analyze(next, data, now).score;
      const gain = s - curScore;
      if (gain <= 0) continue;
      const it = data.habits.habits[id];
      const bonus = it.tags.some((t) => f.concerns.includes(t)) ? cfg.concern_bonus : 0;
      const rank = gain + bonus + (GRADE_TIE[it.grade] || 0);
      if (!best || rank > best.rank) best = { id, next, s, rank };
    }
    if (!best) break;
    take(best.id, best.next, best.s);
  }
  // 더 올릴 게 거의 없으면 '지키는 습관'으로 채운다 (점수는 그대로)
  const maintain = months.length < cfg.months;
  if (maintain) {
    const hit = (id) => Number(data.habits.habits[id].tags.some((t) => f.concerns.includes(t)));
    const first = cfg.maintain.filter((id) => ids.includes(id)).sort((a, b) => hit(b) - hit(a));
    const pool = [...first, ...ids.filter((id) => !first.includes(id))];
    for (const id of pool) {
      if (months.length >= cfg.months) break;
      if (!canUse(id)) continue;
      take(id, cur, curScore);
    }
  }
  return { now: base.score, target: curScore, gain: curScore - base.score, months, maintain };
}

/* ---------- 결과 모델 ---------- */

export function buildResult(answers, data, now = new Date()) {
  const a = analyze(answers, data, now);
  const f = a.facts;
  if (!a.code) throw new Error("핵심 문항이 모두 채워지지 않았어요");
  const type = data.types.types[a.code];
  const safety = safetyFlags(f, data);
  const hidden = [...new Set(safety.flatMap((s) => s.hide))];
  const plan = buildPlan(answers, data, hidden, now);
  return {
    version: data.core.version,
    code: a.code, axes: a.axes, letters: a.letters, border: a.border,
    areas: a.areas, penalties: a.penalties, score: a.score, band: scoreBand(a.score, data),
    type, shift: !!f.shift, shiftNote: f.shift ? data.types.shift_note : null,
    safety, hidden, plan, concerns: f.concerns, facts: f,
    metrics: { SJL: f.SJL, SD_avg: f.SD_avg, exMin: f.exMin }
  };
}

/* ---------- 재검사 비교 ---------- */

/**
 * prev/cur: { version, code, axes, areas, score, target } (기록에 남긴 요약)
 * 습관이 그대로여도 답이 조금씩 흔들리니, noise보다 크게 바뀌었을 때만 '올랐어요'라고 말한다.
 */
export function compareResults(prev, cur, data) {
  if (!prev || prev.version !== cur.version || typeof prev.score !== "number") return null;
  const noise = data.core.score.noise;
  const delta = cur.score - prev.score;
  const trend = delta > noise ? "up" : delta < -noise ? "down" : "same";
  const areas = Object.fromEntries(AXES.map((k) => [k, { from: prev.areas?.[k], to: cur.areas?.[k] }]));
  return {
    score: { from: prev.score, to: cur.score, delta }, trend, noise,
    targetHit: typeof prev.target === "number" ? cur.score >= prev.target : null, target: prev.target ?? null,
    codeChanged: prev.code !== cur.code, fromCode: prev.code, toCode: cur.code, areas
  };
}

/* ---------- 12주 체크 ---------- */

/** 시작일부터 몇 주째인지 (1주차부터) */
export function weekOf(startIso, now = new Date()) {
  return Math.floor((now.getTime() - new Date(startIso).getTime()) / (7 * 86400000)) + 1;
}

/** w주차에 하고 있는 습관 (한 달 = 4주, 앞 달 습관은 계속 이어 간다) */
export function activeHabits(plan, week) {
  const m = Math.min(plan.months.length, Math.ceil(Math.max(1, week) / 4));
  return plan.months.slice(0, m);
}

/**
 * 주간 체크 달성률 0~1. checks = { 1: { habitId: 2|1|0 }, 2: {...} } (2 다 했어요 · 1 반쯤 · 0 못 했어요)
 * upto 주차까지, 그 주에 하고 있던 습관만 센다.
 */
export function weeklyRate(plan, checks = {}, upto) {
  let got = 0, max = 0;
  for (let w = 1; w <= upto; w++) {
    for (const m of activeHabits(plan, w)) {
      max += 2;
      got += checks[w]?.[m.id] ?? 0;
    }
  }
  return max ? got / max : 0;
}
