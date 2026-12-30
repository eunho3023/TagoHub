package com.eunho.tagohub

import com.eunho.tagohub.data.Amenity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** 전동휠체어 충전기·정비소: 지도 층 대신 고른 곳 카드에 (2026-12-20) */
class AmenityNearTest {
    private fun at(name: String, dm: Int, lines: List<String> = listOf("1층 현관 · 동시 2대", "02-000-0000")) =
        Amenity.Place(name, name, 37.5 + dm / 110540.0, 127.0, lines)

    @Test fun nearestPerKind() {
        val list = listOf("먼 곳" to 80, "가" to 10, "나" to 20, "다" to 40, "라" to 50).map { (n, d) -> "amenity_wheel" to at(n, d) } +
            ("amenity_repair" to at("정비", 30, listOf("서울 어딘가 1", "02-111-1111")))
        val got = Amenity.nearOf(list, 37.5, 127.0)
        assertEquals(listOf("가" to 10, "나" to 20, "정비" to 30, "다" to 40), got.map { it.name to it.m })
        assertEquals("1층 현관 · 동시 2대 · 02-000-0000", got[0].desc)
        assertEquals("02-111-1111", got[2].desc)
    }

    @Test fun nameDroppedFromDesc() {
        val got = Amenity.nearOf(listOf("amenity_wheel" to at("대전광역시청", 0, listOf("대전광역시청 · 동시 2대"))), 37.5, 127.0)
        assertEquals("동시 2대", got.single().desc)
    }

    @Test fun notLayers() {
        for (k in Amenity.CARD_ONLY) assertFalse(k in Amenity.LAYERS)
        for (k in Amenity.CARD - Amenity.CARD_ONLY) assertEquals(true, k in Amenity.LAYERS)
    }
}
