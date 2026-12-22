package com.eunho.tagohub

import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.Shapes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ShapeFixTest {
    @Test
    fun removeDetours_replacesBlockLoopOnly() {
        // 동쪽으로 곧게 가는 노선. 두 번째 구간에서 OSRM 이 블록(약 300m × 300m)을 한 바퀴 돌았음
        val s0 = LatLng(35.8000, 127.1000); val s1 = LatLng(35.8000, 127.1050); val s2 = LatLng(35.8000, 127.1100)
        val shape = listOf(s0, LatLng(35.8000, 127.1025), s1,
            LatLng(35.8000, 127.1080), LatLng(35.7973, 127.1080), LatLng(35.7973, 127.1050), LatLng(35.8000, 127.1050), // 한 바퀴
            LatLng(35.8000, 127.1075), s2)
        val fixed = Shapes.removeDetours(shape, listOf(s0, s1, s2))
        val before = Shapes.length(shape)
        val after = Shapes.length(fixed)
        assertTrue("고친 뒤 ${after.toInt()}m < 고치기 전 ${before.toInt()}m", after < before - 800)
        assertTrue(fixed.contains(LatLng(35.8000, 127.1025)))                 // 정상 구간은 그대로
        assertTrue(fixed.none { it.lat < 35.7999 })                          // 블록 아래쪽으로 내려가지 않음
        assertEquals(Geo.meters(s0.lat, s0.lng, s2.lat, s2.lng), after, 5.0)
    }
}

class ShapeSliceTest {
    @Test
    fun slice_betweenTwoStops() {
        // ㄱ자로 꺾이는 공식 모양: 동쪽으로 가다 북쪽으로
        val shape = listOf(LatLng(35.80, 127.10), LatLng(35.80, 127.11), LatLng(35.80, 127.12), LatLng(35.81, 127.12))
        val a = LatLng(35.80001, 127.105)     // 첫 구간 가운데 (도로 옆 1m)
        val b = LatLng(35.805, 127.12001)     // 꺾인 뒤 가운데
        val s = Shapes.slice(shape, a, b)!!
        assertEquals(127.105, s.first().lng, 1e-4)
        assertTrue(s.contains(LatLng(35.80, 127.11)) && s.contains(LatLng(35.80, 127.12)))   // 사이 점과 꺾이는 점 그대로
        assertEquals(35.805, s.last().lat, 1e-4)
        assertEquals(null, Shapes.slice(shape, b, a))                       // 순서가 거꾸로면 null
        assertEquals(null, Shapes.slice(shape, a, LatLng(35.9, 127.3)))     // 모양에서 먼 정류장이면 null
    }
}
