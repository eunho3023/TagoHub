// 첫 화면이 뜨기 전에 도는 작은 코드 (index.html 안에 있던 것, 2026-12-22 보안 정책 때문에 파일로)
// 1) 화면 파일을 이 기기에 저장해 두고 바로 씀 (sw.js)
if ("serviceWorker" in navigator && location.protocol === "https:") addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
(function () {
  var TRY_MS = [1500, 4000, 8000], WINDOW_MS = 120000, KEY = "bootRetry", waiting = false;
  function splash() { return document.getElementById("splash"); }
  function ask(text) {
    var s = splash();
    if (!s) return;
    s.innerHTML = "<b>타볼까</b><span>" + text +
      "<br>잠시 뒤에도 안 열리면 다시 시도해 주세요.</span><br><button type=\"button\" style=\"margin-top:14px;padding:10px 22px;border:0;border-radius:999px;background:#2563EB;color:#fff;font:600 15px inherit\">다시 시도</button>";
    s.querySelector("button").addEventListener("click", function () { location.reload(); });
  }
  // 2) 화면 파일을 못 받아 멈추면 저절로 다시 엶: 배포한 직후 몇 초는 새 파일이 다 퍼지지 않아 404 가 옴 (2026-12-22).
  //    끝없이 다시 열지 않게 2분 안에 세 번까지. 횟수를 적어 둘 수 없으면(저장 막힘) 저절로 열지 않음
  function retry(styleOnly) {
    if (waiting || (!styleOnly && !splash())) return;
    waiting = true;
    if (navigator.onLine === false) {
      ask("인터넷에 연결되어 있지 않아요.");
      addEventListener("online", function () { location.reload(); });
      return;
    }
    var now = Date.now(), past = null;
    try {
      past = JSON.parse(sessionStorage.getItem(KEY) || "[]").filter(function (t) { return now - t < WINDOW_MS; });
      if (past.length < TRY_MS.length) sessionStorage.setItem(KEY, JSON.stringify(past.concat(now)));
    } catch (e) { past = null; }
    if (!past || past.length >= TRY_MS.length) { ask("화면을 다 받지 못했어요."); return; }
    var s = splash(), line = s && s.querySelector("span");
    if (line) line.textContent = "새 화면을 받고 있어요. 곧 저절로 열려요.";
    setTimeout(function () { location.reload(); }, TRY_MS[past.length]);
  }
  function ours(url) { return String(url || "").indexOf(location.origin + "/") === 0; }
  addEventListener("error", function (e) {
    var t = e.target;
    if (t && t.tagName === "SCRIPT") { if (ours(t.src)) retry(false); }          // 파일(또는 그 파일이 부르는 파일)을 못 받음
    else if (e.message && ours(e.filename)) retry(false);                       // 옛 파일과 새 파일이 섞여 못 돎 (첫 화면이 뜬 뒤의 오류는 상관없음)
  }, true);
  // 꾸밈 파일(CSS)은 이 코드보다 먼저 받음: 여기까지 왔는데 비어 있으면 못 받은 것 (크롬은 404 여도 빈 sheet 를 만듦)
  var css = document.querySelector('link[rel="stylesheet"]'), rules = 1;
  try { rules = css ? (css.sheet ? css.sheet.cssRules.length : 0) : 1; } catch (e) { /* 셀 수 없으면 받은 것으로 봄 */ }
  if (!rules) retry(true);
  // 3) 8초가 지나도 첫 화면이 안 뜨면 안내와 다시 시도 단추
  setTimeout(function () {
    if (!waiting) ask(navigator.onLine === false ? "인터넷에 연결되어 있지 않아요." : "연결이 느려서 오래 걸리고 있어요.");
  }, 8000);
})();
