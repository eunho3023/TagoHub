package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.MyTrips
import com.eunho.tagohub.data.TripCompare
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 고른 경로와 실제로 지나간 길 견주기 */
class TripCompareTest {
    private val t0 = java.time.OffsetDateTime.parse("2027-01-10T10:00:00+09:00").toInstant().toEpochMilli()
    /** 북쪽으로 곧은 길: 0.001도마다 약 111m */
    private fun at(i: Int, east: Double = 0.0) = LatLng(35.8 + i * 0.001, 127.1 + east)
    private val road = (0..50).map { at(it) }
    private fun trip(tracks: List<List<MyTrips.Fix>>, line: List<LatLng>? = road, kind: MyTrips.Kind = MyTrips.Kind.Bus, due: Long? = t0 + 20 * 60_000L) = MyTrips.Trip(
        t0, t0, "가", "나", 5500, 1500, listOf(MyTrips.Ride(kind, "61", "가", "나", 5500)), listOfNotNull(line?.let { MyTrips.Line(kind, 0, it) }), tracks, dueMs = due)
    private fun fix(p: LatLng, sec: Int) = MyTrips.Fix(p.lat, p.lng, t0 + sec * 1000L)
    private fun ride(range: IntRange, east: (Int) -> Double = { 0.0 }, start: Int = 0) = range.map { fix(at(it, east(it)), start + it * 30) }

    @Test
    fun sameRoadButLate() {
        // 50번째 점(내리는 곳)에서 100m 안에 처음 든 것은 50번째 → 1500초 = 25분, 예상 20분
        val t = trip(listOf(ride(0..50)))
        val r = TripCompare.of(t)!!
        assertEquals(300, r.lateSec); assertEquals(emptyList<TripCompare.Off>(), r.off)
        assertEquals(r.planM!!, r.wentM!!, 60.0)
        assertEquals("내리는 곳 도착 10:25 · 예상보다 5분 늦음 (예상 10:20)", TripCompare.texts(t, r).first())
        assertTrue(TripCompare.texts(t, r).any { it.endsWith("비슷함") })
        assertTrue("벗어나지 않았어요" in TripCompare.texts(t, r).last())
        // 내린 뒤 걸어간 점이 더 있어도 닿은 때는 그대로
        assertEquals(300, TripCompare.of(trip(listOf(ride(0..50) + listOf(fix(at(50, 0.0008), 1530), fix(at(50, 0.0020), 1590)))))!!.lateSec)
        assertEquals("예상과 같음", TripCompare.texts(t.copy(dueMs = t0 + 1_490_000L), TripCompare.of(t.copy(dueMs = t0 + 1_490_000L))!!).first().substringAfter("· ").substringBefore(" ("))
        assertTrue("빠름" in TripCompare.texts(t.copy(dueMs = t0 + 3_600_000L), TripCompare.of(t.copy(dueMs = t0 + 3_600_000L))!!).first())
    }

    @Test
    fun detourIsFound() {
        // 20~30 은 동쪽으로 약 450m 떨어진 길
        val t = trip(listOf(ride(0..50, { if (it in 20..30) 0.005 else 0.0 })))
        val o = TripCompare.of(t)!!
        assertEquals(1, o.off!!.size)
        assertEquals(t0 + 600_000L, o.off!![0].fromMs); assertEquals(t0 + 900_000L, o.off!![0].toMs)
        assertTrue(o.wentM!! > o.planM!! + 700)
        assertTrue(TripCompare.texts(t, o).any { it.endsWith("더 감") })
        // 짧게 튄 위치는 세지 않음
        assertTrue(TripCompare.of(trip(listOf(ride(0..50, { if (it == 20) 0.005 else 0.0 }))))!!.off!!.isEmpty())
        // 경로로 오기 전은 세지 않고, 끝내 경로에 없었으면 모두 벗어난 것
        assertTrue(TripCompare.of(trip(listOf(ride(0..50, { if (it < 10) 0.01 else 0.0 }))))!!.off!!.isEmpty())
        val other = TripCompare.of(trip(listOf(ride(0..50, { 0.02 }))))!!
        assertEquals(1, other.off!!.size); assertNull(other.arriveMs); assertNull(other.planM)
    }

    @Test
    fun saysWhatCannotBeCompared() {
        assertNull(TripCompare.of(trip(emptyList())))
        assertNull(TripCompare.of(trip(listOf(ride(0..50))).copy(hand = true)))
        val half = trip(listOf(ride(0..30)))
        assertNull(TripCompare.of(half)!!.lateSec); assertNotNull(TripCompare.of(half)!!.planM)
        assertTrue("견주지 못했어요" in TripCompare.texts(half, TripCompare.of(half)!!).first())
        // 신호가 오래 끊기면 거리는 견주지 않음
        assertNull(TripCompare.of(trip(listOf(ride(0..10), ride(35..50))))!!.planM)
        assertNull(TripCompare.of(trip(listOf(ride(0..50)), line = null))!!.off)
        // 도로 모양을 못 받아 정류장끼리 곧게 이은 고속버스 선
        assertNull(TripCompare.of(trip(listOf(ride(0..50, { 0.02 })), line = listOf(at(0), at(50))))!!.off)
        assertTrue("가는 중" in TripCompare.texts(half, TripCompare.of(half)!!, t0 + 1_000_000L).first())
        // 예상이 없는 예전 기록·손으로 고친 기록은 도착한 때만
        assertEquals("내리는 곳 도착 10:25", trip(listOf(ride(0..50)), due = null).let { TripCompare.texts(it, TripCompare.of(it)!!).first() })
        assertNull(TripCompare.of(trip(listOf(ride(0..50))).copy(edited = true))!!.lateSec)
        assertTrue(TripCompare.of(trip(listOf(ride(0..50)), kind = MyTrips.Kind.Subway))!!.under)
    }

    @Test
    fun loopAndBackAndForth() {
        // 갔다가 같은 길로 돌아옴: 떠난 곳이 내리는 곳. 처음 있던 것을 닿은 것으로 보지 않음
        val back = road + road.reversed().drop(1)
        val fixes = back.mapIndexed { i, p -> fix(p, i * 30) }
        val r = TripCompare.of(trip(listOf(fixes), line = back))!!
        assertEquals(t0 + 3_000_000L, r.arriveMs)
        assertEquals(r.planM!!, r.wentM!!, 120.0)
        assertNull(TripCompare.of(trip(listOf(fixes.take(40)), line = back))!!.arriveMs)
    }
}
