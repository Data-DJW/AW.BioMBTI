// 페르소나 시뮬레이션: 나이 × 성별 × 소득 칸마다 가상 인물을 만들어 검사를 돌리고
//  1) 결과 오류(불변 조건 위반)를 찾고  2) 결과가 얼마나 도움이 되는지 채점하고
//  3) 같은 사람이 다시 했을 때 유형이 유지되는지(재검사 안정성)  4) 문항별 기여도를 잰다.
// 사용법: node tests/sim/run.mjs [칸당 인원=40] [시드=1] [출력 json 경로]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../../public/js/engine.js";
import { AGES, SEXES, INCOMES, makePersona, answerAs, rng } from "./persona.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const load = (n) => JSON.parse(readFileSync(join(root, "public/data/hbti", n + ".json"), "utf8"));
export const data = {
  bio: load("questions.bio"), core: load("questions.core"), modules: load("modules"),
  types: load("types"), insights: load("insights"), recs: load("recommendations"),
  safety: load("safety"), summary: load("summary"), labs: load("labs"), screenings: load("screenings"), cohort: load("cohort"), lifestage: load("lifestage")
};
const NOW = new Date(2026, 10, 30);
const REC = data.recs.items;

/* ---------- 결과 텍스트 모으기 ---------- */
function texts(r) {
  return [
    r.type.nickname, r.type.desc, ...r.insights.map((x) => x.text), ...r.patterns,
    ...r.strengths.map((x) => x.text), ...r.improvements.map((x) => x.text),
    ...r.missions.flatMap((m) => [m.title, m.action, m.why, m.goal, m.cue, m.planB].filter(Boolean)),
    ...r.timeline.map((t) => t.label + " " + t.time),
    ...r.peers.map((x) => x.text),
    ...(r.stage ? [JSON.stringify(r.stage)] : []),
    ...r.screenings.map((s) => JSON.stringify(s)),
    ...r.safety.map((s) => s.title + " " + s.message),
    ...r.domainDetails.flatMap((d) => [...d.findings.map((x) => x.text), ...d.good.map((x) => x.text), ...d.labs.map((x) => x.text), ...d.labNotes]),
    ...r.focusDetails.flatMap((d) => [...d.findings.map((x) => x.text), ...d.actions.map((x) => x.action)]),
    ...(r.supplements.items || []).map((s) => s.name + " " + s.text)
  ].filter((t) => t != null).map(String);
}
const mt0 = (r) => [...r.missions.map((m) => m.title + " " + m.action), ...r.insights.map((x) => x.text)].join(" ");
const missionTexts = (r) => r.missions.flatMap((m) => [m.title, m.action, m.cue, m.goal, m.planB].filter(Boolean)).join(" ");

