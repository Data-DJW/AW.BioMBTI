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

/** 정밀 결과지 문항 (영역 id를 붙여서) */
export function detailQuestions(data) {
  if (!data._detail) {
    Object.defineProperty(data, "_detail", {
      value: data.modules.modules.flatMap((m) => m.questions.map((q) => ({ ...q, module: m.id, moduleTrigger: m.trigger ?? true, focus: !!m.focus }))),
      enumerable: false
    });
  }
  return data._detail;
}

export function allQuestions(data) {
  return [...data.bio.questions, ...data.core.questions, ...detailQuestions(data)];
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
    if (q.type === "multi" && Array.isArray(v)) {
      const sel = q.options.filter((o) => v.includes(o.value));
      f[id + "_label"] = sel.map((o) => o.label).join(", ");
      f[id + "_short"] = sel.map((o) => o.short ?? o.label).join("·");
      f[id + "_count"] = sel.filter((o) => !o.exclusive).length;
    } else if (q.options) {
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

  // 흡연은 기본 정보(smoke)에서 묻는다. 예전 답(d_smoke)과 조건식이 그대로 동작하도록 같은 이름으로도 둔다
  if (answers.smoke !== undefined && answers.d_smoke === undefined) {
    for (const k of ["", "_idx", "_label", "_say"]) if (f["smoke" + k] !== undefined) f["d_smoke" + k] = f["smoke" + k];
    f.a_d_smoke = answers.smoke;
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
  const dx = Array.isArray(answers.dx) ? answers.dx : [];
  for (const k of ["htn", "dm", "lipid", "heart", "liver", "other"]) f["dx_" + k] = dx.includes(k);
  f.has_dx = dx.some((k) => k !== "none");
  f.pregnant = answers.pregnant === "pregnant" || answers.pregnant === "nursing";
  f.caffeine_limit_text = f.pregnant ? "300mg(임신·수유 중 기준)" : f.isTeen ? "125mg쯤(10대, 몸무게 50kg 기준)" : "400mg";
  f.shift = answers.job_sub === "shift" || answers.c8 === "shift";
  f.indoor = ["student", "freelance", "none"].includes(answers.job) || answers.job_sub === "office";
  f.winter = isWinter(now);
  f.season = seasonOf(now);
  f.deep = Object.keys(answers).some(isDetailKey);

  const times = ["bed_w", "wake_w", "bed_f", "wake_f"];
  if (times.every((k) => typeof answers[k] === "number")) {
    const s = sleepMetrics(answers);
    Object.assign(f, {
      SD_w: round1(s.SD_w), SD_f: round1(s.SD_f), SD_avg: round1(s.SD_avg),
      SJL: round1(s.SJL), SJL_signed: round1(s.SJL_signed),
      MSW: s.MSW, MSF: s.MSF, MSFsc: s.MSFsc,
      MSW_str: fmtKo(s.MSW), MSF_str: fmtKo(s.MSF), MSFsc_str: fmtKo(s.MSFsc)
    });
    // 나이별 권장 수면: 10대 8~10시간, 성인 7~9시간 (미국수면의학회)
    const need = f.isTeen ? [8, 10] : [7, 9];
    f.sleep_need_text = f.isTeen ? "10대는 8~10시간 자는 게 좋아요." : "성인은 7시간 이상 자는 게 좋아요.";
    f.short_sleep = f.SD_avg < need[0] - 0.5;
    f.sleep_ok = f.SD_avg >= need[0] && f.SD_avg <= need[1];
    f.SJL_dir_word = s.SJL_signed >= 0 ? "늦게" : "일찍";
    f.SJL_dir_verb = s.SJL_signed >= 0 ? "늦어져요" : "빨라져요";
    f.jetlag_city = JETLAG.find(([lim]) => s.SJL < lim)[1];
    f.chrono_word = s.MSFsc < parseTime(core.chrono.msfsc_center) ? "아침형(종달새)" : "저녁형(올빼미)";
    f.bed_w_str = fmtKo(answers.bed_w);
    f.wake_w_str = fmtKo(answers.wake_w);
    f.bed_f_str = fmtKo(answers.bed_f);
    f.wake_f_str = fmtKo(answers.wake_f);
    f.weekend_wake_target = fmtKo(answers.wake_w + 60);
    f.light_time = fmtKo(answers.wake_w + 30);
    f.caffeine_cutoff = fmtKo(answers.bed_w - 360);
    f.last_meal_cutoff = fmtKo(answers.bed_w - 180);
    f.phone_down = fmtKo(answers.bed_w - 60);
    // 타임라인용 분 단위 시각
    Object.assign(f, {
      t_wake: answers.wake_w, t_bed: answers.bed_w, t_light: norm(answers.wake_w + 30),
      t_breakfast: norm(answers.wake_w + 60), t_weekend_wake: norm(answers.wake_w + 60),
      t_caffeine_cutoff: norm(answers.bed_w - 360), t_last_meal: norm(answers.bed_w - 180),
      t_phone_down: norm(answers.bed_w - 60), t_work: Math.max(norm(answers.wake_w + 120), 9 * 60),
      t_noon: 12 * 60, t_lunch: 12 * 60 + 40, t_afternoon: 15 * 60, t_shutdown: 18 * 60, t_worry: 19 * 60
    });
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

  // 몸 상태: 체질량지수 범주(대한비만학회 2022), 허리둘레, 검진 수치
  if (f.bmi !== undefined) {
    f.bmi_cat = f.bmi < 18.5 ? "저체중" : f.bmi < 23 ? "정상" : f.bmi < 25 ? "비만 전단계" : f.bmi < 30 ? "비만" : "고도비만";
  }
  if (data.labs) Object.assign(f, labFacts(answers, f, data.labs));

  // 영역 점수에 쓰는 계산값 (0~100)
  Object.assign(f, componentScores(f));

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

  // 시간(규칙): 몸 기록(평일·주말 시차, 잠 시간) 50% + 문항 50%, 교대근무는 W 쪽으로
  {
    const ax = core.axes.time;
    const q = mean(ax.items.map(scoreOf));
    const bio = mean([
      f.SJL !== undefined ? sjlBioScore(f.SJL, ax.sjl_cut_hours) : null,
      f.cs_sleep_dur ?? null
    ]);
    let s = q === null ? null : bio === null ? q : ax.bio_weight * bio + (1 - ax.bio_weight) * q;
    if (s !== null && f.shift) s = Math.min(s, ax.shift_cap);
    axes.time = s;
  }
  // 활동: 주간 운동 시간 + 앉아 있는 시간·근력 보정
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
  // 식습관: 끼니·채소·단백질·물 + 술·담배
  {
    const ax = core.axes.fuel;
    const food = mean(ax.items.map(scoreOf));
    const penalty = ax.substance_items.reduce((t, id) => t + (100 - (scoreOf(id) ?? 100)) * ax.substance_penalty, 0);
    axes.fuel = food === null ? null : clamp(food - penalty);
  }
  // 마음: 버거움·기분·걱정·기댈 사람
  axes.mind = mean(core.axes.mind.items.map(scoreOf));

  // 몸 시계 배지(글자에는 안 들어감): 쉬는 날 잠의 한가운데 50% + 문항 50%
  {
    const ch = core.chrono;
    const q = mean(ch.items.map(scoreOf));
    const bio = f.MSFsc !== undefined ? clamp(50 + ((parseTime(ch.msfsc_center) - f.MSFsc) / 60) * ch.msfsc_per_hour) : null;
    const c = q === null ? bio : bio === null ? q : ch.bio_weight * bio + (1 - ch.bio_weight) * q;
    if (c !== null) {
      f.chrono_score = Math.round(c);
      f.chrono = c >= 50 ? ch.letters[0] : ch.letters[1];
      f.chrono_label = c >= 50 ? ch.labels[0] : ch.labels[1];
    }
  }

  for (const k of Object.keys(axes)) {
    if (axes[k] === null) continue;
    axes[k] = Math.round(axes[k]);
    const L = core.axes[k].letters;
    letters[k] = axes[k] >= 50 ? L[0] : L[1];
    border[k] = axes[k] >= bLo && axes[k] <= bHi;
    f["axis_" + k] = axes[k];
    f["letter_" + k] = letters[k];
  }

  const code = AXES.every((k) => letters[k]) ? AXES.map((k) => letters[k]).join("") : null;
  f.code = code;
  // 유형 점수: 네 글자 점수의 평균. 앞 글자(S·M·B·R)에 가까울수록 높다
  const score = code ? Math.round(AXES.reduce((t, k) => t + axes[k], 0) / AXES.length) : null;
  f.type_score = score;

  // 회복 게이지
  let recovery = mean(core.recovery.items.map(scoreOf));
  if (recovery !== null) {
    if (f.SD_avg !== undefined && f.SD_avg < core.recovery.short_sleep_hours) recovery -= core.recovery.short_sleep_penalty;
    recovery = Math.round(clamp(recovery));
    f.recovery = recovery;
  }

  return { facts: f, axes, letters, border, code, score, recovery };
}

/** 글자별 비율: { time: { letter: "S", pct: 70, other: "W", otherPct: 30 }, ... } — 50점 이상이면 앞 글자 */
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

/** "S70 · C55 · B64 · R73" */
export function splitLine(axes, data) {
  const sp = splits(axes, data);
  return AXES.filter((k) => sp[k]).map((k) => `${sp[k].letter}${sp[k].pct}`).join(" · ");
}

/** 네 글자 순서: 시간 · 활동 · 식습관 · 마음 */
export const AXES = ["time", "move", "fuel", "mind"];

/** 핵심 질문으로 옮겨 온 문항(이름은 예전 그대로) */
export const CORE_MOVED = new Set(["f_alcohol", "d_water", "f_mood", "d_anxiety", "d_social", "d_walk"]);

/** 정밀 결과지 단계의 답변인지: 영역·관심사 문항(f_ d_ a_ h_ p_), 검진 수치(lab_), labs */
export function isDetailKey(k) {
  return (/^(f|d|a|h|p|n|lab)_/.test(k) && !CORE_MOVED.has(k)) || k === "labs";
}

/** 지금 조건에서 더는 묻지 않는 정밀 문항의 답을 지운다 (예: 관심사를 해제하면 그 챕터 답 삭제) */
export function pruneDetail(answers, data, now = new Date()) {
  let out = { ...answers };
  for (let i = 0; i < 5; i++) {
    const keep = new Set(detailQueue(out, data, now).map((q) => q.id));
    let changed = false;
    for (const k of Object.keys(out)) {
      if (!isDetailKey(k)) continue;
      const owner = k.startsWith("lab_") ? "labs" : k;
      if (!keep.has(owner)) { delete out[k]; changed = true; }
    }
    if (!changed) break;
  }
  return out;
}

/* ---------- 검진 수치 ---------- */

function band(bands, v) {
  return bands.find((b) => b.lt === undefined || v < b.lt);
}

/** 검진 수치 해석 + 대사증후군 기준 개수 + 허리둘레 */
export function labFacts(answers, f, labs) {
  const out = {};
  const sexKey = answers.sex === "f" ? "f" : "m";
  const num = (k) => (typeof answers[k] === "number" && answers[k] > 0 ? answers[k] : undefined);
  const waist = num("d_waist");
  if (waist !== undefined) {
    out.waist_cut = labs.mets.waist[sexKey];
    out.waist_over = waist >= out.waist_cut;
  }
  const dx = Array.isArray(answers.dx) ? answers.dx : [];
  const items = [];
  const sbp = num("lab_sbp"), dbp = num("lab_dbp");
  if (sbp !== undefined && dbp !== undefined) {
    const b = labs.bp.bands.find((x) => x.sbp_lt === undefined || (sbp < x.sbp_lt && dbp < x.dbp_lt));
    out.bp_status = b.status;
    items.push({ id: "bp", name: labs.bp.name, value: `${sbp}/${dbp}`, unit: "mmHg", status: b.status, label: b.label, text: b.text, source: labs.bp.source });
  }
  for (const it of labs.items) {
    const v = num(it.id);
    if (v === undefined) continue;
    const b = band(sexKey === "f" && it.bands_f ? it.bands_f : it.bands, v);
    items.push({ id: it.id, name: it.name, value: String(v), unit: it.unit, status: b.status, label: b.label, text: b.text, source: it.source });
  }
  // 진단 질환에 따라 해석을 보완
  const ldl = items.find((x) => x.id === "lab_ldl");
  if (ldl && labs.dx_notes) {
    const v = Number(ldl.value);
    if (dx.includes("heart") && v >= 70) Object.assign(ldl, { status: "see", label: "목표보다 높음", text: labs.dx_notes.heart });
    else if (dx.includes("dm") && v >= 100) Object.assign(ldl, { status: v >= 130 ? "see" : "watch", label: "목표보다 높음", text: labs.dx_notes.dm });
  }
  const bpItem = items.find((x) => x.id === "bp");
  if (bpItem && dx.includes("htn") && labs.dx_notes) {
    bpItem.text = `${bpItem.text} ${labs.dx_notes.htn}`;
    if (sbp < 130 && dbp < 80) Object.assign(bpItem, { status: "ok", label: "치료 목표 범위" });
  }
  out.labs = items;
  out.labs_see = items.some((x) => x.status === "see");
  out.labs_old = items.length > 0 && answers.lab_when !== undefined && answers.lab_when !== "<1y";
  out.dx_lab_notes = labs.dx_notes ? dx.filter((k) => labs.dx_notes[k]).map((k) => labs.dx_notes[k]) : [];
  // 대사증후군 기준 (입력된 값만 센다, 치료 중이면 해당으로 본다)
  const m = labs.mets;
  const crit = [];
  if (waist !== undefined) crit.push(waist >= m.waist[sexKey]);
  if (num("lab_tg") !== undefined) crit.push(num("lab_tg") >= m.tg || dx.includes("lipid"));
  if (num("lab_hdl") !== undefined) crit.push(num("lab_hdl") < m.hdl[sexKey]);
  if (sbp !== undefined && dbp !== undefined) crit.push(sbp >= m.sbp || dbp >= m.dbp || dx.includes("htn"));
  if (num("lab_glucose") !== undefined) crit.push(num("lab_glucose") >= m.glucose || dx.includes("dm"));
  out.mets_known = crit.length;
  out.mets_count = crit.filter(Boolean).length;
  return out;
}

/* ---------- 영역 점수 ---------- */

/** 문항 하나로 표현하기 어려운 계산값을 0~100점으로 */
export function componentScores(f) {
  const c = {};
  const step = (v, table) => table.find(([lim]) => v < lim)[1];
  if (typeof f.SD_avg === "number") {
    const d = f.isTeen ? f.SD_avg - 1 : f.SD_avg; // 10대는 권장 수면이 1시간 더 길다
    c.cs_sleep_dur = d < 5 ? 10 : d < 6 ? 35 : d < 6.5 ? 60 : d < 7 ? 80 : d <= 9 ? 100 : d <= 10 ? 75 : 50;
    c.cs_sjl = step(f.SJL, [[0.5, 100], [1, 80], [2, 50], [3, 25], [Infinity, 10]]);
  }
  if (f.a_f_caffeine !== undefined) {
    c.cs_caffeine = f.a_f_caffeine < 0 || f.caffeine_gap === undefined ? 100
      : f.caffeine_gap >= 8 ? 100 : f.caffeine_gap >= 6 ? 85 : f.caffeine_gap >= 4 ? 45 : 20;
  }
  if (typeof f.exMin === "number") c.cs_ex = f.exMin >= 300 ? 100 : f.exMin >= 150 ? 85 : f.exMin >= 75 ? 55 : f.exMin > 0 ? 30 : 10;
  if (typeof f.c12_idx === "number") c.cs_strength = [20, 60, 100][f.c12_idx];
  if (typeof f.c11_idx === "number") c.cs_sit = [100, 90, 70, 40, 20][f.c11_idx];
  if (typeof f.bmi === "number") {
    const b = f.bmi;
    c.cs_bmi = b < 17 ? 30 : b < 18.5 ? 60 : b < 23 ? 100 : b < 25 ? 70 : b < 30 ? 40 : 20;
  }
  if (typeof f.waist_over === "boolean") {
    const w = f.a_d_waist, cut = f.waist_cut;
    c.cs_waist = w >= cut ? 30 : w >= cut - 5 ? 75 : 100;
  }
  if (Array.isArray(f.labs) && f.labs.length) {
    const s = { ok: 100, watch: 55, see: 15 };
    c.cs_labs = Math.round(f.labs.reduce((a, x) => a + s[x.status], 0) / f.labs.length);
  }
  return c;
}

export function statusOf(score, data) {
  const s = data.modules.status.find(([min]) => score >= min);
  return { key: s[1], label: s[2] };
}

/** 6개 영역 점수. 측정된 가중치가 절반이 안 되면 null. */
export function domainScores(facts, data) {
  const qmap = questionMap(data);
  const out = {};
  for (const m of data.modules.modules) {
    if (m.focus) continue;
    let total = 0, have = 0, sum = 0;
    for (const [src, w] of m.score) {
      total += w;
      const [kind, id] = src.split(":");
      let v;
      if (kind === "fact") v = facts[id];
      else {
        const q = qmap[id];
        const ans = facts["a_" + id];
        const sel = q?.type === "multi" && Array.isArray(ans) ? q.options.filter((x) => ans.includes(x.value)) : [];
        if (sel.length) {
          // 감점식(예: 침실의 빛·소음·온도)은 100에서 빼고, 그 밖엔 고른 선택지 점수의 평균
          v = q.multi_scoring === "penalty"
            ? Math.max(0, 100 - sel.reduce((t, x) => t + (x.penalty || 0), 0))
            : sel.reduce((t, x) => t + (x.score ?? 0), 0) / sel.length;
        } else {
          v = q?.options?.find((x) => x.value === ans)?.score;
        }
      }
      if (typeof v === "number") { have += w; sum += v * w; }
    }
    const score = have / total >= 0.5 ? Math.round(sum / have) : null;
    let status = score === null ? null : statusOf(score, data);
    if (status && m.status_labels) status = { ...status, label: m.status_labels[status.key] };
    out[m.id] = {
      id: m.id, name: m.name, score, status, coverage: Math.round((have / total) * 100),
      display: m.display || "score", inOverall: m.in_overall !== false
    };
  }
  return out;
}

export function overallScore(domains) {
  const v = Object.values(domains).filter((d) => d.inOverall).map((d) => d.score).filter((x) => x !== null);
  return v.length >= 3 ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

/* ---------- 인사이트 ---------- */

export function matchInsights(facts, data, { preview = false } = {}) {
  return data.insights.insights
    .filter((r) => (preview ? r.preview : !r.preview_only))
    .filter((r) => evalCond(r.condition, facts))
    .map((r) => {
      const boost = (r.boosts || []).reduce((s, b) => s + (evalCond(b.condition, facts) ? b.add : 0), 0);
      return {
        id: r.id, domain: r.domain, title: r.title, text: fill(r.template, facts),
        grade: r.evidence_grade, source: r.source, plan: r.plan ?? null,
        praise: !!r.praise, sensitive: !!r.sensitive, surprise: r.surprise_score + boost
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
    id, category: item.category, group: item.group, domain: item.domain,
    impact: item.impact ?? 1, effort: item.effort ?? 1, goal: v.goal ?? item.goal ?? "",
    timeline: item.timeline ? { ...item.timeline, ...(v.timeline_label ? { label: v.timeline_label } : {}) } : null,
    cue: fill(v.cue ?? item.cue ?? "", facts), planB: fill(v.plan_b ?? item.plan_b ?? "", facts),
    intense: !!item.intense,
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
    .map((r) => ({ id: r.id, domain: r.domain ?? null, text: fill(r.text, facts), plan: r.plan ?? null }));
}

/** 행동 하나를 플랜에 넣어도 되는지 (숨김 범주, 해당 조건, 교대근무 예외) */
function recAllowed(id, facts, hidden, data) {
  const item = data.recs.items[id];
  if (!item) return false;
  if (hidden.includes(item.category)) return false;
  if (item.intense && hidden.includes("intense")) return false;
  if (item.diet && hidden.includes("diet")) return false;
  if (item.weight && hidden.includes("weight")) return false;
  if (!evalCond(item.condition, facts)) return false;
  if (facts.shift && id !== "shift_anchor" && (item.group === "wake" || item.group === "light")) return false;
  return true;
}

const GRADE_W = { A: 3, B: 2, C: 1 };

/** 사용자가 고른 관심사 */
export function chosenInterests(facts) {
  const v = Array.isArray(facts.a_interests) ? facts.a_interests : [];
  return v.filter((x) => x !== "none");
}

function interestMatch(item, facts) {
  const mine = chosenInterests(facts);
  return !!item?.interest?.some((x) => mine.includes(x));
}

/**
 * 정밀 결과지용 우선순위: 효과 × 근거 × (영역 점수가 낮을수록 가중) ÷ 난이도.
 * 같은 group은 하나만 남긴다.
 */
export function priorityActions(facts, domains, insights, hidden, data) {
  const ids = new Set();
  for (const m of data.modules.modules) for (const a of m.actions) if (evalCond(a.condition, facts)) ids.add(a.id);
  for (const i of insights) if (!i.praise && i.plan) ids.add(i.plan);
  const scored = [];
  for (const id of ids) {
    if (!recAllowed(id, facts, hidden, data)) continue;
    const r = resolveRec(id, facts, data);
    const ds = domains[r.domain]?.score;
    const need = 1 + (100 - (ds ?? 60)) / 50;
    const reason = insights.find((i) => i.plan === id && !i.praise);
    let boost = (data.recs.items[id].boosts || []).reduce((t, b) => t + (evalCond(b.condition, facts) ? b.add : 0), 0);
    if (interestMatch(data.recs.items[id], facts)) boost += data.recs.mission.interest_boost || 0;
    const score = (r.impact * GRADE_W[r.grade] * need) / r.effort + (reason ? reason.surprise / 100 : 0) + boost;
    scored.push({ ...r, score: Math.round(score * 10) / 10 });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return scored.filter((r) => (seen.has(r.group) ? false : (seen.add(r.group), true)));
}

export function buildPlan(facts, code, insights, improvements, hidden, data, priorities = null, domains = null) {
  const t = data.types.types[code];
  let coreId = facts.shift ? "shift_anchor" : t.lever;
  if (!recAllowed(coreId, facts, hidden, data)) {
    const alt = [...(priorities || []).map((p) => p.id), ...insights.filter((i) => !i.praise).map((i) => i.plan), ...data.recs.fallback_supports]
      .filter(Boolean).find((id) => recAllowed(id, facts, hidden, data));
    coreId = alt || "walk_more";
  }
  // 매일 흡연·고위험 음주처럼 영향이 가장 큰 행동은 유형 레버보다 먼저 (레버는 2주차로)
  const critical = Object.entries(data.recs.items).find(([id, it]) => it.critical_if && evalCond(it.critical_if, facts) && recAllowed(id, facts, hidden, data))?.[0];
  let lever = null;
  if (critical && critical !== coreId) { lever = coreId; coreId = critical; }
  const core = resolveRec(coreId, facts, data);
  const groupsOf = (id) => [data.recs.items[id].group, ...(data.recs.items[id].also_groups || [])];
  const usedGroups = new Set(groupsOf(coreId));
  const used = new Set([coreId]);
  const supports = [];
  if (lever && recAllowed(lever, facts, hidden, data) && !groupsOf(lever).some((g) => usedGroups.has(g))) {
    supports.push(resolveRec(lever, facts, data)); used.add(lever); groupsOf(lever).forEach((g) => usedGroups.add(g));
  }
  const next = [];
  const candidates = [
    ...(priorities ? priorities.map((p) => p.id) : []),
    ...insights.filter((i) => !i.praise).map((i) => i.plan),
    ...improvements.map((i) => i.plan),
    ...data.recs.fallback_supports
  ].filter(Boolean);
  const cfg = data.recs.mission;
  const maxSupports = priorities ? cfg.max - 1 : 2;
  for (const id of candidates) {
    if (supports.length >= maxSupports) break;
    if (used.has(id) || !recAllowed(id, facts, hidden, data)) continue;
    const r = resolveRec(id, facts, data);
    if (groupsOf(id).some((g) => usedGroups.has(g))) continue;
    // 정밀 결과지: 3개는 꼭, 그 이상은 우선순위 점수가 충분할 때만
    const p = priorities?.find((x) => x.id === id);
    if (priorities && supports.length >= cfg.min - 1 && (!p || p.score < cfg.min_score)) { next.push(r); used.add(id); continue; }
    supports.push(r); used.add(id); groupsOf(id).forEach((g) => usedGroups.add(g));
  }
  // 관심사를 골랐다면 할 일 중 최소 하나는 관심사에서 (없으면 마지막 보조 할 일을 바꾼다)
  if (priorities && chosenInterests(facts).length && ![core, ...supports].some((r) => interestMatch(data.recs.items[r.id], facts))) {
    const out = supports.length >= maxSupports ? supports[supports.length - 1] : null;
    const freed = out ? groupsOf(out.id) : [];
    const pick = priorities.find((p) => !used.has(p.id) && interestMatch(data.recs.items[p.id], facts)
      && groupsOf(p.id).every((g) => !usedGroups.has(g) || freed.includes(g)));
    if (pick) {
      if (out) { supports.pop(); freed.forEach((g) => usedGroups.delete(g)); next.unshift(out); }
      supports.push(pick); used.add(pick.id); groupsOf(pick.id).forEach((g) => usedGroups.add(g));
    }
  }
  // 마음 점수가 많이 낮은데(45점 이하) 할 일에 마음 영역이 하나도 없으면, 마지막 보조 할 일 하나를 마음 할 일로 바꾼다.
  // (시뮬레이션: 마음이 약한 사람의 16%가 걷기·식사 할 일만 받았다. 45점 이하의 89%가 실제로 마음이 약한 사람)
  const mindLow = cfg.mind_floor ?? 45;
  if (priorities && domains?.mind?.score != null && domains.mind.score <= mindLow
      && ![core, ...supports].some((r) => r.domain === "mind")) {
    const keepInterest = (r) => chosenInterests(facts).length && interestMatch(data.recs.items[r.id], facts)
      && [core, ...supports].filter((x) => interestMatch(data.recs.items[x.id], facts)).length === 1;
    const idx = supports.length >= maxSupports ? [...supports.keys()].reverse().find((i) => supports[i].id !== lever && !keepInterest(supports[i])) : -1;
    const out = idx >= 0 ? supports[idx] : null;
    const freed = out ? groupsOf(out.id) : [];
    const pick = priorities.find((p) => p.domain === "mind" && !used.has(p.id) && groupsOf(p.id).every((g) => !usedGroups.has(g) || freed.includes(g)));
    if (pick && (out || supports.length < maxSupports)) {
      if (out) { supports.splice(idx, 1); freed.forEach((g) => usedGroups.delete(g)); next.unshift(out); }
      supports.push(pick); used.add(pick.id); groupsOf(pick.id).forEach((g) => usedGroups.add(g));
    }
  }
  if (priorities) {
    for (const p of priorities) {
      if (next.length >= 3) break;
      if (!used.has(p.id) && !groupsOf(p.id).some((g) => usedGroups.has(g))) { next.push(p); used.add(p.id); groupsOf(p.id).forEach((g) => usedGroups.add(g)); }
    }
  }
  let food = null;
  if (!hidden.includes("food")) {
    // 할 일과 겹치지 않는 첫 번째 항목
    const pick = (list) => list.find((x) => !used.has(x.id) && evalCond(x.condition, facts))?.id;
    food = {
      add: resolveRec(pick(data.recs.food_pair.add), facts, data),
      reduce: resolveRec(pick(data.recs.food_pair.reduce), facts, data)
    };
  }
  return { core, supports, next: next.slice(0, 3), food };
}

/** 30일 할 일: 핵심 행동 + 보조 행동. 각 할 일에 '왜 나에게'를 붙인다. */
export function buildMissions(plan, insights, improvements, domains, data, facts = {}) {
  const list = [plan.core, ...plan.supports];
  const chosenInterestsList = chosenInterests(facts);
  const groupsOf = (id) => (data?.recs.items[id] ? [data.recs.items[id].group, ...(data.recs.items[id].also_groups || [])] : []);
  return list.map((r, i) => {
    const mine = groupsOf(r.id);
    // 같은 행동을 가리키는 인사이트, 없으면 같은 성격(group)의 인사이트
    const ins = insights.find((x) => x.plan === r.id && !x.praise)
      || insights.find((x) => x.plan && !x.praise && groupsOf(x.plan).some((g) => mine.includes(g)));
    const imp = improvements.find((x) => x.plan === r.id);
    const dom = domains[r.domain];
    let why = ins?.text || imp?.text || "";
    if (!why && dom?.score != null) why = `${dom.name} 점수가 ${dom.score}점이에요. 여기서 가장 쉽게 올릴 수 있는 행동이에요.`;
    if (!why && i === 0) why = "내 유형에서 가장 먼저 바꾸면 좋은 습관이에요.";
    // 한 번에 다 하지 않도록 1주차엔 핵심 하나, 이후 한 주에 하나씩 연다
    const startDay = [1, 8, 15, 22, 22][i] ?? 22;
    const interest = (data?.recs.items[r.id]?.interest || []).filter((x) => chosenInterestsList.includes(x));
    return { ...r, why, main: i === 0, startDay, startWeek: Math.ceil(startDay / 7), interest };
  });
}

/** 하루 타임라인: 기상부터 취침까지, 할 일·음식 행동을 시각 순서로 */
export function buildTimeline(facts, recs) {
  if (typeof facts.t_wake !== "number") return [];
  const items = [{ t: facts.t_wake, label: "일어나기", kind: "anchor" }];
  const seen = new Set();
  for (const r of recs) {
    if (!r?.timeline) continue;
    const t = facts[r.timeline.at];
    if (typeof t !== "number") continue;
    const key = r.timeline.at + r.timeline.label;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ t, label: r.timeline.label, kind: "action", id: r.id });
  }
  items.push({ t: facts.t_bed, label: "잠자리에 들기", kind: "anchor" });
  const since = (t) => norm(t - facts.t_wake);
  return items
    .sort((a, b) => since(a.t) - since(b.t))
    .map((x) => ({ ...x, time: fmtKo(x.t) }));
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

/** 나이·성별·상태에 맞는 국가 암검진·예방접종 */
export function buildScreenings(facts, data) {
  if (!data.screenings) return [];
  return data.screenings.items.filter((x) => evalCond(x.condition, facts))
    .map(({ id, kind, name, when, text }) => ({ id, kind, name, when, text }));
}

/** 또래 비교: 공식 통계와 내 답을 나란히 */
export function buildPeers(facts, data) {
  if (!data.cohort) return [];
  return data.cohort.items.filter((x) => evalCond(x.condition, facts))
    .sort((a, b) => b.priority - a.priority).slice(0, data.cohort.max)
    .map((x) => ({ id: x.id, stat: x.stat, label: x.label, text: fill(x.text, facts), source: x.source }));
}

/** 나이대별 건강 포인트 */
export function lifeStage(facts, data) {
  const st = data.lifestage?.stages?.[facts.age];
  return st ? { title: st.title, points: st.points.map(([icon, title, text]) => ({ icon, title, text })) } : null;
}

/* ---------- 정밀 결과지 질문 흐름 ---------- */

/** 지금 답변 기준으로 물어야 할 정밀 문항 목록 (조건이 맞는 것만, 영역 순서대로, final은 맨 끝) */
export function detailQueue(answers, data, now = new Date()) {
  const { facts } = analyze(answers, data, now);
  const qs = detailQuestions(data);
  const list = qs.filter((q) => !q.final && evalCond(q.moduleTrigger, facts) && evalCond(q.trigger, facts));
  return [...list, ...qs.filter((q) => q.final)];
}

/** 다음에 물을 정밀 문항. 없으면 null. */
export function nextDetail(answers, data, now = new Date()) {
  return detailQueue(answers, data, now).find((q) => !(q.id in answers)) ?? null;
}

/** 이전 버전 호환 */
export const nextFollowup = nextDetail;

/** 영역(챕터)별로 지금 보여줄 문항 */
export function chapterQuestions(moduleId, answers, data, now = new Date()) {
  return detailQueue(answers, data, now).filter((q) => q.module === moduleId);
}

/* ---------- 결과 모델 ---------- */

export function buildResult(answers, data, now = new Date()) {
  const a = analyze(answers, data, now);
  const f = a.facts;
  if (!a.code) throw new Error("핵심 문항이 모두 채워지지 않았어요");
  const type = data.types.types[a.code];
  const safety = safetyFlags(f, data);
  const hidden = [...new Set(safety.flatMap((s) => s.hide))];
  const insights = matchInsights(f, data)
    .filter((i) => !(hidden.includes("food") && i.domain === "nutrition"))
    .filter((i) => !(hidden.includes("weight") && i.sensitive));
  const top = insights.filter((i) => !i.praise && !i.sensitive).slice(0, 2);
  const praise = insights.filter((i) => i.praise);
  const strengths = [
    ...praise.map((p) => ({ id: p.id, domain: p.domain, text: p.text })),
    ...pickRules(data.summary.strengths, f, 3)
  ].slice(0, 3);
  if (strengths.length < 2) {
    for (const s of pickRules(data.summary.strengths, f, 99)) if (strengths.length < 2 && !strengths.some((x) => x.id === s.id)) strengths.push(s);
  }
  const improvements = pickRules(data.summary.improvements, f, 3, hidden);
  const patterns = data.summary.patterns.filter((p) => evalCond(p.condition, f)).slice(0, 4).map((p) => fill(p.template, f));
  const domains = domainScores(f, data);
  const overall = f.deep ? overallScore(domains) : null;
  const priorities = f.deep ? priorityActions(f, domains, insights, hidden, data) : null;
  const plan = buildPlan(f, a.code, insights, improvements, hidden, data, priorities, domains);
  const missions = buildMissions(plan, insights, improvements, domains, data, f);
  const timeline = buildTimeline(f, [...missions, ...(plan.food ? [plan.food.add, plan.food.reduce] : [])]);
  const supp = supplements(f, hidden, data);

  // 영역별 상세 (정밀 결과지)
  const focusDetails = f.deep ? data.modules.modules.filter((m) => m.focus && evalCond(m.trigger, f)).map((m) => ({
    id: m.id, name: m.name, intro: m.intro,
    findings: insights.filter((i) => i.domain === m.id && !i.praise),
    actions: (priorities || []).filter((p) => p.domain === m.id || (data.recs.items[p.id].interest || []).includes(m.id)).slice(0, 3)
  })) : [];
  const screenings = buildScreenings(f, data);
  const peers = buildPeers(f, data);
  const stage = lifeStage(f, data);
  const domainDetails = data.modules.modules.filter((m) => !m.focus).map((m) => ({
    ...domains[m.id],
    intro: m.intro, explain: m.explain || null,
    findings: insights.filter((i) => i.domain === m.id && !i.praise),
    good: [...praise.filter((p) => p.domain === m.id), ...pickRules(data.summary.strengths.filter((s) => s.domain === m.id), f, 3)].slice(0, 3),
    actions: (priorities || []).filter((p) => p.domain === m.id).slice(0, 3),
    labs: m.id === "body" ? (f.labs || []) : [],
    labsOld: m.id === "body" && !!f.labs_old,
    labNotes: m.id === "body" ? (f.dx_lab_notes || []) : []
  }));

  const sections = ["type"];
  if (f.deep) sections.push("dashboard");
  sections.push("top");
  if (peers.length) sections.push("peers");
  if (safety.length) sections.push("safety"); // 상담 권유가 할 일보다 먼저
  sections.push("missions");
  if (timeline.length > 2) sections.push("timeline");
  if (focusDetails.length) sections.push("focus");
  if (f.deep) sections.push("domains");
  if (stage) sections.push("lifestage");
  if (screenings.length) sections.push("screenings");
  sections.push("pattern", "strengths");
  if (!f.deep) sections.push("improvements", "dashboard_lite", "deep");
  else sections.push("supplements");
  sections.push("share", "retest", "feedback");

  return {
    version: data.core.version,
    code: a.code, axes: a.axes, letters: a.letters, border: a.border, score: a.score, recovery: a.recovery,
    type, mate: { code: type.mate, reason: type.mate_reason, nickname: data.types.types[type.mate].nickname },
    shift: !!f.shift, shiftNote: f.shift ? data.types.shift_note : null,
    insights, top, strengths, improvements, patterns, safety, hidden, plan, missions, timeline, supplements: supp,
    domains, domainDetails, focusDetails, screenings, peers, stage, interests: chosenInterests(f), overall, priorities,
    deep: !!f.deep, facts: f, sections,
    metrics: {
      SJL: f.SJL, exMin: f.exMin, SD_avg: f.SD_avg, recovery: a.recovery, overall,
      ...Object.fromEntries(Object.values(domains).map((d) => ["d_" + d.id, d.score]))
    }
  };
}

/* ---------- 재검사 비교 ---------- */

const METRICS = [
  { key: "overall", label: "종합 건강 점수", unit: "점", better: "up", scale: 25 },
  { key: "SJL", label: "주말 시차", unit: "시간", better: "down", scale: 2 },
  { key: "exMin", label: "주간 운동 시간", unit: "분", better: "up", scale: 150 },
  { key: "recovery", label: "회복 게이지", unit: "점", better: "up", scale: 50 },
  { key: "SD_avg", label: "주 평균 수면", unit: "시간", better: "toward", target: 7.5, scale: 1.5 },
  { key: "d_nutrition", label: "영양 점수", unit: "점", better: "up", scale: 40 },
  { key: "d_mind", label: "마음·스트레스 점수", unit: "점", better: "up", scale: 40 },
  { key: "d_substances", label: "음주·흡연·카페인 점수", unit: "점", better: "up", scale: 40 }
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
    score: typeof prev.score === "number" && typeof cur.score === "number" ? { from: prev.score, to: cur.score } : null,
    axes, seasonChanged: prev.season && cur.season && prev.season !== cur.season,
    fromSeason: prev.season, toSeason: cur.season
  };
}

/** 할 일 체크 기록 { "YYYY-MM-DD": [할 일 id...] } → 달성률 0~1 */
export function missionRate(checks = {}, missionCount, days) {
  if (!missionCount) return 0;
  const done = Object.values(checks).reduce((s, ids) => s + ids.length, 0);
  return Math.min(1, done / (missionCount * Math.max(1, Math.round(days))));
}

export function checkinRate(checkins = [], days) {
  const total = checkins.reduce((s, c) => s + (c.count || 0), 0);
  const possible = Math.max(7, Math.round(days));
  return Math.min(1, total / possible);
}

/* ---------- 친구 비교 링크 ---------- */

export function encodeVs(result) {
  const sjl = typeof result.metrics.SJL === "number" ? result.metrics.SJL : 0;
  return `${result.code}.${AXES.map((k) => result.axes[k]).join(".")}.${sjl}`;
}

export function parseVs(s) {
  const m = /^([SW][MC][BG][RT])\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,2}(?:\.\d)?)$/.exec(String(s || ""));
  if (!m) return null;
  const n = m.slice(2, 6).map(Number);
  if (n.some((x) => x > 100)) return null;
  return { code: m[1], axes: Object.fromEntries(AXES.map((k, i) => [k, n[i]])), SJL: Number(m[6]) };
}
