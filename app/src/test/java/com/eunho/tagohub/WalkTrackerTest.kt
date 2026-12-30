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
        assertEquals(null, t.go(2.0, 88.0).speak)                // 두 번 이어져야 돌아온 것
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

    private fun line(vararg p: Pair<Double, Double>) = p.map { at(it.first, it.second) }

    /** 돌아서 제자리로 오는 길: 처음부터 도착이라고 하지 않음 */
    @Test fun loopStartsAtTheStart() {
        val t = WalkTracker(line(0.0 to 0.0, 0.0 to 200.0, 200.0 to 200.0, 200.0 to 0.0, 0.0 to 0.0), "집")
        val u = t.go(4.0, 0.0)
        assertFalse(u.finished); assertTrue(u.leftM > 780)
    }

    /** 나란한 골목(12m)을 돌아 나오는 길: 옆으로 7m 튄 위치에 건너뛰지 않음 */
    @Test fun hairpinIsNotSkipped() {
        val t = WalkTracker(line(0.0 to 0.0, 0.0 to 60.0, 12.0 to 60.0, 12.0 to 0.0, 12.0 to -80.0), "집"); val said = ArrayList<String>()
        for (y in 0..60 step 2) t.go(if (y % 10 == 0) 7.0 else 1.0, y.toDouble()).let { u -> assertFalse(u.finished); u.speak?.let(said::add) }
        assertEquals(listOf("40미터 앞에서 오른쪽으로 꺾어요.", "오른쪽으로 꺾고 바로 오른쪽으로 꺾으세요."), said)
        for (x in 0..12 step 2) t.go(x.toDouble(), 60.0)
        var left = 0.0
        for (y in 60 downTo -40 step 2) left = t.go(11.0, y.toDouble()).leftM
        assertEquals(40.0, left, 3.0)
    }

    /** 놓치고 지나친 모퉁이로 돌아오면 다시 알림, 말하는 동안 화면도 그 모퉁이 */
    @Test fun missedTurnIsToldAgain() {
        val t = WalkTracker(path, "집")
        for (y in 0..190 step 2) t.go(0.0, y.toDouble())
        assertEquals("지금 오른쪽으로", t.go(0.0, 192.0).next)
        for (y in 194..270 step 2) t.go(0.0, y.toDouble())
        assertTrue(t.go(0.0, 272.0).off)
        val said = (268 downTo 196 step 3).mapNotNull { t.go(0.0, it.toDouble()).speak }
        assertEquals(1, said.size); assertTrue(said[0], said[0].startsWith("다시 길로 들어왔어요. 오른쪽으로 꺾으세요."))
    }

    /** 길에서 40m 쯤 떨어져 나란히 걸을 때 두 말이 번갈아 나오지 않음 */
    @Test fun parallelStreetSaysItOnce() {
        val t = WalkTracker(line(0.0 to 0.0, 0.0 to 800.0), "집"); val said = ArrayList<String>()
        for (y in 0..60 step 2) t.go(0.0, y.toDouble())
        for (y in 60..700 step 2) t.go(if (y / 20 % 2 == 0) 44.0 else 37.0, y.toDouble()).speak?.let(said::add)
        assertEquals(listOf("길에서 벗어난 것 같아요. 지도를 확인해 주세요."), said)
    }

    /** 촘촘한 점으로 된 길도 모퉁이에서 꺾으라고 함 */
    @Test fun denseCorner() {
        val t = WalkTracker(line(0.0 to 0.0, 0.0 to 100.0) + (1..8).map { at(it * 10.0, 100.0) }, "집"); val at = ArrayList<Int>()
        for (y in 0..100 step 2) if (t.go(0.0, y.toDouble()).speak?.contains("꺾으세요") == true) at += y
        assertEquals(1, at.size); assertTrue(at[0] in 86..92)
    }

    /** 위치가 한참 끊겼다가 앞쪽에서 이어지면 따라감 */
    @Test fun gapCatchesUp() {
        val t = WalkTracker(path, "집")
        for (y in 0..50 step 2) t.go(0.0, y.toDouble())
        var u = t.go(0.0, 170.0)
        for (y in 171..176) u = t.go(0.0, y.toDouble())
        assertEquals(274.0, u.leftM, 4.0)
    }

    @Test fun words() {
        assertEquals("30미터", WalkTracker.say(33.0)); assertEquals("1.2킬로미터", WalkTracker.say(1234.0)); assertEquals("2킬로미터", WalkTracker.say(2010.0))
    }
}
