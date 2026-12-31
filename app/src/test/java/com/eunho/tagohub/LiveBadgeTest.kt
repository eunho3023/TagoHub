package com.eunho.tagohub

import com.eunho.tagohub.data.LiveBadge
import com.eunho.tagohub.data.ReportAbout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/databadge.test.js 와 같은 규칙 */
class LiveBadgeTest {
    private val t = 1_000_000L

    @Test
    fun liveForOneMinuteThenOldThenLate() {
        assertEquals("실시간 · 방금", LiveBadge.text(t, t + 9_000))
        assertEquals("실시간 · 20초 전", LiveBadge.text(t, t + 20_000))
        assertEquals("실시간 · 1분 전", LiveBadge.text(t, t + 60_000))
        assertEquals("1분 전 자료", LiveBadge.text(t, t + 61_000))   // 초록 실시간이 아님
        assertEquals("2분 전 자료", LiveBadge.text(t, t + 120_000))
        assertEquals("5분 전 자료", LiveBadge.text(t, t + 300_000, late = false))   // 방금 받았지만 기관 자료가 묵음
        assertEquals("연결 지연 · 2분 전", LiveBadge.text(t, t + 121_000))
        assertEquals("연결 지연 · 20초 전", LiveBadge.text(t, t + 20_000, late = true))   // 새로고침이 실패했을 때
        assertEquals("연결 지연 · 2시간 전", LiveBadge.text(t, t + 7_300_000))
        assertEquals("실시간 · 방금", LiveBadge.text(t, t - 5_000))   // 휴대폰 시계가 뒤로 가도
    }

    /** 기관이 알려 준 자료 시각, 받은 때보다 뒤거나 모르면 받은 때 */
    @Test
    fun badgeUsesAgencyDataTime() {
        val now = 1_000_000_000L
        assertEquals(now, LiveBadge.dataTime(now, emptyList()))
        assertEquals(now, LiveBadge.dataTime(now, listOf(null, 0L)))
        assertEquals(now - 70_000, LiveBadge.dataTime(now, listOf(now - 90_000, now - 70_000, null)))
        assertEquals(now, LiveBadge.dataTime(now, listOf(now + 5_000)))
    }

    /** 지도 버스 이름표 앞말 (웹 vehicleNote 와 같음) */
    @Test
    fun vehicleNoteForStopOnlyAndOldPositions() {
        val now = 1_000_000_000L
        assertEquals("정류장 기준", LiveBadge.vehicleNote(true, now, now))
        assertEquals(null, LiveBadge.vehicleNote(false, now - 60_000, now))
        assertEquals("3분 전 위치", LiveBadge.vehicleNote(false, now - 200_000, now))
        assertEquals(null, LiveBadge.vehicleNote(false, null, now))
        val bus = com.eunho.tagohub.data.BusLocation(null, null, 1, "경기70바6024", null, null, lowFloor = true)
        assertEquals("정류장 기준 · 저상 · 경기70바6024", com.eunho.tagohub.ui.bus.pinCaption("정류장 기준", bus))
        assertEquals("저상 · 경기70바6024", com.eunho.tagohub.ui.bus.pinCaption(null, bus))
        fun old(sec: Int) = com.eunho.tagohub.ui.bus.oldDataNote(listOf(bus.copy(dataAtMs = now - 900_000), bus.copy(dataAtMs = now - sec * 1000L)), java.time.LocalTime.NOON, now)
        assertEquals("3분 전 위치예요", old(200))
        assertEquals(null, old(30))
    }

    @Test
    fun reportStartsWithTheStop() {
        assertEquals("[정류장 시청 30690 · DJB1]\n", ReportAbout.firstLine(ReportAbout.stop("시청", "30690", "DJB1")))
        assertEquals("정류장 시청 · DJB1", ReportAbout.stop("시청", null, "DJB1"))
    }

    /** 전주 61번: TAGO 가 같은 버스를 두 줄로 줌 (사용자 신고 2026-12-23) */
    @Test
    fun sameBusTwiceIsShownOnce() {
        fun a(stops: Int?, sec: Int?, route: String = "JUB305001119") = com.eunho.tagohub.data.BusArrival(route, "61", null, null, stops, sec)
        assertEquals(1, com.eunho.tagohub.data.dropRepeated(listOf(a(4, 1203), a(4, 1203))).size)
        assertEquals(3, com.eunho.tagohub.data.dropRepeated(listOf(a(4, 1203), a(5, 1203), a(4, 1203, "JUB2"))).size)
    }

