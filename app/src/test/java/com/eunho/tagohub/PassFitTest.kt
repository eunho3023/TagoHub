package com.eunho.tagohub

import com.eunho.tagohub.data.DayKind
import com.eunho.tagohub.data.NoLiveText
import com.eunho.tagohub.data.PassFit
import com.eunho.tagohub.data.RouteLive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

/** 웹 test/routerows.test.js·crowd.test.js 와 같은 값 (2026-12-25 전주 420) */
class PassFitTest {
    private val deps = listOf(388, 440, 465, 513, 570)
    private fun at(d: Int, min: Int) = LocalDate.of(2026, 12, d).toEpochDay() * 1440 + min - 540
    private val week = listOf(14, 15, 16).flatMap { d -> listOf(456, 480, 530).map { at(d, it) } }

    @Test fun 실제_통과_기록에_맞춤() {
        val all = DayKind.entries.associateWith { deps }
        assertEquals(16.0, PassFit.fit(21.0, all, week, DayKind.Weekday), 1e-9)
        assertEquals(16.0, PassFit.fit(21.0, all, week, DayKind.Holiday), 1e-9)   // 휴일 기록이 모자라면 평일 것으로
        assertEquals(21.0, PassFit.fit(21.0, all - DayKind.Weekday, week, DayKind.Holiday), 1e-9)
        assertEquals(21.0, PassFit.fit(21.0, all, week.take(7), DayKind.Weekday), 1e-9)
        assertEquals(1.0, PassFit.fit(1.0, all, week, DayKind.Weekday), 1e-9)
        val xmas = week.indices.map { at(25, 459 + it % 2) }
        assertEquals(19.0, PassFit.fit(21.0, all, week + xmas, DayKind.Holiday), 1e-9)
        assertEquals(mapOf("R1" to listOf(10L, 30L)), PassFit.parse("""{"routes":{"R1":[10,30]}}"""))
    }

    @Test fun 방금_지나간_버스의_시각은_건너뜀() {
        val t = listOf(516, 550, 596)
        assertEquals("시간표 09:10", NoLiveText.planned(t, true, 548)!!.main)
        assertEquals("시간표 09:56", NoLiveText.planned(t, true, 548, 547)!!.main)
        assertEquals("시간표 09:10", NoLiveText.planned(t, true, 548, 530)!!.main)
    }

    @Test fun 앞뒤_정류장도_도착_예정에_맞춤() {
        val a = RouteLive.Approach(2, 120.0)
        assertEquals(30.0, RouteLive.fitDue(a, true, 240.0, 60.0).sec, 1e-9)
        assertEquals(180.0, RouteLive.fitDue(RouteLive.Approach(3, 360.0), false, 240.0, 60.0).sec, 1e-9)
    }
}
