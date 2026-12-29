package com.eunho.tagohub

import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.TripPlan
import com.eunho.tagohub.data.TripWhen
import com.eunho.tagohub.data.TripWhen.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** 웹 test/tripwhen.test.js 와 같은 규칙 */
class TripWhenTest {
    private fun at(day: Int, h: Int, m: Int) = TripWhen.ms(LocalDate.of(2026, 12, day), h * 60 + m)
    private val now = at(30, 10, 0)

    // 걷기 5분 → 버스 20분 → 걷기 1분, 어림 기다림 10분
    private val plan = TripPlan(BusStop("", "a", "가", null, null, null), BusStop("", "b", "나", null, null, null), 333.0, 66.0,
        listOf(TripLeg("PLAN:BUS:61", "61", "PLAN:가", "가", "PLAN:나", "나", 0, 0, 5, liveStopId = "S1", liveRouteId = "JJB1", rideSec = 1200, walkBeforeSec = 300, waitSec = 600, headSec = 1200)),
        fixedMinutes = 36, estWaitSec = 600)
    private fun fit(w: TripWhen, times: List<Int>?, day: Int = 31) = w.fit(listOf(TripWhen.Found(plan, at(day, 0, 0), null)), { _, _ -> times }, now)

    @Test fun 단추_글() {
        assertEquals("지금 출발", TripWhen.text(null, now))
        assertEquals("오늘 14:30 출발", TripWhen.text(TripWhen(Kind.Depart, at(30, 14, 30)), now))
        assertEquals("내일 09:00까지 도착", TripWhen.text(TripWhen(Kind.Arrive, at(31, 9, 0)), now))
        assertEquals("1월 2일(토) 00:05 출발", TripWhen.text(TripWhen(Kind.Depart, TripWhen.ms(LocalDate.of(2027, 1, 2), 5)), now))
        assertEquals("내일 23:50 출발 → 모레 00:10쯤 도착", TripWhen.spanText(at(31, 23, 50), at(31, 24, 10), true, now))
    }

    @Test fun 고를_수_없는_시각() {
        assertTrue(TripWhen.error(now - 120_000, now)!!.contains("지난 시각"))
        assertNull(TripWhen.error(now, now))
        assertTrue(TripWhen.error(now + 31L * 86_400_000, now)!!.contains("30일"))
        assertTrue(TripWhen(Kind.Depart, now - 120_000).past(now))
    }

    @Test fun 지금_도로_속도는_곧_떠날_때만() {
        assertTrue(TripWhen.nearNow(null, 0, now)); assertTrue(TripWhen.nearNow(TripWhen(Kind.Depart, now + 1_200_000), 0, now))
        assertFalse(TripWhen.nearNow(TripWhen(Kind.Depart, now + 3_600_000), 9999, now)); assertTrue(TripWhen.nearNow(TripWhen(Kind.Arrive, now + 18_000_000), 17400, now))
        assertFalse(TripWhen.nearNow(TripWhen(Kind.Arrive, now + 5_100_000), 600, now))
    }

    @Test fun 자동차_나갈_때와_닿을_때() {
        assertEquals(TripWhen.Span(at(30, 11, 0), at(30, 11, 30)), TripWhen(Kind.Depart, at(30, 11, 0)).span(1800, now))
        assertEquals(at(30, 10, 29), TripWhen(Kind.Arrive, at(30, 11, 0)).span(1830, now).leave)
        assertTrue(TripWhen(Kind.Arrive, at(30, 10, 10)).span(1800, now).late)
    }

    @Test fun 나중에_출발은_그때_뒤_첫_차() {
        val p = fit(TripWhen(Kind.Depart, at(31, 8, 0)), listOf(480, 500, 520)).single()
        assertEquals(500 * 60, p.legs[0].schedSec)
        assertEquals(at(31, 8, 0), p.leaveAt); assertEquals(at(31, 8, 41), p.arriveAt)
        assertTrue(fit(TripWhen(Kind.Depart, at(31, 12, 0)), listOf(480)).isEmpty())
    }

    @Test fun 도착_시각은_그때까지_닿는_가장_늦은_출발() {
        val t = listOf(480, 500, 520)
        fun leave(h: Int, m: Int) = fit(TripWhen(Kind.Arrive, at(31, h, m)), t).singleOrNull()
        assertEquals(at(31, 8, 15), leave(8, 45)!!.leaveAt); assertEquals(at(31, 8, 41), leave(8, 45)!!.arriveAt)
        assertEquals(at(31, 8, 15), leave(8, 41)!!.leaveAt)
        assertEquals(at(31, 7, 55), leave(8, 40)!!.leaveAt)
        assertNull(leave(8, 10))   // 첫차로도 늦음
        assertEquals(at(31, 8, 24), fit(TripWhen(Kind.Arrive, at(31, 9, 0)), null).single().leaveAt)   // 배차 어림
    }

    @Test fun 지금보다_앞선_출발은_없음() {
        assertTrue(fit(TripWhen(Kind.Arrive, at(30, 10, 22)), listOf(600, 640), 30).isEmpty())
        assertEquals(at(30, 10, 35), fit(TripWhen(Kind.Arrive, at(30, 11, 5)), listOf(600, 640), 30).single().leaveAt)
    }
}
