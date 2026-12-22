package com.eunho.tagohub

import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.PathMath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PathMathTest {
    private val east = listOf(LatLng(35.80, 127.10), LatLng(35.80, 127.11), LatLng(35.80, 127.12))

    @Test
    fun offset_rightOfTravel_byMeters() {
        // 소통 선: 확대하면 밀지 않고 멀리서는 겹치지 않을 만큼만 (웹 test/sideline.test.js 와 같은 값)
        assertEquals(0.0, PathMath.flowSide(0.48, 2.0), 0.0)
        assertEquals(0.0, PathMath.flowSide(0.96, 2.0), 0.0)
        assertEquals(6.0, PathMath.flowSide(3.84, 2.0), 0.0)
        assertTrue(PathMath.flowSide(30.7, 2.0) > 50)
        val o = PathMath.offsetMeters(east, 12.0)            // 동쪽으로 가면 오른쪽 = 남쪽
        assertTrue(o.all { it.lat < 35.80 })
        o.zip(east).forEach { (a, b) -> assertEquals(12.0, Geo.meters(a.lat, a.lng, b.lat, b.lng), 0.3) }
        val back = PathMath.offsetMeters(east.reversed(), 12.0) // 반대 방향은 북쪽 → 두 방향이 서로 반대편
        assertTrue(back.all { it.lat > 35.80 })
    }

    @Test
    fun flowLine_shownWhenItCrossesScreen() {
        assertTrue(PathMath.touches(east, 35.79, 127.103, 35.81, 127.105))    // 꼭짓점이 모두 화면 밖이어도 지나감
        assertTrue(PathMath.touches(east, 35.79, 127.115, 35.81, 127.13))     // 가운데는 화면 밖
        assertTrue(!PathMath.touches(east, 35.81, 127.10, 35.82, 127.12))
    }

    @Test
    fun vehicle_glidesThenFollowsPath() {
        val from = LatLng(35.799, 127.10)
        val mid = PathMath.vehicleAt(east, 0.0, 1.0, 10_000, from, 600, 300)    // 미끄러지는 중: 시작점과 직전 자리 사이
        assertTrue(mid.lat > 35.799 && mid.lat < 35.80)
        val half = PathMath.vehicleAt(east, 0.0, 1.0, 10_000, from, 600, 600 + 5_000)
        assertEquals(127.11, half.lng, 1e-4)                                   // 절반 = 가운데
        val end = PathMath.vehicleAt(east, 0.0, 1.0, 10_000, null, 0, 99_000)
        assertEquals(127.12, end.lng, 1e-9)                                     // 끝에서 멈춤
        assertEquals(35.80, PathMath.vehicleAt(listOf(LatLng(35.80, 127.1)), 0.0, 0.0, 0, null, 0, 0).lat, 1e-9)
    }

    @Test
    fun metersPerPixel() {
        val mpp = PathMath.metersPerPixel(LatLng(35.80, 127.10), LatLng(35.80, 127.11), 1000)
        assertTrue(mpp in 0.85..0.95) // 약 905m / 1000px
    }
}
