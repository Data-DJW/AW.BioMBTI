// 시뮬레이션 결과(json) → 나이·성별·소득별 요약 (마크다운)
// 사용법: node tests/sim/report.mjs 결과1.json [결과2.json ...] > 보고서.md
import { readFileSync } from "node:fs";
import { AGES, SEXES, INCOMES, INCOME_KO } from "./persona.mjs";

const files = process.argv.slice(2);
const rows = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")).rows);
const errors = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")).errors);

const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const pct = (x) => Number.isNaN(x) ? "-" : `${Math.round(x * 100)}%`;
const f1 = (x) => Number.isNaN(x) ? "-" : x.toFixed(1);
const AGE_KO = { 10: "10대", 20: "20대", 30: "30대", 40: "40대", 50: "50대", 60: "60대+" };
const SEX_KO = { m: "남성", f: "여성" };

function summarize(rs) {
  const deep = rs.filter((r) => r.deep);
  const withFlags = rs.filter((r) => r.score.flags.length);
  const withWeak = rs.filter((r) => r.score.weak.length);
  return {
    n: rs.length,
    help: mean(rs.map((r) => r.score.total)),
    helpDeep: mean(deep.map((r) => r.score.total)),
    detect: mean(withWeak.map((r) => r.score.detect)),
    safety: withFlags.length ? mean(withFlags.map((r) => r.score.safety)) : NaN,
    flagged: deep.length ? withFlags.length / deep.length : NaN,
    interest: mean(deep.map((r) => r.score.interestHit)),
    priority: mean(rs.map((r) => r.score.priority)),
    free: mean(rs.map((r) => r.free)),
    retest: mean(rs.filter((r) => r.retest).map((r) => r.retest.same ? 1 : 0)),
    letters: mean(rs.filter((r) => r.retest).map((r) => r.retest.letters)),
    core: mean(rs.filter((r) => r.retest).map((r) => r.retest.core ? 1 : 0)),
    jac: mean(rs.filter((r) => r.retest).map((r) => r.retest.jaccard)),
    minutes: mean(deep.map((r) => r.minutes)),
    qDeep: mean(deep.map((r) => r.answered)),
    qQuick: mean(rs.filter((r) => !r.deep).map((r) => r.answered)),
    overall: mean(deep.map((r) => r.overall).filter((x) => x != null)),
    safetyShown: mean(rs.map((r) => r.safety.length ? 1 : 0))
  };
}

function topMissions(rs, k = 3) {
  const c = {};
  for (const r of rs) for (const m of r.missions) c[m] = (c[m] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, k).map(([m, n]) => `${m} ${Math.round((n / rs.length) * 100)}%`).join(", ");
}

const HEAD = "| 구분 | 인원 | 도움 점수 | 숨은 약점 → 미션 | 가장 약한 곳 우선 | 위험 신호 안내 | 관심사 반영 | 무료 미션 비율 | 재검사 같은 유형 | 대표 미션 |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---|";
const line = (label, rs) => {
  const s = summarize(rs);
  return `| ${label} | ${s.n} | ${f1(s.help)} | ${pct(s.detect)} | ${pct(s.priority)} | ${pct(s.safety)} | ${pct(s.interest)} | ${pct(s.free)} | ${pct(s.retest)} | ${topMissions(rs)} |`;
};

