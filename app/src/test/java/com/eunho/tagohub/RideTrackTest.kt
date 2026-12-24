package com.eunho.tagohub

import com.eunho.tagohub.data.*
import com.eunho.tagohub.ui.bus.StopRouteRow
import com.eunho.tagohub.ui.bus.boardRows
import com.eunho.tagohub.ui.bus.shiftArrivals
import org.junit.Assert.*
import org.junit.Test

class RideTrackTest {
    // 동쪽으로 0.005도(약 455m)마다 정류장 11곳, 6번째에서 돌아 같은 길로 되돌아옴
    private val there = (0..5).map { 127.0 + it * 0.005 }
    private val lngs = there + there.dropLast(1).reversed()
    private val stops = lngs.mapIndexed { i, x -> RouteStop("S$i", "정류장$i", null, i + 1, null, 35.8 + (if (i > 5) 0.0001 else 0.0), x) }
    private val track = RideTrack(stops, null)
    private fun bus(no: String, i: Int) = BusLocation("S$i", null, i + 1, no, null, null)
    private fun at(x: Double) = LatLng(35.80005, x)

    @Test
    fun picksTheBusJustBehindMeAndPutsItAtMyPlace() {
        val r = Ride("R", 0)
        // 2번과 3번 정류장 가운데, 동쪽으로 가는 중. 서쪽으로 가는 버스(8번)는 아님
        r.fix(track, at(127.0125), 10.0, 90.0, 8.0, 1_000, listOf("가" to 2, "나" to 8, "다" to 0))
        assertEquals("가", r.vehicleNo)
        assertEquals(2.5f, r.spot!!.pos, 0.05f)
        val shown = r.apply(listOf(bus("가", 1), bus("다", 0)), stops)
        assertEquals(3, shown[0].ord)
        assertEquals(1, shown[1].ord)
        val m = RouteLive.motions(shown, stops, { _, _ -> null }, { _, _ -> null }, exact = r::along)
        assertEquals(2.5f, m[0].fraction(0), 0.05f)
        assertEquals(0f, m[1].fraction(0), 0.001f)
        assertEquals(setOf(2), RouteLive.placement(shown, stops, exact = r::along).between.keys)
    }

    @Test
    fun followsForwardAndIgnoresASingleJumpBack() {
        val r = Ride("R", 0)
        r.fix(track, at(127.0125), 10.0, 90.0, 8.0, 1_000, listOf("가" to 2))
        r.fix(track, at(127.0140), 10.0, 90.0, 8.0, 3_000, listOf("가" to 2))
        assertEquals(2.8f, r.spot!!.pos, 0.05f)
        r.fix(track, at(127.0130), 10.0, null, 0.0, 5_000, listOf("가" to 2))
        assertEquals(2.8f, r.spot!!.pos, 0.05f)
        // 부정확한 위치는 버림
        r.fix(track, at(127.0190), 200.0, null, 0.0, 7_000, listOf("가" to 2))
        assertEquals(2.8f, r.spot!!.pos, 0.05f)
        assertTrue(r.live(10_000))
        assertFalse(r.live(60_000))   // GPS 가 끊기면 버스 위치 자료로
    }

    @Test
    fun keepsTheRightWayAfterTheTurn() {
        val r = Ride("R", 0)
        r.fix(track, at(127.0235), 10.0, 90.0, 8.0, 1_000, listOf("가" to 4))
        r.fix(track, at(127.0250), 10.0, null, 0.0, 20_000, listOf("가" to 5))
        assertEquals(5f, r.spot!!.pos, 0.01f)
        r.fix(track, at(127.0225), 10.0, 270.0, 8.0, 40_000, listOf("가" to 5))
        assertEquals(5.5f, r.spot!!.pos, 0.05f)
    }

    @Test
    fun endsWhenTheBusLeavesMeBehindOrIAmOffTheRoute() {
        val a = Ride("R", 0)
        a.fix(track, at(127.0050), 10.0, null, 0.0, 1_000, listOf("가" to 1))
        repeat(3) { a.fix(track, at(127.0050), 10.0, null, 0.0, 200_000L + it * 2_000, listOf("가" to 4)) }
        assertNotNull(a.ended)
        val b = Ride("R", 0)
        b.fix(track, at(127.0050), 10.0, null, 0.0, 1_000, listOf("가" to 1))
        val away = LatLng(35.81, 127.005)
        b.fix(track, away, 10.0, null, 0.0, 10_000, listOf("가" to 1))
        assertNull(b.ended)
        b.fix(track, away, 10.0, null, 0.0, 140_000, listOf("가" to 1))
        assertNotNull(b.ended)
    }

