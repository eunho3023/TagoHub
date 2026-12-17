package com.eunho.tagohub

import com.eunho.tagohub.data.KlidLive
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 초정밀 버스를 노선 선 따라 앞으로 (웹 test/klidlive.test.js 와 같은 경우) */
class KlidLiveTest {
    // 동쪽으로 약 1km 갔다가 같은 길로 돌아오는 왕복 노선
    private val e = 0.011
    private val line = KlidLive.Line(listOf(LatLng(35.5, 129.0), LatLng(35.5, 129.0 + e), LatLng(35.5001, 129.0 + e), LatLng(35.5001, 129.0)))

    @Test fun projectPicksSideByHeading() {
        val p = LatLng(35.50005, 129.0 + e / 2)
        val go = KlidLive.project(line, p, 90.0)!!
        val back = KlidLive.project(line, p, 270.0)!!
        assertEquals(line.cum[1] / 2, go, 5.0)
        assertTrue(back > line.cum[2])
        assertNull(KlidLive.project(line, LatLng(35.51, 129.005), 90.0))
    }

    @Test fun moveGivesPathAheadAndProgress() {
        val at = 1_000_000L
        val m = KlidLive.move(line, 0.0, 10.0, at, at + 15_000)   // 10m/s, 15초 지남
        val lead = KlidLive.LEAD_MAX_M                           // 750m 갈 수 있지만 700m 까지
        assertEquals(150.0 / lead, m.startFrac, 1e-6)
        assertEquals(((lead - 150.0) / 10.0 * 1000).toLong(), m.durationMs)
        assertEquals(0.0, m.path.first().lng - 129.0, 1e-9)
        val stopped = KlidLive.move(line, 100.0, 0.0, at, at + 15_000)
        assertEquals(1, stopped.path.size)
        assertEquals(0L, stopped.durationMs)
    }

    @Test fun trackerUsesAverageSpeedBetweenFixes() {
        val t = KlidLive.Tracker()
        val at = 1_000_000L
        val a = t.place("x", line, 35.5, 129.0, at, 36.0, 90.0)!!
        assertEquals(10.0, a.second, 1e-9)                       // 처음엔 받은 순간 속도
        val b = t.place("x", line, 35.5, 129.0 + e * 0.5, at + 60_000, 0.0, 90.0)
        assertNotNull(b)
        assertEquals(b!!.first / 60.0, b.second, 1e-6)           // 순간 속도 0 이어도 실제로 간 평균
        val again = t.place("x", line, 35.5, 129.0 + e * 0.5, at + 60_000, 0.0, 90.0)!!
        assertEquals(b.second, again.second, 1e-9)               // 같은 자료를 다시 붙여도 그대로
        assertEquals("USB192000001", KlidLive.routeId("3100000000", "192000001"))
        assertNull(KlidLive.routeId("4719000000", "1"))          // 구미는 노선 id 가 달라 없음
    }
}
