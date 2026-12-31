package com.eunho.tagohub

import com.eunho.tagohub.data.EditPath
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.RouteTravel
import com.eunho.tagohub.data.SharedSegTimes
import org.junit.Assert.assertEquals
import org.junit.Test

class MapEditsTest {
    private val a = LatLng(35.8000, 127.1000)
    private val b = LatLng(35.8000, 127.1100)   // 동쪽 약 900m
    private val c = LatLng(35.8100, 127.1100)

    @Test fun simplifyKeepsCornersDropsStraightPoints() {
        val mid = LatLng(35.8000, 127.1050)  // a-b 직선 위
        assertEquals(listOf(a, b, c), EditPath.simplify(listOf(a, mid, b, c), 6.0))
    }

    @Test fun insertGoesBetweenNearestSegment() {
        val p = LatLng(35.8002, 127.1050)    // a-b 선 바로 옆 (약 22m)
        val (out, at) = EditPath.insertNear(listOf(a, b, c), p, 80.0)
        assertEquals(1, at)
        assertEquals(listOf(a, p, b, c), out)
        // 선에서 멀면 가까운 끝에 이음
        val far = LatLng(35.7900, 127.0990)
        assertEquals(0, EditPath.insertNear(listOf(a, b, c), far, 80.0).second)
    }

    @Test fun nearestVertexWithinFinger() {
        assertEquals(1, EditPath.nearestVertex(listOf(a, b, c), LatLng(35.8001, 127.1101), 30.0))
        assertEquals(-1, EditPath.nearestVertex(listOf(a, b, c), LatLng(35.8050, 127.1050), 30.0))
    }

    /** 정차하는 정류장은 선 위의 점으로 들어감 (가까운 구간 사이에, 3m 안의 점은 그 자리로 옮김) */
    @Test fun passStopsPutsStopsOnLine() {
        val s1 = LatLng(35.8002, 127.1030)   // a-b 사이 옆 약 22m
        val s2 = LatLng(35.80001, 127.1100)  // b 바로 옆 (1m) → b 를 옮김
        val far = LatLng(35.9000, 127.2000)  // 선에서 멀어 건너뜀
        val out = EditPath.passStops(listOf(a, b, c), listOf(s1, s2, far), 80.0)
        assertEquals(listOf(a, s1, s2, c), out)
    }

    @Test fun snapsToNearbyStop() {
        val stops = listOf(LatLng(35.8001, 127.1001), LatLng(35.8100, 127.1100))
        assertEquals(stops[0], EditPath.nearestStop(stops, LatLng(35.8000, 127.1000), 30.0))   // 약 14m → 정류장에 붙음
        assertEquals(null, EditPath.nearestStop(stops, LatLng(35.8050, 127.1050), 30.0))       // 멀면 그대로
    }

    /** 정류장 시간표 소요시간이 웹(busdata.js offsetMinutes)과 같은 식: 800m 까지 300m/분, 그 뒤 720m/분 + 정류장마다 0.3분 (좌표 없는 정류장도 0.3분), 농어촌은 0.65배 */
    @Test fun timetableTravelMatchesWeb() {
        val stops = listOf(
            RouteStop("A", "A", null, 1, null, 35.8, 127.1),
            RouteStop("B", "B", null, 2, null, null, null),
            RouteStop("C", "C", null, 3, null, 35.8, 127.11),
        )
        val f = RouteTravel.timetableFn(stops)
        // 좌표가 빠진 구간은 거리 0 → 정류장 2개 × 0.3분
        assertEquals(0.6, f(1, 3), 1e-9)
        val stops2 = listOf(stops[0], stops[2].copy(ord = 2))
        val m = RouteTravel.webMeters(35.8, 127.1, 35.8, 127.11)
        assertEquals(800 / 300.0 + (m - 800) / 720 + 0.3, RouteTravel.timetableFn(stops2)(1, 2), 1e-9)
        val rural = stops2.map { it.copy(nodeId = "TSB" + it.nodeId) }
        assertEquals(0.65 * (800 / 300.0 + (m - 800) / 720 + 0.3), RouteTravel.timetableFn(rural)(1, 2), 1e-9)
    }

    /** 세종 예상 시간표만 세종 어림 (웹 test/crowd.test.js 와 같은 숫자) */
    @Test fun timetableTravelSejong() {
        val stops = listOf(
            RouteStop("S1", "S1", null, 1, null, 36.5, 127.25),
            RouteStop("S2", "S2", null, 2, null, 36.505, 127.25),
            RouteStop("S3", "S3", null, 3, null, 36.523, 127.25),
            RouteStop("S4", "S4", null, 4, null, null, null),
        )
        val f = RouteTravel.timetableFn(stops, emptyMap(), "SJB293000024")
        assertEquals(1.4362, f(1, 2), 1e-6)
        assertEquals(0.668 * (18 + 160 + 1198 / 12.0) / 60, f(2, 3), 1e-6)
        assertEquals(0.2004, f(3, 4), 1e-6)
        assertEquals(f(1, 4), RouteTravel.timetableFn(stops, emptyMap(), "DJB30300128")(1, 4), 1e-9)
        listOf("SJB293000345", "SJB293000315", "SJB293000347", "DJB30300063", "CJB270004900", null).forEach {
            assertEquals((555 + 800) / 300.0 + 1198 / 720.0 + 0.9, RouteTravel.timetableFn(stops, emptyMap(), it)(1, 4), 1e-6)
        }
        assertEquals(1.5, RouteTravel.timetableFn(stops, mapOf("S1|S2" to 90.0), "SJB293000024")(1, 2), 1e-9)
    }

    /** 서버가 실제 운행 기록으로 잰 정류장 사이 시간이 있으면 그 구간만 그것으로 (웹 busdata.js segMinutes 와 같음) */
    @Test fun timetableTravelUsesMeasuredSegments() {
        val stops = listOf(
            RouteStop("A", "A", null, 1, null, 35.8, 127.1),
            RouteStop("B", "B", null, 2, null, null, null),
            RouteStop("C", "C", null, 3, null, 35.8, 127.11),
        )
        val segs = SharedSegTimes.parse("""{"segs":[["A","B",180,5],["x","y","bad",1]]}""")
        assertEquals(mapOf("A|B" to 180.0), segs)
        val f = RouteTravel.timetableFn(stops, segs)
        assertEquals(3.0 + 0.3, f(1, 3), 1e-9)
        org.junit.Assert.assertTrue(RouteTravel.measuredBefore(stops, segs, 3))
        org.junit.Assert.assertFalse(RouteTravel.measuredBefore(stops, segs, 1))
        org.junit.Assert.assertFalse(RouteTravel.measuredBefore(stops, emptyMap(), 3))
    }
}
