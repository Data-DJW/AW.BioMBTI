import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../public/js/engine.js";
import { simulate, data } from "./sim/run.mjs";
import { fuzz } from "./sim/fuzz.mjs";
import { makePersona, answerAs } from "./sim/persona.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const T = E.parseTime;
const NOV = new Date(2026, 10, 30);

/** 기본 답변(30대 직장인 사무직, 23:30~07:00 / 00:30~09:00) */
function base(over = {}) {
  return {
    sex: "m", age: "30", ex_flag: "no",
    bed_w: T("23:30"), wake_w: T("07:00"), bed_f: T("00:30"), wake_f: T("09:00"),
    job: "employee", job_sub: "office", concern: ["none"],
    c5: "30m", c6: "sometimes", c7: "short",
    c9: "3-4", c10: "20-40", d_walk: "15-30", c11: "8-10", c12: "1",
    c13: "2-4", c14: "1", c15: "2-3", c16: "1", d_water: "4-6", f_alcohol: "<=1", smoke: "none",
    r1: "15-30", r2: "0-1", r3: "sometimes", r4: "half",
    f_mood: "no", d_anxiety: "some", d_social: "yes", r5: ["none"],
    ...over
  };
}

/** 모든 영역이 가장 좋은 답 */
const BEST = {
  c5: "same", c6: "no", c7: "rare", r1: "<15", r2: "0-1", r4: "most",
  c9: "5+", c10: "40+", d_walk: "60+", c11: "<4", c12: "2+",
  c13: "5+", c14: "2+", c15: "0-1", c16: "2+", d_water: "7+", f_alcohol: "none", smoke: "none",
  r3: "rare", f_mood: "no", d_anxiety: "rare", d_social: "yes",
  bed_w: T("23:00"), wake_w: T("07:00"), bed_f: T("23:00"), wake_f: T("07:00")
};

/* ---- 시각 계산 ---- */

test("수면시간·중간점: 자정을 넘겨도 맞다", () => {
  assert.equal(E.sleepDuration(T("23:30"), T("07:00")), 450);
  assert.equal(E.midSleep(T("23:30"), 450), T("03:15"));
  assert.equal(E.sleepDuration(T("01:30"), T("08:30")), 420);
  assert.equal(E.midSleep(T("21:00"), 480), T("01:00"));
});

test("평일·쉬는 날 시차(SJL): 평일 23:30~07:00, 쉬는 날 01:30~10:00", () => {
  const s = E.sleepMetrics({ bed_w: T("23:30"), wake_w: T("07:00"), bed_f: T("01:30"), wake_f: T("10:00") });
  assert.equal(s.SD_w, 7.5);
  assert.equal(s.SD_f, 8.5);
  assert.equal(s.SJL, 2.5);
});

test("화면용 시각 표기", () => {
  assert.equal(E.fmtKo(T("00:00")), "자정");
  assert.equal(E.fmtKo(T("00:30")), "밤 12:30");
  assert.equal(E.fmtKo(T("01:30")), "새벽 1:30");
  assert.equal(E.fmtKo(T("07:00")), "오전 7:00");
  assert.equal(E.fmtKo(T("15:00")), "오후 3:00");
  assert.equal(E.fmtKo(T("23:30")), "밤 11:30");
});

/* ---- ① 건강 습관 점수 ---- */

test("건강 습관 점수 = 네 영역(25점씩) 합 − 흡연·음주 감점, 0~100", () => {
  const a = E.analyze(base(), data, NOV);
  assert.equal(a.score, E.AXES.reduce((t, k) => t + a.areas[k], 0));
  for (const k of E.AXES) {
    assert.ok(a.areas[k] >= 0 && a.areas[k] <= 25);
    assert.equal(a.areas[k], Math.round(a.axes[k] / 4));
  }
});

test("모든 영역이 가장 좋으면 100점 가까이, RABC", () => {
  const a = E.analyze(base(BEST), data, NOV);
  assert.equal(a.code, "RABC");
  assert.ok(a.score >= 95, String(a.score));
});

