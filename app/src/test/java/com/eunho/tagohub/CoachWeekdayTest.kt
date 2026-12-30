package com.eunho.tagohub

import com.eunho.tagohub.data.CarRouter
import com.eunho.tagohub.data.CoachPos
import com.eunho.tagohub.data.CoachWeekday
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime

/** 고속·시외 평일 기준 시간표 (국가교통DB GTFS): 웹 test/coachweekday.test.js 와 같은 경우 */
class CoachWeekdayTest {
    private val sample = listOf(
        "V\t202503",
        "M\tNAI_A\t0",
        "M\tNAI_B\t2,3",
        "M\tNAI_C\t1",
        "T\tA-B\t0@425@425;1@460@455;2@504@504",
        "T\tA-B\t0@425@425;1@460@455;2@504@504",
        "T\tB-A\t2@600@600;0@680@680",
        "T\t심야\t0@1450@1450;3@1530@1530",
        "T\tC 경유\t4@300@300;0@330@330;3@400@400",
    ).joinToString("\n")

    /** 목록 위 안내: 못 받음과 없음, 오늘과 다른 날, 쉬는 날을 다르게 (웹 weekdayNote 와 같은 말) */
    @Test fun noticeSaysWhy() {
        val mon = LocalDate.of(2026, 12, 28)
        val a = CoachWeekday.notice(mon, mon, suburb = true, failed = false)
        assertTrue(a, a.startsWith("국토교통부 시간표에 오늘 편이 없어 국가교통DB 2025년 3월 평일 시간표를"))
        assertTrue("평일에는 요일 말이 없음", !a.contains("이 날은"))
        assertTrue(CoachWeekday.notice(mon, mon, suburb = true, failed = true).startsWith("국토교통부 시간표를 받지 못해"))
        assertTrue(CoachWeekday.notice(LocalDate.of(2027, 1, 2), mon, suburb = true, failed = false).let { it.startsWith("시외버스는 당일 시간표만 공개돼서") && "토요일" in it })
        assertTrue(CoachWeekday.notice(LocalDate.of(2027, 1, 1), mon, suburb = false, failed = false).let { it.startsWith("국토교통부 시간표에서 이 날 편을 찾지 못해") && "일요일·공휴일" in it })
    }

    @Test fun runsInOrder() {
        val db = CoachWeekday.parse(sample)
        assertEquals(
            listOf(CoachWeekday.Run(10, 90, "심야"), CoachWeekday.Run(330, 400, "C 경유"), CoachWeekday.Run(425, 504, "A-B")),
            CoachWeekday.runs(db, "NAI_A", "NAI_B"),
        )
        assertEquals(listOf(460), CoachWeekday.runs(db, "NAI_C", "NAI_B").map { it.depMin })
        assertEquals(emptyList<CoachWeekday.Run>(), CoachWeekday.runs(db, "NAI_A", "없음"))
    }

    /** 표에 번호가 없거나, 번호는 있어도 서는 편이 없으면 시간표를 모르는 곳 */
    @Test fun unknownTerminal() {
        val db = CoachWeekday.parse(sample + "\nM\tNAI_X\t99")
        assertEquals(listOf(false, false, false, true, true), listOf(listOf("NAI_A"), listOf("NAI_C"), listOf("없음", "NAI_C"), listOf("없음"), listOf("NAI_X")).map { CoachWeekday.noTimetable(db, it) })
    }

    @Test fun tripsOnDate() {
        val t = CoachWeekday.trips(CoachWeekday.parse(sample), listOf("NAI_A"), listOf("NAI_B"), "가", "나", LocalDate.of(2026, 12, 12)).last()
        assertEquals(CoachWeekday.KIND, t.kind)
        assertEquals(LocalDateTime.of(2026, 12, 12, 7, 5), t.dep)
        assertEquals(LocalDateTime.of(2026, 12, 12, 8, 24), t.arr)
        assertTrue(t.note!!.contains("A-B"))
    }

    /** 실제 자료: 국토교통부 API 에 없는 전주시외터미널 → 유성복합 */
    @Test fun realJeonjuToYuseong() {
        val f = listOf(File("src/main/assets/coach_weekday.tsv"), File("app/src/main/assets/coach_weekday.tsv")).first { it.exists() }
        val db = CoachWeekday.parse(f.readText())
        val r = CoachWeekday.runs(db, "NAI5493301", "NAI3417501")
        assertTrue("${r.size}편", r.size >= 20)
        assertEquals(7 * 60 + 5, r.first().depMin)
        assertTrue(CoachWeekday.runs(db, "NAEK020", "NAEK600").size >= 50)
    }

    /** 전주→센트럴시티 버스는 호남제일문을 거침 (사용자 보고 2026-12-27) */
    @Test fun realJeonjuViaHonamGate() {
        val f = listOf(File("src/main/assets/coach_weekday.tsv"), File("app/src/main/assets/coach_weekday.tsv")).first { it.exists() }
        val v = CoachWeekday.vias(CoachWeekday.parse(f.readText()), listOf("NAEK602"), listOf("NAEK020"))
        assertEquals(35.87, v.first().at.lat, 0.01)
        assertEquals(127.07, v.first().at.lng, 0.01)
        assertEquals(false, v.first().rest)
        assertEquals(emptyList<CoachWeekday.Spot>(), CoachWeekday.vias(CoachWeekday.parse(sample), listOf("NAI_A"), listOf("NAI_B")))
    }

    /** 정류장 둘레의 짧은 되돌이는 뺌 (웹 coachpos.test.js 와 같은 값) */
    @Test fun spurIsTrimmed() {
        fun p(la: Double, ln: Double = 127.0) = LatLng(la, ln)
        val s = p(36.501)
        assertEquals(listOf(p(36.49), p(36.5)) to listOf(p(36.5), p(36.5, 127.02)), CoachPos.trimSpur(listOf(p(36.49), p(36.5), s), listOf(s, p(36.5), p(36.5, 127.02)), s))
        val far = p(36.504)
        val a = listOf(p(36.49), p(36.5), far)
        val b = listOf(far, p(36.5), p(36.5, 127.02))
        assertEquals(a to b, CoachPos.trimSpur(a, b, far))
    }

    @Test fun roadGoesThroughStops() = kotlinx.coroutines.runBlocking {
        fun p(la: Double) = LatLng(la, 127.0)
        val asked = ArrayList<String>()
        val drive: suspend (LatLng, LatLng, Boolean, Boolean) -> CoachPos.Leg? = { a, b, x, y ->
            asked += "${a.lat}-${b.lat}$x$y"
            if (b.lat == 36.7) null else CoachPos.Leg(listOf(a, b), CarRouter.dist(a, b).toInt(), 60)
        }
        // 36.7 은 길이 없어 건너뜀, 끝에서 300m 안 정류장은 묻지 않음
        val w = CoachPos.roadVia(p(37.0), p(36.0), listOf(CoachWeekday.Spot(p(36.8), true), CoachWeekday.Spot(p(36.7), false), CoachWeekday.Spot(p(36.001), false)), drive)
        assertEquals(listOf("37.0-36.8falsetrue", "36.8-36.7truefalse", "36.8-36.0truefalse"), asked)
        assertEquals(120, w!!.sec)
        assertEquals(null, CoachPos.roadVia(p(37.0), p(36.7), emptyList(), drive))
    }
}
