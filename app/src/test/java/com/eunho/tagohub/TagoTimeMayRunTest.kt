package com.eunho.tagohub

import com.eunho.tagohub.core.TagoTime
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 갈래 노선 버스가 지금 길 위에 있을 수 있는지 (웹 crowd.test.js mayRun 과 같은 값) */
class TagoTimeMayRunTest {
    private fun m(h: Int, mi: Int) = h * 60 + mi

    @Test
    fun onceADayBranchDropsNightBuses() {
        // 전주 3-2 동부시장→전주대: 하루 1번 06:07, 36정류장. 밤 9시에 다른 갈래 버스가 붙어 왔음 (2026-12-09)
        assertFalse(TagoTime.mayRun("06:07", "06:07", 36, m(21, 17)))
        assertTrue(TagoTime.mayRun("06:07", "06:07", 36, m(6, 50)))
        assertTrue(TagoTime.mayRun("06:07", "06:07", 36, m(5, 50)))
        assertFalse(TagoTime.mayRun("06:07", "06:07", 36, m(5, 40)))
        assertTrue(TagoTime.mayRun("06:07", "06:07", 10, m(7, 7)))
        assertFalse(TagoTime.mayRun("06:07", "06:07", 10, m(7, 8)))
    }

    @Test
    fun lastTripPastMidnightAndUnknownTimes() {
        assertTrue(TagoTime.mayRun("05:30", "23:30", 40, m(1, 0)))
        assertFalse(TagoTime.mayRun("05:30", "23:30", 40, m(2, 0)))
        assertTrue(TagoTime.mayRun(null, "06:07", 36, m(21, 0)))
        assertTrue(TagoTime.mayRun("", "", 36, m(21, 0)))
    }
}
