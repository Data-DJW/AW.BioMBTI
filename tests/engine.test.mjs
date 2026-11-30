import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../public/js/engine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (n) => JSON.parse(readFileSync(join(root, "public/data/hbti", n + ".json"), "utf8"));
const data = {
  bio: load("questions.bio"), core: load("questions.core"), followups: load("questions.followups"),
  types: load("types"), insights: load("insights"), recs: load("recommendations"),
  safety: load("safety"), summary: load("summary")
};
const T = E.parseTime;
const NOV = new Date(2026, 10, 30);
const JUL = new Date(2026, 6, 15);

/** 기본 답변(직장인 사무직, 23:30~07:00 / 00:30~09:00) */
function base(over = {}) {
  return {
    sex: "m", age: "30", body: true, height: 175, weight: 70,
    bed_w: T("23:30"), wake_w: T("07:00"), bed_f: T("00:30"), wake_f: T("09:00"),
    job: "employee", job_sub: "office",
    c1: T("08:30"), c2: "early_pm", c3: "bit", c4: "awake",
    c5: "30m", c6: "sometimes", c7: "short", c8: "work",
    c9: "3-4", c10: "20-40", c11: "8-10", c12: "1",
    c13: "2-4", c14: "1", c15: "2-3", c16: "1",
    r1: "15-30", r2: "0-1", r3: "sometimes", r4: "half",
    ...over
  };
}

/* ---- 자정을 넘기는 시각 ---- */

test("수면시간·중간점: 23:30, 01:30, 03:00 취침", () => {
  assert.equal(E.sleepDuration(T("23:30"), T("07:00")), 450);
  assert.equal(E.midSleep(T("23:30"), 450), T("03:15"));
  assert.equal(E.sleepDuration(T("01:30"), T("08:30")), 420);
  assert.equal(E.midSleep(T("01:30"), 420), T("05:00"));
  assert.equal(E.sleepDuration(T("03:00"), T("11:00")), 480);
  assert.equal(E.midSleep(T("03:00"), 480), T("07:00"));
  // 21:00 → 05:00 은 중간점 01:00
  assert.equal(E.midSleep(T("21:00"), 480), T("01:00"));
});

test("SJL·MSFsc: 평일 23:30~07:00, 주말 01:30~10:00", () => {
  const s = E.sleepMetrics({ bed_w: T("23:30"), wake_w: T("07:00"), bed_f: T("01:30"), wake_f: T("10:00") });
  assert.equal(s.SD_w, 7.5);
  assert.equal(s.SD_f, 8.5);
  assert.equal(s.SJL, 2.5);
  assert.equal(E.fmtTime(s.MSFsc), "05:15"); // 05:45 − (8.5−7.5)/2h
  assert.ok(Math.abs(s.SD_avg - (7.5 * 5 + 8.5 * 2) / 7) < 1e-9);
});

test("평일은 자정 전, 주말은 자정 후 취침도 SJL이 맞다", () => {
  const s = E.sleepMetrics({ bed_w: T("22:30"), wake_w: T("06:30"), bed_f: T("02:00"), wake_f: T("10:00") });
  assert.equal(s.SJL, 3.5);
  assert.ok(s.SJL_signed > 0);
});

test("주말에 더 일찍 자는 경우: SJL은 양수, 방향은 '일찍'", () => {
  const a = E.analyze(base({ bed_w: T("00:00"), wake_w: T("08:00"), bed_f: T("22:00"), wake_f: T("06:00") }), data, NOV);
  assert.equal(a.facts.SJL, 2);
  assert.equal(a.facts.SJL_signed, -2);
  assert.equal(a.facts.SJL_dir_word, "일찍");
  // 주말 수면이 더 짧으면 MSFsc 보정 없음
  assert.equal(a.facts.MSFsc, a.facts.MSF);
});

