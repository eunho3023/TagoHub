package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.MyTrips
import com.eunho.tagohub.data.RideLines
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.SubRide
import com.eunho.tagohub.data.TripStats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.YearMonth

/** 이동 기록의 셈 (웹 test/tripstats.test.js 와 같은 값) */
class TripStatsTest {
    private val T = java.time.OffsetDateTime.parse("2027-01-10T08:00:00+09:00").toInstant().toEpochMilli()
    private val D = 86_400_000L
    private fun line(east: Double = 0.0, b: Int = 50) = MyTrips.Line(MyTrips.Kind.Bus, 0, (0..b).map { LatLng(35.8 + it * 0.001, 127.1 + east) })
    private fun ride(no: String, a: String, b: String, id: String = "JUB1", k: MyTrips.Kind = MyTrips.Kind.Bus, on: Long? = null, off: Long? = null) = MyTrips.Ride(k, no, a, b, 5000, id, boardMs = on, alightMs = off)
    private fun trip(at: Long = T, rides: List<MyTrips.Ride> = listOf(ride("61", "가", "나")), sec: Int = 1800, to: String = "회사", lines: List<MyTrips.Line> = listOf(line())) = MyTrips.Trip(at, at, "집", to, 5200, sec, rides, lines)

    @Test
    fun timelineShowsOnlySaneTimes() {
        val t = trip(rides = listOf(ride("61", "가", "나", on = T + 300_000, off = T + 900_000), ride("79", "나", "다", on = T + 1_000_000, off = T + 1_700_000)))
        assertEquals(listOf(0L, 300L, 900L, 1000L, 1700L, 1800L), TripStats.timeline(t).map { (it.atMs!! - T) / 1000 })
        assertNull(TripStats.timeline(t.copy(edited = true))[1].atMs); assertNull(TripStats.timeline(t.copy(sec = 600))[1].atMs)
        assertNull(TripStats.timeline(trip(sec = 0)).last().atMs); assertTrue(TripStats.timeline(trip().copy(real = true)).last().sure)
        assertEquals(t.rides, MyTrips.decode(MyTrips.encode(t))!!.rides)
    }

    @Test
    fun bookCountsRoutesAndStops() {
        val l = listOf(trip(), trip(T + 3_600_000, listOf(ride("61", "나", "가"), ride("79", "가", "다"))), trip(T + D, listOf(ride("61", "가", "나", "GGB2"))), trip(T + 9 * D),
            trip(T + D + 1, listOf(ride("KTX 101", "서울", "부산", "", MyTrips.Kind.Train))), trip(T + D + 2, listOf(ride("KTX 103", "서울", "부산", "", MyTrips.Kind.Train))))
        val u = TripStats.usage(l, T + 2 * D)
        assertEquals(listOf(5, 2, 1), listOf(u.n, u.days, u.transfers))
        assertEquals(listOf("61" to 1, "61" to 2, "79" to 1, "KTX" to 2), u.routes.map { it.name to it.n }.sortedWith(compareBy({ it.first }, { it.second })))
        assertEquals(3, u.stops.first { it.name == "가" }.n); assertEquals(YearMonth.of(2027, 1) to 5, u.month)
        assertTrue(TripStats.usage(emptyList(), T).routes.isEmpty())
    }

    @Test
    fun sameWayComparesByRide() {
        val a = trip(); val b = trip(T + D, sec = 2400); val c = trip(T + 2 * D, listOf(ride("79", "가", "나")), 1500).copy(real = true)
        assertNull(TripStats.sameWay(listOf(a), a, T + 9 * D)); assertNull(TripStats.sameWay(listOf(a, trip(T + 1, to = "학교"), trip(T + 2, sec = 0)), a, T + 9 * D))
        val s = TripStats.sameWay(listOf(a, b, c), a, T + 9 * D)!!
        assertEquals(listOf(listOf("79", 1, 1500, 1500, false), listOf("61", 2, 2100, 1800, true)), s.ways.map { listOf(it.rides[0].no, it.n, it.avgSec, it.bestSec, it.mine) }); assertEquals(1, s.real)
        assertEquals(YearMonth.of(2027, 1), TripStats.yearEnd(YearMonth.of(2026, 2), YearMonth.of(2027, 1))); assertEquals(YearMonth.of(2026, 1), TripStats.yearEnd(YearMonth.of(2026, 1), YearMonth.of(2027, 1)))
    }

