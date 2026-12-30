package com.eunho.tagohub

import com.eunho.tagohub.data.ArrivalText
import com.eunho.tagohub.data.BoardRule
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.TransitLive
import com.eunho.tagohub.data.TransitPick
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.LegLives
import com.eunho.tagohub.data.TripPlan
import com.eunho.tagohub.data.TripWhen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** 웹 test/transitlive.test.js 와 같은 규칙 */
class TransitLiveTest {
    private fun leg(no: String = "421", route: String? = "SEB100100409", subway: Boolean = false) = TripLeg(
        routeId = "PLAN:BUS:$no", routeNo = no, boardStopId = "PLAN:가", boardName = "가", alightStopId = "PLAN:나", alightName = "나",
        fromSeq = 0, toSeq = 0, stops = 5, subway = subway, liveStopId = "SEB101000004", liveRouteId = route,
    )
    // 걷기 4분(267m → 240초), 어림 기다림 5분, 타기 21분, 모두 30분
    private fun plan(l: TripLeg = leg().copy(walkBeforeSec = 240, waitSec = 300, rideSec = 1260)) = TripPlan(BusStop("", "a", "가", null, null, null), BusStop("", "b", "나", null, null, null), 240 * (4000.0 / 3600), 0.0, listOf(l), fixedMinutes = 30)
    private fun arr(id: String, no: String, sec: Int?, prev: Int? = null) = BusArrival(id, no, null, null, prev, sec)
    private val t0 = TripWhen.ms(LocalDate.of(2026, 12, 30), 600)   // 10:00
    /** [at] 에 받은 도착들을 [i] 번째 탈것에 붙여 다시 맞춤 */
    private fun live(p: TripPlan, vararg a: BusArrival, at: Long = t0, i: Int = 0, times: (TripLeg) -> List<Int>? = { null }): TripPlan {
        val b = TransitLive.begin(p, t0)
        return TransitLive.retime(b.copy(legs = b.legs.mapIndexed { k, l -> if (k != i) l else TransitLive.withLives(l, LegLives(at, TransitLive.busLives(a.toList(), l))) }), b.now0!!, times, null)!!
    }

    @Test fun 걸어서_닿은_뒤_오는_첫_버스로() {
        val p = live(plan(), arr("SEB100100409", "421", 120), arr("SEB100100409", "421", 540, 4), arr("SEB100100410", "402", 250))
        assertEquals(540, p.legs[0].live!!.sec)
        assertEquals(30, p.minutes)   // 걷기 4분 + 기다림 5분 + 타기 21분
        assertEquals("9분 뒤 도착 · 4정거장 전 (실시간)", TransitLive.legWaitText(p.legs[0], t0))
        assertEquals("8분 뒤 도착 · 4정거장 전 (실시간)", TransitLive.legWaitText(p.legs[0], t0 + 60_000))
        assertEquals("5분 뒤 도착 (3분 전 실시간 자료)", TransitLive.legWaitText(p.legs[0], t0 + 200_000))
        assertEquals(TransitPick.Basis.Live, TransitPick.basisOf(p))
        assertEquals(listOf(t0 + 540_000 to t0 + 1_800_000), TransitLive.clocks(p))
    }

    /** 전주 61번 (사용자 신고 2026-12-24): 4정류장 앞 기점에 서 있는데 "5분 · 4정류장 전 · 실시간 반영"이었음 */
    @Test fun 기점에_선_버스는_출발_시각표로() {
        val still = arr("SEB100100409", "421", 337, 4).copy(vehicleType = "저상버스", departing = true)
        assertNull(live(plan(), still).legs[0].live)   // 언제 떠날지 모르면 어림 그대로
        assertEquals(900, live(plan(), still, arr("SEB100100409", "421", 900, 12)).legs[0].live!!.sec)
        val a = still.copy(arrSeconds = 746, departInSec = 409, departMin = 700)
        val p = live(plan(), a)
        assertEquals(746, p.legs[0].live!!.sec)
        assertFalse(TransitPick.basisOf(p) == TransitPick.Basis.Live)
        assertEquals("12분 뒤 도착 · 기점에서 11:40쯤 출발 (7분 후)", TransitLive.legWaitText(p.legs[0], t0))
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
        assertEquals("10 갈아탈 시간이 빠듯해요. 놓치면 다음 차까지 약 30분이에요", TransitLive.tightWait(two(leg("10").copy(waitSec = 60, schedSec = 30000, headSec = 1800))))
        assertNull(TransitLive.tightWait(two(leg("10").copy(waitSec = 60, schedSec = 30000, headSec = 300))))
        assertEquals("10 갈아탈 때 약 25분 기다려요", TransitLive.longWait(two(leg("10").copy(waitSec = 1500, schedSec = 30000))))
        assertEquals("10 배차가 약 60분이라, 갈아탈 때 놓치면 오래 기다릴 수 있어요", TransitLive.longWait(two(leg("10").copy(waitSec = 1800, headSec = 3600))))
    }

