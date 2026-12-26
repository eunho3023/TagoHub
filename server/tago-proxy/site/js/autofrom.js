// 길찾기: 도착만 정했으면 출발을 저절로 내 위치로 (2026-12-26 사용자 "도착지를 지정하면 자동으로 내 위치로 출발지를 지정해줘").
// 홈·지도에서 고르기·길찾기 화면이 같이 씀. 위치는 이 기기 안에서만 쓰고 서버로 보내지 않음

export const MY_PLACE = "내 위치";
let turn = 0;

/**
 * [dir] 길찾기 상태에 도착이 있고 출발이 없으면 내 위치를 받아 출발로. dir.locating: "wait" 받는 중, "fail" 못 받음, null.
 * 받는 사이 출발을 직접 고르거나 고르려고 칸을 열었으면(editing) 건드리지 않음. locate(): [위도, 경도] | null, done(): 바뀐 뒤 부름
 */
export async function autoFrom(dir, locate, done) {
  const my = ++turn;
  if (!dir.to || dir.from) { dir.locating = null; return false; }
  dir.locating = "wait";
  dir.editing = null;
  const here = await Promise.resolve().then(locate).catch(() => null);
  if (my !== turn) return false;
  if (dir.from || !dir.to || dir.editing) { dir.locating = null; return false; }
  dir.locating = here ? null : "fail";
  if (here) dir.from = { name: MY_PLACE, lat: here[0], lng: here[1], address: null };
  else dir.editing = "from";
  done();
  return !!here;
}
