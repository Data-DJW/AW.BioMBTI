// 무작위 응답 검사: 사람다운 패턴 없이 아무 답이나 골라 끝까지 진행해도
// 엔진이 멈추거나, 빈칸·깨진 문장·금지 표현·범위 밖 점수·틀린 예측이 나오지 않는지 본다.
// 사용법: node tests/sim/fuzz.mjs [인원=5000] [시드=1]
import * as E from "../../public/js/engine.js";
import { data, invariants } from "./run.mjs";
import { rng } from "./persona.mjs";

function answerQ(q, R) {
  const opts = (q.options || []).map((o) => o.value);
  switch (q.type) {
    case "time": return { [q.id]: R.pick(E.timeOptions(...(q.range || ["00:00", "23:30"]))) };
    case "multi": {
      const ex = (q.options || []).filter((o) => o.exclusive).map((o) => o.value);
      if (ex.length && R.chance(0.3)) return { [q.id]: [R.pick(ex)] };
      const pool = opts.filter((v) => !ex.includes(v));
      const pick = pool.filter(() => R.chance(0.4));
      return { [q.id]: pick.length ? pick : [R.pick(pool.length ? pool : opts)] };
    }
    default: return { [q.id]: R.pick(opts) };
  }
}

export function fuzz({ n = 5000, seed = 1 } = {}) {
  const errors = [];
  const now = new Date(2026, seed % 12, 15);
  for (let i = 0; i < n; i++) {
    const R = rng(seed * 1000003 + i * 7);
    let ans = {};
    try {
      // 기본 정보: 보이는 문항만, 답에 따라 꼬리 문항이 생긴다
      for (let g = 0; g < 40; g++) {
        const q = E.visibleBio(ans, data).find((x) => !(x.id in ans));
        if (!q) break;
        Object.assign(ans, answerQ(q, R));
      }
      if (ans.age14 === "no") continue; // 만 14세 미만은 검사를 막는다
      for (const q of data.core.questions) Object.assign(ans, answerQ(q, R));
      // 중간에 직업을 바꾸는 등 앞 답을 고쳐도 꼬리 답이 정리되는지
      if (R.chance(0.1)) { ans.job = R.pick(data.bio.questions.find((q) => q.id === "job").options).value; ans = E.pruneAnswers(ans, data); }
      const r = E.buildResult(ans, data, now);
      for (const e of invariants(ans, r)) errors.push({ i, ...e });
      JSON.stringify(r);
    } catch (e) {
      errors.push({ i, code: "throw", msg: String(e.stack || e).slice(0, 300), ans: JSON.stringify(ans).slice(0, 300) });
    }
  }
  return { n, errors };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = fuzz({ n: Number(process.argv[2] || 5000), seed: Number(process.argv[3] || 1) });
  const by = {};
  for (const e of r.errors) by[e.code] = (by[e.code] || 0) + 1;
  console.log(`무작위 응답 ${r.n}명, 오류 ${r.errors.length}건`, JSON.stringify(by));
  for (const e of r.errors.slice(0, 8)) console.log(JSON.stringify(e));
  process.exit(r.errors.length ? 1 : 0);
}