test("카페인 마감: 자정을 넘는 취침에서도 6시간 계산", () => {
  assert.equal(E.caffeineGapHours(T("01:00"), T("20:00")), 5);
  assert.equal(E.caffeineGapHours(T("23:00"), T("15:00")), 8);
  assert.equal(E.caffeineGapHours(T("23:00"), T("00:00")), -1);
  const a = E.analyze(base({ bed_w: T("01:00"), f_caffeine: T("20:00") }), data, NOV);
  assert.equal(a.facts.caffeine_late, true);
  assert.equal(a.facts.caffeine_cutoff, "저녁 7:00");
});

/* ---- 유형 ---- */

test("기본 답변으로 4글자 코드와 0~100 축 점수가 나온다", () => {
  const r = E.buildResult(base(), data, NOV);
  assert.match(r.code, /^[LO][SW][MC][BG]$/);
  for (const v of Object.values(r.axes)) assert.ok(v >= 0 && v <= 100);
  assert.ok(r.recovery >= 0 && r.recovery <= 100);
  assert.ok(data.types.types[r.code]);
});

test("16유형 모두 정의되어 있고 메이트도 실제 유형이다", () => {
  const codes = [];
  for (const a of "LO") for (const b of "SW") for (const c of "MC") for (const d of "BG") codes.push(a + b + c + d);
  for (const c of codes) {
    const t = data.types.types[c];
    assert.ok(t, c);
    assert.ok(data.types.types[t.mate], `${c} mate`);
    assert.ok(data.recs.items[t.lever], `${c} lever ${t.lever}`);
  }
});

test("모든 축이 경계값(45~55)인 경우", () => {
  const a = E.analyze(base({
    bed_w: T("23:00"), wake_w: T("07:00"), bed_f: T("00:00"), wake_f: T("08:00"), // SJL 1h, MSFsc 04:00
    c1: T("08:30"), c2: "late_pm", c3: "hard", c4: "sleepy",
    c5: "30m", c6: "often", c7: "short", c8: "work",
    c9: "3-4", c10: "20-40", c11: "<4", c12: "1",
    c13: "2-4", c14: "1", c15: "2-3", c16: "1"
  }), data, NOV);
  for (const k of ["clock", "rhythm", "move", "fuel"]) {
    assert.ok(a.axes[k] >= 45 && a.axes[k] <= 55, `${k}=${a.axes[k]}`);
    assert.equal(a.border[k], true, k);
  }
});

test("교대근무자: 리듬은 W, 핵심 행동은 교대근무 앵커, 기상 고정류는 빠진다", () => {
  const ans = base({ job_sub: "shift", shift_type: "night", c5: "same", c6: "no", c7: "rare", c8: "shift",
    bed_w: T("23:00"), wake_w: T("07:00"), bed_f: T("23:00"), wake_f: T("07:00") });
  const r = E.buildResult(ans, data, NOV);
  assert.equal(r.letters.rhythm, "W");
  assert.ok(r.axes.rhythm <= 40);
  assert.equal(r.shift, true);
  assert.equal(r.plan.core.id, "shift_anchor");
  assert.match(r.plan.core.action, /퇴근길/);
  assert.ok(r.plan.supports.every((s) => s.group !== "wake"));
  assert.ok(r.insights.some((i) => i.id === "shift_mode"));
  assert.ok(!r.insights.some((i) => i.id === "sleep_regularity"));
});

test("일찍 자고 규칙적이고 잘 움직이고 잘 먹으면 LSMB", () => {
  const r = E.buildResult(base({
    bed_w: T("22:00"), wake_w: T("05:30"), bed_f: T("22:00"), wake_f: T("06:00"),
    c1: T("06:00"), c2: "am", c3: "easy", c4: "asleep",
    c5: "same", c6: "no", c7: "rare", c8: "none",
    c9: "5+", c10: "40+", c11: "<4", c12: "2+",
    c13: "5+", c14: "2+", c15: "0-1", c16: "2+"
  }), data, NOV);
  assert.equal(r.code, "LSMB");
  assert.equal(r.plan.core.id, "keep_strength");
});

/* ---- 인사이트 / 플랜 ---- */

