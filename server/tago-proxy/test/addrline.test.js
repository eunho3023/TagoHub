import { test } from "node:test";
import assert from "node:assert/strict";
import { addrLine, shortLot, roadOnly } from "../site/js/addrline.js";

const R = "전북특별자치도 전주시 완산구 홍산로 111 (효자동2가)", P = "전북특별자치도 전주시 완산구 효자동2가 1325";

test("주소 한 줄: 이름이 장소면 도로명 · (지번) · (우) 를 한 줄로, 도로명 끝 괄호는 뺌", () => {
  assert.equal(addrLine("전북특별자치도교육청", R, P, "55065"), "전북특별자치도 전주시 완산구 홍산로 111 · (지번) 효자동2가 1325 · (우) 55065");
  assert.equal(addrLine("서울특별시청", "서울특별시 중구 세종대로 110 (태평로1가,서울특별시 청사)", "서울특별시 중구 태평로1가 31", "04524"),
    "서울특별시 중구 세종대로 110 · (지번) 태평로1가 31 · (우) 04524");
});

test("주소 한 줄: 이름이 주소면 다시 쓰지 않고, 지번과 주소가 같으면 한 번만", () => {
  assert.equal(addrLine(R, R, P, "55065"), "(지번) 효자동2가 1325 · (우) 55065");
  assert.equal(addrLine("전북특별자치도 전주시 완산구 홍산로 111", R, P, null), "(지번) 효자동2가 1325");   // 괄호만 다른 같은 주소
  assert.equal(addrLine("서울특별시 중구 초동 27", "서울특별시 중구 초동 27", "서울특별시 중구 초동 27", "04556"), "(우) 04556");
  assert.equal(addrLine("어느 가게", "서울특별시 중구 초동 27", "서울특별시 중구 초동 27", null), "서울특별시 중구 초동 27");
  assert.equal(addrLine("지도에서 고른 곳", null, null, null), "");
});

test("짧은 지번·도로명 괄호 빼기", () => {
  assert.equal(shortLot(P, R), "효자동2가 1325");
  assert.equal(roadOnly(R), "전북특별자치도 전주시 완산구 홍산로 111");
  assert.equal(roadOnly("홍산로 111"), "홍산로 111");
});
