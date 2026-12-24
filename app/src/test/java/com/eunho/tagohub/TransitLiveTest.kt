package com.eunho.tagohub

import com.eunho.tagohub.data.ArrivalText
import com.eunho.tagohub.data.BoardRule
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.TransitLive
import com.eunho.tagohub.data.TransitPick
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.TripPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/transitlive.test.js 와 같은 규칙 */
class TransitLiveTest {
    private fun leg(no: String = "421", route: String? = "SEB100100409", subway: Boolean = false) = TripLeg(
        routeId = "PLAN:BUS:$no", routeNo = no, boardStopId = "PLAN:가", boardName = "가", alightStopId = "PLAN:나", alightName = "나",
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

    /** 전주 61번 (사용자 신고 2026-12-24): 4정류장 앞 기점에 서 있는데 "5분 · 4정류장 전 · 실시간 반영"이었음 */
    @Test fun 기점에_선_버스는_출발_시각표로() {
        val still = arr("SEB100100409", "421", 337, 4).copy(vehicleType = "저상버스", departing = true)
        assertNull(TransitLive.apply(plan(), listOf(still)))   // 언제 떠날지 모르면 어림 그대로
        assertEquals(900, TransitLive.apply(plan(), listOf(still, arr("SEB100100409", "421", 900, 12)))!!.firstWaitSec)
        val a = still.copy(arrSeconds = 746, departInSec = 409, departMin = 700)
        val p = TransitLive.apply(plan(), listOf(a), 0L)!!
        assertEquals(746, p.firstWaitSec)
        assertEquals(TransitPick.Basis.Sched, TransitPick.basisOf(p))
        assertEquals("첫 버스 12분 26초 (기점 11:40 출발 예정)", TransitLive.firstWaitText(746, 0L, 0L, p.firstAtOrigin, p.firstDepartMin))
        assertEquals("첫 버스 12분 26초 (기점 출발 전, 시간표)", TransitLive.firstWaitText(746, 0L, 0L, p.firstAtOrigin))
        assertEquals("12분 · 기점에서 11:40쯤 출발 (7분 후) · 저상", ArrivalText.tripLine(a))
        assertEquals("기점 출발 전 · 4정류장 전 · 저상", ArrivalText.tripLine(still))
        // 승차 알림: 출발 전이면 정류장 수로 울리지 않고, 다른 버스가 달려오면 그쪽을 봄
        assertFalse(BoardRule(stops = 4).reached(a)); assertFalse(BoardRule(minutes = 10).reached(still)); assertFalse(BoardRule(minutes = 10).reached(a))
        assertTrue(BoardRule(minutes = 10).reached(a.copy(arrSeconds = 580, departInSec = 243)))
        assertEquals(900, BoardRule.next(listOf(still, arr("SEB100100409", "421", 900, 12)), "SEB100100409")!!.arrSeconds)
    }

    @Test fun 갈아탈_때_오래_기다리면_알림() {
        fun two(l: TripLeg) = plan().copy(legs = listOf(leg().copy(headSec = 7200), l))
        assertNull(TransitLive.longWait(plan(leg().copy(headSec = 7200))))   // 첫 버스는 시간을 맞춰 나갈 수 있음
        assertNull(TransitLive.longWait(two(leg("10").copy(waitSec = 600, schedSec = 30000, headSec = 7200))))
        assertEquals("10 갈아탈 때 약 25분 기다려요", TransitLive.longWait(two(leg("10").copy(waitSec = 1500, schedSec = 30000))))
        assertEquals("10 배차가 약 60분이라, 갈아탈 때 놓치면 오래 기다릴 수 있어요", TransitLive.longWait(two(leg("10").copy(waitSec = 1800, headSec = 3600))))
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

    /** 걷기 4분 + 기다림 5분 + 타기 15분 + 환승 1분 + 기다림 30분 + 타기 10분 + 걷기 1분 = 66분 (웹 시험과 같은 경우) */
    private fun two() = plan(leg().copy(rideSec = 900, waitSec = 300, walkBeforeSec = 240)).let {
        it.copy(fixedMinutes = 66, legs = it.legs + leg("9", "GNB1").copy(rideSec = 600, waitSec = 1800, headSec = 3600))
    }
    private val times = { l: TripLeg -> if (l.liveRouteId == "GNB1") listOf(540, 640, 700) else null }

    @Test fun 갈아타는_버스는_공식_시간표로() {
        val a = TransitLive.retime(two(), 36000, times, null)!!
        assertEquals(38400, a.legs[1].schedSec)
        assertEquals(51, a.minutes)
        assertEquals("10:40쯤 도착 (배차시간표)", TransitLive.legWaitText(a.legs[1]))
        // 첫 버스가 30분 뒤에 오면 다음 차 11:40
        val live = TransitLive.apply(two(), listOf(arr("SEB100100409", "421", 1800)))!!
        val b = TransitLive.retime(live, 36000, times, null)!!
        assertEquals(42000, b.legs[1].schedSec)
        assertEquals(111, b.minutes)
        assertNull(TransitLive.retime(two(), 72000, times, null))   // 막차 지남
        val c = two(); assertTrue(TransitLive.retime(c, 36000, { null }, null) === c)
    }
}
