package com.eunho.tagohub

import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.MyTrips
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.TripPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/** 나의 이동 지도 (웹 test/mytrips.test.js 와 같은 규칙) */
class MyTripsTest {
    private val t0 = MyTrips.FROM_MS + 3 * 86_400_000L

    private fun plan(leaveAt: Long? = null) = TripPlan(
        origin = BusStop("", "a", "가", null, 35.8, 127.1), dest = BusStop("", "c", "다", null, 35.84, 127.13),
        walkStartM = 200.0, walkEndM = 100.0,
        legs = listOf(TripLeg("r", "61", "a", "가", "c", "다", 0, 0, 2, meters = 4800.0, path = listOf(LatLng(35.801, 127.101), LatLng(35.82, 127.12), LatLng(35.84, 127.13)))),
        fixedMinutes = 30, walkPaths = listOf(listOf(LatLng(35.8, 127.1), LatLng(35.801, 127.101))), leaveAt = leaveAt,
    )
    private fun trip(at: Long = t0, from: String? = "회사", to: String = "집") = MyTrips.of(plan(), from, to, at)
    private fun fix(i: Int, at: Long) = MyTrips.Fix("%.3f".format(35.8 + i * 1e-3).toDouble(), 127.1, at)

    @Test
    fun opensOnThePolicyDayOnly() {
        assertEquals(java.time.OffsetDateTime.parse("2027-01-08T00:00:00+09:00").toInstant().toEpochMilli(), MyTrips.FROM_MS)
        assertFalse(MyTrips.open(false, MyTrips.FROM_MS - 1))
        assertTrue(MyTrips.open(false, MyTrips.FROM_MS))
        assertTrue(MyTrips.open(true, 0))
    }

    @Test
    fun planBecomesRecord() {
        val t = trip(from = null)
        assertEquals("내 위치 (가 근처)", t.from)
        assertEquals(5100, t.meters); assertEquals(1800, t.sec)
        assertEquals(t0 + 1_710_000L, t.dueMs)   // 30분에서 내려 걷는 1분 30초를 뺌
        assertEquals(listOf(MyTrips.Ride(MyTrips.Kind.Bus, "61", "가", "다", 4800)), t.rides)
        // 찾아 두고 20분 뒤에 누르면 예상을 남기지 않음
        assertNull(MyTrips.of(plan().copy(t0 = t0 - 20 * 60_000L), "가", "나", t0).dueMs); assertNotNull(MyTrips.of(plan().copy(t0 = t0 - 60_000L), "가", "나", t0).rides[0].alightMs)
        assertEquals(listOf(MyTrips.Kind.Walk, MyTrips.Kind.Bus), t.lines.map { it.kind })
        assertEquals(t0 + 5, MyTrips.of(plan(t0 + 5), "가", "나", t0).atMs)   // 고른 시각이면 그때
    }

    @Test
    fun savedTextComesBackTheSame() {
        val t = trip(from = "회\t사\n앞").copy(tracks = listOf(listOf(fix(0, t0), fix(1, t0 + 9000)), listOf(fix(5, t0 + 900_000))))
        val back = MyTrips.decode(MyTrips.encode(t))!!
        assertEquals(t.copy(from = "회 사 앞"), back)
        assertNull(MyTrips.decode("")); assertNull(MyTrips.decode("S\tx")); assertNull(MyTrips.decode("엉뚱한 글"))
        val broken = MyTrips.decode(MyTrips.encode(t) + "L\tBus\t0\t1,2\nT\t깨짐\nR\tPlane\ta\tb\tc\t1\n")!!
        assertEquals(back, broken)
        // 직접 넣은 것·고친 것의 표시와 노선·정류장 이름
        val hand = t.copy(from = "가", hand = true, real = true, tracks = emptyList(), rides = listOf(t.rides[0].copy(routeId = "JUB1", city = "35010", stops = listOf("가", "나|나", "다"))))
        assertEquals(hand, MyTrips.decode(MyTrips.encode(hand)))
        // 뒤 칸이 없는 글도 읽음
        assertNull(MyTrips.decode("S\t1\t2\t가\t나\t3\t4\t")!!.dueMs)
        assertEquals("가", MyTrips.decode("S\t1\t2\t가\t나\t3\t4\nR\tBus\t61\t가\t나\t5\n")!!.rides.single().board)
    }

    @Test
    fun sameTripIsKeptOnce() {
        val a = trip()
        assertNotNull(MyTrips.findSame(listOf(a), trip(t0 + 10 * 60_000L)))
        assertNull(MyTrips.findSame(listOf(a), trip(t0 + 31 * 60_000L)))
        assertNull(MyTrips.findSame(listOf(a), trip(to = "학교")))
        assertNull(MyTrips.findSame(listOf(a), trip(t0 + 10 * 60_000L), exact = true))   // 시각을 고른 다른 이동
        assertNull(MyTrips.findSame(listOf(a), a.copy(rides = a.rides.map { it.copy(no = "62") })))
    }

