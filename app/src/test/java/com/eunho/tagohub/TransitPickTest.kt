package com.eunho.tagohub

import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.TransitLive
import com.eunho.tagohub.data.TransitPick
import com.eunho.tagohub.data.TransitPick.Basis
import com.eunho.tagohub.data.TransitPick.Sort
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.TripPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/transitpick.test.js · transitwalk.test.js 와 같은 규칙 */
class TransitPickTest {
    private fun leg(wait: Int? = 300, head: Int = 600, sched: Int? = null, walk: Int = 0, subway: Boolean = false, no: String = "1") = TripLeg(
        routeId = "PLAN:$no", routeNo = no, boardStopId = "a", boardName = "가", alightStopId = "b", alightName = "나", fromSeq = 0, toSeq = 0, stops = 3,
        rideSec = 600, waitSec = wait, headSec = head, schedSec = sched, walkBeforeSec = walk, subway = subway)
    private val stop = BusStop("", "a", "가", null, null, null)
    private fun plan(vararg legs: TripLeg, min: Int = 20, start: Double = 0.0, end: Double = 0.0, fare: Int? = 1500, first: Int? = null) =
        TripPlan(stop, stop, start, end, legs.toList().let { l -> if (first == null) l else listOf(l[0].copy(live = com.eunho.tagohub.data.LegLive(first))) + l.drop(1) }, fixedMinutes = min, fare = fare)

    @Test fun 무엇으로_맞춘_시간인지() {
        assertEquals(Basis.Guess, TransitPick.basisOf(plan(leg())))
        assertEquals(Basis.Live, TransitPick.basisOf(plan(leg(), first = 100)))
        assertEquals(Basis.Sched, TransitPick.basisOf(plan(leg(sched = 30000), leg(sched = 0))))   // 자정(0)도 아는 시각
        assertEquals(Basis.Mix, TransitPick.basisOf(plan(leg(), leg(), first = 100)))
    }

    @Test fun 범위는_어림한_기다림만() {
        assertEquals(15 to 25, TransitPick.rangeOf(plan(leg())))
        assertNull(TransitPick.rangeOf(plan(leg(sched = 1))))
        assertEquals(15 to 25, TransitPick.rangeOf(plan(leg(head = 0))))   // 배차를 모르면 어림한 만큼 더
        assertEquals(10 to 110, TransitPick.rangeOf(plan(leg(wait = 1800, head = 6000), min = 40)))
        assertNull(TransitPick.rangeOf(plan(leg(wait = 60, head = 120))))
        assertNull(TransitPick.rangeOf(plan(leg(wait = null))))
    }

    @Test fun 줄_세우기와_가장_나은_점() {
        val a = plan(leg(), min = 20, start = 600.0)
        val b = plan(leg(), leg(), min = 30, start = 60.0, fare = null)
        val c = plan(leg(), min = 40, start = 300.0, fare = 1200)
        val all = listOf(c, b, a)
        assertEquals(listOf(a, b, c), TransitPick.sorted(all, Sort.Fast))
        assertEquals(listOf(a, c, b), TransitPick.sorted(all, Sort.LessTransfer))
        assertEquals(listOf(b, c, a), TransitPick.sorted(all, Sort.LessWalk))
        assertEquals(listOf(c, a, b), TransitPick.sorted(all, Sort.Cheap))   // 요금을 모르면 맨 뒤
        assertEquals(listOf(listOf("가장 빨라요", "환승이 가장 적어요"), listOf("가장 적게 걸어요"), listOf("환승이 가장 적어요")), TransitPick.bestTags(listOf(a, b, c)))   // b 요금을 모르니 싸다고 하지 않음
        assertEquals(listOf("환승이 가장 적어요", "가장 싸요").last(), TransitPick.bestTags(listOf(a, c))[1].last())
        assertEquals(listOf(emptyList<String>(), emptyList()), TransitPick.bestTags(listOf(a, a.copy())))
    }

    @Test fun 걷기를_실제_길로_바꾸면_총_시간도() {
        val mps = 4000.0 / 3600
        val line = listOf(LatLng(35.0, 127.0), LatLng(35.001, 127.0))
        val p = plan(leg(walk = 240), leg(walk = 60), min = 30, start = 240 * mps, end = 120 * mps).copy(transferWalkM = 60 * mps, walkPaths = listOf(line, line, line))
        assertEquals(listOf(0, 1, 2), TransitLive.walkSlots(p))
        val road = listOf(LatLng(35.0, 127.0), LatLng(35.0005, 127.001), LatLng(35.001, 127.0))
        val q = TransitLive.withWalks(p, listOf(TransitLive.Walked(road, 1400, 1260), null, TransitLive.Walked(road, 200, 180)))
        assertEquals(30 + 17 + 1, q.minutes)
        assertEquals(1400.0, q.walkStartM, 0.1); assertEquals(200.0, q.walkEndM, 0.1); assertEquals(60 * mps, q.transferWalkM, 0.1)
        assertEquals(1260, q.legs[0].walkBeforeSec)
        assertEquals(listOf(road, line, road), q.walkPaths)
        assertEquals(p, TransitLive.withWalks(p, listOf(null, null, null)))
        assertNull(TransitLive.walkSlots(p.copy(walkPaths = listOf(line))))
    }

    @Test fun 역_안_환승과_출구_없는_역은_어림_그대로() {
        val p = plan(leg(walk = 240, subway = true), leg(walk = 60, subway = true), leg(walk = 60), end = 100.0)
        assertTrue(TransitLive.inStation(p, 1)); assertFalse(TransitLive.inStation(p, 0)); assertFalse(TransitLive.inStation(p, 2))
        assertTrue(TransitLive.isPassage(p, 0, 1400, 220.0))
        assertFalse(TransitLive.isPassage(p, 3, 1400, 220.0))     // 버스에서 내려 걷기
        assertFalse(TransitLive.isPassage(p, 0, 3000, 900.0))     // 먼 역(강 건너)은 실제 길로
        assertFalse(TransitLive.isDetour(500, 220.0))
    }

    @Test fun 고친_지연이_걸리는_경로는_오늘_떠나는_기차만() {
        val now = java.time.Instant.parse("2026-12-31T03:00:00Z").toEpochMilli()   // 한국 12시
        val train = leg(no = "KTX 101").copy(train = true)
        assertFalse(TransitPick.trainToday(plan(leg()), now))
        assertTrue(TransitPick.trainToday(plan(train), now))
        assertTrue(TransitPick.trainToday(plan(train).copy(leaveAt = now + 11 * 3_600_000L), now))
        assertFalse(TransitPick.trainToday(plan(train).copy(leaveAt = now + 13 * 3_600_000L), now))
        assertEquals(listOf("101"), TransitPick.trainNos(plan(leg(no = "700"), train)))
        assertEquals(setOf("103", "105"), TransitPick.changedLates(mapOf("101" to mapOf("가" to 5, "나" to 3), "103" to mapOf("가" to 1)), mapOf("101" to mapOf("나" to 3, "가" to 5), "105" to mapOf("가" to 0))))
        assertTrue(TransitPick.changedLates(emptyMap(), emptyMap()).isEmpty())
    }
}
