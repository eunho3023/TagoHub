package com.eunho.tagohub

import com.eunho.tagohub.data.CarLive
import com.eunho.tagohub.data.DrivePart
import com.eunho.tagohub.data.DriveRoute
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.OnWay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/avoidjam.test.js 와 같은 규칙 */
class AvoidJamTest {
    private fun part(a: Long, b: Long, name: String, sec: Double, lng: Double = 127.0, rank: Int = 3) =
        DrivePart(a, b, rank, false, 80, name, 5000.0, sec, 0.0, listOf(LatLng(37.0, lng), LatLng(37.0, lng + 0.05)))
    private fun route(vararg p: DrivePart) = DriveRoute(0, p.sumOf { it.sec }.toInt(), emptyList(), parts = p.toList())
    private val straight = route(part(1, 2, "곧은길", 300.0), part(2, 3, "곧은길", 300.0, 127.05))
    private val around = route(part(1, 4, "도는길", 360.0), part(4, 3, "도는길", 360.0))
    private fun live(r: DriveRoute, slow: Double, other: Double) = CarLive.apply(r, DoubleArray(r.parts.size) { if (r.parts[it].name == "곧은길") slow else other })

    @Test fun picksFasterWayWhenJammed() = runBlocking {
        val r = live(straight, 10.0, 50.0)
        var known: Map<Long, Double> = emptyMap()
        val best = CarLive.avoidJam(r, { known = it; around }, { live(it, 10.0, 50.0) })
        assertEquals("도는길", best.parts[0].name)
        assertEquals(r.durationSeconds - best.durationSeconds, best.savedSeconds)
        assertEquals(10.0, known.getValue(CarLive.key(1, 2)), 0.0)
    }

    @Test fun keepsWhenClearOrNothingBetter() = runBlocking {
        val clear = live(straight, 70.0, 70.0)
        assertSame(clear, CarLive.avoidJam(clear, { error("찾지 않아야 함") }, { it }))
        val stuck = live(straight, 10.0, 10.0)
        assertSame(stuck, CarLive.avoidJam(stuck, { around }, { live(it, 10.0, 10.0) }))
        assertSame(stuck, CarLive.avoidJam(stuck, { straight }, { live(it, 10.0, 10.0) }))
        assertSame(stuck, CarLive.avoidJam(stuck, { null }, { it }))
        assertSame(straight, CarLive.avoidJam(straight, { around }, { it }))   // 지금 속도를 못 받음
    }

    @Test fun eventsAlongTheWay() {
        fun ev(lng: Double, kind: String = "공사", road: String = "국도 1호선", msg: String = "작업 $lng", to: String? = null, lat: Double = 37.0001) = OnWay.Event(kind, "", road, msg, "2026-12-30 09:00", to, lat, lng)
        val now = java.time.Instant.parse("2026-12-30T12:00:00Z").toEpochMilli()
        val got = OnWay.on(straight.parts, listOf(ev(127.08), ev(127.02, "교통사고", msg = "추돌"), ev(127.02, "교통사고", msg = "추돌"), ev(127.03, road = "고속도로 경부선"),
            ev(127.04, to = "2026-12-29 10:00"), ev(127.05, lat = 37.002), ev(127.06, "통제", "", "전면통제")), now)
        assertEquals(listOf("교통사고", "통제", "공사"), got.map { it.event.kind })
        fun at(rank: Int) = OnWay.on(listOf(part(1, 2, "길", 300.0, rank = rank)), listOf(ev(127.02, road = "올림픽대로"), ev(127.03, road = "고속도로 강변북로")), now).size
        assertEquals(listOf(1, 2, 1), listOf(1, 2, 3).map(::at))
        assertEquals(1, OnWay.on(straight.parts, listOf(ev(127.02), ev(127.0202, msg = "같은 공사, 다른 기관")), now).size)
        assertEquals(false, ev(127.0, msg = "지하차도 전면통제(지상통행 가능)").mayBlock)
        assertEquals("통제 1곳 · 사고 1곳 · 공사 1곳", OnWay.count(got))
        assertEquals(listOf(false, true, false), got.map { it.event.mayBlock })
        val e = OnWay.parse("""{"at":1,"items":[{"road":"국도 1호선","kind":"공사","detail":null,"lat":37.1,"lng":127.2,"msg":"작업","from":"2026-12-30 09:00","to":null},{"road":"x"}]}""")
        assertEquals(1, e.size)
        assertTrue(e[0].detail.isEmpty() && e[0].to == null)
    }
}
