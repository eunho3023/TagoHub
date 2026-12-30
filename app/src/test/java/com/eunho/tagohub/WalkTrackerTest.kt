package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.WalkTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WalkTrackerTest {
    private val kx = 111_320.0 * Math.cos(Math.toRadians(37.5))
    private fun at(x: Double, y: Double) = LatLng(37.5 + y / 110_540.0, 127.0 + x / kx)
    /** 북쪽 200m → 오른쪽(동) 150m → 왼쪽(북) 100m */
    private val path = listOf(at(0.0, 0.0), at(0.0, 200.0), at(150.0, 200.0), at(150.0, 300.0))
    private fun WalkTracker.go(x: Double, y: Double, acc: Double = 8.0) = at(x, y).let { update(it.lat, it.lng, acc) }

    @Test fun turnsAreToldOnceAheadAndOnceThere() {
        val t = WalkTracker(path, "집"); val said = ArrayList<String>()
        for (y in 0..200 step 2) t.go(1.0, y.toDouble()).speak?.let(said::add)
        for (x in 0..150 step 2) t.go(x.toDouble(), 201.0).speak?.let(said::add)
        var end = false
        for (y in 200..300 step 2) t.go(150.0, y.toDouble()).let { u -> u.speak?.let(said::add); end = end || u.finished }
        assertEquals(listOf("40미터 앞에서 오른쪽으로 꺾어요.", "오른쪽으로 꺾으세요. 그다음 150미터 걸어요.", "40미터 앞에서 왼쪽으로 꺾어요.", "왼쪽으로 꺾으세요. 그다음 100미터 걸어요.",
            "집 근처예요. 도보 안내를 마칠게요."), said)
        assertTrue(end)
    }

    @Test fun jumpAndPoorFixAreIgnored() {
        val t = WalkTracker(path, "집")
        for (y in 0..100 step 5) t.go(0.0, y.toDouble())
        assertEquals(null, t.go(90.0, 100.0).speak)              // 한 번 튄 위치
        val u = t.go(0.0, 195.0, acc = 70.0)                     // 오차 70m: 꺾으라고 하지 않음
        assertEquals(null, u.speak); assertEquals(350.0, u.leftM, 1.0)
        assertFalse(t.go(0.0, 105.0).off)
    }

    @Test fun offRouteOnceThenBack() {
        val t = WalkTracker(path, "집")
        for (y in 0..100 step 5) t.go(0.0, y.toDouble())
        val said = (1..10).mapNotNull { t.go(-30.0 - it * 8, 100.0).speak }
        assertEquals(listOf("길에서 벗어난 것 같아요. 지도를 확인해 주세요."), said)
        assertEquals("다시 길로 들어왔어요.", t.go(2.0, 90.0).speak)
        assertEquals("110m 앞 오른쪽", t.go(2.0, 92.0).next)
    }

    /** 같은 길을 되돌아오는 경로: 갈 때 돌아오는 쪽으로 건너뛰지 않음 */
    @Test fun outAndBack() {
        val t = WalkTracker(listOf(at(0.0, 0.0), at(0.0, 300.0), at(0.0, 0.0)), "집")
        var u = t.go(0.0, 0.0)
        assertFalse(u.finished)
        for (y in 0..120 step 3) u = t.go(0.0, y.toDouble())
        assertEquals(480.0, u.leftM, 5.0)
    }

    @Test fun words() {
        assertEquals("30미터", WalkTracker.say(33.0)); assertEquals("1.2킬로미터", WalkTracker.say(1234.0)); assertEquals("2킬로미터", WalkTracker.say(2010.0))
    }
}
