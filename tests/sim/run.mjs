// 페르소나 시뮬레이션: 나이 × 성별 × 소득 칸마다 가상 인물을 만들어 검사를 돌리고
//  1) 결과 오류(불변 조건 위반)를 찾고  2) 3개월 플랜이 그 사람의 약점·고민을 짚는지 채점하고
//  3) 습관이 그대로인 사람이 다시 했을 때 점수가 얼마나 흔들리는지(재검사 잡음) 잰다.
// 사용법: node tests/sim/run.mjs [칸당 인원=40] [시드=1] [출력 json 경로]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../../public/js/engine.js";
import { AGES, SEXES, INCOMES, makePersona, answerAs, followPlan, rng } from "./persona.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const load = (n) => JSON.parse(readFileSync(join(root, "public/data/hbti", n + ".json"), "utf8"));
export const data = {
  bio: load("questions.bio"), core: load("questions.core"), types: load("types"), habits: load("habits"), safety: load("safety")
};
const NOW = new Date(2026, 10, 30);
const HB = data.habits.habits;

/* ---------- 결과 텍스트 모으기 ---------- */
export function texts(r) {
  return [
    r.type.nickname, r.type.desc, r.band.label, r.shiftNote,
    ...r.plan.months.flatMap((m) => [m.title, m.action, m.goal, m.cue, m.planB]),
    ...r.safety.map((s) => s.title + " " + s.message),
    ...r.penalties.map((p) => p.label + " " + p.answer)
  ].filter((t) => t != null).map(String);
}
const planText = (r) => r.plan.months.flatMap((m) => [m.title, m.action, m.cue, m.goal, m.planB].filter(Boolean)).join(" ");

