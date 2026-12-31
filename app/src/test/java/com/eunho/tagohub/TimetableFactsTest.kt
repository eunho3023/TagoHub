package com.eunho.tagohub

import com.eunho.tagohub.data.CoachAll
import com.eunho.tagohub.data.CoachWeekday
import com.eunho.tagohub.data.Ferry
import com.eunho.tagohub.data.KacStatus
import com.eunho.tagohub.data.LiveInfo
import com.eunho.tagohub.data.RailTrains
import com.eunho.tagohub.data.TrainTimetable
import com.eunho.tagohub.data.Trip
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime

/** 기차·버스·항공·여객선 화면이 자료보다 더 안다고 말하지 않는지 (웹 test/timetablefacts.test.js 와 같은 값) */
class TimetableFactsTest {
    private val thu = LocalDate.of(2026, 12, 31)
    private val fri = LocalDate.of(2027, 1, 1)

    @After fun reset() = TrainTimetable.set(emptyList())

    private fun load(vararg lines: String) = TrainTimetable.set(TrainTimetable.parse(lines.joinToString("\n") { it.replace('|', '\t') }))

    @Test fun extraTrains_onlyOnTheirDates() {
        load("1|KTX|실적월화수목금토일|서울@600;부산@760", "1|KTX|날짜20261231|서울@600;부산@760", "901|KTX|날짜20261231|서울@620;부산@780")
        assertTrue(TrainTimetable.isExtra("날짜20261231"))
        assertFalse(TrainTimetable.isExtra("실적평일"))
        assertEquals(setOf("901"), TrainTimetable.extraNos(thu))
        assertEquals(emptySet<String>(), TrainTimetable.extraNos(fri))
    }

    @Test fun list_skipsTrainsKnownOnlyFromPastRecords() {
        load("5|임시열차|실적월화수목금토일|서울@590;부산@750", "7|KTX|실적월화수목금토일|서울@600;부산@760")
        assertEquals(listOf("7"), TrainTimetable.tripsBetween("서울", "부산", thu).map { it.number })
    }

    @Test fun stops_preferTheRowRunningThatDay() {
        load("1|KTX|실적평일|서울@600;대전@660;부산@760", "1|KTX|실적토일|서울@605;동대구@700;부산@765")
        val sat = LocalDate.of(2027, 1, 2)
        val trip = Trip("KTX", "1", "서울", "부산", sat.atTime(10, 0), sat.atTime(12, 40), emptyList())
        assertEquals(listOf("서울", "동대구", "부산"), TrainTimetable.stopsFor(trip, sat)!!.map { it.name })
        assertEquals(listOf("서울", "대전", "부산"), TrainTimetable.stopsFor(trip)!!.map { it.name })
    }

    @Test fun avgLabel_namesThePeriod_andStopsSayingRecent() {
        fun at(y: Int, m: Int, d: Int) = RailTrains.avgLabel("20261217", "20261230", LocalDate.of(y, m, d)).let { it.name to it.span }
        assertEquals("최근 2주 평균" to "12.17~12.30 운행 기록", at(2026, 12, 31))
        assertEquals("최근 2주 평균" to "12.17~12.30 운행 기록", at(2027, 1, 6))
        assertEquals("12.17~12.30 평균" to null, at(2027, 1, 7))
        assertEquals("최근 2주 평균" to null, RailTrains.avgLabel(null, "", thu).let { it.name to it.span })
    }

    @Test fun coachEmptyNote_notYetPublishedOrNotFound() {
        assertTrue("아직 공개되지 않았어요" in CoachWeekday.emptyNote("서울", "부산", 1, true))
        assertTrue("찾지 못했어요" in CoachWeekday.emptyNote("서울", "부산", 0, true))
        assertTrue("찾지 못했어요" in CoachWeekday.emptyNote("서울", "부산", 3, false))
        assertTrue("아직 공개되지 않았어요" in CoachWeekday.emptyNote("서울", "부산", 4, false))
    }

    @Test fun coachMark_alwaysSaysExpected() {
        val net = CoachAll.parse("S\t1\t37.5,127.0\t\t서울\nS\t2\t35.1,129.0\t\t부산종합터미널\nT\t서울-부산\t1@600@600;2@840@840", "")
        assertEquals(CoachAll.Mark("예상 · 부산종합터미", null), CoachAll.mark(net, 0, 11.0, false))
        assertEquals(CoachAll.Mark("예상 · 부산종합터미", "서울 출발"), CoachAll.mark(net, 0, 14.0, false))
        assertEquals("서울 출발 · 평일 시간표", CoachAll.mark(net, 0, 14.0, true).caption)
    }

    @Test fun flight_onlyDepartureChanged_keepsArrivalAsPlanned() {
        val at = LocalDateTime.of(2026, 12, 31, 14, 5)
        val trip = Trip("대한항공", "KE1", "김포", "오사카", at, at.plusMinutes(100), emptyList())
        fun row(est: LocalDateTime) = KacStatus.Row("KE1", "대한항공", at, est, "지연", false, true, "KIX", null, null, null, "김포", "오사카")
        assertTrue(KacStatus.overlay(listOf(trip), listOf(row(at.plusMinutes(35))), null).single().planArr)
        assertFalse(KacStatus.overlay(listOf(trip), listOf(row(at)), null).single().planArr)
    }

    @Test fun gotText_inKoreanTime() {
        val ms = java.time.Instant.parse("2026-12-31T05:05:00Z").toEpochMilli()
        assertEquals("14:05 받음 · 한국공항공사", LiveInfo.gotText(ms, "한국공항공사"))
        assertEquals(mapOf("T1" to "08:30"), LiveInfo.parseIcn("""{"at":{"T1":"08:30"},"gates":[],"lots":[]}""")!!.at)
        assertEquals(emptyMap<String, String>(), LiveInfo.parseIcn("""{"gates":[],"lots":[]}""")!!.at)
    }

    @Test fun ferry_bothWordsMeanSailing() {
        for (state in listOf("운항중", "출항중")) {
            val s = Ferry.Sailing("20261231", "0900", "배", "A", "가", "B", "나", "k", false, "가-나", "정상", state, null)
            assertEquals("운항 중", Ferry.status(s))
        }
    }
}
