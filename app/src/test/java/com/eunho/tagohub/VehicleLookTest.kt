package com.eunho.tagohub

import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.KlidLive
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.PathMath
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.VehicleKind
import com.eunho.tagohub.data.VehicleLook
import com.eunho.tagohub.data.VehiclePhrases
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 지도 위 달리는 차량 그림의 계산 (웹 test/vehicle3d.test.js 와 같은 값) */
class VehicleLookTest {
    private fun at(t: String) = java.time.OffsetDateTime.parse(t + "+09:00").toInstant().toEpochMilli()

    @Test
    fun wishesDifferByVehicle() {
        VehiclePhrases.set(emptyList())
        val wishes = VehiclePhrases.WISHES
        assertEquals(wishes.size, wishes.toSet().size)
        val day = at("2027-01-01T09:00:00")
        val first = wishes.indices.map { VehiclePhrases.textFor("v$it", VehicleKind.Bus, day) }
        assertEquals(first.size, first.toSet().size)
        assertEquals(first[3], VehiclePhrases.textFor("v3", VehicleKind.Bus, day))
        assertEquals(listOf(false, true, true, false), listOf("2026-12-31T23:59:59", "2027-01-01T00:00:00", "2027-01-01T23:59:59", "2027-01-02T00:00:00").map { VehiclePhrases.now(VehicleKind.Rail, at(it)) != null })
    }

    /** 웹 vehicle3d.test.js "차 열쇠"·"고른 차에만" 과 같은 값 */
    @Test
    fun phraseForOneVehicle() {
        assertEquals(listOf("bus|전북70자1234", "bus|305001753|1234"), VehiclePhrases.busCar("JUB305001753", "110", "전북70자 1234"))
        assertTrue(VehiclePhrases.busCar("MPB324000012", "1", "324031265").single() in VehiclePhrases.busCar("MPB324000012", "1", "전남70아1265"))
        assertEquals(listOf("bus|7-5|1021"), VehiclePhrases.busCar(null, "7-5", "1021"))
        assertEquals(emptyList<String>(), VehiclePhrases.busCar("JUB1", "110", null))
        assertEquals("metro|1002|2345", VehiclePhrases.metroCar("1002", "02345"))
        assertNull(VehiclePhrases.metroCar("1002", ""))
        assertEquals("rail|388", VehiclePhrases.railCar("00388"))
        assertEquals("coach|3|9|600|840", VehiclePhrases.coachCar(3, 9, 600, 840))
        val a = at("2027-01-01T09:00:00")
        val end = a + 3_600_000L
        VehiclePhrases.set(VehiclePhrases.parse("""[{"id":1,"start":$a,"end":$end,"target":"car:rail|397,rail|398#KTX 397·398","texts":["생일 축하해요"]},{"id":2,"start":${a + 1},"end":$end,"target":"rail","texts":["모두에게"]}]""")!!)
        assertEquals("생일 축하해요", VehiclePhrases.textFor("x", VehicleKind.Rail, a + 5, listOf("rail|388", "rail|398")))
        assertEquals("모두에게", VehiclePhrases.textFor("y", VehicleKind.Rail, a + 5, listOf("rail|101")))
        VehiclePhrases.set(VehiclePhrases.parse("""[{"id":3,"start":$a,"end":$end,"target":"off","texts":["지움"]}]""")!!)
        assertNull(VehiclePhrases.textFor("y", VehicleKind.Rail, a + 5))
        VehiclePhrases.set(emptyList())
    }

    @Test
    fun reservedPhrases() {
        val a = at("2027-01-01T09:00:00")
        val h = 3_600_000L
        assertNull(VehiclePhrases.parse("<html>"))
        val got = VehiclePhrases.parse("""[{"id":1,"start":$a,"end":${a + 3 * h},"target":"bus","texts":["안전 운전"," "]},{"id":2,"start":${a + h},"end":${a + 2 * h},"target":"all","texts":["점심"]},{"id":3,"start":5,"end":1,"texts":["x"]},{"id":4}]""")!!
        assertEquals(listOf(1, 2), got.map { it.id })
        VehiclePhrases.set(got)
        assertEquals("안전 운전", VehiclePhrases.textFor("a", VehicleKind.Bus, a))
        assertTrue(VehiclePhrases.textFor("a", VehicleKind.Metro, a) in VehiclePhrases.WISHES)      // 대상이 아니면 새해 글
        assertEquals("점심", VehiclePhrases.textFor("a", VehicleKind.Metro, a + h))                   // 늦게 시작한 것
        assertEquals("안전 운전", VehiclePhrases.textFor("a", VehicleKind.Bus, a + 2 * h))
        VehiclePhrases.set(emptyList())
    }