test("매일 흡연은 15점, 주 4번 이상 음주는 10점을 따로 뺀다", () => {
  const a0 = E.analyze(base(), data, NOV);
  const a1 = E.analyze(base({ smoke: "daily", f_alcohol: "4+" }), data, NOV);
  assert.deepEqual(a1.penalties.map((p) => [p.item, p.points]), [["smoke", 15], ["f_alcohol", 10]]);
  // 식습관 영역 안에서도 깎이므로 총 차이는 25점보다 크다
  assert.ok(a0.score - a1.score > 25, `${a0.score} → ${a1.score}`);
  const a2 = E.analyze(base({ smoke: "sometimes", f_alcohol: "2-3" }), data, NOV);
  assert.deepEqual(a2.penalties.map((p) => p.points), [8, 3]);
  assert.equal(E.analyze(base({ smoke: "quit" }), data, NOV).penalties.length, 0);
});

test("점수 구간 이름", () => {
  assert.equal(E.scoreBand(85, data).key, "good");
  assert.equal(E.scoreBand(55, data).key, "fair");
  assert.equal(E.scoreBand(20, data).key, "care");
});

test("몸 수치(키·몸무게·검진)는 묻지도, 점수에 넣지도 않는다", () => {
  const ids = E.allQuestions(data).map((q) => q.id);
  for (const k of ["body", "height", "weight", "labs", "dx", "d_waist"]) assert.ok(!ids.includes(k), k);
});

test("질문은 36개 이하(조건부 포함), 보통 33개로 5분 안에 끝난다", () => {
  const n = data.bio.questions.length + data.core.questions.length;
  assert.ok(n <= 36, String(n));
  const shown = E.visibleBio(base(), data).length + data.core.questions.length;
  assert.ok(shown <= 34, String(shown));
});

/* ---- ② 유형 ---- */

test("16유형 모두 정의되어 있고 글자는 R/I · A/S · B/F · C/T", () => {
  const L = E.AXES.map((k) => data.core.axes[k].letters);
  assert.deepEqual(L, [["R", "I"], ["A", "S"], ["B", "F"], ["C", "T"]]);
  for (const a of "RI") for (const b of "AS") for (const c of "BF") for (const d of "CT") {
    const t = data.types.types[a + b + c + d];
    assert.ok(t?.nickname && t.desc, a + b + c + d);
  }
  assert.equal(Object.keys(data.types.types).length, 16);
});

test("글자마다 양쪽 비율이 나오고 합은 100", () => {
  const a = E.analyze(base(), data, NOV);
  const sp = E.splits(a.axes, data);
  for (const k of E.AXES) assert.equal(sp[k].pct + sp[k].otherPct, 100);
  assert.match(E.splitLine(a.axes, data), /^[RI]\d+ · [AS]\d+ · [BF]\d+ · [CT]\d+$/);
});

test("예전 코드(S/W·M/C·B/G·R/T)는 새 글자로 바뀐다", () => {
  assert.equal(E.modernCode("SMBR", data), "RABC");
  assert.equal(E.modernCode("WCGT", data), "ISFT");
  assert.equal(E.modernCode("RABC", data), "RABC");
});

test("교대근무자: 시간 글자는 I, 고정 기상 습관 대신 교대근무 습관", () => {
  const r = E.buildResult(base({ job_sub: "shift", shift_type: "rotating", c5: "random", c6: "weekly" }), data, NOV);
  assert.equal(r.letters.time, "I");
  assert.ok(r.shiftNote);
  for (const m of r.plan.months) assert.ok(!["wake", "light"].includes(data.habits.habits[m.id].group) || m.id === "shift_anchor", m.id);
});

/* ---- ③ 3개월 플랜 ---- */