test("사회적 시차 인사이트와 비유", () => {
  const r = E.buildResult(base({ bed_f: T("02:00"), wake_f: T("10:30") }), data, NOV);
  const sj = r.insights.find((i) => i.id === "social_jetlag");
  assert.ok(sj);
  assert.match(sj.text, /방콕|뉴델리/);
  assert.equal(r.top[0].id, "social_jetlag");
});

test("미리보기 인사이트는 Bio만으로 나온다", () => {
  const p = E.previewInsight({ sex: "m", age: "30", bed_w: T("23:00"), wake_w: T("07:00"), bed_f: T("02:00"), wake_f: T("10:00") }, data, NOV);
  assert.equal(p.id, "social_jetlag");
  const p2 = E.previewInsight({ sex: "m", age: "30", bed_w: T("23:00"), wake_w: T("07:00"), bed_f: T("23:00"), wake_f: T("07:00") }, data, NOV);
  assert.equal(p2.id, "chronotype_mid");
});

test("모든 플랜 행동은 템플릿 변수가 채워진다", () => {
  const r = E.buildResult(base(), data, NOV);
  for (const x of [r.plan.core, ...r.plan.supports, r.plan.food.add, r.plan.food.reduce]) {
    assert.ok(x.action.length > 10);
    assert.doesNotMatch(x.action, /\{\w+\}/);
    assert.ok(["A", "B", "C"].includes(x.grade));
  }
  assert.equal(r.plan.supports.length, 2);
  for (const i of r.insights) assert.doesNotMatch(i.text, /\{\w+\}|undefined/);
});

test("칭찬은 최소 2개, 바꾸면 좋은 것은 최대 3개", () => {
  const r = E.buildResult(base(), data, NOV);
  assert.ok(r.strengths.length >= 2 && r.strengths.length <= 3);
  assert.ok(r.improvements.length >= 1 && r.improvements.length <= 3);
});

test("비타민D 위험은 겨울에만", () => {
  const ans = base({ sex: "f", age: "20", f_sun: "none", f_meds: "none" });
  assert.ok(E.buildResult(ans, data, NOV).insights.some((i) => i.id === "vitamin_d_risk"));
  assert.ok(!E.buildResult(ans, data, JUL).insights.some((i) => i.id === "vitamin_d_risk"));
});

/* ---- 영양제 안전 게이트 ---- */

test("영양제 게이트: 10대", () => {
  const r = E.buildResult(base({ age: "10", age14: "yes", f_sun: "none", f_meds: "none" }), data, NOV);
  assert.equal(r.supplements.status, "gated");
});

test("영양제 게이트: 약 복용 / 임신·수유", () => {
  for (const m of ["meds", "pregnant", "both"]) {
    const r = E.buildResult(base({ f_sun: "none", f_fish: "rare", f_meds: m }), data, NOV);
    assert.equal(r.supplements.status, "gated", m);
  }
});

test("영양제: 조건 충족 시 최대 2개, 철분은 추천하지 않고 검사 안내만", () => {
  const r = E.buildResult(base({ sex: "f", f_sun: "none", f_fish: "rare", f_period: "yes", f_meds: "none" }), data, NOV);
  assert.equal(r.supplements.status, "ok");
  assert.deepEqual(r.supplements.items.map((s) => s.id), ["vitamin_d", "omega3"]);
  assert.ok(r.supplements.notes.some((n) => n.id === "iron_check"));
  assert.ok(!r.supplements.items.some((s) => /철분/.test(s.name)));
});

test("심화 전에는 영양제 대신 심화 안내", () => {
  const r = E.buildResult(base(), data, NOV);
  assert.equal(r.supplements.status, "need_deep");
  assert.ok(r.sections.includes("deep"));
});

/* ---- 상담 권유 ---- */

test("수면무호흡 신호면 상담 권유가 플랜보다 먼저", () => {
  const r = E.buildResult(base({ f_snore: "yes", f_dozing: "yes", f_meds: "none" }), data, NOV);
  assert.ok(r.safety.some((s) => s.id === "sleep_apnea"));
  assert.ok(r.sections.indexOf("safety") < r.sections.indexOf("plan"));
});

