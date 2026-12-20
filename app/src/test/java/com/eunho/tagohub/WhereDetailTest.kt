package com.eunho.tagohub

import com.eunho.tagohub.data.PublicGeo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WhereDetailTest {
    private val road = "전북특별자치도 전주시 완산구 홍산로 111 (효자동2가)"
    private val lot = "전북특별자치도 전주시 완산구 효자동2가 1325"

    /** 이름이 도로명이면 아래 줄은 "(지번) … · (우) …"만 */
    @Test fun roadName() {
        assertEquals("(지번) 효자동2가 1325 · (우) 55065", PublicGeo.Where(road, null, road, lot, "55065").detail())
    }

    /** 이름이 건물·장소 이름이면 도로명 · 지번 · 우편번호를 한 줄로 (도로명 끝 괄호는 뺌) */
    @Test fun buildingName() {
        assertEquals("전북특별자치도 전주시 완산구 홍산로 111 · (지번) 효자동2가 1325 · (우) 55065", PublicGeo.Where("전북특별자치도교육청", null, road, lot, "55065").detail())
        // 괄호만 다른 같은 주소는 다시 쓰지 않음
        assertEquals("(지번) 효자동2가 1325", PublicGeo.Where("전북특별자치도 전주시 완산구 홍산로 111", null, road, lot, null).detail())
    }

    /** 도로명이 없는 땅(지번이 이름)이면 우편번호만, 아무것도 없으면 null */
    @Test fun parcelOnly() {
        assertEquals("(우) 55065", PublicGeo.Where(lot, null, null, lot, "55065").detail())
        assertNull(PublicGeo.Where(lot, null, null, lot, null).detail())
        assertNull(PublicGeo.Where("둔산동", null).detail())
    }
}
