import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../public/js/engine.js";
import { simulate } from "./sim/run.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (n) => JSON.parse(readFileSync(join(root, "public/data/hbti", n + ".json"), "utf8"));
const data = {
  bio: load("questions.bio"), core: load("questions.core"), modules: load("modules"),
  types: load("types"), insights: load("insights"), recs: load("recommendations"),
  safety: load("safety"), summary: load("summary"), labs: load("labs"), screenings: load("screenings"), cohort: load("cohort"), lifestage: load("lifestage")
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
    c2: "early_pm", c4: "awake",
    c5: "30m", c6: "sometimes", c7: "short", c8: "work",
    c9: "3-4", c10: "20-40", d_walk: "15-30", c11: "8-10", c12: "1",
    c13: "2-4", c14: "1", c15: "2-3", c16: "1", d_water: "4-6", f_alcohol: "<=1",
    r1: "15-30", r2: "0-1", r3: "sometimes", r4: "half",
    f_mood: "no", d_anxiety: "some", d_social: "yes",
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
  assert.match(r.code, /^[SW][MC][BG][RT]$/);
  for (const v of Object.values(r.axes)) assert.ok(v >= 0 && v <= 100);
  assert.ok(r.recovery >= 0 && r.recovery <= 100);
  assert.ok(data.types.types[r.code]);
});

test("16유형 모두 정의되어 있고 메이트도 실제 유형이다", () => {
  const codes = [];
  for (const a of "SW") for (const b of "MC") for (const c of "BG") for (const d of "RT") codes.push(a + b + c + d);
  assert.deepEqual(Object.keys(data.types.types).sort(), [...codes].sort());
  for (const c of codes) {
    const t = data.types.types[c];
    assert.ok(t, c);
    assert.ok(data.types.types[t.mate], `${c} mate`);
    assert.ok(data.recs.items[t.lever], `${c} lever ${t.lever}`);
  }
});

test("모든 축이 경계값(45~55)인 경우", () => {
  const a = E.analyze(base({
    bed_w: T("00:00"), wake_w: T("06:00"), bed_f: T("01:00"), wake_f: T("07:00"), // SJL 1h, 6시간 수면
    c2: "late_pm", c4: "sleepy",
    c5: "1h", c6: "often", c7: "short", c8: "work", r1: "15-30", r2: "2-3", r4: "half",
    c9: "3-4", c10: "20-40", c11: "6-8", c12: "1", d_walk: "15-30",
    c13: "2-4", c14: "1", c15: "2-3", c16: "1", d_water: "4-6", f_alcohol: "<=1", smoke: "none",
    r3: "sometimes", f_mood: "no", d_anxiety: "half", d_social: "no"
  }), data, NOV);
  for (const k of E.AXES) {
    assert.ok(a.axes[k] >= 45 && a.axes[k] <= 55, `${k}=${a.axes[k]}`);
    assert.equal(a.border[k], true, k);
  }
});

test("교대근무자: 시간은 W, 핵심 행동은 교대근무 앵커, 기상 고정류는 빠진다", () => {
  const ans = base({ job_sub: "shift", shift_type: "night", c5: "same", c6: "no", c7: "rare", c8: "shift",
    bed_w: T("23:00"), wake_w: T("07:00"), bed_f: T("23:00"), wake_f: T("07:00") });
  const r = E.buildResult(ans, data, NOV);
  assert.equal(r.letters.time, "W");
  assert.ok(r.axes.time <= 40);
  assert.equal(r.shift, true);
  assert.equal(r.plan.core.id, "shift_anchor");
  assert.match(r.plan.core.action, /퇴근길/);
  assert.ok(r.plan.supports.every((s) => s.group !== "wake"));
  assert.ok(r.insights.some((i) => i.id === "shift_mode"));
  assert.ok(!r.insights.some((i) => i.id === "sleep_regularity"));
});