test("기분 신호면 상담 전화번호 안내", () => {
  const r = E.buildResult(base({ r3: "often", f_mood: "yes", f_meds: "none" }), data, NOV);
  const s = r.safety.find((x) => x.id === "mood");
  assert.ok(s);
  assert.ok(s.contacts.some((c) => c.tel === "109"));
});

test("수면 5시간 미만이면 수면 클리닉 권유", () => {
  const r = E.buildResult(base({ bed_w: T("02:00"), wake_w: T("06:30"), bed_f: T("02:00"), wake_f: T("07:00") }), data, NOV);
  assert.ok(r.safety.some((s) => s.id === "short_sleep"));
});

test("저체중이면 식사·영양제 조언을 숨긴다", () => {
  const r = E.buildResult(base({ height: 170, weight: 45, f_sun: "none", f_meds: "none" }), data, NOV);
  assert.ok(r.safety.some((s) => s.id === "low_weight"));
  assert.equal(r.plan.food, null);
  assert.equal(r.supplements.status, "hidden");
  assert.ok(r.plan.supports.every((s) => s.category !== "food"));
  assert.ok(r.improvements.every((s) => !["protein", "veg", "late"].includes(s.id)));
});

test("상담 권유가 없으면 safety 섹션도 없다", () => {
  const r = E.buildResult(base(), data, NOV);
  assert.ok(!r.sections.includes("safety"));
});

/* ---- 꼬리 질문 ---- */

test("꼬리 질문: 최대 12개, 복용약 문항은 항상 마지막", () => {
  const ans = base({ sex: "f", r3: "always", c9: "0", c10: "none", c13: "0-1", c8: "social",
    bed_w: T("01:30"), wake_w: T("06:30") });
  const asked = [];
  for (let i = 0; i < 30; i++) {
    const q = E.nextFollowup(ans, data, NOV);
    if (!q) break;
    asked.push(q.id);
    ans[q.id] = q.type === "time" ? T("15:00") : (q.id === "f_alcohol" ? "4+" : q.id === "f_coping" ? "alcohol" : q.options[0].value);
  }
  assert.ok(asked.length <= 12, String(asked.length));
  assert.equal(asked.at(-1), "f_meds");
  assert.equal(new Set(asked).size, asked.length);
});

test("꼬리 질문 2단계: 술 횟수 → 양", () => {
  const ans = base({ c8: "social" });
  let q;
  while ((q = E.nextFollowup(ans, data, NOV)) && q.id !== "f_alcohol") ans[q.id] = q.type === "time" ? -1 : q.options[q.options.length - 1].value;
  assert.equal(q.id, "f_alcohol");
  ans.f_alcohol = "4+";
  while ((q = E.nextFollowup(ans, data, NOV)) && q.id !== "f_alcohol_amt" && !q.final) ans[q.id] = q.options[q.options.length - 1].value;
  assert.equal(q.id, "f_alcohol_amt");
});

test("Bio 꼬리 답 정리: 직업을 바꾸면 교대근무 답이 지워진다", () => {
  const out = E.pruneAnswers({ job: "student", job_sub: "shift", shift_type: "night", exam_gap: "big" }, data);
  assert.equal(out.job_sub, undefined);
  assert.equal(out.shift_type, undefined);
  assert.equal(out.exam_gap, "big");
});

/* ---- 재검사 / 공유 ---- */

test("재검사 비교: 가장 많이 개선된 숫자", () => {
  const prev = { version: "core-1", code: "OWCG", axes: { clock: 30, rhythm: 20, move: 30, fuel: 40 }, metrics: { SJL: 2.1, exMin: 0, recovery: 40, SD_avg: 6.5 }, season: "winter" };
  const cur = { version: "core-1", code: "OSCG", axes: { clock: 35, rhythm: 60, move: 35, fuel: 42 }, metrics: { SJL: 0.8, exMin: 30, recovery: 45, SD_avg: 7 }, season: "spring" };
  const c = E.compareResults(prev, cur);
  assert.equal(c.highlight.key, "SJL");
  assert.equal(c.codeChanged, true);
  assert.equal(c.seasonChanged, true);
  assert.equal(E.compareResults({ ...prev, version: "core-0" }, cur), null);
});

