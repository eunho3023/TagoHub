import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CODE = readFileSync(new URL("../site/boot.js", import.meta.url), "utf8");
const O = "https://tabolkka.pages.dev";
/** 브라우저 흉내로 boot.js 를 한 번 돌림 (store 는 새로고침해도 남는 sessionStorage) */
function open({ store = new Map(), onLine = true, sheet = { cssRules: [1] }, splash = true, now = 1000000, blocked = false } = {}) {
  const span = { textContent: "불러오는 중..." }, box = { innerHTML: "", querySelector: (q) => (q === "span" ? span : { addEventListener() {} }) };
  const on = {}, timers = [], w = { reloads: 0, span, box, splash };
  const ctx = {
    navigator: { onLine }, location: { protocol: "http:", origin: O, reload: () => { w.reloads++; } },
    document: { getElementById: () => (w.splash ? box : null), querySelector: () => ({ sheet }) },
    sessionStorage: { getItem: (k) => { if (blocked) throw new Error("막힘"); return store.get(k) ?? null; }, setItem: (k, v) => store.set(k, v) },
    addEventListener: (n, f) => { on[n] = f; }, setTimeout: (f, ms) => { timers.push([ms, f]); }, Date: { now: () => now },
  };
  vm.runInNewContext(CODE, ctx);
  w.fail = (src = O + "/a/app.js") => on.error({ target: { tagName: "SCRIPT", src } });
  w.on = on;
  w.waits = () => timers.map((t) => t[0]).filter((ms) => ms !== 8000 || timers.filter((t) => t[0] === 8000).length > 1);
  w.run = () => timers.splice(0).forEach((t) => t[1]());
  return w;
}

test("화면 파일을 못 받으면 저절로 다시 엶: 점점 오래 기다려 세 번까지, 그다음은 다시 시도 단추", () => {
  const store = new Map();
  for (const ms of [1500, 4000]) {
    const w = open({ store });
    w.fail(); w.fail();   // 여러 파일이 한꺼번에 실패해도 한 번만
    assert.deepEqual(w.waits(), [ms]);
    assert.match(w.span.textContent, /저절로 열려요/);
    w.run();
    assert.equal(w.reloads, 1);
    assert.equal(w.box.innerHTML, "");
  }
  const third = open({ store }); third.fail(); third.run();
  assert.equal(third.reloads, 1);
  const last = open({ store }); last.fail(); last.run();
  assert.equal(last.reloads, 0);
  assert.match(last.box.innerHTML, /다시 시도/);
  // 2분이 지나면 다시 저절로 엶
  const later = open({ store, now: 1000000 + 121000 }); later.fail(); later.run();
  assert.equal(later.reloads, 1);
});

test("저절로 다시 열지 않는 때: 이미 뜬 화면, 남의 파일, 횟수를 못 적을 때, 인터넷 끊김", () => {
  const shown = open({ splash: false }); shown.fail(); shown.on.error({ target: {}, message: "오류", filename: O + "/a/app.js" }); shown.run();
  assert.equal(shown.reloads, 0);
  const other = open(); other.fail("https://dapi.kakao.com/v2/maps/sdk.js"); other.on.error({ target: {}, message: "오류", filename: "chrome-extension://x/a.js" }); other.run();
  assert.equal(other.reloads, 0);
  const blocked = open({ blocked: true }); blocked.fail(); blocked.run();
  assert.equal(blocked.reloads, 0);
  assert.match(blocked.box.innerHTML, /다시 시도/);
  const off = open({ onLine: false }); off.fail(); off.run();
  assert.equal(off.reloads, 0);
  assert.match(off.box.innerHTML, /인터넷에 연결되어 있지 않아요/);
  off.on.online();   // 다시 이어지면 엶
  assert.equal(off.reloads, 1);
});

test("옛 파일과 새 파일이 섞여 못 돌거나 꾸밈 파일(CSS)을 못 받아도 다시 엶, 느릴 뿐이면 안내만", () => {
  const mixed = open(); mixed.on.error({ target: {}, message: "SyntaxError", filename: O + "/a/bus.js" }); mixed.run();
  assert.equal(mixed.reloads, 1);
  for (const sheet of [null, { cssRules: [] }]) {   // 크롬은 404 여도 빈 sheet 를 만듦
    const css = open({ sheet, splash: false }); css.run();
    assert.equal(css.reloads, 1);
  }
  const slow = open(); slow.run();
  assert.equal(slow.reloads, 0);
  assert.match(slow.box.innerHTML, /연결이 느려서/);
});
