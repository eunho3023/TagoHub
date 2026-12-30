// 전주 버스: 전주시 위치(정류장만)에 TAGO GPS 를 붙임 (site/js/busdata.js withGps, 앱 jeonjuWithGps 와 같음)
import { test } from "node:test";
import assert from "node:assert/strict";
const noop = { addEventListener() {}, removeEventListener() {} };
globalThis.location = { search: "", href: "http://localhost/" };
globalThis.document = { hidden: false, ...noop };
globalThis.window = noop;
const realInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realInterval(...a); t.unref?.(); return t; };
const { withGps, positions } = await import("../site/js/busdata.js");

const bus = (no, nodeId) => ({ nodeId, ord: 4, vehicleNo: no, lat: 35.8, lng: 127.1, kind: "저상", atStop: true });
test("같은 정류장일 때만 GPS 를 붙이고, 뒤처졌거나 오래됐거나 없으면 정류장 자리 그대로", () => {
  const gps = new Map([["1316", { nodeId: "A", lat: 35.81, lng: 127.11, at: 1000 }], ["1322", { nodeId: "A", lat: 35.82, lng: 127.12, at: 1000 }]]);
  const same = bus("전북70자1316", "A"), ahead = bus("전북70자1322", "B"), none = bus("전북70자9999", "A");
  const [a, b, c] = withGps([same, ahead, none], gps, 20000);
  assert.deepEqual([a.lat, a.lng, a.atStop, a.kind], [35.81, 127.11, false, "저상"]);
  assert.equal(b, ahead);
  assert.equal(c, none);
  assert.equal(withGps([same], gps, 42000)[0], same);
});

test("노선 화면만 TAGO 에 GPS 를 묻고, 지도 화면은 묻지 않음", async () => {
  const asked = [];
  globalThis.fetch = async (u) => {
    u = String(u); asked.push(u);
    const ok = (t) => new Response(t, { status: 200 });
    if (u.includes("w/bus/jeonju/pos/")) return ok('<RFC30><code type="string">000</code><routeList><list class="object"><brsSeqno type="string">4</brsSeqno><busLow type="string">1</busLow><busNo type="string">전북70자1316  </busNo><stopKname type="string">가</stopKname><stopStandardid type="string">305100531</stopStandardid></list></routeList></RFC30>');
    if (u.includes("getRouteAcctoBusLcList")) return ok("<response><header><resultCode>00</resultCode></header><body><items><item><gpslati>35.809065</gpslati><gpslong>127.100712</gpslong><nodeid>JUB305100531</nodeid><nodeord>4</nodeord><vehicleno>전북70자1316</vehicleno></item></items></body></response>");
    return new Response("", { status: 404 });
  };
  const r = { id: "JUB305001764", city: "35010", sum: { first: null, last: null }, stops: [{ id: "JUB305100531", lat: 35.8, lng: 127.1 }] };
  const far = await positions(r, { background: true });
  assert.equal(far.buses[0].atStop, true);
  assert.ok(!asked.some((u) => u.includes("getRouteAcctoBusLcList")));
  const near = await positions(r, { gps: true });
  assert.deepEqual([near.buses[0].lat, near.buses[0].lng, near.buses[0].atStop], [35.809065, 127.100712, false]);
});
