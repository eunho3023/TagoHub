// 첫 화면이 뜨기 전에 도는 작은 코드 (index.html 안에 있던 것, 2026-12-22 보안 정책 때문에 파일로)
// 1) 화면 파일을 이 기기에 저장해 두고 바로 씀 (sw.js)
if ("serviceWorker" in navigator && location.protocol === "https:") addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
// 2) 8초가 지나도 첫 화면이 안 뜨면 안내와 다시 시도 단추
setTimeout(function () {
  var s = document.getElementById("splash");
  if (!s) return;
  s.innerHTML = "<b>타볼까</b><span>" + (navigator.onLine === false ? "인터넷에 연결되어 있지 않아요." : "연결이 느려서 오래 걸리고 있어요.") +
    "<br>잠시 뒤에도 안 열리면 다시 시도해 주세요.</span><br><button type=\"button\" style=\"margin-top:14px;padding:10px 22px;border:0;border-radius:999px;background:#2563EB;color:#fff;font:600 15px inherit\">다시 시도</button>";
  s.querySelector("button").addEventListener("click", function () { location.reload(); });
}, 8000);