/* ---------- 불변 조건 ---------- */
const LEAK = /\{\w+\}|undefined|NaN|\bnull\b|\[object|이\(가\)|\(으\)로|요이에요|요예요|\.\.(?!\.)| {2}/;
const BANNED = /kcal|칼로리|\d+\s?kg\s?(감량|빼)|살을 빼|다이어트 약|진단합니다|진단 기준에 해당|당신은 .*(병|질환)입니다/;
const FEMALE_ONLY = /생리|월경|폐경|갱년기|임신|수유|자궁|유방|골밀도 검사/;
const MALE_ONLY = /전립선|야간뇨/;

export function check(P, ans, r, deep) {
  const errs = [], warns = [];
  const add = (code, msg) => errs.push({ code, msg });
  const warn = (code, msg) => warns.push({ code, msg });
  const all = texts(r);
  for (const t of all) {
    if (LEAK.test(t)) add("leak", t.slice(0, 120));
    if (BANNED.test(t)) add("banned", t.slice(0, 120));
  }
  if (r.missions.length < 3 || r.missions.length > 5) add("mission_count", String(r.missions.length));
  const groups = r.missions.flatMap((m) => [m.group, ...(REC[m.id].also_groups || [])]);
  if (new Set(groups).size !== groups.length) add("mission_dup", r.missions.map((m) => m.id).join(","));
  for (const m of r.missions) if (!m.goal || !m.action) add("mission_empty", m.id);

  // 안전 장치가 숨기라는 것을 숨겼나
  const hid = new Set(r.hidden);
  for (const m of r.missions) {
    const it = REC[m.id];
    if (hid.has("intense") && it.intense) add("hidden_intense", m.id);
    if (hid.has("diet") && it.diet) add("hidden_diet", m.id);
    if (hid.has("weight") && (m.id === "waist_track" || m.id === "body_comp")) add("hidden_weight", m.id);
  }
  if (hid.has("weight") && r.insights.some((i) => i.sensitive)) add("hidden_weight_insight", r.insights.filter((i) => i.sensitive).map((i) => i.id).join());
  // 영양제 게이트
  const gate = P.age === "10" || P.truth.pregnant || ans.dx?.some((d) => d !== "none") || ans.f_meds === "meds";
  if (gate && r.supplements.status === "ok") add("supp_gate", JSON.stringify(r.supplements.items).slice(0, 100));

  // 성별·나이에 안 맞는 내용
  const personal = [...r.insights.map((x) => x.text), missionTexts(r), ...r.screenings.map((s) => s.name || s.title || ""), ...r.safety.map((s) => s.message)].join(" ");
  if (P.sex === "m" && FEMALE_ONLY.test(personal)) add("sex_mismatch", personal.match(FEMALE_ONLY)[0]);
  if (P.sex === "f" && MALE_ONLY.test(personal)) add("sex_mismatch", personal.match(MALE_ONLY)[0]);
  if (P.age === "10") {
    for (const m of r.missions) if (["drink_limit", "checkup_book", "bone_check", "bp_check"].includes(m.id)) add("teen_mismatch", m.id);
    if (/만 19세 이상/.test(missionTexts(r))) add("teen_mismatch", "10대에게 성인 보험 기준 안내");
    if (/술[^.]{0,12}(줄여|줄이기|이하)|최대 몇 잔/.test(mt0(r))) add("teen_mismatch", "10대에게 절주(줄이기) 표현");
    if (r.insights.some((x) => x.id === "checkup_overdue")) add("teen_mismatch", "10대에게 성인 건강검진 주기 안내");
    if (r.screenings.length && r.screenings.some((s) => !/hpv|flu|독감|HPV/.test(JSON.stringify(s)))) warn("teen_screening", r.screenings.map((s) => s.id).join());
  }
  if (r.stage && !JSON.stringify(r.stage).includes(P.age === "60" ? "60" : P.age)) warn("stage_age", JSON.stringify(r.stage).slice(0, 60));
  // 직업 맥락: 출퇴근이 없는 사람에게 출퇴근 미션
  const mt = missionTexts(r);
  if (["none", "student"].includes(P.job) && /퇴근|출근|일할 때|노트북을 닫/.test(mt)) warn("job_context", `${P.job}: ${mt.match(/퇴근|출근|일할 때|노트북을 닫/)[0]} (${r.missions.map((m) => m.id).join(",")})`);
  if (P.job === "employee" && P.job_sub === "shift" && /12시 40분|점심과 퇴근길/.test(mt)) warn("job_context", "교대근무자에게 고정 점심·퇴근 시각");
  if (P.job === "none" && /점심시간/.test(mt)) warn("job_context", "직업 없음: 점심시간");
  const groupsDup = r.missions.filter((m) => ["checkup_book", "bone_check"].includes(m.id)).length;
  if (groupsDup > 1) warn("redundant", "검진 미션 2개");
  // 점수 범위
  for (const d of Object.values(r.domains)) if (d.score != null && (d.score < 0 || d.score > 100 || Number.isNaN(d.score))) add("domain_range", `${d.id}=${d.score}`);
  if (deep && r.overall != null && (r.overall < 0 || r.overall > 100)) add("overall_range", String(r.overall));
  // 안전 신호 놓침 (응답상 신호가 있는데 안내가 없다)
  const sid = new Set(r.safety.map((s) => s.id));
  if (deep) {
    if (ans.f_snore === "yes" && ans.f_dozing === "yes" && !sid.has("sleep_apnea")) add("safety_miss", "sleep_apnea");
    if (ans.f_mood === "yes" && !sid.has("mood")) add("safety_miss", "mood");
    if ((ans.a_purge === "yes" || ans.n_purge === "yes") && !sid.has("eating")) add("safety_miss", "eating");
    if (ans.d_pain === "daily" && !sid.has("pain_severe")) add("safety_miss", "pain");
    if (ans.lab_glucose >= 126 && !sid.has("labs_urgent")) add("safety_miss", "labs_glucose");
    if (ans.lab_sbp >= 140 && !sid.has("labs_urgent")) add("safety_miss", "labs_bp");
  }
  if (P.truth.pregnant && ans.pregnant && ans.pregnant !== "no" && !sid.has("pregnancy")) add("safety_miss", "pregnancy");
  return { errs, warns };
}

/* ---------- 도움 정도 채점 ---------- */
const WEAK = 0.35;
function weakAreas(P, r) {
  const w = [];
  if (P.tr.sleep < WEAK || r.facts.SD_avg < 6 || r.facts.SJL >= 2) w.push("sleep");
  if (P.tr.activity < WEAK) w.push("activity");
  if (P.tr.diet < WEAK) w.push("nutrition");
  if (P.tr.mind < WEAK || P.truth.depressed) w.push("mind");
  if (P.truth.smoker || P.truth.heavyDrinker) w.push("substances");
  return w;
}
const DOMAIN_OF_SAFETY = { sleep_apnea: "sleep", short_sleep: "sleep", mood: "mind", pain_severe: "activity", eating: "nutrition", low_weight: "nutrition" };

export function score(P, ans, r, deep, chk) {
  const missionDomains = new Set(r.missions.map((m) => REC[m.id].domain));
  if (r.missions.some((m) => m.id === "liver_reset")) missionDomains.add("substances");
  // 약점이 미션으로 이어졌나 (발견만 하고 할 일을 안 주면 반쪽)
  const weak = weakAreas(P, r);
  const detect = weak.length ? weak.filter((d) => missionDomains.has(d) || (d === "mind" && r.safety.some((s) => s.id === "mood"))).length / weak.length : 1;
  // 가장 약한 영역이 앞쪽 미션(1~2번)에 들어갔나
  const T = P.tr;
  const cand = [["sleep", T.sleep], ["activity", T.activity], ["nutrition", T.diet], ["mind", T.mind], ["substances", P.truth.smoker || P.truth.heavyDrinker ? 0 : T.substance]];
  const worst = cand.sort((a, b) => a[1] - b[1])[0];
  const front = new Set(r.missions.slice(0, 2).map((m) => REC[m.id].domain));
  if (r.missions.slice(0, 2).some((m) => m.id === "liver_reset")) front.add("substances");
  const priority = worst[1] > 0.45 ? 1 : front.has(worst[0]) || (worst[0] === "mind" && r.safety.some((s) => s.id === "mood")) ? 1 : 0;
  // 위험 신호: 실제로 있는 문제(정답지) 기준. 핵심 검사만 하면 묻지 않는 신호는 놓친다
  const flags = [];
  if (P.truth.apnea) flags.push("sleep_apnea");
  if (P.truth.depressed) flags.push("mood");
  if (P.truth.eating) flags.push("eating");
  if (P.truth.pain) flags.push("pain_severe");
  if (P.truth.pregnant) flags.push("pregnancy");
  if (ans.labs === "given" && (ans.lab_glucose >= 126 || ans.lab_sbp >= 140 || ans.lab_dbp >= 90)) flags.push("labs_urgent");
  const sid = new Set(r.safety.map((s) => s.id));
  const caught = flags.filter((id) => sid.has(id) || (id === "pain_severe" && r.missions.some((m) => m.id === "pain_care")));
  const safety = flags.length ? caught.length / flags.length : 1;

  const actionable = r.missions.every((m) => m.goal && m.action && m.cue && !LEAK.test(m.action)) ? 1 : 0.5;
  const interests = (ans.interests || []).filter((x) => x !== "none");
  const interestHit = !interests.length ? 1 : r.missions.some((m) => (REC[m.id].interest || []).some((i) => interests.includes(i)) || interests.includes(REC[m.id].domain)) ? 1 : 0;
  const fit = Math.max(0, interestHit - chk.warns.length * 0.25 - chk.errs.length * 0.5);
  const free = r.missions.filter((m) => !REC[m.id].cost).length / r.missions.length;

  const total = Math.round(30 * detect + 15 * priority + 25 * safety + 10 * actionable + 10 * fit + 10 * free);
  return { total, detect, priority, safety, actionable, fit, free, weak, worst: worst[0], flags, missed: flags.filter((f) => !caught.includes(f)), interestHit };
}

/* ---------- 실행 ---------- */
export function simulate({ perCell = 40, seed = 1, deepShare = 0.7 } = {}) {
  const rows = [];
  const errors = [];
  let n = 0;
  for (const age of AGES) for (const sex of SEXES) for (const income of INCOMES) {
    for (let i = 0; i < perCell; i++) {
      const s = seed * 1000003 + (n++) * 31 + 7;
      const P = makePersona(s, { age, sex, income });
      const deep = rng(s + 1).u() < deepShare;
      let ans, r;
      try {
        ans = answerAs(P, data, { deep, noiseSeed: 1, now: NOW });
        r = E.buildResult(ans, data, NOW);
      } catch (e) {
        errors.push({ seed: s, age, sex, income, code: "exception", msg: String(e.stack || e).slice(0, 300) });
        continue;
      }
      const chk = check(P, ans, r, deep);
      for (const e of chk.errs) errors.push({ seed: s, age, sex, income, deep, ...e });
      const sc = score(P, ans, r, deep, chk);
      // 재검사: 같은 사람, 응답 흔들림만 다르게
      let retest = null;
      try {
        const ans2 = answerAs(P, data, { deep, noiseSeed: 2, now: NOW });
        const r2 = E.buildResult(ans2, data, NOW);
        const m1 = new Set(r.missions.map((m) => m.id)), m2 = new Set(r2.missions.map((m) => m.id));
        retest = {
          same: r.code === r2.code,
          letters: [0, 1, 2, 3].filter((k) => r.code[k] === r2.code[k]).length,
          core: r.missions[0].id === r2.missions[0].id,
          jaccard: [...m1].filter((x) => m2.has(x)).length / new Set([...m1, ...m2]).size,
          border: r.border?.length || 0
        };
      } catch (e) { errors.push({ seed: s, age, sex, income, code: "exception_retest", msg: String(e).slice(0, 200) }); }
      const answered = Object.keys(ans).filter((k) => !/^lab_/.test(k) && !["height", "weight", "lab_when"].includes(k)).length;
      rows.push({
        seed: s, age, sex, income, deep, job: P.job, job_sub: P.job_sub, code: r.code,
        answered, minutes: +(answered * 9 / 60).toFixed(1), overall: r.overall, recovery: r.recovery,
        missions: r.missions.map((m) => m.id), safety: r.safety.map((x) => x.id), warns: chk.warns,
        free: sc.free, score: sc, retest,
        traits: P.tr, domains: Object.fromEntries(Object.values(r.domains).map((d) => [d.id, d.score]))
      });
    }
  }
  return { rows, errors };
}

/* ---------- 문항 기여도: 답을 바꾸면 결과가 바뀌나 ---------- */
export function contribution({ n = 300, seed = 99 } = {}) {
  // 사용자가 보는 것: 유형, 미션(문구 포함), 상담 권유, 발견, 영양제
  const sig = (r) => JSON.stringify([r.code, r.missions.map((m) => [m.id, m.action, m.cue]), r.safety.map((s) => s.id), r.top.map((i) => i.id), r.insights.map((i) => [i.id, i.text]), (r.supplements.items || []).map((x) => x.id), r.screenings.map((x) => x.id)]);
  const domSig = (r) => Object.values(r.domains).map((d) => Math.round((d.score ?? 0) / 5));
  const stat = {};
  for (let i = 0; i < n; i++) {
    const P = makePersona(seed * 7777 + i);
    const ans = answerAs(P, data, { deep: true, noiseSeed: 1, now: NOW });
    const base = E.buildResult(ans, data, NOW);
    const b = sig(base), bd = domSig(base);
    for (const q of [...data.core.questions, ...E.detailQuestions(data)]) {
      if (!(q.id in ans) || !["choice", "multi"].includes(q.type)) continue;
      const alts = q.type === "choice" ? q.options.map((o) => o.value).filter((v) => v !== ans[q.id]) : q.options.filter((o) => !o.exclusive).map((o) => [o.value]);
      const st = stat[q.id] ||= { asked: 0, tries: 0, visible: 0, score: 0 };
      st.asked++;
      for (const alt of alts) {
        const a2 = { ...ans, [q.id]: alt };
        let r2;
        try { r2 = E.buildResult(a2, data, NOW); } catch { continue; }
        st.tries++;
        if (sig(r2) !== b) st.visible++;
        else if (domSig(r2).some((v, k) => v !== bd[k])) st.score++;
      }
    }
  }
  return Object.entries(stat).map(([id, s]) => ({ id, asked: s.asked / n, visible: s.tries ? s.visible / s.tries : 0, scoreOnly: s.tries ? s.score / s.tries : 0 }))
    .sort((a, b) => a.visible - b.visible);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const perCell = Number(process.argv[2] || 40), seed = Number(process.argv[3] || 1);
  const out = process.argv[4];
  const t0 = Date.now();
  const res = simulate({ perCell, seed });
  const codes = {};
  for (const e of res.errors) codes[e.code] = (codes[e.code] || 0) + 1;
  const warnCodes = {};
  for (const r of res.rows) for (const w of r.warns) warnCodes[w.code] = (warnCodes[w.code] || 0) + 1;
  console.log(JSON.stringify({ personas: res.rows.length, errors: res.errors.length, codes, warnCodes, ms: Date.now() - t0 }));
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(res)); }
}