    @Test
    fun recordUsesTheDrawnRoadLine() {
        val road = listOf(LatLng(35.801, 127.101), LatLng(35.81, 127.14), LatLng(35.82, 127.12), LatLng(35.84, 127.13))
        val p = plan()
        val good = MyTrips.Drawn(MyTrips.lineKey(p), emptyList(), listOf(road))
        assertEquals(road, MyTrips.of(p, "회사", "집", t0, good).lines.single().points)
        assertEquals(3, MyTrips.of(p, "회사", "집", t0, good.copy(key = "다른 경로")).lines.last().points.size)
        assertEquals("내 위치 (다 근처)", MyTrips.of(p, "회사", "내 위치", t0).to)
    }

    @Test
    fun otherBusOnTheSameStopsIsAnotherPlan() {
        val p = plan()
        fun with(f: (TripLeg) -> TripLeg) = p.copy(legs = p.legs.map(f))
        assertFalse(MyTrips.keyOf(p) == MyTrips.keyOf(with { it.copy(routeId = "r2", routeNo = "62") }))
        // 열차는 다음 편으로 바뀌어도 같은 경로, 종류가 다르면 다른 경로
        fun train(no: String) = MyTrips.keyOf(with { it.copy(routeId = no, routeNo = no, train = true) })
        assertEquals(train("KTX 101"), train("KTX 103")); assertFalse(train("KTX 101") == train("ITX-마음 101"))
        // 떠나는 곳이 다르면 앞에 그린 걷는 선을 쓰지 않음
        assertFalse(MyTrips.lineKey(p) == MyTrips.lineKey(p.copy(walkPaths = listOf(listOf(LatLng(35.79, 127.09), LatLng(35.801, 127.101))))))
    }

    @Test
    fun trackOnlyForThePressedTrip() {
        val a = trip()
        assertEquals(a, MyTrips.going(listOf(a), "다", t0 + 60_000))
        assertNull(MyTrips.going(emptyList(), "다", t0))                 // 누르지 않았으면 남기지 않음
        assertNull(MyTrips.going(listOf(a), "다른 곳", t0))
        assertNull(MyTrips.going(listOf(a), "다", t0 + 4 * 3600_000L))   // 지난 이동
    }

    @Test
    fun trackSkipsStandingAndSplitsGaps() {
        var s = MyTrips.append(emptyList(), fix(0, t0), true)!!
        assertNull(MyTrips.append(s, MyTrips.Fix(35.80001, 127.1, t0 + 2000), false))
        assertNull(MyTrips.append(s, MyTrips.Fix(35.8004, 127.1, t0 + 3000), false, 50.0))   // 44m 이지만 오차 50m 안
        s = MyTrips.append(s, fix(1, t0 + 600_000), false)!!            // 오래 서 있다 111m: 이어짐
        assertEquals(1, s.size)
        s = MyTrips.append(s, fix(20, t0 + 1_200_000), false)!!         // 신호 없이 2km: 나눔
        assertEquals(listOf(2, 1), s.map { it.size })
        s = MyTrips.append(s, fix(21, t0 + 1_201_000), true)!!          // 알림을 다시 켬: 나눔
        assertEquals(listOf(2, 1, 1), s.map { it.size })
    }

    private fun st(name: String, i: Double, id: String = "S$name", ud: String? = null) = com.eunho.tagohub.data.RouteStop(id, name, null, 0, ud, 35.8 + i * 0.01, 127.1)

    @Test
    fun cutsAndFindsTheRiddenPart() {
        val line = listOf("가", "나", "다", "라").mapIndexed { i, n -> st(n, i.toDouble()) }
        assertEquals(listOf(1, 2, 3), MyTrips.cut(line, 1, 3)); assertNull(MyTrips.cut(line, 3, 1)); assertNull(MyTrips.cut(line, 2, 2))
        val loop = line + st("가", 0.0)
        assertNull(MyTrips.cut(loop, 4, 0)); assertEquals(listOf(3, 4, 1), MyTrips.cut(loop, 3, 1)); assertEquals(3 to 1, MyTrips.findCut(loop, listOf("라", "가", "나")))
        val back = listOf(st("가", 0.0, "S0", "0"), st("나", 1.0, "S1", "0"), st("다", 2.0, "S2", "0"), st("나", 1.001, "S3", "1"), st("가", 0.001, "S4", "1"))
        assertEquals(3 to 4, MyTrips.findCut(back, listOf("나", "가"))); assertEquals(0 to 1, MyTrips.findCut(back, listOf("가", "나")))
        assertNull(MyTrips.findCut(back, listOf("나", "없음")))
        assertEquals(3 to 4, MyTrips.sameCut(back, back[3], back[4]))
        assertEquals(listOf("다", "다", "다", "가", "가"), MyTrips.headings(back))
    }