test("플랜은 한 달에 하나씩 3개, 지키면 오를 점수가 붙고 합이 목표와 같다", () => {
  const r = E.buildResult(base(), data, NOV);
  assert.equal(r.plan.months.length, 3);
  assert.deepEqual(r.plan.months.map((m) => m.month), [1, 2, 3]);
  assert.equal(r.plan.now, r.score);
  assert.equal(r.plan.months.reduce((t, m) => t + m.gain, 0), r.plan.target - r.plan.now);
  assert.ok(r.plan.target > r.plan.now);
  for (const m of r.plan.months) assert.ok(m.title && m.action && m.goal && m.cue && m.source, m.id);
});

test("목표 점수는 습관을 지킨 답으로 다시 계산한 점수와 같다", () => {
  const ans = base({ c9: "0", c10: "none", d_walk: "<15", c5: "random" });
  const r = E.buildResult(ans, data, NOV);
  let lifted = ans;
  for (const m of r.plan.months) lifted = E.liftAnswers(lifted, m.id, data);
  assert.equal(E.analyze(lifted, data, NOV).score, r.plan.target);
});

test("가장 많이 오르는 습관부터 고른다 (첫 달 gain ≥ 다음 달)", () => {
  const r = E.buildResult(base({ concern: ["none"] }), data, NOV);
  assert.ok(r.plan.months[0].gain >= r.plan.months[1].gain);
});

test("매일 흡연이면 첫 달은 금연, 오르는 점수도 가장 크다", () => {
  const r = E.buildResult(base({ smoke: "daily" }), data, NOV);
  assert.equal(r.plan.months[0].id, "quit_smoking");
  assert.ok(r.plan.months[0].gain >= 15, String(r.plan.months[0].gain));
});

test("고른 컨디션(피로·브레인포그 등)에 맞는 습관이 순위를 올린다", () => {
  const ans = base({ c11: "10+", r3: "often", d_anxiety: "half" });
  const plain = E.buildResult({ ...ans, concern: ["none"] }, data, NOV);
  const stress = E.buildResult({ ...ans, concern: ["stress"] }, data, NOV);
  assert.ok(stress.plan.months.some((m) => m.matched.includes("stress")), JSON.stringify(stress.plan.months.map((m) => m.id)));
  assert.deepEqual(plain.plan.months.flatMap((m) => m.matched), []);
});

test("같은 성격(group) 습관은 겹치지 않고 한 영역은 최대 2개", () => {
  for (let i = 0; i < 60; i++) {
    const r = E.buildResult(answerAs(makePersona(500 + i), data, { noiseSeed: 1 }), data, NOV);
    const g = r.plan.months.map((m) => data.habits.habits[m.id].group);
    assert.equal(new Set(g).size, g.length);
    const per = {};
    for (const m of r.plan.months) per[m.area] = (per[m.area] || 0) + 1;
    assert.ok(Object.values(per).every((n) => n <= 2));
  }
});

test("이미 상위권이면 '지키는 습관'으로 채우고 목표는 지금 점수", () => {
  const r = E.buildResult(base(BEST), data, NOV);
  assert.equal(r.plan.months.length, 3);
  assert.ok(r.plan.maintain);
  assert.ok(r.plan.target >= r.plan.now);
});

test("습관 lift: 한 칸만 좋아지고, 쉬는 날 잠 시각은 평일 ±30분으로", () => {
  const a = base({ c9: "0", c10: "none", bed_f: T("02:00"), wake_f: T("11:00") });
  const b = E.liftAnswers(a, "move_step", data);
  assert.equal(b.c9, "1-2");
  assert.equal(b.c10, "20-40");
  const c = E.liftAnswers(a, "wake_anchor", data);
  assert.equal(c.c5, "same");
  assert.equal(c.bed_f, T("00:00"));
  assert.equal(c.wake_f, T("07:30"));
  const d = E.liftAnswers(base({ smoke: "daily" }), "quit_smoking", data);
  assert.equal(d.smoke, "quit");
  // 이미 가장 좋은 답이면 그대로
  assert.equal(E.liftAnswers(base({ d_water: "7+" }), "water_more", data).d_water, "7+");
});