    @Test fun 기다림이_늘고_줄면_시간도() {
        assertEquals(30 + 16, live(plan(), arr("", "421", 1500)).minutes)   // 번호로, 기다림 21분
        val p = live(plan(), arr("SEB100100409", "421", 230))
        assertEquals(25, p.minutes)   // 닿자마자 탐
        // 새로 받으면 처음 어림이 아니라 지금 것에서 다시 셈
        assertEquals(27, live(p, arr("SEB100100409", "421", 330), at = t0 + 30_000).minutes)
    }

    @Test fun 탄_것으로_볼_버스가_떠나면_그대로() {
        val p = live(plan(), arr("SEB100100409", "421", 540))
        val q = live(p, arr("SEB100100409", "421", 700), at = t0 + 600_000)
        assertTrue(q.legs[0].gone)
        assertEquals(30, q.minutes)
        assertEquals("10:09에 떠났어요 (실시간)", TransitLive.legWaitText(q.legs[0], t0 + 600_000))
        // 늦어진 것이면 새 시각으로
        assertFalse(live(p, arr("SEB100100409", "421", 60), at = t0 + 600_000).legs[0].gone)
    }

    @Test fun 오는_버스가_모두_먼저_지나가면_배차만큼_뒤로() {
        val p = live(plan(plan().legs[0].copy(headSec = 720)), arr("SEB100100409", "421", 60))
        assertNull(p.legs[0].live)
        assertEquals(780 - 240, p.legs[0].waitSec)
        assertEquals("지금 오는 버스는 닿기 전에 지나가요 · 그다음은 10:13쯤 (실시간 + 배차 12분 어림)", TransitLive.legWaitText(p.legs[0], t0))
    }

    @Test fun 그_노선이_없으면_그대로() {
        val p = live(plan(), arr("X", "1", 600))
        assertNull(p.legs[0].live); assertEquals(30, p.minutes)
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
        val b = live(two(), arr("SEB100100409", "421", 1800), times = times)
        assertEquals(42000, b.legs[1].schedSec)
        assertEquals(111, b.minutes)
        assertNull(TransitLive.retime(two(), 72000, times, null))   // 막차 지남
        val c = two(); assertTrue(TransitLive.retime(c, 36000, { null }, null) === c)
    }

    @Test fun 갈아타는_버스도_실시간으로() {
        // 환승 정류장에 닿는 때는 10:25 → 10:20 버스는 못 타고 10:31 버스
        val p = live(two(), arr("GNB1", "9", 1200, 9), arr("GNB1", "9", 1860, 15), i = 1, times = times)
        assertEquals(360, p.legs[1].waitSec)
        assertEquals(42, p.minutes)
        assertEquals("10:31쯤 오는 버스 · 31분 뒤 도착 · 15정거장 전 (실시간)", TransitLive.legWaitText(p.legs[1], t0))
        // 40분 넘게 뒤에 탈 것은 묻지 않음
        assertEquals(listOf(0, 1), TransitLive.askable(TransitLive.begin(two(), t0), t0))
        assertEquals(listOf(0), TransitLive.askable(TransitLive.begin(two().let { it.copy(legs = listOf(it.legs[0].copy(rideSec = 3000), it.legs[1])) }, t0), t0))
    }
}
