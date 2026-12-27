package com.eunho.tagohub

import com.eunho.tagohub.data.CoachPos
import com.eunho.tagohub.data.CoachPos.How
import com.eunho.tagohub.data.CoachWeekday
import com.eunho.tagohub.data.ExpArrival
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneOffset

/** 고속·시외버스 자리 (웹 test/coachpos.test.js 와 같은 경우·같은 값) */
class CoachPosTest {
    private val a = LatLng(37.0, 127.0)
    private val b = LatLng(36.0, 127.0)
    private val line = CoachPos.measure(listOf(a, LatLng(36.5, 127.0), b))
    private val places = CoachPos.parsePlaces("가운데IC\t36.5000,127.0010;33.0000,126.5000\n옆길JC\t36.5000,127.2000\n먼곳IC\t33.0000,126.5000\n")
    private fun kst(d: Int, h: Int, m: Int) = LocalDateTime.of(2026, 12, d, h, m)
    private fun ms(h: Int, m: Int) = kst(26, h, m).toInstant(ZoneOffset.ofHours(9)).toEpochMilli()
    private fun row(dep: Int, arr: LocalDateTime, left: Int?, at: String) = ExpArrival("", "", dep, arr, "", left, left == null, "우등", "가나고속", at)
    private fun at(rows: List<ExpArrival>?, now: Long, trips: List<CoachPos.Plan> = emptyList(), lines: List<CoachPos.Line> = listOf(line), drive: Double = 100.0) =
        CoachPos.buses(rows?.let(CoachPos::readLive), trips, lines, places, now, drive)

    @Test fun 이름_다듬기() = assertEquals(
        listOf("신갈JC", "낙동JC", "전주JC", "정안IC", "왜관낙동강교", "둔내IC1교", "남측", ""),
        listOf("신갈JC남측", "낙동Jct", "전주분기점", "정안 나들목", "왜관낙동강교(부산)", "둔내IC1교", "남측", null).map(CoachPos::key),
    )

    @Test fun 받은_줄() {
        val r = CoachPos.readLive(listOf(row(1040, kst(26, 20, 2), null, "도착"), row(1120, kst(26, 20, 58), 44, "정안IC"), row(1410, kst(27, 2, 10), 356, "서울")))
        assertEquals(CoachPos.minuteOf(kst(26, 20, 14)), r.snap)
        assertEquals(listOf(kst(26, 18, 40), kst(26, 23, 30)).map(CoachPos::minuteOf), r.buses.map { it.dep })
        assertEquals(CoachPos.minuteOf(kst(26, 20, 2)), CoachPos.readLive(listOf(row(1040, kst(26, 20, 2), null, "도착"))).snap)
        assertNull(CoachPos.readLive(emptyList()).snap)
    }

    @Test fun 이름의_자리() {
        assertEquals(LatLng(36.5, 127.001), CoachPos.placeOf("가운데IC북측", places, line))
        assertNull(CoachPos.placeOf("먼곳IC", places, line))
        val bus = CoachPos.Bus(0, 1, "옆길JC", "", "")
        assertEquals(LatLng(36.5, 127.2), CoachPos.otherWay(listOf(bus.copy(place = "가운데IC"), bus), places, line))
        assertNull(CoachPos.otherWay(listOf(bus.copy(place = "가운데IC")), places, line))
    }

    @Test fun 다른_길도_서는_정류장은_차례대로_거침() {
        fun s(lat: Double, rest: Boolean = false) = CoachWeekday.Spot(LatLng(lat, 127.0), rest)
        assertEquals(listOf(s(36.9), CoachWeekday.Spot(LatLng(36.5, 127.2), true), s(36.2)), CoachPos.wayStops(listOf(s(36.9), s(36.7, true), s(36.2)), LatLng(36.5, 127.2), line))
    }

    @Test fun 방금_자료면_그_지점_오래되면_어림() {
        val rows = listOf(row(1080, kst(26, 20, 0), 60, "가운데IC"))
        val x = at(rows, ms(19, 1)).single()
        assertEquals(How.Place, x.how); assertEquals(36.5, x.at.lat, 0.002); assertEquals(59, x.left)
        val y = at(rows, ms(19, 30)).single()
        assertEquals(How.Moved, y.how); assertEquals(36.25, y.at.lat, 0.002); assertEquals(30, y.left)
        assertEquals("19:00에 가운데IC · 지금 자리는 어림", CoachPos.where(y, CoachPos.minuteOf(kst(26, 19, 0))))
        assertTrue(at(rows, ms(20, 0)).isEmpty())
    }

    @Test fun 모르는_이름은_시각으로_다른_길은_그_자리에() {
        val x = at(listOf(row(1080, kst(26, 20, 0), 30, "충청남도 부여군")), ms(19, 30)).single()
        assertEquals(How.Time, x.how); assertEquals(36.25, x.at.lat, 0.002)
        val rows = listOf(row(1080, kst(26, 20, 0), 60, "옆길JC"))
        assertEquals(LatLng(36.5, 127.2), at(rows, ms(19, 0)).single().at)
        val side = CoachPos.measure(listOf(a, LatLng(36.5, 127.2), b))
        val z = at(rows, ms(19, 30), lines = listOf(line, side)).single()
        assertEquals(36.25, z.at.lat, 0.002); assertEquals(127.1, z.at.lng, 0.002); assertEquals(1, z.way)
        assertEquals(-1, at(rows, ms(19, 0)).single().way)
    }

    @Test fun 시간표는_자료_뒤에_떠난_버스만() {
        val trips = listOf(CoachPos.Plan(1080, 1200, "우등"), CoachPos.Plan(1140, 1260, "일반"), CoachPos.Plan(1150, null, "일반"), CoachPos.Plan(1200, 1300, "일반"))
        val rows = listOf(row(1080, kst(26, 20, 0), 60, "가운데IC"))
        assertEquals(listOf(How.Moved to 1080L, How.Plan to 1150L), at(rows, ms(19, 30), trips).map { it.how to it.bus.dep % 1440 })
        assertEquals(listOf(1080L to 30, 1140L to 90, 1150L to 80), at(null, ms(19, 30), trips).map { it.bus.dep % 1440 to it.left })
        assertTrue(at(null, ms(19, 30), listOf(trips[2]), drive = 0.0).isEmpty())
        // 같은 분에 떠나는 등급이 다른 두 대는 둘 다
        assertEquals(2, at(null, ms(19, 30), listOf(trips[0], trips[0].copy(grade = "일반"))).size)
        // 23:30 → 02:30: 자정을 넘겨도 그대로
        val night = listOf(CoachPos.Plan(1410, 1590, "심야"))
        val one = ms(1, 0) + 86_400_000L
        val x = at(null, one, night).single()
        assertEquals(CoachPos.minuteOf(kst(26, 23, 30)), x.bus.dep); assertEquals(90, x.left); assertEquals(36.5, x.at.lat, 0.002)
        assertTrue(CoachPos.buses(null, night, listOf(line), places, one, 100.0, listOf(0)).isEmpty())
    }

    @Test fun 앱에_든_이름표() {
        val f = listOf("src/main/assets/coach_places.tsv", "app/src/main/assets/coach_places.tsv").map(::File).first { it.exists() }
        val m = CoachPos.parsePlaces(f.readText())
        assertTrue(m.size > 5000)
        assertTrue(listOf("정안IC", "신갈JC", "전평교").all { m[CoachPos.key(it)]!!.isNotEmpty() })
        assertTrue(m.all { (k, v) -> CoachPos.key(k) == k && v.all { it.lat in 33.0..39.0 && it.lng in 124.0..132.0 } })
    }
}