    @Test
    fun heatMergesTheSameRoad() {
        val twice = TripStats.heat(listOf(trip(), trip(lines = listOf(line(0.0002, 25)))))
        assertEquals(setOf(1, 2), twice.map { it.n }.toSet()); assertTrue(twice.filter { it.n == 1 }.all { it.points.last().lat > 35.824 })
        assertEquals(setOf(1), TripStats.heat(listOf(trip(), trip(lines = listOf(line(0.01))))).map { it.n }.toSet())
        assertEquals(TripStats.HEAT[4].second, TripStats.heatColor(TripStats.heat(List(12) { trip() }).last().n))
        // 15km 앞뒤로 갈리는 오가는 길도 함께 셈, 한 번 간 이동의 갈아탄 곳은 한 번
        assertEquals(setOf(1, 2), TripStats.heat(listOf(trip(lines = listOf(line(0.0, 140))), trip(lines = listOf(line(0.0, 134))))).map { it.n }.toSet())
        val p = line().points
        assertEquals(setOf(1), TripStats.heat(listOf(trip(lines = listOf(MyTrips.Line(MyTrips.Kind.Bus, 0, p.take(26)), MyTrips.Line(MyTrips.Kind.Bus, 1, p.drop(25)))))).map { it.n }.toSet())
        assertNull(TripStats.timeline(MyTrips.untimed(trip(rides = listOf(ride("61", "가", "나", on = T + 1, off = T + 2)))))[1].atMs)
        assertTrue(TripStats.heat(listOf(trip(lines = listOf(line().copy(kind = MyTrips.Kind.Walk))))).isEmpty())
    }

    private fun stops(vararg n: String) = n.mapIndexed { i, s -> RouteStop("JUB$i", s, null, i, null, 35.8 + i * 0.01, 127.1) }
    @Test
    fun progressJoinsRiddenParts() {
        val routes = mapOf("JUB1" to TripStats.RouteBook("가", "마", stops("가", "나", "다", "라", "마")))
        val line = RideLines.Line("1", "1호선", listOf("서울", "시청", "종각").map { SubRide.Station(it, 37.5, 127.0) }, emptyList(), emptyList())
        fun r(no: String, vararg s: String) = ride(no, s.first(), s.last()).copy(stops = s.toList())
        val l = listOf(trip(rides = listOf(r("61", "가", "나", "다"))), trip(T + D, listOf(r("61", "나", "다", "라"))), trip(T + 9 * D, listOf(ride("61", "라", "마"))),
            trip(T + 1, listOf(ride("99", "가", "나", "GGB9"), ride("시외·고속 전주-오산", "전주", "오산", ""), ride("서울1호선", "서울역", "시청(2)", "", MyTrips.Kind.Subway))))
        val p = TripStats.progress(l, routes, { if (it == "서울1호선") line else null }, T + 2 * D)
        assertEquals(listOf(listOf("61", 4, 5, 2, 80), listOf("1호선", 2, 3, 1, 66)), p.rows.map { listOf(it.no, it.got, it.all, it.n, it.percent) })
        assertEquals(listOf("99"), p.unknown); assertEquals(listOf("가", "다", "나", "라"), p.stops.map { it.name })
        assertEquals(100, TripStats.progress(l, routes, { null }, T + 10 * D).rows[0].percent)
        val loop = stops("가", "나", "다", "라", "가").let { it.dropLast(1) + it[4].copy(nodeId = "JUB0", lat = 35.8) }
        assertEquals(5, TripStats.progress(listOf(trip(rides = listOf(r("61", "가", "나", "다", "라")))), mapOf("JUB1" to TripStats.RouteBook(null, null, loop)), { null }, T).rows[0].got)
    }