    @Test
    fun destinationAddressDropsTheProvince() {
        fun s(n: String) = com.eunho.tagohub.guidance.GuidanceText.shortPlace(n)
        assertEquals("전주시 완산구 삼천동1가 760", s("전북특별자치도 전주시 완산구 삼천동1가 760"))
        assertEquals("중구 세종대로 110", s("서울특별시 중구 세종대로 110"))
        assertEquals("전주역", s("전주역"))
        assertEquals("경기도 박물관", s("경기도 박물관"))
    }

    /** 전주 26번 신월마을: 하루 6번인데 "막차 18:35"만 보였음 (사용자 신고 2026-12-23) */
    @Test
    fun noLiveRowShowsNextTimetableTime() {
        val t = listOf(463, 593, 728, 948, 1033, 1118)
        fun p(n: Int, times: List<Int>? = t, official: Boolean = true) = com.eunho.tagohub.data.NoLiveText.planned(times, official, n)
        assertEquals("시간표 12:08", p(727)?.main)
        assertEquals("1분 후 · 예상", p(727)?.sub)
        assertEquals("시간표 15:48", p(729)?.main)
        assertEquals(null, p(1200))
        assertEquals(null, p(700, listOf(400, 1118), official = false))
        assertEquals(null, p(700, null))
    }

    /** 기점 정류장: "출발 대기" 대신 출발 시각표로 "5분 후 출발", 모르면 그대로 (사용자 요청 2026-12-23) */
    @Test
    fun waitingBusSaysWhenItLeaves() {
        val live = com.eunho.tagohub.data.RouteLive
        val a = com.eunho.tagohub.data.BusArrival("JUB385", "385", null, null, 0, 420, atStop = "전주대학교", waiting = true, departInSec = 420)
        assertEquals("5분 후 출발", com.eunho.tagohub.data.ArrivalText.line(a, 120))
        assertEquals("출발 대기", com.eunho.tagohub.data.ArrivalText.line(a.copy(departInSec = null), 120))
        assertEquals("전주대학교 5분 후 출발", live.officialHeadline("전주대학교", listOf(a), 120))
        assertEquals("전주대학교 출발 대기", live.officialHeadline("전주대학교", listOf(a.copy(departInSec = null)), 0))
        // 버스 위치로 셀 때도 같은 말
        val m = com.eunho.tagohub.data.RouteLive.Motion(0, 0f, 0, 0.0)
        val second = com.eunho.tagohub.data.RouteLive.Motion(0, 0f, 0, 0.0)
        val seg: (Int) -> Double = { 120.0 }
        assertEquals("전주대학교 10분 후 출발", live.headline("전주대학교", listOf(live.approachAt(m, 0L, 0, seg) { 600.0 }!!)))
        assertEquals("전주대학교 출발 대기", live.headline("전주대학교", listOf(live.approachAt(m, 0L, 0, seg) { null }!!)))
        assertEquals("안행교까지 · 1정류장 전 · 12분 후 (기점에서 10분 후 출발)", live.headline("안행교", listOf(live.approachAt(m, 0L, 1, seg) { 600.0 }!!)))
        // 두 대가 서 있으면 둘째는 그다음 출발
        assertEquals(1, live.originRank(second, listOf(m, second), 0L))
        assertEquals(6300.0, live.originWaitSec(listOf(605, 705), false, 600 * 60, 1)!!, 0.01)
        assertEquals(null, live.originWaitSec(listOf(605), false, 600 * 60, 1))
    }

    @Test
    fun jeonjuNeverFallsBackToTago() {
        assertTrue(com.eunho.tagohub.data.ArrivalMerge.localOnly("JUB305100490"))
        assertFalse(com.eunho.tagohub.data.ArrivalMerge.localOnly("GGB200000078"))
    }

    /** 전주 385: 기점에 선 버스가 "7정류장 전 · 15분"으로 달리는 버스처럼 보였음 */
    @Test
    fun headlineSaysTheBusIsStillAtTheOrigin() {
        val a = com.eunho.tagohub.data.BusArrival("JUB385", "385", null, null, 7, 900, atStop = "전주대학교", departing = true, departInSec = 420)
        assertEquals("안행교까지 · 7정류장 전 · 13분 (기점에서 5분 후 출발)", com.eunho.tagohub.data.RouteLive.officialHeadline("안행교", listOf(a), 120))
        assertEquals("안행교까지 · 기점 출발 전 · 7정류장 전", com.eunho.tagohub.data.RouteLive.officialHeadline("안행교", listOf(a.copy(departInSec = null)), 0))
    }
}
