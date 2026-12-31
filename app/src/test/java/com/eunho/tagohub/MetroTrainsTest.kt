package com.eunho.tagohub

import com.eunho.tagohub.data.MetroTrains
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime

/** 시간표로 그리는 도시철도 열차 위치 (부산·대구·대전·광주·부산김해경전철) */
class MetroTrainsTest {
    private fun b(n: Int) = n.toString(36)

    // 3개 역, 12:00:00 A 출발 → 12:02:00 B 도착 · 12:02:30 출발 → 12:05:00 C 도착
    private val noon = 12 * 3600
    private val sample = MetroTrains.parse(
        listOf(
            "P\tDG\t1\t1호선\t01\t가역\t35.0\t128.0",
            "P\tDG\t1\t1호선\t02\t나역\t35.0\t128.01",
            "P\tDG\t1\t1호선\t03\t다역\t35.0\t128.02",
            "T\tDG\t1\t8\t1001\t01@${b(noon)}@${b(noon)};02@${b(noon + 120)}@${b(noon + 150)};03@${b(noon + 300)}@${b(noon + 300)}",
        ).joinToString("\n"),
    )

    @Test fun betweenStationsMovesTowardTheNext() {
        val p = MetroTrains.positions(sample, "8", noon + 60).single()
        assertEquals("가역", p.from.name)
        assertEquals("나역", p.to.name)
        assertEquals(0.5, p.frac, 1e-9)
        assertEquals(60, p.toArriveSec)
        assertEquals("다역", p.dest.name)
        assertEquals("대구 1호선", p.lineName)
    }

    @Test fun dwellingAtAStation() {
        val p = MetroTrains.positions(sample, "8", noon + 130).single()
        assertTrue(p.stopped)
        assertEquals("나역", p.from.name)
        // 서 있는 동안 볼 쪽: 다음 역, 종점이면 들어온 쪽
        assertEquals("나역" to "다역", p.leg!!.first.name to p.leg!!.second.name)
        val end = MetroTrains.positions(sample, "8", noon + 300).single()
        assertEquals("나역" to "다역", end.leg!!.first.name to end.leg!!.second.name)
    }

    @Test fun notRunningBeforeTheFirstOrAfterTheLastStop() {
        assertTrue(MetroTrains.positions(sample, "8", noon - 1).isEmpty())
        assertTrue(MetroTrains.positions(sample, "8", noon + 301).isEmpty())
        assertTrue(MetroTrains.positions(sample, "7", noon + 60).isEmpty())          // 토요일 시각표에는 없음
        assertTrue(MetroTrains.positions(sample, "8", noon + 60, setOf("DJ:1")).isEmpty())   // 다른 노선만 고름
    }

    @Test fun lateNightBelongsToThePreviousServiceDay() {
        // 일요일 새벽 0:30 은 토요일 운행 (24:30)
        assertEquals("7" to (24 * 3600 + 30 * 60), MetroTrains.serviceClock(LocalDateTime.of(2026, 12, 6, 0, 30)))
        assertEquals("9" to (10 * 3600), MetroTrains.serviceClock(LocalDateTime.of(2026, 12, 6, 10, 0)))
        assertEquals("8" to (10 * 3600), MetroTrains.serviceClock(LocalDateTime.of(2026, 12, 7, 10, 0)))
    }

    @Test fun linesInTheBox() {
        assertEquals(setOf("DG:1"), MetroTrains.linesIn(sample, 34.9, 127.9, 35.1, 128.1))
        assertTrue(MetroTrains.linesIn(sample, 36.0, 127.0, 36.1, 127.1).isEmpty())
    }

    /** 앱 파일: 다섯 운영기관 노선마다 평일 낮에 달리는 열차가 있고, 모든 열차의 역에 좌표가 있음 */
    @Test fun assetHasTrainsOnEveryLineAtWeekdayNoon() {
        val f = listOf("src/main/assets/metro_trains.tsv", "app/src/main/assets/metro_trains.tsv").map(::File).first { it.exists() }
        val data = MetroTrains.parse(f.readText())
        assertEquals(setOf("BG:B1", "BS:1", "BS:2", "BS:3", "BS:4", "DG:1", "DG:2", "DG:3", "DJ:1", "GJ:1", "YS:Y1"), data.lines.keys)
        val running = MetroTrains.positions(data, "8", noon).groupBy { it.lineKey }
        data.lines.keys.forEach { assertTrue("$it 낮에 열차 없음", (running[it]?.size ?: 0) >= 3) }
        data.trains.values.flatten().forEach { t ->
            t.stops.forEach { s -> assertTrue("${t.lineKey} ${t.no} ${s.code}", "${t.lineKey}:${s.code}" in data.stations) }
            t.stops.zipWithNext().forEach { (a, z) -> assertTrue("${t.lineKey} ${t.no} 시각 거꾸로", a.dep <= z.arr) }
        }
    }

    @Test fun trackShapeBetweenStationsBothWays() {
        val d = MetroTrains.parse(
            listOf(
                "P\tDG\t1\t1호선\t01\t가역\t35.0\t128.0",
                "P\tDG\t1\t1호선\t02\t나역\t35.0\t128.01",
            ).joinToString("\n"),
            "DG:1\t01\t02\t35.0,128.0;35.003,128.005;35.0,128.01",
        )
        val a = d.stations.getValue("DG:1:01")
        val b = d.stations.getValue("DG:1:02")
        assertEquals(3, MetroTrains.track(d, "DG:1", a, b).size)
        assertEquals(35.003, MetroTrains.track(d, "DG:1", b, a)[1].first, 1e-9)
        assertEquals(2, MetroTrains.track(sample, "DG:1", a, b).size)   // 모양 없으면 직선
    }

    @Test fun assetTracksCoverMostHops() {
        val f = listOf("src/main/assets/metro_paths.tsv", "app/src/main/assets/metro_paths.tsv").map(::File).first { it.exists() }
        val t = MetroTrains.parseTracks(f.readText())
        assertTrue("선로 모양 ${t.size}곳", t.size >= 140)
        assertEquals(setOf("BG:B1", "BS:1", "BS:2", "BS:3", "BS:4", "DG:1", "DG:2", "DG:3", "DJ:1", "GJ:1", "YS:Y1"), t.keys.map { it.substringBeforeLast(':') }.toSet())
    }

    /** 토요일 시각표가 없는 대전 1호선·김해경전철은 휴일 것으로 (토요일마다 지도에서 사라졌음, 2026-12-31) */
    @Test fun linesWithoutSaturdayUseHoliday() {
        val f = listOf("src/main/assets/metro_trains.tsv", "app/src/main/assets/metro_trains.tsv").map(::File).first { it.exists() }
        val d = MetroTrains.parse(f.readText())
        for (k in d.lines.keys) for (day in listOf("8", "7", "9")) assertTrue("$k $day", MetroTrains.positions(d, day, noon, setOf(k)).size >= 3)
        assertEquals("2026년 12월에 받은 시간표예요", MetroTrains.madeText(d, "DJ:1"))
        assertEquals(null, MetroTrains.madeText(sample, "DG:1"))
    }
}