    @Test
    fun progressAllowsSlightlyDifferentNames() {
        val s = stops("합정역1번출구", "홍대입구", "신촌", "동대문종합시장.종로6가", "라", "마")
        assertEquals(0 to 3, TripStats.locate(s, listOf("합정역", "홍대입구", "신촌", "동대문종합시장종로6가")))
        assertNull(TripStats.locate(s, listOf("홍대입구", "강남"))); assertNull(TripStats.locate(s, listOf("없는곳", "합정역1번출구", "홍대입구")))
        val b = TripStats.RouteBook(null, null, stops("가", "나", "다", "라"))
        val line = RideLines.Line("4", "4호선", listOf("불암산", "상계").map { SubRide.Station(it, 37.5, 127.0) }, emptyList(), emptyList())
        val l = listOf(trip(rides = listOf(ride("202", "가", "나", "ICB165000059"))), trip(T + 1, listOf(ride("202", "다", "라", "ICB365000059"))), trip(T + 2, listOf(ride("서울4호선", "당고개", "상계", "", MyTrips.Kind.Subway))))
        assertEquals(listOf("202" to 4, "4호선" to 2), TripStats.progress(l, mapOf("ICB165000059" to b), { line }, T + D).rows.map { it.no to it.got })
        val far = TripStats.RouteBook(null, null, b.stops.map { it.copy(nodeId = "Z" + it.nodeId, lat = it.lat!! + 1) })
        assertEquals(2, TripStats.progress(listOf(trip(), trip(T + 1, listOf(ride("5", "가", "나", "SEB5")))), mapOf("JUB1" to b, "SEB5" to far), { null }, T + D).stops.count { it.name == "가" })
    }

    @Test
    fun untriedGroupsByNumber() {
        fun b(id: String, no: String) = BusRoute(id, no, null, null, null, null, null, null, null, null, "35010")
        val l = listOf(trip(), trip(T + 9 * D, listOf(ride("79", "가", "나"))))
        assertEquals(TripStats.Untried(3, listOf("79", "110")), TripStats.untried(l, listOf(b("JUB1", "61"), b("JUB2", "61"), b("JUB4", "110"), b("JUB3", "79")), T + D))
        assertEquals(TripStats.Untried(1, listOf("61")), TripStats.untried(l, listOf(b("SEB1", "61")), T + D))
        // 경기·교통안전공단은 앞 글자가 같아도 시군이 다르면 다른 노선
        val g = listOf(trip(rides = listOf(ride("1", "가", "나", "GGB208000007"))))
        assertEquals(listOf("1"), TripStats.untried(g, listOf(b("GGB200000166", "1")), T + D).left); assertTrue(TripStats.untried(g, listOf(b("GGB208000008", "1")), T + D).left.isEmpty())
    }

    @Test
    fun replayFollowsTheOrder() {
        val f = TripStats.replayPath(trip())!!
        assertEquals(35.8, f(0.0).lat, 1e-6); assertEquals(35.825, f(0.5).lat, 1e-4); assertEquals(35.85, f(1.0).lat, 1e-6)
        assertNull(TripStats.replayPath(trip(lines = emptyList()))); assertEquals(6000, TripStats.replayMs(1)); assertEquals(2000, TripStats.replayMs(20))
        // 기록에는 걷는 길이 앞에 모여 있음: 타기 앞·갈아탈 때·내린 뒤의 차례로
        fun l(k: MyTrips.Kind, r: Int, a: Double, b: Double) = MyTrips.Line(k, r, listOf(LatLng(a, 127.1), LatLng(b, 127.1)))
        val w = MyTrips.Kind.Walk; val b = MyTrips.Kind.Bus
        val t = trip(lines = listOf(l(w, -1, 35.0, 35.1), l(w, -1, 35.2, 35.3), l(w, -1, 35.4, 35.5), l(b, 0, 35.1, 35.2), l(b, 1, 35.3, 35.4)))
        assertEquals(TripStats.ordered(t).map { it.lat }.sorted(), TripStats.ordered(t).map { it.lat })
    }
}
