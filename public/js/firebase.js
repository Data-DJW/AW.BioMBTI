// Firebase 연동: Analytics 이벤트 + (동의한 경우에만) Firestore 저장.
// 실패해도 검사 흐름은 막지 않는다.
import { firebaseConfig } from "../firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
const enabled = !!firebaseConfig.apiKey;
let appP = null;
let analyticsP = null;

function getApp() {
  if (!appP) appP = import(SDK + "firebase-app.js").then(({ initializeApp }) => initializeApp(firebaseConfig));
  return appP;
}

export function initAnalytics() {
  if (!enabled || !firebaseConfig.measurementId || analyticsP) return;
  analyticsP = getApp()
    .then(async (app) => {
      const m = await import(SDK + "firebase-analytics.js");
      return (await m.isSupported()) ? { a: m.getAnalytics(app), logEvent: m.logEvent } : null;
    })
    .catch(() => null);
}

/** 계측 이벤트. 건강 수치·원 답변은 보내지 않는다 (단계 id, 유형 코드, 점수 반응 정도만). */
export async function track(name, params = {}) {
  try {
    const x = await analyticsP;
    if (x) x.logEvent(x.a, name, params);
  } catch { /* 계측 실패는 무시 */ }
}

/** 동의한 사용자만: 분석용(가명) 결과와 원 답변을 분리해 저장 */
export async function saveToFirestore({ result, answers, pid, stage }) {
  if (!enabled) return false;
  try {
    const { getFirestore, collection, addDoc, serverTimestamp } = await import(SDK + "firebase-firestore.js");
    const db = getFirestore(await getApp());
    const f = result.facts;
    await addDoc(collection(db, "hbti_results"), {
      pid, v: result.version, code: result.code, axes: result.axes, recovery: result.recovery,
      age: f.age || "na", sex: f.sex || "na", job: f.job || "na", season: f.season,
      deep: result.deep, createdAt: serverTimestamp()
    });
    // 핵심 단계엔 기본·핵심 답변만, 정밀 단계엔 정밀 답변만 저장한다 (보안 규칙: 문서당 80개 이하)
    const isDetail = (k) => /^(f|d|a|h|p|lab)_/.test(k) || k === "labs";
    const part = Object.fromEntries(Object.entries(answers).filter(([k, v]) => v !== undefined && (stage === "deep" ? isDetail(k) : !isDetail(k))));
    await addDoc(collection(db, "hbti_answers"), {
      pid, v: result.version, stage, answers: part, createdAt: serverTimestamp()
    });
    return true;
  } catch (e) {
    console.warn("save failed", e);
    return false;
  }
}

/** 서버 응답 삭제 요청: 가명 pid만 보낸다. 운영자가 콘솔에서 같은 pid 문서를 지운다. */
export async function requestDeletion(pid) {
  if (!enabled) return false;
  try {
    const { getFirestore, collection, addDoc, serverTimestamp } = await import(SDK + "firebase-firestore.js");
    const db = getFirestore(await getApp());
    await addDoc(collection(db, "hbti_deletion_requests"), { pid, createdAt: serverTimestamp() });
    return true;
  } catch (e) {
    console.warn("deletion request failed", e);
    return false;
  }
}
