package com.eunho.tagohub

import com.eunho.tagohub.data.JeonjuClock
import org.junit.Assert.assertEquals
import org.junit.Test

class JeonjuClockTest {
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
