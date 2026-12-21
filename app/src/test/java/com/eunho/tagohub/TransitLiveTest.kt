package com.eunho.tagohub

import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.TransitLive
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.TripPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/transitlive.test.js 와 같은 규칙 */
class TransitLiveTest {
    private fun leg(no: String = "421", route: String? = "SEB100100409", subway: Boolean = false) = TripLeg(
        routeId = "KAKAO:BUS:$no", routeNo = no, boardStopId = "KAKAO:가", boardName = "가", alightStopId = "KAKAO:나", alightName = "나",
        fromSeq = 0, toSeq = 0, stops = 5, subway = subway, liveStopId = "SEB101000004", liveRouteId = route,
    )
    // 걷기 4분(267m → 240초), 어림 기다림 5분, 모두 30분
    private fun plan(l: TripLeg = leg()) = TripPlan(BusStop("", "a", "가", null, null, null), BusStop("", "b", "나", null, null, null), 240 * (4000.0 / 3600), 0.0, listOf(l),
        fixedMinutes = 30, estWaitSec = 300)
    private fun arr(id: String, no: String, sec: Int?, prev: Int? = null) = BusArrival(id, no, null, null, prev, sec)

    @Test fun 걸어서_닿은_뒤_오는_첫_버스로() {
        val p = TransitLive.apply(plan(), listOf(arr("SEB100100409", "421", 120), arr("SEB100100409", "421", 540, 4), arr("SEB100100410", "402", 250)))!!
        assertEquals(540, p.firstWaitSec)
        assertEquals(30, p.minutes)   // 걷기 4분 + 기다림 5분 + 나머지 21분
        assertNull(p.estWaitSec)
        assertNull(TransitLive.apply(p, listOf(arr("SEB100100409", "421", 260))))   // 두 번 고치지 않음
    }

    @Test fun 첫_버스_문구는_지난_만큼_줄고_오래되면_몇_분_전() {
        val at = 1_000_000L
        assertEquals("첫 버스 9분 00초", TransitLive.firstWaitText(540, at, at))
        assertEquals("첫 버스 8분 00초", TransitLive.firstWaitText(540, at, at + 60_000))
        assertEquals("첫 버스 5분 40초 (3분 전 자료)", TransitLive.firstWaitText(540, at, at + 200_000))
        assertEquals("첫 버스 곧 도착 (10분 전 자료)", TransitLive.firstWaitText(540, at, at + 600_000))
        assertEquals("첫 버스 9분 00초", TransitLive.firstWaitText(540, null, at + 600_000))
        val p = TransitLive.apply(plan(), listOf(arr("SEB100100409", "421", 540)), at)!!
        assertEquals(at, p.firstWaitAt)
    }

    @Test fun 기다림이_늘고_줄면_시간도() {
        assertEquals(30 + 16, TransitLive.apply(plan(), listOf(arr("", "421", 1500)))!!.minutes)   // 번호로, 기다림 21분
        assertEquals(25, TransitLive.apply(plan(), listOf(arr("SEB100100409", "421", 230)))!!.minutes)   // 닿자마자 탐
    }

    @Test fun 그_노선이_없거나_지하철이면_그대로() {
        assertNull(TransitLive.apply(plan(), listOf(arr("X", "1", 600))))
        assertNull(TransitLive.apply(plan(leg(subway = true)), listOf(arr("SEB100100409", "421", 600))))
        assertNull(TransitLive.apply(plan().copy(estWaitSec = null), listOf(arr("SEB100100409", "421", 600))))
        assertTrue(TransitLive.matches(arr("ICB165000012", "9", 1), leg("10", "ICB365000012")))
    }
}