test("규칙적이고 잘 움직이고 잘 먹고 마음이 편하면 SMBR, 몸 시계는 배지로 따로", () => {
  const r = E.buildResult(base({
    bed_w: T("22:00"), wake_w: T("05:30"), bed_f: T("22:00"), wake_f: T("06:00"),
    c2: "am", c4: "asleep",
    c5: "same", c6: "no", c7: "rare", c8: "none", r1: "<15", r2: "0-1", r4: "most",
    c9: "5+", c10: "40+", c11: "<4", c12: "2+",
    c13: "5+", c14: "2+", c15: "0-1", c16: "2+", d_water: "7+", f_alcohol: "none", smoke: "none",
    r3: "rare", f_mood: "no", d_anxiety: "rare", d_social: "yes"
  }), data, NOV);
  assert.equal(r.code, "SMBR");
  assert.equal(r.facts.chrono, "L");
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

test("영양제 게이트: 약 복용 / 임신·수유 / 치료 중인 질환", () => {
  const cases = [{ f_meds: "meds" }, { sex: "f", age: "30", pregnant: "pregnant", f_meds: "none" }, { sex: "f", age: "30", pregnant: "nursing", f_meds: "none" }, { dx: ["htn"], f_meds: "none" }];
  for (const c of cases) {
    const r = E.buildResult(base({ f_sun: "none", f_fish: "rare", ...c }), data, NOV);
    assert.equal(r.supplements.status, "gated", JSON.stringify(c));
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
  assert.ok(r.sections.indexOf("safety") < r.sections.indexOf("missions"));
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

/** 정밀 문항 자동 응답 (선택지 picker로) */
function answerDetail(ans, pick, now = NOV) {
  const asked = [];
  for (let i = 0; i < 100; i++) {
    const q = E.nextDetail(ans, data, now);
    if (!q) break;
    asked.push(q.id);
    ans[q.id] = pick(q);
  }
  return asked;
}
const firstOpt = (q) => q.type === "time" ? T("15:00") : q.type === "number" ? -1 : q.type === "labs" ? "skip" : q.type === "multi" ? [q.options[0].value] : q.options[0].value;

test("정밀 문항: 6개 영역 순서대로, 복용약 문항은 마지막", () => {
  const ans = base({ sex: "f", c9: "0", c10: "none", c13: "0-1" });
  const asked = answerDetail(ans, firstOpt);
  assert.equal(asked.at(-1), "f_meds");
  assert.equal(new Set(asked).size, asked.length);
  const mods = asked.map((id) => E.detailQuestions(data).find((q) => q.id === id).module);
  const order = data.modules.modules.map((m) => m.id);
  for (let i = 1; i < mods.length; i++) assert.ok(order.indexOf(mods[i]) >= order.indexOf(mods[i - 1]), asked[i]);
  assert.ok(asked.includes("f_noex") && asked.includes("f_bf_reason") && asked.includes("f_period"));
  assert.ok(asked.length >= 35 && asked.length <= 50, String(asked.length));
});

test("정밀 문항 2단계: 술을 마시면 양과 과음 빈도를 묻는다", () => {
  const ans = base({ f_alcohol: "2-3" });
  answerDetail(ans, firstOpt);
  assert.ok("f_alcohol_amt" in ans && "d_binge" in ans);
  const ans2 = base({ f_alcohol: "none" });
  answerDetail(ans2, firstOpt);
  assert.ok(!("f_alcohol_amt" in ans2) && !("d_binge" in ans2));
});

test("검진 수치를 넣겠다고 하면 수치 입력 화면이 나온다", () => {
  const ans = base();
  const asked = answerDetail(ans, (q) => q.id === "d_labs_have" ? "yes" : firstOpt(q));
  assert.ok(asked.includes("labs"));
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
    if (/\.(png|jpg|ico)$/.test(p)) continue;
    // Firebase 프로젝트 ID가 들어간 대표 주소(aw-personal-bio-mbti.web.app)는 바꿀 수 없어서 제외
    assert.doesNotMatch(readFileSync(p, "utf8").replace(/aw-personal-bio-mbti/g, ""), /mbti/i, p);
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
  const pickOpt = (q, ans) => {
    if (q.type === "time") return q.none_option && rnd(4) === 0 ? -1 : E.timeOptions(q.range[0], q.range[1])[rnd(E.timeOptions(q.range[0], q.range[1]).length)];
    if (q.type === "number") return rnd(2) ? 60 + rnd(60) : -1;
    if (q.type === "multi") {
      const excl = q.options.find((o) => o.exclusive);
      const rest = q.options.filter((o) => !o.exclusive);
      if (excl && rnd(3) === 0) return [excl.value];
      const a = rest[rnd(rest.length)].value, b = rest[rnd(rest.length)].value;
      return [...new Set([a, b])];
    }
    if (q.type === "labs") {
      for (const f of data.labs.fields) if (rnd(3)) ans[f.id] = f.min + rnd(Math.min(f.max - f.min, 200));
      return "given";
    }
    return q.options[rnd(q.options.length)].value;
  };
  const bad = /\{\w+\}|undefined|NaN|null|이\(가\)|\(으\)로|요이에요|요예요|요이|\.\.|  |, \.|^\s|\s$/;
  for (let i = 0; i < 300; i++) {
    const ans = { body: "given", height: 150 + rnd(40), weight: 45 + rnd(50) };
    for (const q of data.bio.questions) if (q.type !== "body" && E.evalCond(q.show_if, ans)) ans[q.id] = pickOpt(q, ans);
    if (ans.age14 === "no") ans.age14 = "yes";
    for (const q of data.core.questions) ans[q.id] = pickOpt(q, ans);
    let q;
    if (i % 3) while ((q = E.nextDetail(ans, data, i % 2 ? NOV : JUL))) ans[q.id] = pickOpt(q, ans);
    const r = E.buildResult(ans, data, i % 2 ? NOV : JUL);
    const texts = [
      r.type.nickname, r.type.desc, ...r.insights.map((x) => x.text), ...r.patterns,
      ...r.strengths.map((x) => x.text), ...r.improvements.map((x) => x.text),
      r.plan.core.title, r.plan.core.action, ...r.plan.supports.flatMap((x) => [x.title, x.action]),
      ...(r.plan.food ? [r.plan.food.add.action, r.plan.food.reduce.action] : []),
      ...r.missions.flatMap((m) => [m.title, m.action, m.why, m.goal]),
      ...r.timeline.map((t) => t.label + " " + t.time),
      ...r.peers.map((x) => x.text),
      ...r.domainDetails.flatMap((d) => [...d.findings.map((x) => x.text), ...d.good.map((x) => x.text), ...d.labs.map((x) => x.text)])
    ];
    assert.ok(r.missions.length >= 3 && r.missions.length <= 5, String(r.missions.length));
    const groups = r.missions.flatMap((m) => [m.group, ...(data.recs.items[m.id].also_groups || [])]);
    assert.equal(new Set(groups).size, groups.length, r.missions.map((m) => m.id).join(","));
    for (const t of texts) assert.doesNotMatch(t, bad, `${JSON.stringify(t)}`);
  }
});

test("흡연은 기본 정보에서 물어서 핵심 검사만 해도 금연 미션이 나온다", () => {
  const r = E.buildResult(base({ smoke: "daily" }), data, NOV);
  assert.equal(r.deep, false);
  assert.ok(r.missions.some((m) => m.id === "quit_smoking"), r.missions.map((m) => m.id).join());
  // 예전 답(d_smoke)도 그대로 동작
  assert.equal(E.analyze(base({ smoke: "daily" }), data, NOV).facts.a_d_smoke, "daily");
  assert.ok(!E.detailQueue(base({ smoke: "none" }), data, NOV).some((q) => q.id === "d_smoke"));
});

test("매일 흡연·고위험 음주는 유형 레버보다 먼저(1주차) 둔다", () => {
  const r = E.buildResult(base({ smoke: "daily" }), data, NOV);
  assert.equal(r.missions[0].id, "quit_smoking");
  assert.equal(r.missions[1].id, data.types.types[r.code].lever);
  const d = E.buildResult(fullAnswers({ f_alcohol: "4+" }, (q) => q.id === "f_alcohol_amt" ? "bottle" : firstOpt(q)), data, NOV);
  assert.equal(d.missions[0].id, "alcohol_cut");
  assert.ok(d.insights.some((i) => i.id === "high_risk_drinking"));
  const sometimes = E.buildResult(base({ smoke: "sometimes" }), data, NOV);
  assert.equal(sometimes.missions[0].id, data.types.types[sometimes.code].lever);
});

test("핵심 검사만 해도 위험 신호(r5)를 안내한다", () => {
  const ids = (r5) => E.buildResult(base({ r5 }), data, NOV).safety.map((s) => s.id);
  assert.deepEqual(ids(["none"]), []);
  assert.ok(E.buildResult(base({ r5: ["none"], f_mood: "yes" }), data, NOV).safety.some((s) => s.id === "mood"));
  assert.ok(E.buildResult(base({ r5: ["none"], d_anxiety: "half" }), data, NOV).safety.some((s) => s.id === "mood"));
  assert.ok(ids(["snore_doze"]).includes("sleep_apnea"));
  assert.ok(ids(["pain"]).includes("pain_severe"));
  const eat = E.buildResult(base({ r5: ["eating"] }), data, NOV);
  assert.ok(eat.safety.some((s) => s.id === "eating") && eat.hidden.includes("diet"));
  // 기분·걱정·기댈 사람·술·물은 핵심 질문이라 정밀에서 또 묻지 않는다
  const dq = E.detailQueue(base({ r5: ["none"] }), data, NOV).map((q) => q.id);
  for (const id of E.CORE_MOVED) assert.ok(!dq.includes(id), id);
  const coreIds = data.core.chapters.flatMap((c) => c.items);
  for (const id of E.CORE_MOVED) assert.ok(coreIds.includes(id), id);
});

/* ---- 정밀 리포트 ---- */

function fullAnswers(over = {}, pick = firstOpt) {
  const ans = base(over);
  answerDetail(ans, pick);
  return ans;
}

test("핵심만 답하면 수면·활동만 점수가 나오고, 정밀까지 하면 6개 영역 + 종합 점수", () => {
  const r1 = E.buildResult(base(), data, NOV);
  assert.equal(typeof r1.domains.sleep.score, "number");
  assert.equal(typeof r1.domains.activity.score, "number");
  assert.equal(r1.domains.nutrition.score, null);
  assert.equal(r1.overall, null);
  const r2 = E.buildResult(fullAnswers(), data, NOV);
  for (const d of Object.values(r2.domains)) assert.ok(d.score >= 0 && d.score <= 100, d.id);
  assert.ok(r2.overall >= 0 && r2.overall <= 100);
  assert.ok(r2.sections.includes("dashboard") && r2.sections.includes("domains"));
});

test("30일 미션: 핵심만이면 3개, 정밀이면 3~5개이고 모두 성공 기준과 이유가 있다", () => {
  const r1 = E.buildResult(base(), data, NOV);
  assert.equal(r1.missions.length, 3);
  assert.equal(r1.missions[0].main, true);
  const bad = fullAnswers({}, (q) => q.type === "time" ? T("21:00") : q.type === "number" ? -1 : q.type === "labs" ? "skip" : q.type === "multi" ? [q.options.filter((o) => !o.exclusive).at(-1).value] : q.options[q.options.length - 1].value);
  const r2 = E.buildResult(bad, data, NOV);
  assert.ok(r2.missions.length >= 3 && r2.missions.length <= 5);
  for (const m of r2.missions) { assert.ok(m.goal.length > 1, m.id); assert.ok(m.why.length > 5, m.id); }
});

test("매일 담배를 피우면 금연이 우선순위 상위에 온다", () => {
  const r = E.buildResult(fullAnswers({ smoke: "daily" }), data, NOV);
  assert.ok(r.priorities.slice(0, 3).some((p) => p.id === "quit_smoking"));
  assert.ok(r.missions.some((m) => m.id === "quit_smoking"));
});

test("하루 타임라인: 기상으로 시작해 취침으로 끝나고 시각 순서대로", () => {
  const r = E.buildResult(base({ f_caffeine: T("20:00") }), data, NOV);
  const tl = r.timeline;
  assert.equal(tl[0].label, "일어나기");
  assert.equal(tl.at(-1).label, "잠자리에 들기");
  const since = (t) => E.norm(t - r.facts.t_wake);
  for (let i = 1; i < tl.length; i++) assert.ok(since(tl[i].t) >= since(tl[i - 1].t));
});

test("검진 수치 해석: 혈압·공복혈당·LDL 기준", () => {
  const L = (v) => E.labFacts({ sex: "m", ...v }, {}, data.labs);
  assert.equal(L({ lab_sbp: 118, lab_dbp: 76 }).bp_status, "ok");
  assert.equal(L({ lab_sbp: 125, lab_dbp: 78 }).labs[0].label, "약간 높음");
  assert.equal(L({ lab_sbp: 135, lab_dbp: 78 }).labs[0].label, "조금 높음");
  assert.equal(L({ lab_sbp: 118, lab_dbp: 92 }).bp_status, "see");
  assert.equal(L({ lab_glucose: 99 }).labs[0].status, "ok");
  assert.equal(L({ lab_glucose: 110 }).labs[0].status, "watch");
  assert.equal(L({ lab_glucose: 126 }).labs[0].status, "see");
  assert.equal(L({ lab_ldl: 165 }).labs[0].status, "see");
  assert.equal(L({ lab_hdl: 38 }).labs[0].status, "watch");
});

test("검진 수치는 질병 이름으로 판정하지 않는다 (의료기기 경계)", () => {
  const all = JSON.stringify(data.labs) + JSON.stringify(data.insights) + JSON.stringify(data.safety);
  const labels = [];
  const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === "object") { if (o.status && o.label) labels.push(o.label + " " + (o.text || "")); Object.values(o).forEach(walk); } };
  walk(data.labs);
  for (const l of labels) assert.doesNotMatch(l, /당뇨병|고혈압|대사증후군|진단|공복혈당장애|간질환|이상지질/, l);
  assert.doesNotMatch(all, /진단 기준에 해당|대사증후군 기준에 해당/);
});

test("대사증후군 기준 3개 이상이면 인사이트와 진료 권유", () => {
  const ans = fullAnswers({ sex: "m" }, (q) => q.id === "d_waist" ? 95 : q.id === "d_labs_have" ? "yes" : q.type === "labs" ? "given" : firstOpt(q));
  Object.assign(ans, { lab_tg: 180, lab_hdl: 38, lab_sbp: 132, lab_dbp: 84, lab_glucose: 104 });
  const r = E.buildResult(ans, data, NOV);
  assert.equal(r.facts.mets_count, 5);
  assert.ok(r.insights.some((i) => i.id === "mets"));
  assert.equal(r.domainDetails.find((d) => d.id === "body").labs.length, 4);
});

test("진료가 필요한 검진 수치는 미션보다 먼저 안내", () => {
  const ans = fullAnswers({}, (q) => q.id === "d_labs_have" ? "yes" : q.type === "labs" ? "given" : firstOpt(q));
  Object.assign(ans, { lab_glucose: 140 });
  const r = E.buildResult(ans, data, NOV);
  assert.ok(r.safety.some((s) => s.id === "labs_urgent"));
  assert.ok(r.sections.indexOf("safety") < r.sections.indexOf("missions"));
});

test("통증이 일상에 지장을 주면 진료 먼저", () => {
  const r = E.buildResult(fullAnswers({}, (q) => q.id === "d_pain" ? "daily" : firstOpt(q)), data, NOV);
  assert.ok(r.safety.some((s) => s.id === "pain_severe"));
});

test("비타민D 수치가 충분하면 보충제를 권하지 않는다", () => {
  const pick = (q) => q.id === "f_sun" ? "none" : q.id === "d_labs_have" ? "yes" : q.type === "labs" ? "given" : firstOpt(q);
  const a1 = fullAnswers({}, pick); a1.lab_vitd = 35;
  assert.ok(!E.buildResult(a1, data, NOV).supplements.items.some((s) => s.id === "vitamin_d"));
  const a2 = fullAnswers({}, pick); a2.lab_vitd = 12;
  assert.ok(E.buildResult(a2, data, JUL).supplements.items.some((s) => s.id === "vitamin_d"));
});

test("정밀 답변 저장 항목 수는 보안 규칙 한도(80개) 안이다", () => {
  const ans = fullAnswers({ sex: "f" }, (q) => q.id === "d_labs_have" ? "yes" : q.type === "labs" ? "given" : firstOpt(q));
  for (const f of data.labs.fields) ans[f.id] = f.min + 1;
  const detailKeys = Object.keys(ans).filter(E.isDetailKey);
  assert.ok(detailKeys.length <= 80, String(detailKeys.length));
  const coreKeys = Object.keys(ans).filter((k) => !E.isDetailKey(k));
  assert.ok(coreKeys.length <= 80, String(coreKeys.length));
});

test("모든 행동·인사이트 참조가 실제로 존재한다", () => {
  for (const m of data.modules.modules) for (const a of m.actions) assert.ok(data.recs.items[a.id], a.id);
  for (const i of data.insights.insights) if (i.plan) assert.ok(data.recs.items[i.plan], i.id);
  for (const x of data.summary.improvements) if (x.plan) assert.ok(data.recs.items[x.plan], x.id);
  for (const [id, r] of Object.entries(data.recs.items)) {
    assert.ok(["A", "B", "C"].includes(r.evidence_grade), id);
    assert.ok(r.source && r.goal && r.domain, id);
  }
});

/* ---- 전문가 피드백 반영 ---- */

test("10대는 권장 수면이 8~10시간", () => {
  const teen = E.buildResult(base({ age: "10", age14: "yes", bed_w: T("23:30"), wake_w: T("06:30"), bed_f: T("23:30"), wake_f: T("07:00") }), data, NOV);
  assert.equal(teen.facts.short_sleep, true); // 평균 7.1시간: 성인은 괜찮지만 10대는 부족
  const adult = E.buildResult(base({ bed_w: T("23:30"), wake_w: T("06:30"), bed_f: T("23:30"), wake_f: T("07:00") }), data, NOV);
  assert.equal(adult.facts.short_sleep, false);
  assert.ok(teen.domains.sleep.score < adult.domains.sleep.score);
});

test("운동 위험 신호가 있으면 강도 높은 운동 미션을 빼고 진료 권유를 먼저", () => {
  const ans = base({ ex_flag: "yes", bed_w: T("22:00"), wake_w: T("05:30"), bed_f: T("22:00"), wake_f: T("06:00"),
    c2: "am", c4: "asleep", c5: "same", c6: "no", c7: "rare", c8: "none", r1: "<15", r4: "most",
    c9: "5+", c10: "40+", c11: "<4", c12: "2+", c13: "5+", c14: "2+", c15: "0-1", c16: "2+", d_water: "7+", r3: "rare", d_anxiety: "rare" });
  const r = E.buildResult(ans, data, NOV);
  assert.equal(r.code, "SMBR"); // 원래 핵심 레버는 근력 운동(강도 높음)
  assert.ok(r.safety.some((s) => s.id === "exercise_clearance"));
  assert.ok(r.missions.every((m) => !m.intense), r.missions.map((m) => m.id).join(","));
  assert.notEqual(r.plan.core.id, "keep_strength");
  assert.ok(r.sections.indexOf("safety") < r.sections.indexOf("missions"));
});

test("임신 중이면 몸무게·허리둘레 판정을 빼고 카페인 기준을 낮춘다", () => {
  const ans = fullAnswers({ sex: "f", age: "30", pregnant: "pregnant", height: 160, weight: 70 }, (q) => q.id === "d_waist" ? 95 : q.id === "d_caffeine_cups" ? "3" : firstOpt(q));
  const r = E.buildResult(ans, data, NOV);
  assert.ok(r.safety.some((s) => s.id === "pregnancy"));
  assert.ok(!r.insights.some((i) => i.id === "bmi_range" || i.id === "waist_over"));
  assert.ok(r.insights.some((i) => i.id === "caffeine_amount"));
  assert.match(r.insights.find((i) => i.id === "caffeine_amount").text, /300mg/);
});

test("체중 관련 결과는 상단 인사이트에 올리지 않는다", () => {
  const ans = fullAnswers({ height: 170, weight: 90 }, (q) => q.id === "d_waist" ? 100 : firstOpt(q));
  const r = E.buildResult(ans, data, NOV);
  assert.ok(r.insights.some((i) => i.id === "waist_over" && i.sensitive));
  assert.ok(r.top.every((i) => !i.sensitive));
});

test("마음 영역은 점수 대신 상태로 보여주고 종합 점수에서 뺀다", () => {
  const r = E.buildResult(fullAnswers(), data, NOV);
  assert.equal(r.domains.mind.display, "status");
  assert.equal(r.domains.mind.inOverall, false);
  assert.ok(["여유가 있어요", "조금 지쳐 있어요", "많이 지쳐 있어요"].includes(r.domains.mind.status.label));
  const others = Object.values(r.domains).filter((d) => d.inOverall && d.score !== null).map((d) => d.score);
  assert.equal(r.overall, Math.round(others.reduce((a, b) => a + b, 0) / others.length));
});

test("치료 중인 질환이 있으면 검진 수치 해석이 달라진다", () => {
  const L = (v) => E.labFacts({ sex: "m", ...v }, {}, data.labs);
  assert.equal(L({ lab_ldl: 120 }).labs[0].status, "ok");
  assert.equal(L({ dx: ["dm"], lab_ldl: 120 }).labs[0].status, "watch");
  assert.equal(L({ dx: ["heart"], lab_ldl: 90 }).labs[0].status, "see");
  assert.equal(L({ dx: ["htn"], lab_sbp: 125, lab_dbp: 75 }).labs[0].label, "치료 목표 범위");
  // 고혈압 치료 중이면 대사증후군 혈압 기준은 충족으로 본다
  assert.equal(L({ dx: ["htn"], lab_sbp: 118, lab_dbp: 72 }).mets_count, 1);
});

test("1년 넘은 검진 수치는 다시 확인하라고 안내", () => {
  assert.equal(E.labFacts({ lab_glucose: 95, lab_when: "2y+" }, {}, data.labs).labs_old, true);
  assert.equal(E.labFacts({ lab_glucose: 95, lab_when: "<1y" }, {}, data.labs).labs_old, false);
});

test("미션은 1주차 핵심 하나부터 한 주에 하나씩 열리고, 언제·플랜 B가 있다", () => {
  const r = E.buildResult(fullAnswers({}, (q) => q.type === "time" ? T("21:00") : q.type === "number" ? -1 : q.type === "labs" ? "skip" : q.type === "multi" ? [q.options.filter((o) => !o.exclusive).at(-1).value] : q.options[q.options.length - 1].value), data, NOV);
  assert.equal(r.missions[0].startWeek, 1);
  assert.equal(r.missions[1].startWeek, 2);
  for (let i = 1; i < r.missions.length; i++) assert.ok(r.missions[i].startDay >= r.missions[i - 1].startDay);
  for (const m of r.missions) { assert.ok(m.cue.length > 3, m.id); assert.ok(m.planB.length > 3, m.id); }
});

/* ---- 관심사 맞춤 ---- */

const askedFor = (over, pick = firstOpt) => { const a = base(over); return { ans: a, asked: answerDetail(a, pick) }; };

test("관심사를 고르면 그 챕터가 정밀 리포트 맨 앞에 온다", () => {
  const { asked } = askedFor({ interests: ["fitness", "health"] });
  const mods = asked.map((id) => E.detailQuestions(data).find((q) => q.id === id).module);
  assert.equal(mods[0], "health");
  assert.ok(mods.includes("fitness"));
  assert.ok(mods.indexOf("fitness") < mods.indexOf("sleep"));
  const { asked: none } = askedFor({ interests: ["none"] });
  assert.ok(!none.some((id) => /^(a|h|p)_/.test(id)));
});

test("건강 + 50대 남성: 간 수치·야간뇨를 묻고 생리 질문은 없다", () => {
  const { asked } = askedFor({ sex: "m", age: "50", interests: ["health"] });
  assert.ok(asked.includes("h_liver") && asked.includes("h_nocturia") && asked.includes("h_screen"));
  assert.ok(!asked.includes("h_period") && !asked.includes("h_meno"));
});

test("건강 + 20대 여성: 생리·자궁경부암 검진을 묻고 야간뇨는 없다", () => {
  const { asked } = askedFor({ sex: "f", age: "20", interests: ["health"] });
  assert.ok(asked.includes("h_period") && asked.includes("h_screen"));
  assert.ok(!asked.includes("h_nocturia") && !asked.includes("h_bone"));
});

test("체력 + 60대: 의자 일어나기·한 발 서기를 묻고 푸시업은 묻지 않는다", () => {
  const { asked } = askedFor({ age: "60", interests: ["fitness"] });
  assert.ok(asked.includes("p_chair") && asked.includes("p_balance"));
  assert.ok(!asked.includes("p_pushup"));
});

test("간 수치가 높다고 들었으면 '간 쉬게 하기'가 미션에 들어간다", () => {
  const { ans } = askedFor({ sex: "m", age: "50", interests: ["health"] }, (q) => q.id === "h_liver" ? "yes" : firstOpt(q));
  const r = E.buildResult(ans, data, NOV);
  assert.ok(r.missions.some((m) => m.id === "liver_reset"), r.missions.map((m) => m.id).join(","));
  assert.ok(r.focusDetails.some((d) => d.id === "health" && d.findings.some((x) => x.id === "liver_told")));
});

test("관심사를 고르면 미션 중 최소 하나는 그 관심사에서 나온다", () => {
  for (const it of ["appearance", "health", "fitness"]) {
    const { ans } = askedFor({ interests: [it] }, (q) => q.type === "time" ? T("21:00") : q.type === "number" ? -1 : q.type === "labs" ? "skip" : q.type === "multi" ? [q.options.filter((o) => !o.exclusive).at(-1).value] : q.options[q.options.length - 1].value);
    const r = E.buildResult(ans, data, NOV);
    assert.ok(r.missions.some((m) => m.interest.includes(it)), `${it}: ${r.missions.map((m) => m.id).join(",")}`);
  }
});

test("외모: 먹고 나서 토하거나 굶는다고 하면 상담을 먼저 안내하고 다이어트 조언을 뺀다", () => {
  const pick = (q) => q.id === "a_goal" ? ["shape"] : q.id === "a_diet" ? "skip" : q.id === "a_control" ? "often" : q.id === "a_purge" ? "yes" : firstOpt(q);
  const { ans, asked } = askedFor({ sex: "f", age: "20", interests: ["appearance"] }, pick);
  assert.ok(asked.includes("a_purge"));
  const r = E.buildResult(ans, data, NOV);
  assert.ok(r.safety.some((s) => s.id === "eating"));
  assert.ok(r.missions.every((m) => m.id !== "body_comp" && m.id !== "waist_track"));
  assert.ok(r.sections.indexOf("safety") < r.sections.indexOf("missions"));
});

test("나이·성별별 국가 암검진·예방접종", () => {
  const ids = (over) => E.buildScreenings(E.analyze(base(over), data, NOV).facts, data).map((x) => x.id);
  const f50 = ids({ sex: "f", age: "50" });
  for (const k of ["cervical", "stomach", "breast", "colon", "bone", "zoster"]) assert.ok(f50.includes(k), k);
  assert.ok(!f50.includes("hpv"));
  const m20 = ids({ sex: "m", age: "20" });
  assert.deepEqual(m20, ["hpv_m"]); // 남성에게 '자궁경부암' 이름을 쓰지 않는다
  assert.deepEqual(ids({ sex: "f", age: "20" }).filter((x) => x.startsWith("hpv")), ["hpv"]);
  const m60smoke = ids({ sex: "m", age: "60", d_smoke: "daily" });
  assert.ok(m60smoke.includes("lung") && m60smoke.includes("pneumo") && m60smoke.includes("flu"));
});

test("감마지티피는 남녀 기준이 다르다", () => {
  assert.equal(E.labFacts({ sex: "m", lab_ggt: 50 }, {}, data.labs).labs[0].status, "ok");
  assert.equal(E.labFacts({ sex: "f", lab_ggt: 50 }, {}, data.labs).labs[0].status, "watch");
  assert.equal(E.labFacts({ sex: "m", lab_alt: 40 }, {}, data.labs).labs[0].status, "watch");
});

/* ---- 협업 리뷰(CTO) 수정 확인 ---- */

test("관심사 문항·검진 수치도 정밀 답변으로 분류된다", () => {
  for (const k of E.CORE_MOVED) assert.equal(E.isDetailKey(k), false, k);
  for (const k of ["a_goal", "h_liver", "p_chair", "f_meds", "d_smoke", "n_purge", "lab_alt", "labs"]) assert.equal(E.isDetailKey(k), true, k);
  for (const k of ["c1", "r3", "interests", "dx", "age"]) assert.equal(E.isDetailKey(k), false, k);
});

test("관심사를 해제하면 그 챕터의 답(섭식 선별 포함)이 결과에서 사라진다", () => {
  const pick = (q) => q.id === "a_goal" ? ["shape"] : q.id === "a_diet" ? "skip" : q.id === "a_control" ? "often" : q.id === "a_purge" ? "yes" : firstOpt(q);
  const { ans } = askedFor({ sex: "f", age: "20", interests: ["appearance"] }, pick);
  assert.ok(E.buildResult(ans, data, NOV).safety.some((s) => s.id === "eating"));
  const changed = E.pruneDetail({ ...ans, interests: ["fitness"] }, data, NOV);
  assert.ok(!("a_purge" in changed) && !("a_goal" in changed));
  assert.ok(!E.buildResult(changed, data, NOV).safety.some((s) => s.id === "eating"));
});

test("검진 수치를 건너뛰면 입력했던 수치도 지워진다", () => {
  const ans = { ...base({ d_labs_have: "no" }), lab_alt: 80, lab_when: "<1y" };
  const out = E.pruneDetail(ans, data, NOV);
  assert.ok(!("lab_alt" in out));
});

/* ---- 복수 선택 ---- */

test("복수 선택 문항: 침실 문제는 감점식, 자기 전 활동은 평균으로 점수화", () => {
  const one = E.buildResult(fullAnswers({}, (q) => q.id === "d_room" ? ["light"] : firstOpt(q)), data, NOV);
  const three = E.buildResult(fullAnswers({}, (q) => q.id === "d_room" ? ["light", "noise", "temp"] : firstOpt(q)), data, NOV);
  const good = E.buildResult(fullAnswers({}, (q) => q.id === "d_room" ? ["good"] : firstOpt(q)), data, NOV);
  assert.ok(good.domains.sleep.score > one.domains.sleep.score && one.domains.sleep.score > three.domains.sleep.score);
  const env = three.insights.find((i) => i.id === "room_env");
  assert.match(env.text, /빛·소음·온도/);
  assert.ok(!good.insights.some((i) => i.id === "room_env"));
});

test("술은 핵심 질문에서 모두에게 묻고, 마시는 사람에게만 양을 이어서 묻는다", () => {
  const { asked } = askedFor({ r3: "often", f_alcohol: "<=1" }, (q) => q.id === "f_coping" ? ["eat", "alcohol"] : firstOpt(q));
  assert.ok(asked.includes("f_alcohol_amt"));
  assert.ok(!askedFor({ f_alcohol: "none" }, firstOpt).asked.includes("f_alcohol_amt"));
});

test("복수 선택: 운동 못 하는 이유에 통증이 있으면 통증 맞춤 행동이 우선", () => {
  const ans = fullAnswers({ c9: "0", c10: "none" }, (q) => q.id === "f_noex" ? ["time", "pain"] : firstOpt(q));
  const r = E.resolveRec("move_step", E.analyze(ans, data, NOV).facts, data);
  assert.match(r.title, /아프다면/);
});

test("모든 선택지 문항에 이모지가 있다", () => {
  const qs = E.allQuestions(data).filter((q) => q.options);
  for (const q of qs) for (const o of q.options) assert.ok(o.emoji, `${q.id}:${o.value}`);
});

/* ---- 또래 비교·나이대 포인트 ---- */

test("또래 비교: 40대 남성 폭음, 20대 아침 결식처럼 나이·성별에 맞는 통계가 최대 3개", () => {
  const r = E.buildResult(fullAnswers({ sex: "m", age: "40", f_alcohol: "2-3" }, (q) => q.id === "d_binge" ? "weekly" : firstOpt(q)), data, NOV);
  assert.ok(r.peers.some((p) => p.id === "binge_m40"), r.peers.map((p) => p.id).join(","));
  assert.match(r.peers.find((p) => p.id === "binge_m40").text, /일주일에 1번 넘게 폭음해요/);
  assert.ok(r.peers.length <= 3);
  const r2 = E.buildResult(base({ age: "20", c13: "0-1" }), data, NOV);
  assert.ok(r2.peers.some((p) => p.id === "breakfast_20_skip"));
  for (const p of [...r.peers, ...r2.peers]) assert.ok(p.source.length > 5);
});

test("나이대별 건강 포인트는 모든 나이대에 3개씩", () => {
  for (const a of ["10", "20", "30", "40", "50", "60"]) {
    const st = E.lifeStage({ age: a }, data);
    assert.equal(st.points.length, 3, a);
  }
});

test("영역 리포트마다 쉬운 설명이 있다", () => {
  const r = E.buildResult(fullAnswers(), data, NOV);
  for (const d of r.domainDetails) assert.ok(d.explain?.easy && d.explain?.more, d.id);
});

/* ---- 검색·공유용 정적 파일 ---- */

test("유형 페이지 16개와 미리보기 이미지가 최신 데이터와 맞다", () => {
  const sitemap = readFileSync(join(root, "public/sitemap.xml"), "utf8");
  for (const [code, t] of Object.entries(data.types.types)) {
    const html = readFileSync(join(root, "public/types", `${code}.html`), "utf8");
    assert.ok(html.includes(t.nickname), `${code} 페이지가 오래됐어요. node scripts/build-pages.mjs 를 실행하세요`);
    assert.ok(html.includes(`og/${code}.png`), code);
    assert.ok(statSync(join(root, "public/og", `${code}.png`)).size > 10000, `${code} og 이미지`);
    assert.ok(sitemap.includes(`/types/${code}.html`), code);
  }
  assert.ok(statSync(join(root, "public/og/default.png")).size > 10000);
  const man = JSON.parse(readFileSync(join(root, "public/manifest.json"), "utf8"));
  for (const i of man.icons) assert.ok(statSync(join(root, "public", i.src)).size > 100, i.src);
});

test("메인 페이지에 검색용 메타·구조화 데이터·정적 소개가 있다", () => {
  const html = readFileSync(join(root, "public/index.html"), "utf8");
  for (const k of ['rel="canonical"', 'og:image', '"FAQPage"', '"WebApplication"', 'rel="manifest"', 'types/SMBR.html']) assert.ok(html.includes(k), k);
});

test("가상 인물 360명(나이·성별·소득 36칸 × 10명): 결과 오류 0건", () => {
  const { rows, errors } = simulate({ perCell: 10, seed: 11 });
  assert.equal(rows.length, 360);
  assert.deepEqual(errors.slice(0, 5), []);
  for (const r of rows) assert.deepEqual(r.warns, [], JSON.stringify(r.warns));
});

test("10대가 술을 마신다고 하면 '줄이기'가 아니라 '쉬기'를 권한다", () => {
  const pick = (q) => q.id === "f_alcohol_amt" ? "bottle" : q.id === "d_binge" ? "weekly" : firstOpt(q);
  const r = E.buildResult(fullAnswers({ age: "10", age14: "yes", job: "student", f_alcohol: "2-3" }, pick), data, NOV);
  const txt = [...r.missions.map((m) => m.title + " " + m.action), ...r.insights.map((x) => x.text)].join(" ");
  assert.doesNotMatch(txt, /술[^.]{0,12}(줄여|줄이기|이하)|최대 몇 잔/);
  assert.ok(!r.missions.some((m) => m.id === "drink_limit"));
  assert.ok(r.insights.some((x) => x.id === "teen_drinking"));
  assert.ok(!r.insights.some((x) => ["high_risk_drinking", "binge", "checkup_overdue"].includes(x.id)));
  const cut = r.missions.find((m) => m.id === "alcohol_cut");
  if (cut) assert.equal(cut.title, "술은 지금부터 쉬기");
});

test("무작위 응답 1,000명(경계값 포함): 멈춤·빈칸·금지 표현 0건", async () => {
  const { fuzz } = await import("./sim/fuzz.mjs");
  const r = fuzz({ n: 1000, seed: 3 });
  assert.deepEqual(r.errors.slice(0, 3), []);
});

test("외모 관심사를 안 고른 10~30대 여성에게도 섭식 신호를 한 번 묻는다", () => {
  const q = (over) => E.detailQueue(base({ sex: "f", age: "20", interests: ["health"], ...over }), data, NOV).map((x) => x.id);
  assert.ok(q({}).includes("n_purge"));
  assert.ok(!q({ interests: ["appearance"] }).includes("n_purge"));
  assert.ok(!q({ sex: "m" }).includes("n_purge"));
  assert.ok(!q({ r5: ["eating"] }).includes("n_purge"));
  const r = E.buildResult({ ...base({ sex: "f", age: "20", interests: ["health"] }), n_purge: "yes" }, data, NOV);
  assert.ok(r.safety.some((s) => s.id === "eating") && r.hidden.includes("diet"));
});

test("마음 점수가 많이 낮으면 미션 5개 중 하나는 마음 영역", () => {
  const mindQ = new Set(data.modules.modules.find((m) => m.id === "mind").questions.map((q) => q.id));
  const pick = (q) => mindQ.has(q.id) && q.id !== "f_mood" && q.type !== "multi" ? q.options.at(-1).value : firstOpt(q);
  const r = E.buildResult(fullAnswers({ r3: "always", d_anxiety: "daily", d_social: "no" }, pick), data, NOV);
  assert.equal(r.letters.mind, "T");
  const mind = r.domainDetails?.find((d) => d.id === "mind")?.score ?? r.domains.mind.score;
  assert.ok(mind <= data.recs.mission.mind_floor, `mind=${mind}`);
  assert.ok(r.missions.some((m) => m.domain === "mind"), r.missions.map((m) => m.id).join());
  const ok = E.buildResult(fullAnswers({}), data, NOV);
  assert.ok(ok.domains.mind.score > data.recs.mission.mind_floor);
});

/* ---- 말투: 누구나 읽기 쉽게, AI 티 없이 ---- */
test("말투 검사: 어려운 말·번역투·AI 단골어·합쇼체가 없다", async () => {
  const { lint } = await import("./tone/lint.mjs");
  const bad = lint().filter((h) => h.why !== "긴 문장");
  assert.equal(bad.length, 0, bad.slice(0, 5).map((h) => `${h.file} ${h.path}: ${h.m} (${h.why})`).join("\n"));
});

test("가상 독자 검사: 나이별로 모를 말이 설명 없이 나오지 않고, 조사가 깨지지 않는다", async () => {
  const { readers } = await import("./tone/readers.mjs");
  const { rows, issues } = readers({ perCell: 3, seed: 5 });
  const broken = issues.filter((x) => /조사|깨진/.test(x.kind));
  assert.equal(broken.length, 0, broken.slice(0, 3).map((x) => `${x.m} :: ${x.t}`).join("\n"));
  const hard = rows.filter((r) => r.hard > 0);
  assert.equal(hard.length, 0, hard.slice(0, 3).map((r) => `${r.age} ${r.words.join(",")}`).join("\n"));
});

test("10대에게는 어른 카페인 기준(400mg·하루 2잔)을 말하지 않는다", async () => {
  const { makePersona, answerAs } = await import("./sim/persona.mjs");
  const ans = answerAs(makePersona(77, { age: "10", sex: "m", income: "mid" }), data, { deep: true, now: NOV });
  ans.d_caffeine_cups = "4+";
  const r = E.buildResult(ans, data, NOV);
  const txt = r.insights.map((x) => x.text).join(" ") + r.missions.map((m) => m.title + m.action).join(" ");
  assert.ok(!/400mg|하루 2잔까지/.test(txt), txt);
  assert.match(r.insights.map((x) => x.text).join(" "), /125mg/);
  const v = data.recs.items.caffeine_limit.variants[0];
  assert.deepEqual(v.condition, { eq: ["$age", "10"] });
});

test("글자마다 양쪽 비율(S70·W30)과 HBTI 점수(네 글자 평균)가 나온다", () => {
  const r = E.buildResult(base(), data, NOV);
  const sp = E.splits(r.axes, data);
  for (const k of E.AXES) {
    assert.equal(sp[k].pct + sp[k].otherPct, 100, k);
    assert.ok(sp[k].pct >= 50, k);
    assert.equal(sp[k].letter, r.letters[k], k);
  }
  assert.equal(r.score, Math.round(E.AXES.reduce((t, k) => t + r.axes[k], 0) / 4));
  assert.match(E.splitLine(r.axes, data), /^[SW]\d{2,3} · [MC]\d{2,3} · [BG]\d{2,3} · [RT]\d{2,3}$/);
  assert.equal(E.splits({ time: 50 }, data).time.letter, "S");
  // 걷기를 많이 하면 운동이 적어도 활동 점수가 오른다
  const lo = E.analyze(base({ d_walk: "<15" }), data, NOV).axes.move;
  const hi = E.analyze(base({ d_walk: "60+" }), data, NOV).axes.move;
  assert.ok(hi - lo >= 30, `${lo} → ${hi}`);
});
