package com.eunho.tagohub

import com.eunho.tagohub.data.RouteLive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RouteLiveTest {
    @Test
    fun countsStopsFromTheNearestBusBehindTheStop() {
        // 버스가 3번·10번 정류장에 있을 때
        assertEquals(7, RouteLive.stopsAway(10, listOf(3)))
        assertEquals(2, RouteLive.stopsAway(12, listOf(3, 10)))     // 더 가까운 버스 기준
        assertEquals(0, RouteLive.stopsAway(10, listOf(3, 10)))     // 정차 중
        assertNull(RouteLive.stopsAway(2, listOf(3, 10)))           // 앞서 지나간 버스만 있으면 오는 버스 없음
        assertNull(RouteLive.stopsAway(5, emptyList()))
    }

    @Test
    fun officialHeadlineUsesTheStopScreenArrivals() {
        fun a(prev: Int?, sec: Int?, est: Boolean = false) = com.eunho.tagohub.data.BusArrival("R", "6211", null, null, prev, sec, estimated = est)
        val name = "신당동떡볶이타운.중구여성플라자"
        // 정류장 화면과 같은 남은 초에서 지난 시간만큼 줄여서
        assertEquals("${name}까지 · 2정류장 전 · 2분 44초 / 다음 5정류장 전 · 11분", RouteLive.officialHeadline(name, listOf(a(5, 660), a(2, 164)), 0))
        assertEquals("${name}까지 · 2정류장 전 · 2분 34초", RouteLive.officialHeadline(name, listOf(a(2, 164)), 10))
        assertEquals("$name 도착 / 다음 5정류장 전 · 11분", RouteLive.officialHeadline(name, listOf(a(0, 0), a(5, 660)), 0))
        // 위치로 어림한 값만 있거나, 너무 오래됐으면 null (버스 위치 어림으로)
        assertNull(RouteLive.officialHeadline(name, listOf(a(3, 240, est = true)), 0))
        assertNull(RouteLive.officialHeadline(name, listOf(a(2, 164)), RouteLive.OFFICIAL_MAX_AGE_SEC + 1))
        assertNull(RouteLive.officialHeadline(name, emptyList(), 0))
        // 버스 위치(배치도)와 1정류장 넘게 다르면 쓰지 않음: 전주 530, 위치는 4정류장 전인데 도착정보는 7정류장 전
        assertNull(RouteLive.officialHeadline("고산터미널", listOf(a(7, 130)), 0, positionStops = listOf(4)))
        assertEquals("고산터미널까지 · 4정류장 전 · 2분 10초", RouteLive.officialHeadline("고산터미널", listOf(a(4, 130)), 0, positionStops = listOf(5)))
    }

    @Test
    fun headlineSaysArrivedWhenTheFirstBusIsAtTheStop() {
        val at = RouteLive.Approach(0, 0.0)
        val far = RouteLive.Approach(24, 38 * 60.0)
        assertEquals("효자현대아파트 도착 / 다음 24정류장 전 · 38분 후", RouteLive.headline("효자현대아파트", listOf(at, far)))
        assertEquals("효자현대아파트까지 · 24정류장 전 · 38분 후", RouteLive.headline("효자현대아파트", listOf(far)))
        assertEquals("기점 출발 대기", RouteLive.headline("기점", listOf(RouteLive.Approach(0, 0.0, waiting = true))))
        assertEquals("효자현대아파트까지 · 오는 버스 없음", RouteLive.headline("효자현대아파트", emptyList()))
    }

    @Test
    fun textMatchesTheArrivalScreenWording() {
        assertEquals("7정류장 전 · 약 9분", RouteLive.text(7, 9))
        assertEquals("3정류장 전", RouteLive.text(3, null))
        assertEquals("1정류장 전 · 약 1분", RouteLive.text(1, 0))
        assertEquals("정류장 도착", RouteLive.text(0, null))
    }

    @Test
    fun countdownTextShowsSecondsAndBecomesSoonAtThirtySeconds() {
        assertEquals("3정류장 전 · 약 4분 59초", RouteLive.countdownText(3, 299))
        assertEquals("1정류장 전 · 약 45초", RouteLive.countdownText(1, 45))
        assertEquals("1정류장 전 · 곧 도착", RouteLive.countdownText(1, 30))
        assertEquals("정류장 도착", RouteLive.countdownText(0, 20))
        assertEquals("2정류장 전", RouteLive.countdownText(2, null))
    }
}

class PreferPositionTest {
    @Test
    fun positionWinsWhenTheBusIsAlreadyHereOrMuchNearerThanTheArrivalApiSays() {
        assertEquals(true, RouteLive.preferPosition(1, listOf(0)))          // 이미 와 있는데 API 는 1정류장 전
        assertEquals(true, RouteLive.preferPosition(7, listOf(3)))          // 74번 풍남중: API 7정류장 전, 위치엔 3정류장 앞에 버스
        assertEquals(true, RouteLive.preferPosition(null, listOf(5)))       // API 에 값이 없음
    }

    @Test
    fun aNearerBusIsExtraWhenAnotherBusSitsWhereTheApiSaysItIs() {
        // 2번 노선 풍남중: API 5정류장 전, 위치엔 3정류장·5정류장 전 버스가 있음 → 3정류장 전 버스는 API 가 빠뜨린 것
        assertEquals(true, RouteLive.preferPosition(5, listOf(3, 5, 12)))
        assertEquals(true, RouteLive.preferPosition(5, listOf(3, 6)))
    }

    @Test
    fun smallDifferencesWithoutASecondBusAreTheSameBusCountedDifferently() {
        assertEquals(false, RouteLive.preferPosition(5, listOf(3)))
        assertEquals(false, RouteLive.preferPosition(3, listOf(2)))
        assertEquals(false, RouteLive.preferPosition(5, emptyList()))       // 위치에 오는 버스가 없음
        assertEquals(false, RouteLive.preferPosition(2, listOf(6)))         // 위치가 더 멀면 도착정보
    }

    @Test
    fun allAwayListsEveryBusBehindTheStopNearestFirst() {
        assertEquals(listOf(0, 2, 7), RouteLive.allAway(10, listOf(3, 10, 8, 12)))
    }

    /** 기점에 서 있는 버스: 다음 출발까지 남은 초를 더하고, 모르면 빼고 셈 (웹 routerows.js 와 같음) */
    @Test
    fun approachAt_addsOriginWait() {
        val m = RouteLive.Motion(0, 0f, 0, 0.0)
        val seg: (Int) -> Double = { 120.0 }
        assertEquals(120.0, RouteLive.approachAt(m, 0L, 1, seg)!!.sec, 0.01)
        assertEquals(720.0, RouteLive.approachAt(m, 0L, 1, seg) { 600.0 }!!.sec, 0.01)
        assertNull(RouteLive.approachAt(m, 0L, 1, seg) { null })
        // 첫차 시각만 알면 첫차 전에만, 시간표가 있으면 다음 출발
        assertEquals(120.0, RouteLive.originWaitSec(listOf(542), true, 540 * 60)!!, 0.01)
        assertNull(RouteLive.originWaitSec(listOf(542), true, 600 * 60))
        assertEquals(300.0, RouteLive.originWaitSec(listOf(542, 605, 700), false, 600 * 60)!!, 0.01)
    }
}