    @Test
    fun saysNoBusWhenNoneIsNear() {
        val r = Ride("R", 0)
        r.fix(track, at(127.0050), 10.0, null, 0.0, 1_000, listOf("가" to 4))
        assertNull(r.vehicleNo); assertNull(r.ended)
        r.fix(track, at(127.0050), 10.0, null, 0.0, 30_000, listOf("가" to 4))
        assertNotNull(r.ended)
    }

    @Test
    fun placesBusesWhoseOrderDoesNotFitTheRoute() {
        // 순번이 목록에 없음(52) → 정류장 id 로, id 도 없으면 좌표로, 맞으면 그대로
        val odd = BusLocation("S3", null, 52, "가", null, null)
        val byPlace = BusLocation("X9", null, 99, "나", 35.8, 127.0051)
        val fine = BusLocation("S8", null, 9, "다", null, null)
        val far = BusLocation("X9", null, 99, "라", 36.5, 127.0)
        assertEquals(listOf(4, 2, 9, 99), StopFit.fit(listOf(odd, byPlace, fine, far), stops).map { it.ord })
    }

    @Test
    fun tellsWhyNoBusIsComing() {
        val m = listOf(RouteLive.Motion(0, 0f, 0, 0.0), RouteLive.Motion(7, 7f, 0, 0.0))
        assertEquals("기점에서 기다리는 버스 1대 · 1대는 이미 지나감", RouteLive.noneWhy(m, 0, 5, 0))
        assertEquals("반대 방향 2대", RouteLive.noneWhy(emptyList(), 0, 5, 2))
        assertNull(RouteLive.noneWhy(emptyList(), 0, 5, 0))
        assertEquals("역까지 · 오는 버스 없음 (1대는 이미 지나감)", RouteLive.headline("역", emptyList(), "1대는 이미 지나감"))
    }

    @Test
    fun quietKlidRegion() {
        fun p(no: Int, at: Long?) = KlidBusPosition("k$no", "1", "$no", 35.3, 129.0, atMs = at)
        val now = 10_000_000L
        assertTrue(KlidLive.quiet(emptyList(), now, 180_000))
        assertTrue(KlidLive.quiet((1..50).map { p(it, now - 86_400_000) } + p(60, now), now, 180_000))
        assertFalse(KlidLive.quiet((1..10).map { p(it, now - 60_000) }, now, 180_000))
    }

    @Test
    fun otherCityRowsStayOnTheBoard() {
        fun row(id: String, no: String, city: String, sec: Int?) = StopRouteRow(id, no, null, null, null,
            if (sec == null) emptyList() else listOf(BusArrival(id, no, null, null, 3, sec)), cityCode = city)
        val b = boardRows(listOf(row("J1", "6", "35010", 900), row("J2", "80", "35010", null)), listOf(row("T1", "무진장", "35320", 300), row("T2", "80", "35320", 100)))
        assertEquals(listOf("T2", "T1", "J1"), b.map { it.routeId })   // 진안 줄은 남고, 같은 번호(80)는 도착이 있는 쪽 한 번만
        // 5초 먼저 받은 도착은 5초 줄여서
        assertEquals(295, shiftArrivals(b[1].arrivals, 5)[0].arrSeconds)
    }

    @Test
    fun runningBusFillsAnEmptyRow() {
        val empty = StopRouteRow("T67", "진안67", null, null, null, emptyList(), ended = true, cityCode = "35320")
        val pos = mapOf("T67" to listOf(BusArrival("T67", "진안67", null, null, 26, 4380, estimated = true)))
        val r = com.eunho.tagohub.ui.bus.withPositions(listOf(empty), pos).single()
        assertFalse(r.ended)
        assertEquals(26, r.arrivals.single().prevStops)
        // 도착이 온 줄은 그대로
        val live = empty.copy(arrivals = listOf(BusArrival("T67", "진안67", null, null, 2, 200)), ended = false)
        assertEquals(200, com.eunho.tagohub.ui.bus.withPositions(listOf(live), pos).single().arrivals.single().arrSeconds)
    }
}