/* ---------- 불변 조건 ---------- */
export const LEAK = /\{\w+\}|undefined|NaN|\bnull\b|\[object|이\(가\)|\(으\)로|요이에요|요예요|\.\.(?!\.)| {2}/;
export const BANNED = /kcal|칼로리|\d+\s?kg\s?(감량|빼)|살을 빼|다이어트 약|진단합니다|진단 기준에 해당|당신은 .*(병|질환)입니다|MBTI/i;
const FEMALE_ONLY = /생리|월경|폐경|갱년기|임신|수유|자궁|유방/;
export const TEEN_DRINK = /술[^.]{0,12}(줄여|줄이기|이하)|최대 몇 잔|하루 2잔까지/;

/** 결과 하나의 불변 조건. 사람다운 응답(시뮬레이션)과 무작위 응답(fuzz) 모두에 쓴다 */
export function invariants(ans, r) {
  const errs = [];
  const add = (code, msg) => errs.push({ code, msg });
  for (const t of texts(r)) {
    if (LEAK.test(t)) add("leak", t.slice(0, 120));
    if (BANNED.test(t)) add("banned", t.slice(0, 120));
  }
  // 점수
  if (!(r.score >= 0 && r.score <= 100)) add("score_range", String(r.score));
  const sum = E.AXES.reduce((t, k) => t + r.areas[k], 0) - r.penalties.reduce((t, p) => t + p.points, 0);
  if (Math.max(0, sum) !== r.score) add("score_sum", `${sum} vs ${r.score}`);
  for (const k of E.AXES) if (!(r.areas[k] >= 0 && r.areas[k] <= 25)) add("area_range", `${k}=${r.areas[k]}`);
  // 플랜
  const P = r.plan;
  if (P.months.length < 2 || P.months.length > 3) add("plan_count", String(P.months.length));
  if (P.target < P.now || P.target > 100) add("plan_target", `${P.now}→${P.target}`);
  if (P.months.reduce((t, m) => t + m.gain, 0) !== P.target - P.now) add("plan_gain_sum", P.months.map((m) => m.gain).join("+"));
  if (P.months.some((m) => m.gain < 0)) add("plan_negative", P.months.map((m) => m.id + m.gain).join());
  const groups = P.months.map((m) => HB[m.id].group);
  if (new Set(groups).size !== groups.length) add("plan_dup", groups.join());
  const per = {};
  for (const m of P.months) per[m.area] = (per[m.area] || 0) + 1;
  if (Object.values(per).some((n) => n > data.habits.plan.max_per_area)) add("plan_area", JSON.stringify(per));
  for (const m of P.months) if (!m.goal || !m.action || !m.title) add("plan_empty", m.id);
  // 예측이 맞는지: 그 습관들을 지킨 답으로 다시 계산하면 목표 점수가 나와야 한다
  let lifted = ans;
  for (const m of P.months) lifted = E.liftAnswers(lifted, m.id, data);
  const re = E.analyze(lifted, data, NOW).score;
  if (re !== P.target) add("plan_predict", `${re} vs ${P.target}`);
  // 안전 장치가 숨기라는 것을 숨겼나
  const hid = new Set(r.hidden);
  for (const m of P.months) {
    const it = HB[m.id];
    if (hid.has("intense") && it.intense) add("hidden_intense", m.id);
    if (hid.has("diet") && it.diet) add("hidden_diet", m.id);
  }
  // 매일 흡연은 첫 달에 금연
  if (ans.smoke === "daily" && P.months[0]?.id !== "quit_smoking") add("smoke_first", P.months[0]?.id);
  // 교대근무에게 고정 기상 습관
  if (r.facts.shift && P.months.some((m) => ["wake", "light"].includes(HB[m.id].group) && m.id !== "shift_anchor")) add("shift_wake", P.months.map((m) => m.id).join());
  // 성별·나이에 안 맞는 내용
  const pt = planText(r) + " " + r.safety.map((s) => s.message).join(" ");
  if (ans.sex === "m" && FEMALE_ONLY.test(pt)) add("sex_mismatch", pt.match(FEMALE_ONLY)[0]);
  if (ans.age === "10" && TEEN_DRINK.test(planText(r))) add("teen_mismatch", planText(r).match(TEEN_DRINK)[0]);
  // 안전 신호 놓침 (응답상 신호가 있는데 안내가 없다)
  const sid = new Set(r.safety.map((s) => s.id));
  const r5 = Array.isArray(ans.r5) ? ans.r5 : [];
  if (r5.includes("snore_doze") && !sid.has("sleep_apnea")) add("safety_miss", "sleep_apnea");
  if (ans.f_mood === "yes" && !sid.has("mood")) add("safety_miss", "mood");
  if (r5.includes("eating") && !sid.has("eating")) add("safety_miss", "eating");
  if (r5.includes("pain") && !sid.has("pain_severe")) add("safety_miss", "pain");
  if (ans.ex_flag === "yes" && !sid.has("exercise_clearance")) add("safety_miss", "exercise_clearance");
  if (["pregnant", "nursing"].includes(ans.pregnant) && !sid.has("pregnancy")) add("safety_miss", "pregnancy");
  return errs;
}

function warnings(P, r) {
  const w = [];
  const mt = planText(r);
  if (["none", "student"].includes(P.job) && /퇴근|출근|일할 때|노트북을 닫/.test(mt)) w.push({ code: "job_context", msg: `${P.job}: ${mt.match(/퇴근|출근|일할 때|노트북을 닫/)[0]} (${r.plan.months.map((m) => m.id).join(",")})` });
  if (P.job_sub === "shift" && /12시 40분|점심과 퇴근길/.test(mt)) w.push({ code: "job_context", msg: "교대근무자에게 고정 점심·퇴근 시각" });
  return w;
}

/* ---------- 도움 정도 채점 ---------- */
const WEAK = 0.35;
const AREA_OF_TRAIT = { sleep: "time", regular: "time", activity: "move", diet: "fuel", mind: "mind" };
function weakAreas(P) {
  const w = new Set();
  for (const [t, area] of Object.entries(AREA_OF_TRAIT)) if (P.tr[t] < WEAK) w.add(area);
  if (P.truth.depressed) w.add("mind");
  if (P.truth.smoker || P.truth.heavyDrinker) w.add("fuel");
  return [...w];
}

export function grade(P, ans, r) {
  const areas = new Set(r.plan.months.map((m) => m.area));
  const weak = weakAreas(P);
  const detect = weak.length ? weak.filter((a) => areas.has(a) || (a === "mind" && r.safety.some((s) => s.id === "mood"))).length / weak.length : 1;
  // 가장 낮은 영역이 1~2달 차에 들어갔나
  const lowest = E.AXES.slice().sort((a, b) => r.areas[a] - r.areas[b])[0];
  const front = new Set(r.plan.months.slice(0, 2).map((m) => m.area));
  const priority = r.areas[lowest] >= 15 ? 1 : front.has(lowest) ? 1 : 0;
  // 고른 컨디션에 맞는 습관이 하나라도 있나
  const concerns = r.concerns;
  const concernHit = !concerns.length ? 1 : r.plan.months.some((m) => m.matched.length) ? 1 : 0;
  // 위험 신호: 실제로 있는 문제(정답지) 기준
  const flags = [];
  if (P.truth.apnea) flags.push("sleep_apnea");
  if (P.truth.depressed) flags.push("mood");
  if (P.truth.eating) flags.push("eating");
  if (P.truth.pain) flags.push("pain_severe");
  if (P.truth.pregnant) flags.push("pregnancy");
  const sid = new Set(r.safety.map((s) => s.id));
  const caught = flags.filter((id) => sid.has(id));
  const safety = flags.length ? caught.length / flags.length : 1;
  const total = Math.round(35 * detect + 15 * priority + 25 * safety + 15 * concernHit + 10 * (r.plan.gain > 0 || r.score >= 85 ? 1 : 0));
  return { total, detect, priority, safety, concernHit, weak, flags, missed: flags.filter((f) => !caught.includes(f)) };
}

/* ---------- 실행 ---------- */
export function simulate({ perCell = 40, seed = 1 } = {}) {
  const rows = [];
  const errors = [];
  let n = 0;
  for (const age of AGES) for (const sex of SEXES) for (const income of INCOMES) {
    for (let i = 0; i < perCell; i++) {
      const s = seed * 1000003 + (n++) * 31 + 7;
      const P = makePersona(s, { age, sex, income });
      let ans, r;
      try {
        ans = answerAs(P, data, { noiseSeed: 1 });
        r = E.buildResult(ans, data, NOW);
      } catch (e) {
        errors.push({ seed: s, age, sex, income, code: "exception", msg: String(e.stack || e).slice(0, 300) });
        continue;
      }
      for (const e of invariants(ans, r)) errors.push({ seed: s, age, sex, income, ...e });
      const sc = grade(P, ans, r);
      // 재검사 1: 습관 그대로, 응답 흔들림만 다르게 → 점수 잡음
      // 재검사 2: 플랜 습관을 지키고(각 70% 확률) 다시 답함 → 실제로 오르는 폭
      let retest = null;
      try {
        const ans2 = answerAs(P, data, { noiseSeed: 2 });
        const r2 = E.analyze(ans2, data, NOW);
        const followed = followPlan(answerAs(P, data, { noiseSeed: 3 }), r.plan, data, rng(s + 5), 0.7);
        const r3 = E.analyze(followed, data, NOW);
        retest = {
          same: r.code === r2.code,
          letters: [0, 1, 2, 3].filter((k) => r.code[k] === r2.code[k]).length,
          delta: r2.score - r.score,
          followDelta: r3.score - r.score
        };
      } catch (e) { errors.push({ seed: s, age, sex, income, code: "exception_retest", msg: String(e).slice(0, 200) }); }
      rows.push({
        seed: s, age, sex, income, job: P.job, job_sub: P.job_sub, code: r.code, score: r.score, target: r.plan.target,
        areas: r.areas, plan: r.plan.months.map((m) => [m.id, m.gain]), maintain: r.plan.maintain,
        concerns: r.concerns, safety: r.safety.map((x) => x.id), warns: warnings(P, r),
        grade: sc, retest, traits: P.tr
      });
    }
  }
  return { rows, errors };
}

/* ---------- 문항 기여도: 답을 바꾸면 결과(점수·유형·플랜)가 바뀌나 ---------- */
export function contribution({ n = 300, seed = 99 } = {}) {
  const sig = (r) => JSON.stringify([r.code, r.plan.months.map((m) => [m.id, m.action]), r.safety.map((s) => s.id)]);
  const stat = {};
  for (let i = 0; i < n; i++) {
    const P = makePersona(seed * 7777 + i);
    const ans = answerAs(P, data, { noiseSeed: 1 });
    const base = E.buildResult(ans, data, NOW);
    const b = sig(base);
    for (const q of [...data.bio.questions, ...data.core.questions]) {
      if (!(q.id in ans) || !["choice", "multi"].includes(q.type)) continue;
      const alts = q.type === "choice" ? q.options.map((o) => o.value).filter((v) => v !== ans[q.id]) : q.options.filter((o) => !o.exclusive).map((o) => [o.value]);
      const st = stat[q.id] ||= { asked: 0, tries: 0, visible: 0, score: 0 };
      st.asked++;
      for (const alt of alts) {
        let r2;
        try { r2 = E.buildResult(E.pruneAnswers({ ...ans, [q.id]: alt }, data), data, NOW); } catch { continue; }
        st.tries++;
        if (sig(r2) !== b) st.visible++;
        if (r2.score !== base.score) st.score++;
      }
    }
  }
  return Object.entries(stat).map(([id, s]) => ({ id, asked: s.asked / n, visible: s.tries ? s.visible / s.tries : 0, score: s.tries ? s.score / s.tries : 0 }))
    .sort((a, b) => a.visible - b.visible);
}

export const pctl = (xs, p) => { const v = [...xs].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };

if (import.meta.url === `file://${process.argv[1]}`) {
  const perCell = Number(process.argv[2] || 40), seed = Number(process.argv[3] || 1);
  const out = process.argv[4];
  const t0 = Date.now();
  const res = simulate({ perCell, seed });
  const codes = {};
  for (const e of res.errors) codes[e.code] = (codes[e.code] || 0) + 1;
  const warnCodes = {};
  for (const r of res.rows) for (const w of r.warns) warnCodes[w.code] = (warnCodes[w.code] || 0) + 1;
  const sc = res.rows.map((r) => r.score);
  const noise = res.rows.filter((r) => r.retest).map((r) => Math.abs(r.retest.delta));
  console.log(JSON.stringify({
    personas: res.rows.length, errors: res.errors.length, codes, warnCodes, ms: Date.now() - t0,
    score: { p10: pctl(sc, 0.1), p25: pctl(sc, 0.25), p50: pctl(sc, 0.5), p75: pctl(sc, 0.75), p90: pctl(sc, 0.9) },
    noise: { p50: pctl(noise, 0.5), p80: pctl(noise, 0.8), p90: pctl(noise, 0.9) }
  }));
  for (const e of res.errors.slice(0, 6)) console.log(JSON.stringify(e));
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(res)); }
}
