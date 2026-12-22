// 웹 즐겨찾기 연동 (2026-12-22, 켠 사람만): 폰 앱이 쓰는 Firestore 문서 users/{uid} (앱 CloudSync.kt) 를 로그인한 본인 토큰으로 읽고 씀.
// 서버는 전달만 하고 내용을 저장하지 않음. 합치는 규칙은 브라우저(site/js/sync.js)에 있음.
import { androidHeaders } from "./report.js";

/** 웹이 읽고 쓰는 칸 (앱 CloudSyncSpec.field 이름). 그 밖의 앱 설정은 건드리지 않음 */
export const SYNC_FIELDS = ["bus__favorites", "bus__saved_home", "bus__saved_work", "bus__saved_school", "recent_items__items"];
const MAX_FIELD = 60000;

const docUrl = (env, uid) => `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;

/** → {fields: {칸: 글}, at: 앱이 쓰는 고친 시각(ms), rev: 문서 판(없으면 null)} */
export async function syncGet(env, uid, idToken, fetcher) {
  const r = await fetcher(docUrl(env, uid), { headers: { Authorization: "Bearer " + idToken, ...androidHeaders(env) } });
  if (r.status === 404) return { fields: {}, at: 0, rev: null };
  if (!r.ok) throw new Error("firestore " + r.status);
  const d = await r.json(), fields = {};
  for (const k of SYNC_FIELDS) if (typeof d.fields?.[k]?.stringValue === "string") fields[k] = d.fields[k].stringValue;
  return { fields, at: Number(d.fields?.updatedAt?.integerValue || 0), rev: d.updateTime || null };
}

/** 보낸 칸이 맞으면 그 칸만 담은 것, 아니면 null */
export function cleanFields(x) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const out = {};
  for (const [k, v] of Object.entries(x)) {
    if (!SYNC_FIELDS.includes(k) || typeof v !== "string" || v.length > MAX_FIELD) return null;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** 내 문서를 통째로 지움 (웹 「내 데이터 삭제」). 없던 문서여도 됨 */
export async function syncDelete(env, uid, idToken, fetcher) {
  const r = await fetcher(docUrl(env, uid), { method: "DELETE", headers: { Authorization: "Bearer " + idToken, ...androidHeaders(env) } });
  if (!r.ok && r.status !== 404) throw new Error("firestore " + r.status);
}

/** 읽은 뒤([rev]) 아무도 안 고쳤을 때만 씀 → true, 그사이 바뀌었으면 false */
export async function syncPut(env, uid, idToken, { fields, rev, at }, fetcher, now = Date.now()) {
  const q = new URLSearchParams();
  for (const k of [...Object.keys(fields), "updatedAt"]) q.append("updateMask.fieldPaths", k);
  if (rev) q.set("currentDocument.updateTime", rev); else q.set("currentDocument.exists", "false");
  const body = { fields: { updatedAt: { integerValue: String(Math.max(now, (Number(at) || 0) + 1)) } } };
  for (const [k, v] of Object.entries(fields)) body.fields[k] = { stringValue: v };
  const r = await fetcher(docUrl(env, uid) + "?" + q, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: "Bearer " + idToken, ...androidHeaders(env) }, body: JSON.stringify(body) });
  if (r.ok) return true;
  const t = await r.text();
  if (r.status === 409 || r.status === 404 || /FAILED_PRECONDITION|ALREADY_EXISTS/.test(t)) return false;
  throw new Error("firestore " + r.status);
}