test("친구 비교 링크 인코딩/디코딩 (민감정보 없음)", () => {
  const r = E.buildResult(base(), data, NOV);
  const s = E.encodeVs(r);
  const p = E.parseVs(s);
  assert.equal(p.code, r.code);
  assert.deepEqual(p.axes, r.axes);
  assert.doesNotMatch(s, /175|70\b/);
  assert.equal(E.parseVs("XXXX.1.2.3.4.0"), null);
  assert.equal(E.parseVs("LSMB.1.2.3.400.0"), null);
});

/* ---- 원칙 ---- */

test("코드와 UI에 'MBTI'라는 단어가 없다 (Firebase 프로젝트 ID 제외)", () => {
  const walk = (d) => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  for (const p of walk(join(root, "public"))) {
    if (p.endsWith("firebase-config.js")) continue;
    assert.doesNotMatch(readFileSync(p, "utf8"), /mbti/i, p);
  }
});

test("질병 예측 표현을 쓰지 않는다", () => {
  const text = JSON.stringify([data.insights, data.recs, data.summary, data.types]);
  assert.doesNotMatch(text, /당뇨 위험|위험 증가|\d+% 증가|살 빼|체중 감량|칼로리/);
});

/* ---- 문구 ---- */

test("화면용 시각 표기", () => {
  assert.equal(E.fmtKo(T("00:00")), "자정");
  assert.equal(E.fmtKo(T("00:30")), "밤 12:30");
  assert.equal(E.fmtKo(T("01:30")), "새벽 1:30");
  assert.equal(E.fmtKo(T("07:00")), "오전 7:00");
  assert.equal(E.fmtKo(T("12:40")), "낮 12:40");
  assert.equal(E.fmtKo(T("15:00")), "오후 3:00");
  assert.equal(E.fmtKo(T("19:30")), "저녁 7:30");
  assert.equal(E.fmtKo(T("23:30")), "밤 11:30");
});

test("무작위 답변 300세트: 결과 문구에 빈칸·어색한 조사가 없다", () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const pickOpt = (q) => q.type === "time"
    ? (q.none_option && rnd(4) === 0 ? -1 : E.timeOptions(q.range[0], q.range[1])[rnd(E.timeOptions(q.range[0], q.range[1]).length)])
    : q.options[rnd(q.options.length)].value;
  const bad = /\{\w+\}|undefined|NaN|null|이\(가\)|\(으\)로|요이에요|요예요|요이|\.\.|  |, \.|^\s|\s$/;
  for (let i = 0; i < 300; i++) {
    const ans = { body: "given", height: 150 + rnd(40), weight: 45 + rnd(50) };
    for (const q of data.bio.questions) if (q.type !== "body" && E.evalCond(q.show_if, ans)) ans[q.id] = pickOpt(q);
    if (ans.age14 === "no") ans.age14 = "yes";
    for (const q of data.core.questions) ans[q.id] = pickOpt(q);
    let q;
    while ((q = E.nextFollowup(ans, data, i % 2 ? NOV : JUL))) ans[q.id] = pickOpt(q);
    const r = E.buildResult(ans, data, i % 2 ? NOV : JUL);
    const texts = [
      r.type.nickname, r.type.desc, ...r.insights.map((x) => x.text), ...r.patterns,
      ...r.strengths.map((x) => x.text), ...r.improvements.map((x) => x.text),
      r.plan.core.title, r.plan.core.action, ...r.plan.supports.flatMap((x) => [x.title, x.action]),
      ...(r.plan.food ? [r.plan.food.add.action, r.plan.food.reduce.action] : [])
    ];
    for (const t of texts) assert.doesNotMatch(t, bad, `${JSON.stringify(t)}`);
  }
});
