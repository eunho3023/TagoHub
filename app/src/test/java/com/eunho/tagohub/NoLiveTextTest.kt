package com.eunho.tagohub

import com.eunho.tagohub.data.NoLiveText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NoLiveTextTest {
    private fun at(h: Int, m: Int) = h * 60 + m

    @Test
    fun endedShowsNextFirstBusAndWait() {
        // 구례 7-4: 06:10~19:30. 새벽 1:41 → 첫차까지 4시간 29분
        val night = NoLiveText.describe("06:10", "19:30", 290, at(1, 41))!!
        assertTrue(night.ended)
        assertEquals("운행 종료", night.main)
        assertEquals("첫차 06:10 · 4시간 29분 후", night.sub)
        // 막차 뒤 90분 넘음 → 내일 첫차
        assertEquals("내일 첫차 06:10 · 8시간 40분 후", NoLiveText.describe("06:10", "19:30", null, at(21, 30))!!.sub)
        // 막차 뒤 90분 안 → 아직 달릴 수 있음
        assertEquals("운행 종료", NoLiveText.describe("06:10", "19:30", null, at(20, 0))!!.main)
    }

    @Test
    fun inServiceShowsNextDepartureOrLastBus() {
        val t = NoLiveText.describe("06:00", "22:00", 20, at(14, 25))!!   // 06:00 부터 20분마다 → 14:40
        assertEquals("다음 출발 약 14:40", t.main)
        assertEquals("15분 후 · 기점", t.sub)
        assertEquals(Pair("막차 22:00", "1시간 5분 후 · 기점"), NoLiveText.describe("06:00", "22:00", null, at(20, 55))!!.let { it.main to it.sub })
        assertEquals("첫차 06:00", NoLiveText.describe("06:00", "22:00", null, at(5, 45))!!.main)   // 첫차 30분 전부터
        assertEquals("1시간", NoLiveText.duration(60))
        assertNull(NoLiveText.describe(null, "22:00", 10, at(12, 0)))
    }

    @Test
    fun lastBusAfterMidnight() {
        // 05:30~00:30: 23:50 은 운행 중, 막차까지 40분
        assertEquals("막차 00:30", NoLiveText.describe("05:30", "00:30", null, at(23, 50))!!.main)
        assertEquals("운행 종료", NoLiveText.describe("05:30", "00:30", null, at(3, 0))!!.main)
    }

    @Test
    fun onceADayRoute() {
        // 전주 165 이서회차지→호남고속: 하루 한 번 22:40 (첫차 = 막차)
        val t = NoLiveText.describe("22:40", "22:40", null, at(20, 43))!!
        assertEquals("하루 1번 22:40", t.main)
        assertEquals("1시간 57분 후 · 기점", t.sub)
        assertEquals("운행 종료", NoLiveText.describe("06:00", "06:00", null, at(7, 0))!!.main)
        assertEquals("운행 종료", NoLiveText.describe("06:00", "06:00", null, at(20, 43))!!.main)
        assertEquals(true, NoLiveText.onceADay("06:00", "06:00"))
        assertEquals(false, NoLiveText.onceADay("06:00", "22:20"))
    }
    @Test
    fun stopRestSaysEndedOrBeforeFirst() {
        val two = listOf("06:10" to "19:30", "05:40" to "22:00")
        assertEquals("운행 종료 · 첫차 05:40", NoLiveText.stopRest(two, at(1, 0)))
        assertEquals("첫차 전 · 첫차 05:40", NoLiveText.stopRest(two, at(4, 0)))
        assertEquals("운행 종료 · 내일 첫차 05:40", NoLiveText.stopRest(two, at(23, 40)))
        assertNull(NoLiveText.stopRest(two, at(21, 30)))
        assertNull(NoLiveText.stopRest(two + (null to null), at(1, 0)))
        assertNull(NoLiveText.stopRest(listOf("05:30" to "00:30"), at(0, 50)))
        assertNull(NoLiveText.stopRest(emptyList(), at(1, 0)))
    }

    @Test
    fun tripTagMarksFirstAndLastBus() {
        // 06:00~22:00, 배차 15분
        assertEquals("첫차", NoLiveText.tripTag("06:00", "22:00", 15, at(5, 50), 0, 2))   // 첫차 출발 전, 맨 앞 차
        assertEquals("첫차", NoLiveText.tripTag("06:00", "22:00", 15, at(6, 10), 0, 1))
        assertNull(NoLiveText.tripTag("06:00", "22:00", 15, at(6, 10), 1, 2))             // 둘째 차는 첫차가 아님
        assertNull(NoLiveText.tripTag("06:00", "22:00", 15, at(6, 20), 0, 1))             // 두 번째 차가 떠난 뒤
        assertEquals("막차", NoLiveText.tripTag("06:00", "22:00", 15, at(22, 20), 0, 1))  // 막차 떠난 뒤 오는 차 하나
        assertNull(NoLiveText.tripTag("06:00", "22:00", 15, at(22, 20), 0, 2))            // 둘이면 어느 게 막차인지 모름
        assertNull(NoLiveText.tripTag("06:00", "22:00", 15, at(21, 50), 0, 1))            // 막차 아직 안 떠남
        assertEquals("막차", NoLiveText.tripTag("05:30", "00:30", 20, at(0, 50), 0, 1))   // 자정 넘은 막차
        assertEquals("첫차", NoLiveText.tripTag("05:30", "00:30", 20, at(5, 20), 0, 1))
        assertNull(NoLiveText.tripTag("06:00", "06:00", null, at(6, 5), 0, 1))           // 하루 한 번
        assertNull(NoLiveText.tripTag(null, "22:00", 15, at(22, 20), 0, 1))
    }
}
