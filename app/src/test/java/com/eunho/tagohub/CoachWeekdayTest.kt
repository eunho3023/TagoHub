package com.eunho.tagohub

import com.eunho.tagohub.data.CoachWeekday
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

    @Test fun runsInOrder() {
        val db = CoachWeekday.parse(sample)
        assertEquals(
            listOf(CoachWeekday.Run(10, 90, "심야"), CoachWeekday.Run(330, 400, "C 경유"), CoachWeekday.Run(425, 504, "A-B")),
            CoachWeekday.runs(db, "NAI_A", "NAI_B"),
        )
        assertEquals(listOf(460), CoachWeekday.runs(db, "NAI_C", "NAI_B").map { it.depMin })
        assertEquals(emptyList<CoachWeekday.Run>(), CoachWeekday.runs(db, "NAI_A", "없음"))
    }

    @Test fun tripsOnDate() {
        val t = CoachWeekday.trips(CoachWeekday.parse(sample), "NAI_A", "NAI_B", "가", "나", LocalDate.of(2026, 12, 12)).last()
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
}