    @Test
    fun editingKeepsWhatDidNotChange() {
        val t = trip(from = "회사", to = "집")
        val ride = t.rides[0]; val l = listOf(LatLng(35.8, 127.1), LatLng(35.81, 127.1))
        val e = MyTrips.withRides(t, listOf(MyTrips.Leg(ride, l), MyTrips.Leg(ride.copy(board = "라", alight = "마", meters = 1000), null)))
        assertEquals("회사", e.from); assertEquals("마", e.to); assertEquals(5800, e.meters)
        assertEquals(listOf(MyTrips.Kind.Bus), e.lines.map { it.kind })   // 걷는 선은 빠짐
        assertEquals(listOf(l, null), MyTrips.legs(e).map { it.line })
        val sub = t.copy(rides = listOf(MyTrips.Ride(MyTrips.Kind.Subway, "서울2호선", "시청(2호선)", "강남", 9000)))
        assertEquals("회사", MyTrips.withRides(sub, listOf(MyTrips.Leg(MyTrips.Ride(MyTrips.Kind.Subway, "2호선", "시청", "역삼", 9900), null))).from)
        val day = java.time.LocalDate.of(2026, 12, 30); val at = MyTrips.whenOf(day, 23 * 60 + 40)
        assertEquals(java.time.OffsetDateTime.parse("2026-12-30T23:40:00+09:00").toInstant().toEpochMilli(), at)
        assertEquals(2700, MyTrips.spentSec(at + 5000, day, 25))
        // 직접 넣은 이동에는 지나간 길을 남기지 않음
        assertNull(MyTrips.going(listOf(t.copy(hand = true)), "다", t0))
    }

    @Test
    fun changingOnlyTheRouteKeepsTheWalks() {
        val ride = MyTrips.Ride(MyTrips.Kind.Bus, "1", "가", "나(2호선)", 1000)
        val l = listOf(LatLng(35.8, 127.1), LatLng(35.81, 127.1))
        val t = MyTrips.Trip(1, 1, "집", "회사", 1300, 600, listOf(ride), listOf(MyTrips.Line(MyTrips.Kind.Walk, -1, l), MyTrips.Line(MyTrips.Kind.Bus, 0, l)),
            places = listOf(MyTrips.Place("집", 35.8, 127.1), MyTrips.Place("시장", 35.805, 127.1), MyTrips.Place("회사", 35.81, 127.1)))
        assertEquals(t, MyTrips.decode(MyTrips.encode(t)))                       // 고른 곳도 저장됨
        val e = MyTrips.withRides(t, listOf(MyTrips.Leg(ride.copy(no = "2", meters = 1100), l.reversed())))
        assertEquals(listOf("집", "회사", 1400, "2", 2), listOf(e.from, e.to, e.meters, e.rides[0].no, e.lines.size))
        assertEquals(l.reversed(), e.lines[1].points)
        assertEquals(1, MyTrips.withRides(t, listOf(MyTrips.Leg(ride.copy(alight = "다"), l))).lines.size)
        val next = MyTrips.Ride(MyTrips.Kind.Subway, "2호선", "나", "라", 1)
        assertEquals("환승 · 나", MyTrips.transferText(ride, next))
        assertEquals("환승 · 라 → 가", MyTrips.transferText(next, ride))
        assertEquals("2. 2호선 · 나", MyTrips.rideLabel(listOf(ride, next), 1))
    }

    @Test
    fun storeKeepsOthersAndSaysWhenFull() {
        try {
            MyTrips.clear()
            val a = trip()
            assertEquals(a.id, MyTrips.store(a, true)); assertEquals(a.id + 1, MyTrips.store(a.copy(to = "학교"), true))
            assertEquals(a.id, MyTrips.store(a.copy(sec = 60, edited = true), false)); assertEquals(2, MyTrips.items.value.size)
            MyTrips.refresh(a.id, a.copy(lines = listOf(MyTrips.Line(MyTrips.Kind.Bus, 0, List(50) { LatLng(35.8 + it, 127.1) }))))
            assertEquals(a.lines, MyTrips.items.value.first { it.id == a.id }.lines)
            repeat(MyTrips.KEEP - 2) { MyTrips.store(a.copy(id = a.id + 100 + it, atMs = a.atMs + 100 + it), true) }
            assertNull(MyTrips.store(a.copy(id = 5, atMs = 5), true)); assertEquals(MyTrips.KEEP, MyTrips.items.value.size)
        } finally { MyTrips.clear() }
    }

