// 길찾기 계산을 화면과 따로 돌림 (routecalc.js 가 부름). 화면 요소를 쓰는 파일은 여기서 부르지 않음
import { findRide } from "./walkroute.js";
import { findDrive } from "./carroute.js";
import { findTransit, packTransit } from "./transitroute.js";

const JOBS = { findRide, findDrive, findTransit: async (...a) => packTransit(await findTransit(...a)) };
self.onmessage = async ({ data: { id, name, args } }) => {
  try { self.postMessage({ id, value: await JOBS[name](...args) }); }
  catch (e) { self.postMessage({ id, error: String(e?.message || e) }); }
};
