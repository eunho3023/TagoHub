// 지도에서 고른 곳 카드의 주소 줄 (app.js). 아무것도 부르지 않아 단위 시험에서 바로 읽힘

/** 지번 주소에서 도로명 주소와 같은 앞부분(시·도 시·군·구)을 뺌: "전북특별자치도 전주시 완산구 효자동2가 1325" → "효자동2가 1325" */
export function shortLot(lot, ref) {
  const a = String(lot).trim().split(/\s+/), b = String(ref || "").trim().split(/\s+/);
  let i = 0;
  while (i < a.length - 2 && a[i] === b[i]) i++;
  return a.slice(i).join(" ");
}

/** 도로명 끝 괄호(동·건물 이름, "(태평로1가,서울특별시 청사)")를 뺌: 지번을 같이 보이면 겹쳐서 */
export const roadOnly = (road) => String(road || "").replace(/\s*\([^()]*\)\s*$/, "").trim();

/**
 * 이름 아래 주소 한 줄: 도로명 · (지번) … · (우) … (2026-12-20 사용자 "주소하고 지번 같으면 하나로 합쳐서").
 * 예전엔 도로명 줄과 "(지번) · (우)" 줄이 따로였음. 이름이 이미 주소면 그 주소는 다시 쓰지 않고, 지번이 도로명·이름과 같으면 한 번만
 */
export function addrLine(name, address, lot, zip) {
  const same = (a, b) => !!a && !!b && roadOnly(a) === roadOnly(b);
  const showRoad = address && !same(address, name) ? address : null;
  const showLot = lot && !same(lot, name) && !same(lot, address) ? lot : null;
  const road = showRoad && showLot ? roadOnly(showRoad) : showRoad;
  return [road, showLot ? "(지번) " + shortLot(showLot, address || name) : null, zip ? "(우) " + zip : null].filter(Boolean).join(" · ");
}
