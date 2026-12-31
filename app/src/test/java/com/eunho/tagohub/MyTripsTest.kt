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
        assertEquals(listOf(MyTrips.Ride(MyTrips.Kind.Bus, "61", "가", "다", 4800)), t.rides)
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