test("모든 습관 문구의 템플릿 변수가 채워진다", () => {
  const f = E.analyze(base(), data, NOV).facts;
  for (const id of Object.keys(data.habits.habits)) {
    const r = E.resolveHabit(id, f, data);
    for (const t of [r.title, r.action, r.cue, r.planB]) assert.doesNotMatch(t, /\{|\}|undefined/, `${id}: ${t}`);
  }
});

test("모든 습관의 lift가 실제 문항·선택지를 가리킨다", () => {
  const qs = Object.fromEntries(E.allQuestions(data).map((q) => [q.id, q]));
  for (const [id, h] of Object.entries(data.habits.habits)) {
    assert.ok(h.lift?.length, id);
    for (const [k, how] of h.lift) {
      if (k === "sjl" || k === "bed_earlier") continue;
      assert.ok(qs[k], `${id}: ${k}`);
      if (how !== "better") assert.ok(qs[k].options.some((o) => o.value === String(how).replace(/^min:/, "")), `${id}: ${k}=${how}`);
    }
    for (const t of h.tags) assert.ok(E.CONCERNS.includes(t), `${id}: ${t}`);
  }
});

/* ---- 안전 ---- */

test("운동 위험 신호면 숨이 많이 차는 운동 습관을 빼고 진료 권유를 먼저", () => {
  const r = E.buildResult(base({ ex_flag: "yes", c9: "0", c10: "none" }), data, NOV);
  assert.ok(r.safety.some((s) => s.id === "exercise_clearance"));
  for (const m of r.plan.months) assert.ok(!data.habits.habits[m.id].intense, m.id);
});

test("기분 신호면 상담 전화번호 안내", () => {
  const r = E.buildResult(base({ f_mood: "yes" }), data, NOV);
  const s = r.safety.find((x) => x.id === "mood");
  assert.ok(s?.contacts.length);
});

test("r5 신호(코골이·통증·섭식)를 안내하고, 섭식이면 먹는 양 줄이는 습관을 뺀다", () => {
  const r = E.buildResult(base({ r5: ["snore_doze", "pain", "eating"], c15: "4+" }), data, NOV);
  const ids = r.safety.map((s) => s.id);
  for (const k of ["sleep_apnea", "pain_severe", "eating"]) assert.ok(ids.includes(k), k);
  assert.ok(!r.plan.months.some((m) => m.id === "late_snack_cut"));
});

test("10대가 술을 마신다고 하면 '줄이기'가 아니라 '쉬기'를 권한다", () => {
  const r = E.buildResult(base({ age: "10", age14: "yes", job: "student", job_sub: undefined, f_alcohol: "4+" }), data, NOV);
  const m = r.plan.months.find((x) => x.id === "alcohol_cut");
  assert.ok(m, JSON.stringify(r.plan.months.map((x) => x.id)));
  assert.match(m.title, /쉬기/);
});

/* ---- 재검사 · 12주 체크 ---- */

test("재검사 비교: 흔들림(noise)보다 크게 올라야 '올랐어요'", () => {
  const noise = data.core.score.noise;
  const cur = { version: data.core.version, code: "RABC", areas: { time: 20, move: 20, fuel: 20, mind: 20 }, score: 80 };
  const up = E.compareResults({ version: data.core.version, code: "ISFT", areas: {}, score: 80 - noise - 1, target: 78 }, cur, data);
  assert.equal(up.trend, "up");
  assert.equal(up.targetHit, true);
  assert.equal(up.codeChanged, true);
  const same = E.compareResults({ version: data.core.version, code: "RABC", score: 80 - noise }, cur, data);
  assert.equal(same.trend, "same");
  assert.equal(E.compareResults({ version: "old", score: 10 }, cur, data), null);
});

