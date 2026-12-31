// 자동차·도보·자전거 길찾기 계산을 따로 도는 일꾼(웹 워커)에게 맡김: 먼 길(서울→부산 3~4초)을 찾는 동안 화면이 멈추던 것 (2026-12-30).
// 일꾼을 못 쓰는 브라우저면 전처럼 화면에서 계산. 출발·도착은 이 기기 안에서만 오감
import { findRide as rideHere } from "./walkroute.js";
import { findDrive as driveHere } from "./carroute.js";
import { findTransit as transitHere, unpackTransit } from "./transitroute.js";

/** 일꾼 하나에 일을 맡기는 함수 → (name, args, here) => Promise. make: 일꾼 만들기(시험용으로 바꿀 수 있음) */
export function lane(make) {
  let worker = null, dead = false, n = 0;
  const jobs = new Map();
  const giveUp = () => {   // 일꾼이 멈춤: 맡긴 일은 여기서 다시 계산
    dead = true; worker = null;
    for (const j of jobs.values()) j.here();
    jobs.clear();
  };
  return (name, args, here) => {
    if (!dead && !worker) try {
      worker = make();
      worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); if (j) data.error != null ? j.no(new Error(data.error)) : j.ok(data.value); };
      worker.onerror = giveUp;
      worker.onmessageerror = giveUp;
    } catch (e) { dead = true; worker = null; }
    if (!worker) return here(...args);
    return new Promise((ok, no) => {
      const id = ++n;
      jobs.set(id, { ok, no, here: () => { here(...args).then(ok, no); } });
      try { worker.postMessage({ id, name, args }); } catch (e) { jobs.delete(id); here(...args).then(ok, no); }
    });
  };
}
const make = () => new Worker(new URL("./routeworker.js", import.meta.url), { type: "module" });
// 셋을 따로: 먼 자동차 길을 찾는 동안 대중교통·도보가 기다리지 않게 (쓰는 자료도 다름)
const car = lane(make), ride = lane(make), bus = lane(make);
export const findDrive = (...a) => car("findDrive", a, driveHere);
export const findRide = (...a) => ride("findRide", a, rideHere);
/** text(화면 쪽 자료 읽기)는 일꾼에 못 보내므로 화면에서 계산할 때만 씀. lates: 오늘 직접 고친 열차 지연과 바로잡은 열차 시간표 {d, m, fixes} */
export const findTransit = async (from, to, base, at, text, lates = null) => {
  const got = await bus("findTransit", [from, to, base, at, null, lates], (f, t, b, n) => transitHere(f, t, b, n, text, lates));
  return got.routes.some((r) => r.steps.some((s) => s.options)) ? unpackTransit(got) : got;
};
