package com.eunho.tagohub

import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.PathMath
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.VehicleKind
import com.eunho.tagohub.data.VehicleLook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 지도 위 달리는 차량 그림의 계산 (웹 test/vehicle3d.test.js 와 같은 값) */
class VehicleLookTest {
    @Test
    fun wishesDifferByVehicle() {
        assertEquals(VehicleLook.WISHES.size, VehicleLook.WISHES.toSet().size)
        val first = VehicleLook.WISHES.indices.map { VehicleLook.wish("v$it") }
        assertEquals(first.size, first.toSet().size)
        assertEquals(first[3], VehicleLook.wish("v3"))
    }

    @Test
    fun newYearGreetingIsOneDayInKorea() {
        fun at(t: String) = VehicleLook.isNewYear(java.time.OffsetDateTime.parse(t + "+09:00").toInstant().toEpochMilli())
        assertEquals(listOf(false, true, true, false), listOf("2026-12-31T23:59:59", "2027-01-01T00:00:00", "2027-01-01T23:59:59", "2027-01-02T00:00:00").map(::at))
    }

    @Test
    fun turnsTheShortWay() {
        assertEquals(20.0, VehicleLook.turnBy(350.0, 10.0), 1e-9)
        assertEquals(-20.0, VehicleLook.turnBy(10.0, 350.0), 1e-9)
        var d = 350.0
        repeat(60) { d = VehicleLook.ease(d, 20.0, 33) }
        assertEquals(20.0, d, 0.0)                                       // 끝에는 딱 맞음 (계속 다시 그리지 않게)
        val one = VehicleLook.ease(350.0, 20.0, 33)
        assertTrue(one > 350.0 || one < 20.0)                            // 0도를 지나는 가까운 쪽
    }

    @Test
    fun headingFollowsThePath() {
        val path = listOf(LatLng(37.50, 127.00), LatLng(37.50, 127.01), LatLng(37.51, 127.01))   // 동쪽으로 가다 북쪽으로
        assertEquals(90.0, VehicleLook.headingAt(path, 0.1)!!, 1.0)
        assertEquals(0.0, VehicleLook.turnBy(0.0, VehicleLook.headingAt(path, 0.9)!!), 1.0)
        assertEquals(0.0, VehicleLook.turnBy(0.0, VehicleLook.headingAt(path, 1.0)!!), 1.0)
        assertNull(VehicleLook.headingAt(listOf(path[0]), 0.0))
        assertNull(VehicleLook.headingAt(listOf(path[0], path[0]), 0.5)) // 서 있는 차
        assertEquals(100.0, VehicleLook.pickDir(90.0, 100.0)!!, 0.0)
        assertEquals(90.0, VehicleLook.pickDir(90.0, 270.0)!!, 0.0)      // 자리를 바로잡느라 뒤로 미끄러질 때
        assertEquals(270.0, VehicleLook.pickDir(null, 270.0)!!, 0.0)
        assertEquals(90.0, VehicleLook.pickDir(90.0, null)!!, 0.0)
    }

    @Test
    fun unknownBusFacesNextStop() {
        fun s(ord: Int, lat: Double, lng: Double) = RouteStop("JUB$ord", "$ord", null, ord, null, lat, lng)
        fun bus(id: String?, ord: Int?) = BusLocation(id, null, ord, "1", 35.8, 127.1)
        val stops = listOf(s(1, 35.8, 127.1), s(2, 35.8, 127.11), s(3, 35.81, 127.11))
        assertEquals(90.0, VehicleLook.aheadDir(stops, bus("JUB1", 1))!!, 1.0)
        assertEquals(50.0, VehicleLook.aheadDir(stops, bus(null, 2))!!, 2.0)   // 꺾는 곳은 사이 방향
        assertEquals(0.0, VehicleLook.aheadDir(stops, bus("JUB3", null))!!, 1.0)
        assertNull(VehicleLook.aheadDir(stops, bus("JUB9", null)))
        assertNull(VehicleLook.aheadDir(emptyList(), bus(null, 1)))
    }

    @Test
    fun lateDataDoesNotMoveBusBack() {
        val stops = (1..9).map { RouteStop("JUB$it", "$it", null, it, null, 35.8 + it * 0.003, 127.1) }
        fun bus(i: Int) = BusLocation("JUB$i", null, i, "1762", stops[i - 1].lat, 127.1)
        val on = VehicleLook.Onward()
        // 한 정류장 뒤는 앞 위치 그대로, 45초 넘게 이어지면 받아들임, 많이 줄면(새 운행) 바로
        assertEquals(listOf(5, 6, 6, 6, 5, 1), listOf(5 to 0L, 6 to 15_000L, 5 to 30_000L, 6 to 45_000L, 5 to 95_000L, 1 to 96_000L).map { (i, t) -> on.of("r", stops, bus(i), t).ord })
    }

    @Test
    fun fracMatchesVehicleAt() {
        assertEquals(0.5, PathMath.fracAt(0.0, 1.0, 10_000, LatLng(37.5, 127.0), 600, 5_600), 1e-9)
        assertEquals(0.2, PathMath.fracAt(0.2, 1.0, 10_000, LatLng(37.5, 127.0), 600, 300), 1e-9)
        assertEquals(1.0, PathMath.fracAt(0.2, 1.0, 0, null, 0, 0), 0.0)
    }

    @Test
    fun sizesAndSigns() {
        for (k in VehicleKind.entries) for (d in 0 until 360 step 15) assertTrue(VehicleLook.halfHeight(k, d.toDouble()) <= VehicleLook.boxOf(k) / 2)
        assertEquals(listOf(false, false, true, false, true, true, true), listOf("402", "1711", "9401-1", "마을1", "19:20", "센트럴시티", "정안휴게").map(VehicleLook::isSign))
        var last = 0f
        for (z in 70..190) { val s = VehicleLook.scaleAt(z / 10.0); assertTrue(s >= last); last = s }
        assertEquals(1.6f, last, 1e-6f)
        // 확대할 때마다 커지고 축소할 때마다 작아짐 (웹 vehicle3d.test.js 와 같은 값)
        for (z in 8..19) assertTrue(VehicleLook.scaleAt(z.toDouble()) > VehicleLook.scaleAt(z - 1.0) * 1.05f)
        for ((z, k) in listOf(5.0 to .22f, 13.0 to .64f, 14.0 to .795f, 17.0 to 1.3f, 22.0 to 1.6f)) assertEquals(k, VehicleLook.scaleAt(z), 1e-3f)
    }
}
