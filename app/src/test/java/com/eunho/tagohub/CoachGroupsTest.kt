package com.eunho.tagohub

import com.eunho.tagohub.data.CoachGroups
import com.eunho.tagohub.data.CoachTerminalGeo
import com.eunho.tagohub.data.CoachWeekday
import com.eunho.tagohub.data.Place
import com.eunho.tagohub.data.Trip
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime

/** 번호가 여럿인 고속버스 터미널을 한 곳으로 (웹 test/coachweekday.test.js 의 묶기와 같음) */
class CoachGroupsTest {
    private val list = listOf(Place("NAEK602", "전주"), Place("NAEK020", "센트럴시티(서울)"), Place("NAEK603", "전주"), Place("NAI5480", "전주"), Place("NAEK609", "전주시외"))

    @Test fun oneRowPerName() {
        assertEquals(listOf("NAEK602", "NAEK020", "NAI5480", "NAEK609"), CoachGroups.merge(list).map { it.id })
        assertEquals(listOf("NAEK603", "NAEK602"), CoachGroups.ids(list, "NAEK603"))
        assertEquals(listOf("NAI5480"), CoachGroups.ids(list, "NAI5480"))
        assertEquals(listOf("NAEK999"), CoachGroups.ids(list, "NAEK999"))
    }

    @Test fun pairsAreCapped() {
        assertEquals(listOf("a" to "x", "b" to "x"), CoachGroups.pairs(listOf("a", "x", "b"), listOf("x")))
        assertEquals(30, CoachGroups.pairs(List(7) { "a$it" }, List(7) { "b$it" }).size)
    }

    @Test fun tripsAreMerged() {
        val t = LocalDateTime.of(2026, 12, 27, 9, 0)
        fun trip(min: Long, kind: String, fare: Int?) = Trip(kind, null, "전주", "센트럴시티", t.plusMinutes(min), t.plusMinutes(min + 160), listOfNotNull(fare?.let { "요금" to it }))
        val m = CoachGroups.mergeTrips(listOf(listOf(trip(10, "우등", null), trip(20, "우등", 1)), listOf(trip(10, "우등", 2), trip(10, "고속", 3), trip(0, "우등", 4))))
        assertEquals(4, m.size)
        assertEquals(t, m.first().dep)
        assertEquals(listOf("요금" to 2), m.first { it.dep == t.plusMinutes(10) && it.kind == "우등" }.prices)
    }

    /** 실제 자료: 전주의 어느 번호로 물어도 평일표에서 센트럴시티 편이 나옴 */
    @Test fun anyJeonjuCodeReachesSeoul() {
        fun f(n: String) = listOf(File("src/main/assets/$n"), File("app/src/main/assets/$n")).first { it.exists() }.readText()
        val all = f("coach_terminals.tsv").lineSequence().map { it.split('\t') }.filter { it.size > 2 && it[0].startsWith("NA") }.map { Place(it[0], it[1].trim()) }.toList()
        val db = CoachWeekday.parse(f("coach_weekday.tsv"))
        val codes = CoachGroups.ids(all, "NAEK602")
        assertEquals(5, codes.size)
        val reach = CoachGroups.expand(all, CoachWeekday.reachable(db, codes)!!)
        assertTrue("NAEK020" in reach && "NAEK021" in reach && "NAEK602" !in reach)
        assertEquals(null, CoachWeekday.reachable(db, listOf("NAEK999")))
        // 평일표보다 나중에 생긴 노선(L): 전주역 ↔ 부산
        assertEquals(setOf("NAEK700"), CoachWeekday.reachable(db, listOf("NAEK606")))
        assertTrue("NAEK606" in CoachWeekday.reachable(db, listOf("NAEK700"))!!)
        assertEquals(false, CoachWeekday.noTimetable(db, listOf("NAEK606")))
        assertEquals(listOf(false, false, true), listOf("전주(602)_수수료", "통합단말", "전주").map { CoachGroups.real(Place("NAEK913", it)) })
        // 시간표에 서는데 목록에 없던 정류소 (2026-12-27: 976곳): 앱 파일로 고를 수 있고, 국토교통부 번호가 없으면(NAG) 평일표로 나옴
        val inter = CoachTerminalGeo.listOf(f("coach_terminals.tsv"), false)
        assertTrue(inter.size > 1300 && inter.none { it.id.startsWith("NAEK") } && inter.map { it.id }.distinct().size == inter.size)
        for (n in listOf("동서울", "춘천", "속초", "창녕", "산청", "원지(산청)", "무극(음성)", "양평")) assertTrue(n, inter.any { it.name == n })
        val yp = inter.first { it.name == "양평" }.id
        assertTrue(yp.startsWith("NAG") && !CoachWeekday.noTimetable(db, listOf(yp)) && CoachWeekday.reachable(db, listOf(yp))!!.isNotEmpty())
        val same = CoachTerminalGeo.withLocal(listOf(Place("NAI1", "가"), Place("NAI1", "나")), false)
        assertEquals(listOf("가"), same.map { it.name })
        for (c in codes) assertTrue(c, CoachWeekday.trips(db, CoachGroups.ids(all, c), CoachGroups.ids(all, "NAEK020"), "전주", "센트럴시티", LocalDate.of(2026, 12, 28)).size > 20)
    }
}