    @Test
    fun busRunsAlongTheLine() {
        val line = KlidLive.Line(listOf(LatLng(35.8, 127.1), LatLng(35.8, 127.105), LatLng(35.805, 127.105)))   // 동쪽 → 북쪽
        val r = KlidLive.Runner()
        val first = r.run("k", line, LatLng(35.8002, 127.104), 90.0, 10_000, 0)!!
        assertEquals(1, first.path.size)                                     // 처음은 선 위 그 자리, 길 방향
        assertEquals(35.8, first.path[0].lat, 1e-6)
        assertEquals(90.0, first.dir!!, 1.0)
        val next = LatLng(35.802, 127.1051)
        val go = r.run("k", line, next, 0.0, 10_000, 15_000)!!
        assertEquals(3, go.path.size)                                        // 모퉁이를 지남
        assertEquals(0.0, VehicleLook.turnBy(0.0, go.dir!!), 1.0)
        assertEquals(0.5, r.run("k", line, next, 0.0, 10_000, 20_000)!!.startFrac, 1e-6)   // 다시 그려도 이어서
        assertNull(r.run("k", line, LatLng(35.9, 127.1), null, 10_000, 30_000))            // 선에서 먼 곳
        // 선을 거꾸로 그린 노선
        val back = KlidLive.Runner()
        assertEquals(270.0, back.run("k", line, LatLng(35.8, 127.104), 270.0, 10_000, 0)!!.dir!!, 1.0)
        val b = back.run("k", line, LatLng(35.8, 127.102), 270.0, 10_000, 1)!!
        assertTrue(b.path.first().lng > b.path.last().lng)
    }

    @Test
    fun busStaysOnItsSideOfTheRoad() {
        // 동쪽 5km 갔다가 같은 길로 돌아옴
        val e = 5000 / (111320 * Math.cos(Math.toRadians(35.8)))
        val line = KlidLive.Line(listOf(LatLng(35.8, 127.1), LatLng(35.8, 127.1 + e), LatLng(35.80005, 127.1 + e), LatLng(35.80005, 127.1)))
        fun at(m: Double) = LatLng(35.80003, 127.1 + e * m / 5000)
        val r = KlidLive.Runner()
        r.run("k", line, at(4000.0), 90.0, 7_000, 0)
        val back = r.run("k", line, at(3800.0), 90.0, 7_000, 7_000)!!          // 200m 뒤로 고쳐짐: 종점을 돌아오지 않음
        assertEquals(1, back.path.size)
        assertEquals(at(3800.0).lng, back.path[0].lng, 1e-6)
        assertEquals(90.0, back.dir!!, 1.0)
        assertEquals(200.0, KlidLive.follow(line, at(200.0), 90.0, 9_900.0)!!, 5.0)   // 종점에서 새로 떠난 차
        assertEquals(1, r.run("k", line, at(4900.0), 90.0, 7_000, 120_000)!!.path.size)   // 한참 뒤 다시 보면 그 자리에
    }

    @Test
    fun turnsTheShortWay() {
        assertEquals(20.0, VehicleLook.turnBy(350.0, 10.0), 1e-9)
        assertEquals(-20.0, VehicleLook.turnBy(10.0, 350.0), 1e-9)
        var d = 350.0
        repeat(60) { d = VehicleLook.ease(d, 20.0, 33) }
        assertEquals(20.0, d, 0.0)                                       // 끝에는 딱 맞음 (계속 다시 그리지 않게)
        repeat(20) { i -> assertTrue(kotlin.math.abs(VehicleLook.turnBy(i * 18.0, VehicleLook.ease(i * 18.0, i * 18.0 + 90, 16))) in 0.01..5.0) }   // 휙 돌지 않음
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
        assertEquals(1.4f, last, 1e-6f)
        // 확대할 때마다 커지고 축소할 때마다 작아짐 (웹 vehicle3d.test.js 와 같은 값)
        for (z in 8..19) assertTrue(VehicleLook.scaleAt(z.toDouble()) > VehicleLook.scaleAt(z - 1.0) * 1.05f)
        for ((z, k) in listOf(5.0 to .22f, 13.0 to .4f, 14.0 to .44f, 17.0 to .76f, 22.0 to 1.4f)) assertEquals(k, VehicleLook.scaleAt(z), 1e-3f)
    }
}
