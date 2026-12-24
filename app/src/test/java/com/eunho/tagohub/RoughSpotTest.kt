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
        val other = LatLng(35.82, 127.15)
        assertEquals(RoughSpot.Base(36.3504, 127.3845, true), RoughSpot.base(me, other))            // 기본은 내 위치
        assertEquals(RoughSpot.Base(35.82, 127.15, false), RoughSpot.base(me, other, map = true))
        assertEquals(false, RoughSpot.base(null, other)?.mine)                                      // 내 위치를 모르면 지도 가운데
        assertEquals(true, RoughSpot.base(me, null, map = true)?.mine)
        // 새 처리방침 시행 전에는 지도 가운데만 보냄
        val b = RoughSpot.base(me, other)
        assertEquals(other, com.eunho.tagohub.data.SearchBase.ask(b, other, com.eunho.tagohub.data.SearchBase.POLICY_FROM_MS - 1))
        assertEquals(me, com.eunho.tagohub.data.SearchBase.ask(b, other, com.eunho.tagohub.data.SearchBase.POLICY_FROM_MS))
        assertEquals(null, RoughSpot.base(null, null))
    }

    @Test
    fun tripBase() {
        val me = RoughSpot.Base(37.5, 127.0, true)
        val mid = RoughSpot.Base(36.0, 127.0, false)
        val jeonju = "전주역" to LatLng(35.8497, 127.1617)
        assertEquals("출발 「전주역」", RoughSpot.trip(me, false, false, jeonju, null)?.name)
        assertEquals(me, RoughSpot.trip(me, true, false, jeonju, null))                              // 지도 중심을 고르면 그대로
        assertEquals(me, RoughSpot.trip(me, false, false, "내 위치" to jeonju.second, null))
        assertEquals(me, RoughSpot.trip(me, false, false, null, null))
        assertEquals(me, RoughSpot.trip(me, false, true, null, jeonju))                              // 출발은 내 위치부터
        assertEquals("도착 「전주역」", RoughSpot.trip(mid, false, true, null, jeonju)?.name)
        val uni = listOf(Place2("전북대학교", "익산", 35.967, 126.957), Place2("전북대학교", "전주", 35.8468, 127.1294))
        assertEquals("전주", RoughSpot.sortPlaces(uni, "전북대학교", jeonju.second).first().address)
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
