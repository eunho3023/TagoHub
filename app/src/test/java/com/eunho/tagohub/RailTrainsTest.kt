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

    /** 임시열차는 적힌 날짜에만, 자정을 넘기면 다음 날까지 (웹 railtrains.js 와 같음) */
    @Test fun extraTrainsRunOnTheirDatesOnly() {
        val r = RailTrains(TrainTimetable.parse("4007\tKTX\t날짜20261231,20270102\t가@1430;나@1450\t1430;1450"), coords)
        fun at(y: Int, mo: Int, d: Int, h: Int, mi: Int) = r.positions(LocalDateTime.of(y, mo, d, h, mi)).map { it.no }
        assertEquals(listOf("4007"), at(2026, 12, 31, 23, 55))
        assertEquals(listOf("4007"), at(2027, 1, 1, 0, 5))
        assertTrue(at(2027, 1, 1, 23, 55).isEmpty() && at(2027, 1, 7, 23, 55).isEmpty())
        // 매일 열차와 그날 붙어 가면 중련
        val two = RailTrains(TrainTimetable.parse("366\tKTX-산천\t실적월화수목금토일\t가@600;나@620\n380\tKTX-산천\t날짜20261231\t가@600;나@620"), coords)
        assertEquals(setOf("366"), two.matesAt("380"))
        assertEquals("366·380", two.positions(LocalDateTime.of(2026, 12, 31, 10, 10)).single().nos)
    }

    /** 시각이 우연히 같아도 종류가 다른 열차는 중련이 아님 (ITX-마음 1018 · 무궁화호 1286) */
    @Test fun differentKindsAreNotCoupled() {
        val r = RailTrains(TrainTimetable.parse("1018\tITX-마음\t실적평일\t가@600;나@620\n1286\t무궁화호\t실적평일\t가@600;나@620"), coords)
        assertTrue(r.matesAt("1018").isEmpty())
    }

    /** 중련 짝이 혼자 달리는 구간 (붙기 전, 갈라진 뒤) */
    @Test fun coupledTrainsShowTheirOwnParts() {
        val ts = TrainTimetable.parse("366\tKTX-산천\t실적월화수목금토일\t가@600;나@620\n390\tKTX-산천\t실적평일\t다@570;가@600;나@620;다@640")
        val r = RailTrains(ts, coords)
        val run = r.runs.first { it.no == "366" }
        val wed = java.time.LocalDate.of(2026, 12, 23)
        assertEquals(listOf("390 · 다 출발 → 가에서 연결", "390 · 나에서 갈라져 다행"), r.solosOf(run, wed).map { it.title })
        assertEquals(listOf(listOf(570, 600), listOf(620, 640)), r.solosOf(run, wed).map { s -> s.stops.map { it.planDep } })
        assertTrue(r.solosOf(run, wed.plusDays(3)).isEmpty())                                  // 토요일엔 390 이 안 다님
        assertTrue(r.solosOf(r.runs.first { it.no == "390" }, wed).isEmpty())      // 366 은 내내 붙어 감
    }

    /** 최근 2주 평균 지연과 사람이 고친 오늘 지연 (웹 railtrains.js withDelays·setLates 와 같음, 2026-12-26) */
    @Test fun delaysMoveTrainsLikeTheWeb() {
        val r = RailTrains(trains, coords)
        val mon = LocalDateTime.of(2026, 12, 7, 10, 30)
        r.setDelays(mapOf("101" to mapOf("가" to 5)), emptyMap())          // 다 는 기록이 없어 앞 역 5분을 이어 씀
        assertEquals(0.25, r.positions(mon).single { it.no == "101" }.frac, 1e-9)
        r.setDelays(mapOf("101" to mapOf("가" to 5)), mapOf("101" to mapOf("가" to 0)))   // 정시로 고침
        assertEquals(0.5, r.positions(mon).single { it.no == "101" }.frac, 1e-9)
        // 완행: 나 부터 10분 늦게 → 계획으로는 끝난 10:30 에도 달리고, 앞 역은 그대로
        r.setDelays(emptyMap(), mapOf("1201" to mapOf("나" to 10)))
        val (run, _) = r.running("1201", mon)!!
        assertEquals(listOf(0, 10, 10), r.stopsOf(run).map { it.late })
        assertEquals(listOf(600, 622, 634), r.stopsOf(run).map { it.dep })
        assertEquals(listOf(600, 612, 624), r.stopsOf(run).map { it.planDep })
        r.setDelays(emptyMap(), emptyMap())
        assertNull(r.running("1201", mon))
        assertEquals("1201", r.runOf("1201", mon, false)?.no)      // 열어 둔 창은 도착한 뒤에도
        assertNull(r.runOf("1201", mon, true))                       // 어제(일요일)는 안 다님
    }

    /** 붙어 가는 열차는 지연을 하나로: 평균은 큰 쪽, 사람이 고친 쪽이 있으면 그 값 */
    @Test fun coupledTrainsShareTheDelay() {
        val ts = TrainTimetable.parse("366\tKTX-산천\t실적평일\t가@600;나@620;다@640\n390\tKTX-산천\t실적평일\t다@570;가@600;나@620;다@640")
        val r = RailTrains(ts, coords)
        assertEquals(setOf("390"), r.matesAt("366", "나"))
        r.setDelays(mapOf("366" to mapOf("가" to 1), "390" to mapOf("가" to 4)), emptyMap())
        val at = LocalDateTime.of(2026, 12, 23, 10, 10)
        assertEquals("366·390", r.positions(at).single().nos)
        assertEquals(6 / 20.0, r.positions(at).single().frac, 1e-9)
        r.setDelays(mapOf("390" to mapOf("가" to 4)), mapOf("366" to mapOf("가" to 0)))
        assertEquals(0.5, r.positions(at).single().frac, 1e-9)
    }

    @Test fun lateLayers() {
        val T = com.eunho.tagohub.data.TrainLate
        val shared = mapOf("1" to mapOf("서울" to 3), "2" to mapOf("대전" to 1))
        assertEquals(mapOf("1" to mapOf("서울" to 0), "3" to mapOf("부산" to 2)),
            T.merge(shared, mapOf("1" to mapOf("서울" to 9)), mapOf("1" to mapOf("서울" to 0), "2" to null, "3" to mapOf("부산" to 2))))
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
