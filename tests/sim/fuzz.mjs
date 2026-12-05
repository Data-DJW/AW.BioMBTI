// 무작위 응답 검사: 사람다운 패턴 없이 아무 답이나(경계값 포함) 골라 끝까지 진행해도
// 엔진이 멈추거나, 빈칸·깨진 문장·금지 표현·범위 밖 점수가 나오지 않는지 본다.
// 사용법: node tests/sim/fuzz.mjs [인원=5000] [시드=1]
import * as E from "../../public/js/engine.js";
import { data } from "./run.mjs";
import { rng } from "./persona.mjs";

const LEAK = /\{\w+\}|undefined|NaN|\bnull\b|\[object|이\(가\)|\(으\)로|요이에요|요예요/;
const BANNED = /kcal|칼로리|\d+\s?kg\s?(감량|빼)|살을 빼|다이어트 약|진단합니다|당신은 .*(병|질환)입니다/;
const FEMALE_ONLY = /생리|월경|폐경|갱년기|임신|수유|자궁|유방|골밀도 검사/;
const REC = data.recs.items;
// 10대에게 술을 "줄이라"(=조금은 괜찮다)고 말하면 안 된다
const TEEN_DRINK = /술[^.]{0,12}(줄여|줄이기|이하)|최대 몇 잔|하루 2잔까지|400mg까지/;

function answerQ(q, R, ans) {
  const opts = (q.options || []).map((o) => o.value);
  switch (q.type) {
    case "body": {
      if (R.chance(0.1)) return { body: "skip" };
      const edge = R.chance(0.2);
      return { body: "given", height: edge ? R.pick([100, 230, 140, 200]) : Math.round(R.norm(166, 10)), weight: edge ? R.pick([25, 250, 35, 160]) : Math.round(R.norm(64, 14)) };
    }
    case "time": {
      const t = E.timeOptions(...(q.range || ["00:00", "23:30"]));
      return { [q.id]: R.pick(t) };
    }
    case "multi": {
      const ex = (q.options || []).filter((o) => o.exclusive).map((o) => o.value);
      if (ex.length && R.chance(0.3)) return { [q.id]: [R.pick(ex)] };
      const pool = opts.filter((v) => !ex.includes(v));
      const pick = pool.filter(() => R.chance(0.4));
      return { [q.id]: pick.length ? pick : [R.pick(opts)] };
    }
    case "number":
      if (R.chance(0.25)) return { [q.id]: -1 };
      return { [q.id]: R.chance(0.3) ? R.pick([q.min, q.max]) : Math.round(q.min + R.u() * (q.max - q.min)) };
    case "labs": {
      if (R.chance(0.2)) return { [q.id]: "skip" };
      const out = { [q.id]: "given", lab_when: R.pick(data.labs.when_options).value };
      for (const f of data.labs.fields) if (R.chance(0.6)) out[f.id] = R.chance(0.2) ? R.pick([f.min, f.max]) : Math.round(f.min + R.u() * (f.max - f.min) * 0.4);
      return out;
    }
    default:
      return { [q.id]: R.pick(opts) };
  }
}

export function fuzz({ n = 5000, seed = 1 } = {}) {
  const errors = [];
  const now = new Date(2026, R0(seed), 15);
  for (let i = 0; i < n; i++) {
    const R = rng(seed * 1000003 + i * 7);
    let ans = {};
    try {
      // Bio: 보이는 문항만, 답에 따라 꼬리 문항이 생긴다
      for (let g = 0; g < 40; g++) {
        const q = E.visibleBio(ans, data).find((x) => !(x.id in ans) && !(x.type === "body" && "body" in ans));
        if (!q) break;
        Object.assign(ans, answerQ(q, R, ans));
      }
      for (const q of data.core.questions) Object.assign(ans, answerQ(q, R, ans));
      // 중간에 직업을 바꾸는 등 앞 답을 고쳐도 꼬리 답이 정리되는지
      if (R.chance(0.1)) { ans.job = R.pick(data.bio.questions.find((q) => q.id === "job").options).value; ans = E.pruneAnswers(ans, data) || ans; }
      const deep = R.chance(0.7);
      if (deep) {
        let q, g = 0;
        while ((q = E.nextDetail(ans, data, now)) && g++ < 250) Object.assign(ans, answerQ(q, R, ans));
        if (g >= 250) errors.push({ i, code: "detail_loop" });
      }
      const r = E.buildResult(ans, data, now);
      const txt = [r.type?.name, r.type?.summary, ...r.insights.map((x) => x.text + " " + (x.title || "")), ...r.missions.flatMap((m) => [m.title, m.action, m.cue, m.goal, m.planB]), ...r.safety.map((s) => s.message)].filter(Boolean);
      for (const t of txt) {
        if (LEAK.test(t)) errors.push({ i, code: "leak", t: t.slice(0, 100) });
        if (BANNED.test(t)) errors.push({ i, code: "banned", t: t.slice(0, 100) });
      }
      if (r.missions.length < 3 || r.missions.length > 5) errors.push({ i, code: "mission_count", n: r.missions.length });
      const groups = r.missions.flatMap((m) => [m.group, ...(REC[m.id].also_groups || [])]);
      if (new Set(groups).size !== groups.length) errors.push({ i, code: "mission_dup", ids: r.missions.map((m) => m.id) });
      for (const d of Object.values(r.domains)) if (d.score != null && !(d.score >= 0 && d.score <= 100)) errors.push({ i, code: "domain_range", d: d.id, s: d.score });
      if (ans.sex === "m" && FEMALE_ONLY.test(r.missions.map((m) => m.title + m.action).join(" ") + r.insights.map((x) => x.text).join(" "))) errors.push({ i, code: "sex_mismatch" });
      if (ans.age === "10" && (r.missions.some((m) => ["drink_limit", "checkup_book", "bp_check"].includes(m.id)) || TEEN_DRINK.test(r.missions.map((m) => m.title + " " + m.action).join(" ") + " " + r.insights.map((x) => x.text).join(" ")))) errors.push({ i, code: "teen_mismatch", ids: r.missions.map((m) => m.id), hit: (r.missions.map((m) => m.title + " " + m.action).join(" ") + " " + r.insights.map((x) => x.text).join(" ")).match(/.{0,40}(술[^.]{0,12}(줄여|줄이기|이하)|최대 몇 잔).{0,20}/)?.[0] });
      const hid = new Set(r.hidden);
      for (const m of r.missions) {
        if (hid.has("intense") && REC[m.id].intense) errors.push({ i, code: "hidden_intense", m: m.id });
        if (hid.has("diet") && REC[m.id].diet) errors.push({ i, code: "hidden_diet", m: m.id });
        if (hid.has("weight") && REC[m.id].weight) errors.push({ i, code: "hidden_weight", m: m.id });
      }
      JSON.stringify(r);
    } catch (e) {
      errors.push({ i, code: "throw", msg: String(e.stack || e).slice(0, 300), ans: JSON.stringify(ans).slice(0, 300) });
    }
  }
  return { n, errors };
}
function R0(seed) { return seed % 12; } // 시드마다 다른 달(계절)

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = fuzz({ n: Number(process.argv[2] || 5000), seed: Number(process.argv[3] || 1) });
  const by = {};
  for (const e of r.errors) by[e.code] = (by[e.code] || 0) + 1;
  console.log(`무작위 응답 ${r.n}명, 오류 ${r.errors.length}건`, JSON.stringify(by));
  for (const e of r.errors.slice(0, 8)) console.log(JSON.stringify(e));
  process.exit(r.errors.length ? 1 : 0);
}
