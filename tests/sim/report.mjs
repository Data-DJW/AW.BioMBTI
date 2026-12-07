// 시뮬레이션 결과(json) → 나이·성별·소득별 요약 (마크다운)
// 사용법: node tests/sim/report.mjs 결과1.json [결과2.json ...] > 보고서.md
import { readFileSync } from "node:fs";
import { AGES, SEXES, INCOMES, INCOME_KO } from "./persona.mjs";

const files = process.argv.slice(2);
const rows = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")).rows);
const errors = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")).errors);

const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const pctl = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const pct = (x) => Number.isNaN(x) ? "-" : `${Math.round(x * 100)}%`;
const f1 = (x) => Number.isNaN(x) ? "-" : x.toFixed(1);
const AGE_KO = { 10: "10대", 20: "20대", 30: "30대", 40: "40대", 50: "50대", 60: "60대+" };
const SEX_KO = { m: "남성", f: "여성" };
const AX = ["time", "move", "fuel", "mind"];

function summarize(rs) {
  const sc = rs.map((r) => r.score);
  const gain = rs.map((r) => r.target - r.score);
  return {
    n: rs.length,
    score: mean(sc), p10: pctl(sc, 0.1), p90: pctl(sc, 0.9),
    gain: mean(gain),
    areas: Object.fromEntries(AX.map((k) => [k, mean(rs.map((r) => r.areas[k]))])),
    letters: AX.map((k, i) => mean(rs.map((r) => ("RABC"[i] === r.code[i] ? 1 : 0)))),
    safety: mean(rs.map((r) => (r.safety.length ? 1 : 0))),
    maintain: mean(rs.map((r) => (r.maintain ? 1 : 0))),
    grade: mean(rs.map((r) => r.grade?.total ?? r.grade ?? NaN).filter((x) => !Number.isNaN(x)))
  };
}

function top(rs, k = 6) {
  const c = {};
  for (const r of rs) for (const [id] of r.plan) c[id] = (c[id] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, k).map(([id, n]) => `${id} ${pct(n / rs.length)}`).join(", ");
}

const out = [];
const all = summarize(rows);
out.push(`# 가상 인물 시뮬레이션 요약`, "");
out.push(`## 전체 (${rows.length.toLocaleString()}명, 오류 ${errors.length}건)`, "");
out.push(`- 건강 습관 점수 평균 ${f1(all.score)} (10% ${all.p10} · 90% ${all.p90}), 3개월 플랜 예상 상승 평균 +${f1(all.gain)}점`);
out.push(`- 영역 평균(25점 만점): ${AX.map((k) => `${k} ${f1(all.areas[k])}`).join(" · ")}`);
out.push(`- 앞 글자 비율: R ${pct(all.letters[0])} · A ${pct(all.letters[1])} · B ${pct(all.letters[2])} · C ${pct(all.letters[3])}`);
out.push(`- 안전 안내가 뜬 사람 ${pct(all.safety)}, 이미 상위권이라 '지키는 습관'을 받은 사람 ${pct(all.maintain)}`);
out.push(`- 자주 뽑힌 습관: ${top(rows, 8)}`, "");

out.push(`## 나이·성별·소득별`, "");
out.push(`| 칸 | 명 | 점수 | 예상 상승 | 시간 | 활동 | 식습관 | 마음 | 안전 안내 | 자주 뽑힌 습관 |`);
out.push(`|---|---|---|---|---|---|---|---|---|---|`);
for (const age of AGES) for (const sex of SEXES) for (const income of INCOMES) {
  const rs = rows.filter((r) => r.age === age && r.sex === sex && r.income === income);
  if (!rs.length) continue;
  const s = summarize(rs);
  out.push(`| ${AGE_KO[age]} ${SEX_KO[sex]} ${INCOME_KO[income]} | ${s.n} | ${f1(s.score)} | +${f1(s.gain)} | ${f1(s.areas.time)} | ${f1(s.areas.move)} | ${f1(s.areas.fuel)} | ${f1(s.areas.mind)} | ${pct(s.safety)} | ${top(rs, 3)} |`);
}
out.push("");

out.push(`## 고른 컨디션별 플랜 반영`, "");
for (const c of ["fatigue", "brainfog", "focus", "metabolism", "stress"]) {
  const rs = rows.filter((r) => (r.concerns || []).includes(c));
  if (!rs.length) continue;
  out.push(`- ${c}: ${rs.length}명, 자주 뽑힌 습관 ${top(rs, 4)}`);
}
out.push("");

if (errors.length) {
  out.push(`## 오류`, "");
  for (const e of errors.slice(0, 20)) out.push(`- ${e.code}: ${e.msg || ""}`);
}
console.log(out.join("\n"));
