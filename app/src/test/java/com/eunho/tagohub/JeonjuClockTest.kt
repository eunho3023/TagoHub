package com.eunho.tagohub

import com.eunho.tagohub.data.JeonjuClock
import org.junit.Assert.assertEquals
import org.junit.Test

class JeonjuClockTest {
    @Test
    fun 같은_값이_다시_오면_새로고침해도_늘지_않음() {
        val c = com.eunho.tagohub.data.RepeatClock
        c.clear()
        fun bus(sec: Int, stops: Int?) = listOf(com.eunho.tagohub.data.BusArrival(routeId = "A", routeNo = "1", routeType = null, vehicleType = null, prevStops = stops, arrSeconds = sec))
        fun at(sec: Int, stops: Int?, s: Int) = c.hold(bus(sec, stops), "s", 1_000_000L + s * 1000L)[0].arrSeconds
        assertEquals(300, at(300, 5, 0))
        assertEquals(280, at(300, 5, 20))
        assertEquals(265, at(300, 5, 35))
        assertEquals(330, at(330, 5, 50))      // 새 값(늦어짐)은 그대로 따름
        assertEquals(100, at(120, 5, 60).let { at(120, 5, 140) })   // 5정류장 남았으면 100초 아래로는 안 줄임
        assertEquals(300, at(300, 5, 200))     // 오래 안 물었으면 새로 셈
        assertEquals(-20, at(40, 1, 300).let { at(40, 1, 360) })    // 바로 앞이던 버스는 다 줄면 빠짐
    }

    @Test
    fun 같은_버스가_같은_값이면_처음_본_때부터_이어_셈() {
        JeonjuClock.clear()
        val t0 = 1_000_000L
        assertEquals(153, JeonjuClock.hold("s|b1", 1, 153, t0))
        assertEquals(138, JeonjuClock.hold("s|b1", 1, 153, t0 + 15_000))
        assertEquals(88, JeonjuClock.hold("s|b1", 1, 153, t0 + 65_000))
        assertEquals(-7, JeonjuClock.hold("s|b1", 1, 153, t0 + 160_000))
        assertEquals(153, JeonjuClock.hold("s|b2", 1, 153, t0 + 65_000))
        assertEquals(20, JeonjuClock.hold("s|b1", 0, 20, t0 + 170_000))
        assertEquals(15, JeonjuClock.hold("s|b1", 0, 20, t0 + 175_000))
        assertEquals(153, JeonjuClock.hold(null, 1, 153, t0))
        assertEquals(null, JeonjuClock.hold("s|b3", 1, null, t0))
    }
}