const out = [];
const all = summarize(rows);
out.push(`## 전체 (${rows.length.toLocaleString()}명, 정밀 리포트 ${rows.filter((r) => r.deep).length.toLocaleString()}명)`);
out.push("");
out.push(`- 결과 오류: **${errors.length}건**`);
out.push(`- 평균 도움 점수 ${f1(all.help)}점 / 100 (정밀 ${f1(all.helpDeep)}점)`);
out.push(`- 숨은 약점 발견율 ${pct(all.detect)} · 위험 신호 안내율 ${pct(all.safety)} · 관심사 반영 ${pct(all.interest)}`);
out.push(`- 재검사 같은 유형 ${pct(all.retest)} (네 글자 중 평균 ${f1(all.letters)}글자 일치) · 핵심 미션 유지 ${pct(all.core)} · 미션 겹침 ${pct(all.jac)}`);
out.push(`- 문항 수: 핵심 ${f1(all.qQuick)}개 · 정밀 ${f1(all.qDeep)}개 (약 ${f1(all.minutes)}분)`);
out.push("");
out.push("## 나이별"); out.push(""); out.push(HEAD);
for (const a of AGES) out.push(line(AGE_KO[a], rows.filter((r) => r.age === a)));
out.push(""); out.push("## 성별"); out.push(""); out.push(HEAD);
for (const s of SEXES) out.push(line(SEX_KO[s], rows.filter((r) => r.sex === s)));
out.push(""); out.push("## 소득별"); out.push(""); out.push(HEAD);
for (const i of INCOMES) out.push(line(INCOME_KO[i], rows.filter((r) => r.income === i)));
out.push(""); out.push("## 나이 × 성별 도움 점수"); out.push("");
out.push(`| 나이 | ${SEXES.map((s) => SEX_KO[s]).join(" | ")} |\n|---|${SEXES.map(() => "---:").join("|")}|`);
for (const a of AGES) out.push(`| ${AGE_KO[a]} | ${SEXES.map((s) => f1(summarize(rows.filter((r) => r.age === a && r.sex === s)).help)).join(" | ")} |`);
out.push(""); out.push("## 나이 × 소득 도움 점수"); out.push("");
out.push(`| 나이 | ${INCOMES.map((i) => INCOME_KO[i]).join(" | ")} |\n|---|${INCOMES.map(() => "---:").join("|")}|`);
for (const a of AGES) out.push(`| ${AGE_KO[a]} | ${INCOMES.map((i) => f1(summarize(rows.filter((r) => r.age === a && r.income === i)).help)).join(" | ")} |`);
out.push(""); out.push("## 직업별"); out.push(""); out.push(HEAD);
const jobs = [["사무직", (r) => r.job_sub === "office"], ["현장직", (r) => r.job_sub === "field"], ["교대근무", (r) => r.job_sub === "shift"], ["학생", (r) => r.job === "student"], ["프리랜서", (r) => r.job === "freelance"], ["무직·은퇴", (r) => r.job === "none"]];
for (const [label, fn] of jobs) out.push(line(label, rows.filter(fn)));

// 놓친 약점: 영역별로 얼마나 놓쳤나
out.push(""); out.push("## 놓친 약점 (정밀 리포트, 영역별)"); out.push("");
out.push("| 영역 | 약점 있는 사람 | 미션·핵심 발견에 잡힌 비율 |\n|---|---:|---:|");
const DOM = { sleep: "수면·리듬", activity: "활동", nutrition: "식사", mind: "마음", substances: "음주·흡연" };
const REC = JSON.parse(readFileSync(new URL("../../public/data/hbti/recommendations.json", import.meta.url), "utf8")).items;
for (const [d, label] of Object.entries(DOM)) {
  const rs = rows.filter((r) => r.deep && r.score.weak.includes(d));
  const hit = rs.filter((r) => r.missions.some((m) => REC[m].domain === d) || (d === "substances" && r.missions.some((m) => ["liver_reset", "quit_smoking"].includes(m))) || (d === "mind" && r.safety.includes("mood")) || (d === "sleep" && r.safety.some((s) => ["sleep_apnea", "short_sleep"].includes(s))));
  out.push(`| ${label} | ${rs.length} | ${pct(hit.length / rs.length)} |`);
}
console.log(out.join("\n"));

// 위험 신호별로 정밀/핵심 검사에서 얼마나 잡았나
const FLAG_KO = { sleep_apnea: "수면무호흡 의심", mood: "우울·불안", eating: "섭식 문제", pain_severe: "심한 통증", pregnancy: "임신·수유", labs_urgent: "진료 필요 검진 수치" };
const fl = [""];
fl.push("## 위험 신호 안내 (실제 문제가 있는 가상 인물 기준)"); fl.push("");
fl.push("| 신호 | 해당 인원 | 정밀 리포트에서 안내 | 핵심 검사만 했을 때 안내 |\n|---|---:|---:|---:|");
for (const [id, label] of Object.entries(FLAG_KO)) {
  const rs = rows.filter((r) => r.score.flags.includes(id));
  const d = rs.filter((r) => r.deep), q = rs.filter((r) => !r.deep);
  const hit = (xs) => xs.length ? pct(xs.filter((r) => !r.score.missed.includes(id)).length / xs.length) : "-";
  fl.push(`| ${label} | ${rs.length} | ${hit(d)} (${d.length}명) | ${hit(q)} (${q.length}명) |`);
}
console.log(fl.join("\n"));
