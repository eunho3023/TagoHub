package com.eunho.tagohub

import com.eunho.tagohub.data.RailTrains
import com.eunho.tagohub.data.TrainTimetable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime

/** KTX·일반열차 시간표 위치 */
class RailTrainsTest {
    // 가 —(10km)— 나 —(10km)— 다 (동쪽으로 일직선)
    private val coords = mapOf("가" to (36.0 to 127.0), "나" to (36.0 to 127.111), "다" to (36.0 to 127.222))
    private val trains = TrainTimetable.parse(
        listOf(
            "1201\t\t실적평일\t가@600;나@612;다@624",     // 완행: 나에 섬
            "101\t\t실적평일\t가@620;다@640",             // 직통
            "301\t\t실적토\tS가@700;다@720",              // 수서발(예전 SRT), 토요일만
        ).joinToString("\n"),
    )
    private val rail = RailTrains(trains, coords)

    @Test fun coupledTrainsAreOnePinWhileTogether() {
        val ts = TrainTimetable.parse("366\tKTX-산천\t실적월화수목금토일\t가@600;나@620;다@640\n390\tKTX-산천\t실적평일\t다@570;가@600;나@620;다@640")
        val r = RailTrains(ts, coords)
        val wed = r.positions(LocalDateTime.of(2026, 12, 23, 10, 10)).single()
        assertEquals("366·390", wed.nos)
        assertEquals("다", wed.dests)
        assertEquals("366", r.positions(LocalDateTime.of(2026, 12, 26, 10, 10)).single().nos)   // 토요일엔 366 만
        assertEquals("390", r.positions(LocalDateTime.of(2026, 12, 23, 9, 40)).single().nos)     // 붙기 전
    }

    @Test fun nonStopHopFollowsTheStationsBetween() {
        assertEquals(listOf(coords["가"], coords["나"], coords["다"]), rail.hopPath("가", "다"))
        assertEquals(listOf(coords["가"], coords["나"]), rail.hopPath("가", "나"))
    }

    /** 열차를 누르면 보이는 정차역 시각표: 지금 달리는 열차만, 원래 시간표 줄과 함께 */
    @Test fun runningGivesTheTimetableRow() {
        val (run, m) = rail.running("1201", LocalDateTime.of(2026, 12, 7, 10, 6))!!
        assertEquals(606.0, m, 1e-9)
        assertEquals(listOf("가", "나", "다"), run.train!!.stops.map { it.first })
        assertNull(rail.running("1201", LocalDateTime.of(2026, 12, 7, 10, 30)))   // 이미 도착
        assertNull(rail.running("301", LocalDateTime.of(2026, 12, 7, 11, 50)))    // 토요일만
    }

    @Test fun positionAtMondayTimes() {
        val mon = LocalDateTime.of(2026, 12, 7, 10, 30)   // 월 10:30 = 630분
        val ps = rail.positions(mon).associateBy { it.no }
        assertEquals(setOf("101"), ps.keys)                // 1201 은 10:24 에 도착해 끝남
        val p = ps.getValue("101")
        assertEquals(0.5, p.frac, 1e-9)
        assertEquals(600, p.toArriveSec)
        assertEquals("다", p.destName)
        assertEquals(3, p.path.size)
        assertEquals("1201", rail.positions(LocalDateTime.of(2026, 12, 7, 10, 6)).single().no)
    }

    /** SR 은 2026-09-01 한국철도공사에 합쳐져 수서발 열차도 KTX */
    @Test fun srtStationsDropThePrefixAndRunOnlyOnTheirDays() {
        val srt = rail.runs.single { it.no == "301" }
        assertEquals("KTX", srt.kind)
        assertEquals("가", srt.stops.first().first)
        assertTrue(rail.positions(LocalDateTime.of(2026, 12, 7, 11, 50)).isEmpty())          // 월요일엔 없음
        assertEquals("301", rail.positions(LocalDateTime.of(2026, 12, 5, 11, 50)).single().no)   // 토요일
        assertNull(rail.at(srt, 720.0))                                                        // 종착 도착 뒤
    }

    @Test fun trackShapeIsUsedAndReversedForTheOtherDirection() {
        val bend = listOf(36.0 to 127.0, 36.05 to 127.055, 36.0 to 127.111)
        val r = RailTrains(trains, coords, RailTrains.parseTracks("가\t나\t36.0,127.0;36.05,127.055;36.0,127.111"))
        assertEquals(bend, r.hopPath("가", "나"))
        assertEquals(bend.reversed(), r.hopPath("나", "가"))
        // 가→다 직통은 나를 거쳐 가고, 가–나 는 선로 모양, 나–다 는 직선
        assertEquals(bend + listOf(coords.getValue("다")), r.hopPath("가", "다"))
    }

    /** 같은 두 역 사이를 KTX 는 고속선, 무궁화는 일반선으로 (오송, 2026-12-09): KTX 는 "KTX:역" 모양을 먼저 */
    @Test fun ktxUsesItsOwnTrackShape() {
        val r = RailTrains(trains, coords, RailTrains.parseTracks(
            "가\t나\t36.0,127.0;35.95,127.055;36.0,127.111\nKTX:가\tKTX:나\t36.0,127.0;36.05,127.055;36.0,127.111"))
        assertEquals(36.05 to 127.055, r.hopPath("가", "나", "KTX-산천")[1])
        assertEquals(36.05 to 127.055, r.hopPath("나", "가", "KTX")[1])
        assertEquals(35.95 to 127.055, r.hopPath("가", "나", "무궁화호")[1])
        assertEquals(35.95 to 127.055, r.hopPath("가", "나")[1])
    }

    @Test fun afterMidnightTrainsComeFromYesterday() {
        val late = RailTrains(TrainTimetable.parse("1999\t\t실적평일\t가@1430;다@1450"), coords)
        assertEquals("1999", late.positions(LocalDateTime.of(2026, 12, 8, 0, 0)).single().no)   // 월요일 출발, 화요일 0:00
        assertTrue(late.positions(LocalDateTime.of(2026, 12, 7, 0, 0)).isEmpty())               // 일요일 출발편은 없음
    }

    /** 앱 파일: 평일 낮에 KTX 를 포함해 열차가 많이 달리고, 거쳐 가는 길이 직선보다 30% 넘게 길지 않음 */
    @Test fun assetTimetableAtWeekdayNoon() {
        fun asset(n: String) = listOf("src/main/assets/$n", "app/src/main/assets/$n").map(::File).first { it.exists() }.readText()
        val tracks = RailTrains.parseTracks(asset("rail_paths.tsv"))
        assertTrue("선로 모양 ${tracks.size}", tracks.size >= 300)
        val rail = RailTrains(TrainTimetable.parse(asset("train_timetable.tsv")), RailTrains.parseStations(asset("train_stations.tsv")), tracks)
        val ps = rail.positions(LocalDateTime.of(2026, 12, 7, 12, 0))
        assertTrue("낮 열차 ${ps.size}", ps.size >= 100)
        assertTrue(ps.count { it.kind.startsWith("KTX") } >= 20)
        assertTrue(ps.none { it.kind == "SRT" })
        assertTrue(ps.count { it.kind.contains("무궁화") } >= 5)
        ps.forEach { p ->
            assertTrue(p.frac in 0.0..1.0)
            assertTrue(p.path.size >= 2)
        }
        // 서울→대전 사이 KTX 는 광명·천안아산·오송을 지나는 길
        assertTrue(rail.hopPath("서울", "대전").size >= 3)
    }
}