    @Test
    fun subwayLinesAreConnected() {
        fun asset(f: String) = java.io.File("src/main/assets/$f").readText()
        val all = com.eunho.tagohub.data.RideLines.build(asset("subway_lines.json"), com.eunho.tagohub.data.MetroTrains.parse(asset("metro_trains.tsv"), asset("metro_paths.tsv")), asset("subway_stations.tsv"),
            com.eunho.tagohub.data.SubRide.parse(asset("transit_sub.json"))!!.tracks.values)
        fun line(n: String) = all.first { it.name == n }
        fun ways(n: String, a: String, b: String): List<List<String>> {
            val l = line(n)
            fun at(x: String): Int = l.stations.indexOfFirst { it.name == x }.also { check(it >= 0) { x } }
            return com.eunho.tagohub.data.RideLines.ways(l, at(a), at(b)).map { w -> w.map { l.stations[it].name } }
        }
        for (n in listOf("1호선", "9호선", "인천 1호선", "인천 2호선", "부산 1호선", "대구 3호선", "대전 1호선", "광주 1호선", "양산선", "부산김해경전철", "의정부경전철", "에버라인", "김포골드라인", "대경선", "동해선")) line(n)
        for (l in all) if (l.name != "GTX-A") {
            val seen = hashSetOf(0); val todo = arrayListOf(0)
            while (todo.isNotEmpty()) { val u = todo.removeAt(0); l.edges.forEach { (i, j) -> if (i == u && seen.add(j)) todo += j; if (j == u && seen.add(i)) todo += i } }
            assertEquals(l.name, l.stations.size, seen.size)
        }
        assertEquals(2, ways("2호선", "시청", "강남").size); assertEquals(2, ways("2호선", "용답", "강남").size)
        assertEquals(listOf(listOf("독바위", "연신내", "구산", "응암", "새절")), ways("6호선", "독바위", "새절"))
        assertEquals(15, ways("의정부경전철", "발곡", "탑석").single().size)
        ways("동해선", "부전", "태화강").single().let { assertTrue(it.indexOf("교대") < it.indexOf("동래") && it.indexOf("동래") < it.indexOf("안락")) }
        for ((a, b) in listOf("우이신설경전철" to "우이신설선", "김포도시철도" to "김포골드라인", "용인경전철" to "에버라인", "서울3호선<하행>" to "3호선")) assertEquals(b, com.eunho.tagohub.data.RideLines.byName(all, a)?.name)
        assertEquals("2호선", com.eunho.tagohub.data.RideLines.byName(all, "서울2호선")?.name); assertEquals("인천 1호선", com.eunho.tagohub.data.RideLines.byName(all, "인천1호선")?.name)
    }

    @Test
    fun thinKeepsBends() {
        val line = (0..100).map { LatLng(35.8 + it * 1e-4, 127.1) }
        assertEquals(2, MyTrips.thin(line).size)
        val bent = line + (1..50).map { LatLng(35.81, 127.1 + it * 1e-4) }
        assertEquals(listOf(bent[0], bent[100], bent[150]), MyTrips.thin(bent))
        assertEquals(2, MyTrips.thin(List(3) { LatLng(1.0, 1.0) }).size)
    }

    @Test
    fun summaryLeavesOutPlanned() {
        val s = MyTrips.summary(listOf(trip(), trip(t0 + 9_000_000)), t0 + 1)
        assertEquals(1, s.count); assertEquals(5100L, s.meters); assertEquals(listOf(MyTrips.Kind.Bus to 4800L), s.kinds)
    }

    @Test
    fun filesFollowTheList() {
        val root = Files.createTempDirectory("trips").toFile()
        fun files() = java.io.File(root, "my_trips").listFiles().orEmpty().map { it.name }
        fun until(what: () -> Boolean) { repeat(200) { if (what()) return; Thread.sleep(20) }; assertTrue(what()) }
        try {
            MyTrips.init(root)
            val a = trip()
            MyTrips.add(a); MyTrips.add(a)
            until { files() == listOf("${a.id}.tsv") }
            assertTrue(MyTrips.track("다", 35.81, 127.11, 10.0, t0 + 60_000, true))
            assertFalse(MyTrips.track("다", 35.82, 127.12, 500.0, t0 + 62_000, false))   // 흐린 위치
            MyTrips.track("다", 35.82, 127.12, 10.0, t0 + 64_000, false)
            MyTrips.flush("다", t0 + 65_000)
            until { MyTrips.decode(java.io.File(root, "my_trips/${a.id}.tsv").readText())?.tracks?.firstOrNull()?.size == 2 }
            MyTrips.remove(a.id)
            until { files().isEmpty() }
            assertFalse(MyTrips.track("다", 35.9, 127.2, 10.0, t0 + 70_000, false))      // 취소한 뒤에는 남기지 않음
            MyTrips.add(a); MyTrips.clear()
            until { files().isEmpty() }
            assertTrue(MyTrips.items.value.isEmpty())
        } finally { MyTrips.clear(); root.deleteRecursively() }
    }
}