test("12주 체크: 한 달(4주)마다 습관이 하나씩 열리고 앞 달 습관은 이어 간다", () => {
  const plan = { months: [{ id: "a", month: 1 }, { id: "b", month: 2 }, { id: "c", month: 3 }] };
  assert.deepEqual(E.activeHabits(plan, 1).map((m) => m.id), ["a"]);
  assert.deepEqual(E.activeHabits(plan, 4).map((m) => m.id), ["a"]);
  assert.deepEqual(E.activeHabits(plan, 5).map((m) => m.id), ["a", "b"]);
  assert.deepEqual(E.activeHabits(plan, 12).map((m) => m.id), ["a", "b", "c"]);
  assert.deepEqual(E.activeHabits(plan, 20).map((m) => m.id), ["a", "b", "c"]);
  // 1주차 다 했어요(2), 2주차 반쯤(1) → 3/4
  assert.equal(E.weeklyRate(plan, { 1: { a: 2 }, 2: { a: 1 } }, 2), 0.75);
  assert.equal(E.weekOf(new Date(2026, 0, 1).toISOString(), new Date(2026, 0, 8, 1)), 2);
});

/* ---- 원칙 ---- */

test("코드와 화면에 'MBTI'라는 단어가 없다 (Firebase 프로젝트 ID 제외)", () => {
  const walk = (d) => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  for (const p of walk(join(root, "public"))) {
    if (p.endsWith("firebase-config.js") || /\.(png|jpg|ico)$/.test(p)) continue;
    assert.doesNotMatch(readFileSync(p, "utf8").replace(/aw-personal-bio-mbti/g, ""), /mbti/i, p);
  }
});

test("질병 예측·감량 목표 표현을 쓰지 않는다", () => {
  const text = JSON.stringify([data.habits, data.types, data.safety]);
  assert.doesNotMatch(text, /당뇨 위험|위험 증가|\d+% 증가|살 빼|체중 감량|칼로리|kcal/);
});

test("모든 선택지 문항에 이모지가 있다", () => {
  for (const q of E.allQuestions(data)) if (q.options) for (const o of q.options) assert.ok(o.emoji, `${q.id}.${o.value}`);
});

test("기본 정보 꼬리 답 정리: 직업을 바꾸면 교대근무 답이 지워진다", () => {
  const a = E.pruneAnswers(base({ job_sub: "shift", shift_type: "night", job: "student" }), data);
  assert.equal(a.job_sub, undefined);
  assert.equal(a.shift_type, undefined);
});

test("유형 페이지 16개와 미리보기 이미지가 최신 데이터와 맞다", () => {
  const sitemap = readFileSync(join(root, "public/sitemap.xml"), "utf8");
  for (const [code, t] of Object.entries(data.types.types)) {
    const html = readFileSync(join(root, "public/types", `${code}.html`), "utf8");
    assert.ok(html.includes(t.nickname), `${code} 페이지가 오래됐어요. node scripts/build-pages.mjs 를 실행하세요`);
    assert.ok(html.includes(`og/${code}.png`), code);
    assert.ok(statSync(join(root, "public/og", `${code}.png`)).size > 10000, `${code} og 이미지`);
    assert.ok(sitemap.includes(`/types/${code}.html`), code);
  }
  const idx = readFileSync(join(root, "public/index.html"), "utf8");
  for (const [code, t] of Object.entries(data.types.types)) assert.ok(idx.includes(`types/${code}.html">${code} · ${t.nickname}`), code);
});

test("메인 페이지에 검색용 메타·구조화 데이터·정적 소개가 있다", () => {
  const html = readFileSync(join(root, "public/index.html"), "utf8");
  for (const k of ['rel="canonical"', "og:image", '"FAQPage"', '"WebApplication"', 'rel="manifest"', "건강 습관 점수", "3개월"]) assert.ok(html.includes(k), k);
});

/* ---- 시뮬레이션 ---- */

test("가상 인물 360명(나이·성별·소득 36칸 × 10명): 결과 오류 0건", () => {
  const { rows, errors } = simulate({ perCell: 10, seed: 11 });
  assert.equal(rows.length, 360);
  assert.deepEqual(errors.slice(0, 5), []);
  for (const r of rows) assert.deepEqual(r.warns, [], JSON.stringify(r.warns));
});

test("무작위 응답 1,000명: 멈춤·빈칸·금지 표현·틀린 예측 0건", () => {
  const r = fuzz({ n: 1000, seed: 3 });
  assert.deepEqual(r.errors.slice(0, 5), []);
});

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
