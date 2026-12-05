// 가상 독자 검사: 나이·성별·소득이 다른 가상 인물이 실제로 보게 되는 문항과 결과 문장을 모아
// 그 사람이 모를 법한 말, 긴 문장, 깨진 조사, AI 말투가 몇 번 나오는지 센다.
// 사용법: node tests/tone/readers.mjs [칸당 인원=20] [시드=1]
import * as E from "../../public/js/engine.js";
import { data } from "../sim/run.mjs";
import { AGES, SEXES, INCOMES, INCOME_KO, makePersona, answerAs, rng } from "../sim/persona.mjs";
import { RULES } from "./lint.mjs";

const NOW = new Date(2026, 11, 5);
const AGE_KO = { 10: "10대", 20: "20대", 30: "30대", 40: "40대", 50: "50대", 60: "60대+" };
// 나이 든 독자가 설명 없이 보면 어려운 외래어·운동 이름 (괄호 설명이 붙으면 통과)
const ELDER_HARD = ["스쿼트", "플랭크", "푸시업", "브릿지", "버드독", "디카페인", "그릭요거트", "인터벌"];
// 10대가 어려워할 한자어 (10대에게 보이면 셈)
const TEEN_HARD = ["공복혈당", "중성지방", "대사", "고위험", "절주", "체질량지수", "주치의"];
const ACRONYM = /(?<![(A-Z])\b[A-Z]{2,}\b(?!\s?\(|\)| 콜레스테롤)/g;
// 깨진 조사·문장
const BROKEN = [
  [/\d+(분|시간|잔|번|일|명|개월|년|mg|kg)(가|를|는)(?![가-힣])/, "조사(받침)"],
  [/\d+(회|개|%|시|cm|ml)(이|을|은)(?![가-힣])/, "조사(받침 없음)"],
  [/[가-힣]  +[가-힣]|\s[.,]|\.\.(?!\.)|요요|을를|\(으\)|\{|\}|undefined|NaN|null/, "깨진 문장"],
];
const OK_AFTER = (t, w) => new RegExp(`${w}\\s?\\(|\\(${w}\\)|${w}\\)`).test(t); // 괄호로 설명됨

function seenTexts(ans, r) {
  const out = [];
  const qs = [...data.bio.questions, ...data.core.questions, ...data.modules.modules.flatMap((m) => m.questions || [])];
  for (const q of qs) if (q.id in ans) {
    out.push(q.prompt, q.hint, ...(q.options || []).map((o) => o.label));
    const pick = (q.options || []).find((o) => o.value === ans[q.id]);
    if (pick?.react) out.push(pick.react);
  }
  const walk = (v, k) => {
    if (typeof v === "string") { if (/[가-힣]/.test(v) && !/^(id|value|domain|group|code|source|url)$/.test(k)) out.push(v); return; }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, k));
    if (v && typeof v === "object") for (const [kk, x] of Object.entries(v)) if (!/^(answers|facts|sources?|refs?)$/.test(kk)) walk(x, kk);
  };
  walk(r, "");
  return [...new Set(out.filter(Boolean))];
}

export function readers({ perCell = 20, seed = 1 } = {}) {
  const rows = [];
  const issues = [];
  let n = 0;
  for (const age of AGES) for (const sex of SEXES) for (const income of INCOMES) for (let i = 0; i < perCell; i++) {
    const s = seed * 7000003 + (n++) * 37 + 11;
    const P = makePersona(s, { age, sex, income });
    const deep = rng(s + 3).u() < 0.7;
    const ans = answerAs(P, data, { deep, noiseSeed: 2, now: NOW });
    const r = E.buildResult(ans, data, NOW);
    const texts = seenTexts(ans, r);
    let hard = 0, ai = 0, broken = 0, longS = 0, sents = 0, chars = 0;
    const words = [];
    const explained = new Set([...ELDER_HARD, ...TEEN_HARD].filter((w) => texts.some((t) => OK_AFTER(t, w))));
    for (const t of texts) {
      for (const [re, why] of RULES) { const m = t.match(re); if (m) { ai++; words.push(m[0]); issues.push({ age, sex, income, kind: why, m: m[0], t }); } }
      for (const [re, why] of BROKEN) { const m = t.match(re); if (m) { broken++; issues.push({ age, sex, income, kind: why, m: m[0], t }); } }
      const list = age === "60" ? ELDER_HARD : age === "10" ? TEEN_HARD : [];
      for (const w of list) if (t.includes(w) && !explained.has(w)) { hard++; words.push(w); }
      for (const m of t.match(ACRONYM) || []) if (!["HBTI", "PDF", "WHO", "TV", "CT", "OK", "HPV", "AST", "ALT", "SNS"].includes(m)) { hard++; words.push(m); }
      for (const sn of t.split(/(?<=[.?!])\s+/)) { sents++; chars += sn.length; if (sn.length > 60) longS++; }
    }
    rows.push({ age, sex, income, deep, hard, ai, broken, longS, sents, avgLen: chars / Math.max(1, sents), words });
  }
  return { rows, issues };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { rows, issues } = readers({ perCell: Number(process.argv[2] || 20), seed: Number(process.argv[3] || 1) });
  const grp = (key, label) => {
    const by = {};
    for (const r of rows) (by[key(r)] ||= []).push(r);
    console.log(`\n| ${label} | 인원 | 어려운 말을 1번 이상 본 사람 | 1인당 어려운 말 | AI 말투 | 깨진 문장 | 평균 문장 길이 | 60자 넘는 문장 |`);
    console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const [k, v] of Object.entries(by)) {
      const avg = (f) => v.reduce((a, r) => a + f(r), 0) / v.length;
      console.log(`| ${k} | ${v.length} | ${Math.round(100 * avg((r) => (r.hard > 0 ? 1 : 0)))}% | ${avg((r) => r.hard).toFixed(2)} | ${avg((r) => r.ai).toFixed(2)} | ${avg((r) => r.broken).toFixed(2)} | ${avg((r) => r.avgLen).toFixed(1)}자 | ${avg((r) => r.longS).toFixed(1)} |`);
    }
  };
  grp((r) => AGE_KO[r.age], "나이");
  grp((r) => (r.sex === "m" ? "남성" : "여성"), "성별");
  grp((r) => INCOME_KO[r.income], "소득");
  const w = {};
  for (const r of rows) for (const x of r.words) w[x] = (w[x] || 0) + 1;
  console.log("\n자주 걸린 말:", JSON.stringify(Object.entries(w).sort((a, b) => b[1] - a[1]).slice(0, 20)));
  const k = {};
  for (const x of issues) { const kk = x.kind + " · " + x.m; if (!k[kk]) k[kk] = { n: 0, t: x.t }; k[kk].n++; }
  for (const [kk, v] of Object.entries(k).sort((a, b) => b[1].n - a[1].n).slice(0, 15)) console.log(`  ${v.n}× ${kk} :: ${v.t.slice(0, 90)}`);
  process.exit(issues.some((x) => !/긴 문장/.test(x.kind)) ? 1 : 0);
}
