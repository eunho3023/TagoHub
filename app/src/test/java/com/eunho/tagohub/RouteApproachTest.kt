package com.eunho.tagohub

import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.RouteLive
import com.eunho.tagohub.data.RouteStop
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 노선 배치도: 고른 정류장까지 몇 정류장·몇 분 */
class RouteApproachTest {
    private val seg: (Int) -> Double = { 120.0 }   // 정류장 사이 2분

    @Test fun busAtStopCountsStopsAndTime() {
        val a = RouteLive.approach(2f, 5, seg)!!
        assertEquals(3, a.stops)
        assertEquals(360.0, a.sec, 1e-9)
        assertEquals("3정류장 전 · 6분 후", RouteLive.approachText(a))
    }

    @Test fun busBetweenStopsSubtractsProgress() {
        val a = RouteLive.approach(4.5f, 5, seg)!!   // 4~5번째 사이 가운데 → 1정류장 전, 1분
        assertEquals(1, a.stops)
        assertEquals(60.0, a.sec, 1e-9)
        assertEquals("1정류장 전 · 1분", RouteLive.approachText(a, short = true))
        assertEquals("1정류장 전 · 곧 도착", RouteLive.approachText(RouteLive.approach(4.8f, 5, seg)!!))
    }

    /** 기점에 서 있는 버스는 출발 시각을 기다리는 중: 기점을 고르면 "도착"이 아니라 "출발 대기" */
    @Test fun waitingAtOrigin() {
        assertEquals("출발 대기", RouteLive.approachText(RouteLive.approach(0f, 0, seg)!!))
        // 기점을 떠났으면 고른 기점은 이미 지나감, 다른 정류장은 그대로 셈
        assertNull(RouteLive.approach(0.3f, 0, seg))
        assertEquals(3, RouteLive.approach(0f, 3, seg)!!.stops)
    }

    @Test fun arrivedAndPassed() {
        assertEquals("도착", RouteLive.approachText(RouteLive.approach(5f, 5, seg)!!))
        assertNull(RouteLive.approach(5.5f, 5, seg))   // 이미 지나감
    }

    /** 정류장에 서 있는 버스(도착 상태·GPS 가 정류장에 있음)는 그 정류장에 있어야 함. 첫 정류장으로 세면 모든 버스가 같은 "N정류장 전"으로 겹쳐 보였음 */
    @Test fun stoppedBusStaysAtItsStop() {
        val stops = (0..15).map { RouteStop("N$it", "정류장$it", null, it + 1, null, 35.8, 127.0 + it * 0.003) }
        val stopped = BusLocation(null, null, 13, "1749", 35.8, 127.0 + 12 * 0.003 + 0.0001, state = 1)   // 12번째 정류장, 도착 상태
        val gps = BusLocation(null, null, 9, "1750", 35.8, 127.0 + 8 * 0.003 + 0.0002)                   // 8번째 정류장 바로 옆 GPS
        val m = RouteLive.motions(listOf(stopped, gps), stops, since = { _, _ -> null }, travelSec = { _, _ -> 120.0 })
        assertEquals(listOf(12f, 8f), m.map { it.fraction(0) })
        val coming = m.mapNotNull { RouteLive.approach(it.fraction(0), 15, seg) }.sortedBy { it.sec }
        assertEquals(listOf(3, 7), coming.map { it.stops })   // 서로 다른 두 버스, 같은 값으로 겹치지 않음
    }

    /** 시간으로만 움직이는 버스는 어림만으로 다음 정류장 "도착"이 되지 않고 "1정류장 전 · 곧 도착"에 머묾 */
    @Test fun timedBusNeverArrivesByGuess() {
        val m = RouteLive.Motion(4, null, sinceMs = 0, travelSec = 60.0, seenMs = 0)
        val late = 10 * 60_000L   // 어림 시간을 한참 넘김
        assertEquals(4f + RouteLive.TIMED_MAX.toFloat(), m.fraction(late), 1e-6f)
        assertEquals("1정류장 전 · 곧 도착", RouteLive.approachText(RouteLive.approachAt(m, late, 5, seg)!!))
    }

    /** 위치가 고정인 버스도 위치 자료가 그대로인 동안 남은 시간은 줄어듦 (정류장 수는 그대로) */
    @Test fun fixedBusCountsDown() {
        val m = RouteLive.Motion(2, 2f, 0, 0.0, seenMs = 1_000L)
        assertEquals(360.0, RouteLive.approachAt(m, 1_000L, 5, seg)!!.sec, 1e-9)
        val later = RouteLive.approachAt(m, 1_000L + 100_000L, 5, seg)!!
        assertEquals(3, later.stops)
        assertEquals(260.0, later.sec, 1e-9)
        assertEquals(0.0, RouteLive.approachAt(m, 1_000L + 1_000_000L, 5, seg)!!.sec, 1e-9)
        // 정류장에 와 있는 버스는 그대로 "도착"
        assertEquals("도착", RouteLive.approachText(RouteLive.approachAt(m, 1_000_000L, 2, seg)!!))
    }

    /** 정류장 사이가 먼 외곽 구간은 시내보다 빠르게, 거리가 길수록 시간은 늘 늘어남 */
    @Test fun openRoadSegmentsAreFaster() {
        val tp = com.eunho.tagohub.data.TripPlanner
        assertEquals(400.0 / tp.BUS_M_PER_MIN, tp.segmentDriveMinutes(400.0), 1e-9)
        assertEquals(3000.0 / tp.OPEN_ROAD_M_PER_MIN, tp.segmentDriveMinutes(3000.0), 1e-9)
        var prev = 0.0
        for (m in 0..5000 step 50) {
            val v = tp.segmentDriveMinutes(m.toDouble())
            assert(v >= prev) { "${m}m: $v < $prev" }
            prev = v
        }
    }
}
