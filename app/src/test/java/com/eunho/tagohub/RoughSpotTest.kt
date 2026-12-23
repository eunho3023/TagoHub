package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.Place2
import com.eunho.tagohub.data.RoughSpot
import org.junit.Assert.assertEquals
import org.junit.Test

/** 서버로 보내는 자리 뭉뚱그리기 (웹 test/rough.test.js 와 같은 값) */
class RoughSpotTest {
    @Test
    fun rounds() {
        assertEquals(LatLng(35.82, 127.15), RoughSpot.km(35.82412, 127.14788))
        assertEquals(RoughSpot.km(35.8163, 127.1532), RoughSpot.km(35.8242, 127.1468))
        assertEquals(LatLng(35.824, 127.148), RoughSpot.block(35.82412, 127.14788))
    }

    @Test
    fun spots() {
        val s = RoughSpot.cellSpots(LatLng(35.82, 127.15))
        assertEquals(9, s.distinct().size)
        assertEquals(LatLng(35.8165, 127.1465), s.first())
    }

    @Test
    fun baseForOrder() {
        val me = LatLng(36.3504, 127.3845)
        val wide = doubleArrayOf(33.0, 124.0, 39.0, 131.0)
        // 전국을 보고 있어도 내가 지도 안이면 내 위치
        assertEquals(RoughSpot.Base(36.3504, 127.3845, true), RoughSpot.base(me, LatLng(36.0, 127.4), wide))
        assertEquals(true, RoughSpot.base(me, LatLng(36.33, 127.43), doubleArrayOf(36.32, 127.42, 36.34, 127.44))?.mine)
        // 다른 도시를 보고 있으면 지도 가운데
        assertEquals(RoughSpot.Base(35.82, 127.15, false), RoughSpot.base(me, LatLng(35.82, 127.15), doubleArrayOf(35.8, 127.1, 35.9, 127.2)))
        assertEquals(false, RoughSpot.base(null, LatLng(35.82, 127.15), wide)?.mine)
        assertEquals(null, RoughSpot.base(null, null, null))
    }

    @Test
    fun sorts() {
        val l = listOf(Place2("하이마트 군산점", null, 35.97, 126.7), Place2("롯데하이마트 나", null, 35.83, 127.15),
            Place2("롯데하이마트 가", null, 35.8242, 127.148), Place2("하이마트", null, 37.5, 127.0))
        val at = LatLng(35.8241, 127.1478)
        assertEquals(listOf("하이마트", "롯데하이마트 가", "롯데하이마트 나", "하이마트 군산점"), RoughSpot.sortPlaces(l, "하이마트", at).map { it.name })
        assertEquals(l, RoughSpot.sortPlaces(l, "하이마트", null))
        val n = RoughSpot.nearest(l + l, at.lat, at.lng)
        assertEquals(4, n.size)
        assertEquals("롯데하이마트 가", n[0].name)
    }
}
