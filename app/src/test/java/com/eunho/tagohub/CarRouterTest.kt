package com.eunho.tagohub

import com.eunho.tagohub.data.CarRouter
import com.eunho.tagohub.data.DriveGuide
import com.eunho.tagohub.data.DriveOption
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import kotlin.math.roundToLong

/** 웹 test/carroute.test.js 와 같은 바둑판으로 */
class CarRouterTest {
    private fun uv(v0: Long, out: ByteArrayOutputStream) { var v = v0; while (v >= 0x80) { out.write(((v and 0x7f) or 0x80).toInt()); v = v shr 7 }; out.write(v.toInt()) }
    private fun zz(v: Long, out: ByteArrayOutputStream) = uv(if (v >= 0) v * 2 else -v * 2 - 1, out)
    private fun u32(v: Int, out: ByteArrayOutputStream) { repeat(4) { out.write((v shr (8 * it)) and 0xff) } }

    private data class L(val a: Long, val b: Long, val name: String = "", val spd: Int = 50, val info: Int = 7)

    private fun encode(nodes: Map<Long, LatLng>, links: List<L>, turns: List<LongArray> = emptyList()): ByteArray {
        val ids = nodes.keys.sorted(); val ix = ids.withIndex().associate { it.value to it.index }
        val names = links.map { it.name }.filter { it.isNotEmpty() }.distinct()
        val o = ByteArrayOutputStream()
        o.write("CR1".toByteArray())
        u32(names.size, o)
        for (n in names) { val b = n.toByteArray(); uv(b.size.toLong(), o); o.write(b) }
        u32(ids.size, o)
        var pid = 0L; var py = 0L; var px = 0L
        for (id in ids) {
            val la = (nodes[id]!!.lat * 1e5).roundToLong(); val ln = (nodes[id]!!.lng * 1e5).roundToLong()
            uv(id - pid, o); zz(la - py, o); zz(ln - px, o); pid = id; py = la; px = ln
        }
        u32(links.size, o)
        for (l in links) {
            uv(ix[l.a]!!.toLong(), o); uv(ix[l.b]!!.toLong(), o); o.write(l.spd); o.write(l.info)
            uv(if (l.name.isEmpty()) 0 else (names.indexOf(l.name) + 1).toLong(), o); uv(0, o)
        }
        u32(turns.size, o)
        for (t in turns) { uv(ix[t[0]]!!.toLong(), o); uv(ix[t[1]]!!.toLong(), o); uv(ix[t[2]]!!.toLong(), o); o.write(t[3].toInt()) }
        return o.toByteArray()
    }

    private val ys = doubleArrayOf(36.5, 36.5016, 36.5032)
    private val xs = doubleArrayOf(127.3, 127.302, 127.304)
    private val nodes = buildMap { for (r in 0..2) for (c in 0..2) put(11L + 10 * r + c, LatLng(ys[r], xs[c])) }
    private val grid = buildList {
        for (r in 0..2) for (c in 0..1) { val a = 11L + 10 * r + c; add(L(a, a + 1, "가로$r")); add(L(a + 1, a, "가로$r")) }
        for (r in 0..1) for (c in 0..2) { val a = 11L + 10 * r + c; add(L(a, a + 10, "세로$c")); add(L(a + 10, a, "세로$c")) }
    }

    private fun graph(links: List<L> = grid, turns: List<LongArray> = emptyList()) =
        CarRouter.buildGraph(listOf(CarRouter.decodeTile(encode(nodes, links, turns))))

    @Test fun decode() {
        val t = CarRouter.decodeTile(encode(nodes, grid, listOf(longArrayOf(11, 12, 22, 0))))
        val l = t.links.first { it.a == 22L && it.b == 23L }
        assertEquals(2, l.count)
        assertEquals(LatLng(ys[1], xs[1]), l.at(0)); assertEquals(LatLng(ys[1], xs[2]), l.at(1))
        assertEquals(grid.size, t.links.size)
        assertEquals("가로0", t.links[0].name)
        assertEquals(1, t.turns.size)
        assertTrue(CarRouter.decodeTile("<html>".toByteArray()).links.isEmpty())
    }

    /** 두 칸에 걸쳐 두 번 나온 링크는 하나만 */
    @Test fun sameLinkInTwoTiles() {
        val t = CarRouter.decodeTile(encode(nodes, grid)); val half = CarRouter.decodeTile(encode(nodes, grid.take(5)))
        val g = CarRouter.buildGraph(listOf(half, t))
        assertEquals(grid.size, g.links.size)
        val a = LatLng(ys[0], 127.3005); val b = LatLng(ys[2], 127.3035)
        assertEquals(CarRouter.route(graph(), a, b)!!.durationSeconds, CarRouter.route(g, a, b)!!.durationSeconds)
    }

    @Test fun gridRoute() {
        val r = CarRouter.route(graph(), LatLng(ys[0], 127.3005), LatLng(ys[2], 127.3035))
        assertNotNull(r)
        assertTrue(r!!.distanceMeters.toString(), r.distanceMeters in 600..760)
        assertEquals(DriveGuide.TYPE_START, r.guides.first().type)
        assertEquals(DriveGuide.TYPE_DESTINATION, r.guides.last().type)
        assertTrue(Math.abs(r.guides.sumOf { it.distanceFromPrev } - r.distanceMeters) < 5)
    }

    /** 지금 느린 것을 아는 링크는 피해 감 (CarLive.avoidJam) */
    @Test fun avoidsLinksKnownToBeSlow() {
        val a = LatLng(ys[0], 127.3005); val b = LatLng(ys[2], 127.3035)
        val r = CarRouter.route(graph(), a, b)!!
        val mid = r.parts.drop(1).dropLast(1)
        assertTrue(mid.isNotEmpty())
        val x = CarRouter.route(graph(), a, b, known = mid.associate { ((it.a shl 32) or it.b) to 3.0 })!!
        assertTrue(x.parts.none { p -> mid.any { it.a == p.a && it.b == p.b } })
    }

    /** 최단거리가 추천보다 빠르게 나오면 안 됨 (갈림길 대기도 시간에 넣음) */
    @Test fun shortestIsNotFasterThanRecommend() {
        val a = LatLng(ys[0], 127.3005); val b = LatLng(ys[2], 127.3035)
        val fast = CarRouter.route(graph(), a, b)!!; val short = CarRouter.route(graph(), a, b, DriveOption.Shortest)!!
        assertTrue("${short.durationSeconds} ${fast.durationSeconds}", short.durationSeconds >= fast.durationSeconds)
        assertTrue(short.distanceMeters <= fast.distanceMeters)
    }

    @Test fun oneWay() {
        val r = CarRouter.route(graph(grid.filter { !(it.a == 12L && it.b == 11L) }), LatLng(ys[0], 127.3018), LatLng(ys[0], 127.3002))
        assertTrue(r!!.distanceMeters > 500)
    }

    @Test fun bannedTurn() {
        val a = LatLng(ys[0], 127.3035); val b = LatLng(ys[1], 127.3019)
        val free = CarRouter.route(graph(), a, b)!!
        val banned = CarRouter.route(graph(turns = listOf(longArrayOf(13, 12, 22, 0))), a, b)!!
        assertTrue("${banned.durationSeconds} ${free.durationSeconds}", banned.durationSeconds > free.durationSeconds)
    }

    @Test fun farAway() {
        assertNull(CarRouter.route(graph(), LatLng(37.0, 127.0), LatLng(ys[2], 127.3035)))
    }

    @Test fun turnText() {
        assertEquals("좌회전", CarRouter.turnText(-90.0, false, false))
        assertEquals("우회전", CarRouter.turnText(90.0, false, false))
        assertEquals("고속도로 입구", CarRouter.turnText(0.0, false, true))
        assertEquals("유턴", CarRouter.turnText(170.0, false, false))
    }

    // ── 무료도로 (2026-12-22, 웹 carroute.test.js 와 같은 길): 정보 바이트 16 = 유료, 32 = 유료 여부를 아는 조각 ──
    private val tn = mapOf(
        1L to LatLng(36.5, 127.3), 2L to LatLng(36.5, 127.35), 3L to LatLng(36.5, 127.4), 4L to LatLng(36.56, 127.35),
        5L to LatLng(36.52, 127.35), 6L to LatLng(36.5, 127.45), 7L to LatLng(36.5, 127.295), 8L to LatLng(36.5, 127.405),
    )
    private fun tollNet(known: Boolean, extra: List<L> = emptyList()): CarRouter.Graph {
        val f = if (known) 32 else 0; val t = if (known) 48 else 0
        return CarRouter.buildGraph(listOf(CarRouter.decodeTile(encode(tn, listOf(
            L(7, 1, "마을", 60, 7 or f), L(3, 8, "마을", 60, 7 or f), L(1, 2, "유료고속", 100, 1 or t), L(2, 3, "유료고속", 100, 1 or t),
            L(1, 4, "국도", 80, 3 or f), L(4, 3, "국도", 80, 3 or f),
        ) + extra))))
    }
    private fun names(r: com.eunho.tagohub.data.DriveRoute?) = r!!.roads.map { it.name }.filter { it != "마을" }

    /** 고속도로 두 방향(1→2, 3→4 반대)과 옆 농로, 양 끝에서 연결로로 이어진 길 (웹 carroute.test.js 와 같음) */
    @Test fun highwayPointGoesOnHighway() {
        val n = mapOf(1L to LatLng(36.5, 127.3), 2L to LatLng(36.53, 127.3), 3L to LatLng(36.53, 127.2998), 4L to LatLng(36.5, 127.2998),
            5L to LatLng(36.495, 127.301), 6L to LatLng(36.535, 127.301), 7L to LatLng(36.53, 127.3012), 8L to LatLng(36.5, 127.3012))
        val g = CarRouter.buildGraph(listOf(CarRouter.decodeTile(encode(n, listOf(
            L(1, 2, "고속도로", 100, 1), L(3, 4, "고속도로", 100, 1), L(5, 1, "-", 50, 9), L(2, 6, "-", 50, 9), L(6, 3, "-", 50, 9), L(4, 5, "-", 50, 9),
            L(5, 8, "농로", 30, 7), L(8, 5, "농로", 30, 7), L(8, 7, "농로", 30, 7), L(7, 8, "농로", 30, 7), L(7, 6, "농로", 30, 7), L(6, 7, "농로", 30, 7))))))
        val home = LatLng(36.4955, 127.30105)
        fun last(r: com.eunho.tagohub.data.DriveRoute?) = r!!.roads.last().name
        val on = CarRouter.route(g, home, LatLng(36.515, 127.29998))
        assertEquals("고속도로", last(on)); assertTrue(on!!.hwTo!!.ok)
        assertTrue(CarRouter.highwayNote(on)!!.contains("고속도로 위"))
        assertTrue("이름 없는 길에 '-' 가 나오면 안 됨", on.guides.none { it.guidance.startsWith("-") })
        // 반대 방향 차로 위면 끝까지 갔다가 돌아옴
        assertTrue(CarRouter.route(g, home, LatLng(36.515, 127.29982))!!.distanceMeters > on.distanceMeters + 2500)
        // 고속도로 제외면 옆 길까지만 가고 그렇다고 알림
        val off = CarRouter.route(g, home, LatLng(36.515, 127.29998), DriveOption.NoMotorway)
        assertEquals("농로", last(off)); assertEquals(false, off!!.hwTo!!.ok)
        // 고속도로 옆 휴게소: 이름을 알면 고속도로로, 보통 곳은 옆 길로
        val rest = LatLng(36.515, 127.3008)
        assertEquals("농로", last(CarRouter.route(g, home, rest)))
        CarRouter.noteName("시험휴게소", rest)
        val r = CarRouter.route(g, home, rest)
        assertEquals("고속도로", last(r)); assertNull(CarRouter.highwayNote(r))
    }

    /** 분기점은 갈아타기, 나들목은 입구·출구 (웹 carroute.test.js 와 같음) */
    @Test fun junctionSaysChange() {
        val n = (1L..10L).associateWith { LatLng(36.5 + it * 0.01, 127.3) } + (20L to LatLng(36.561, 127.32))
        val g = CarRouter.buildGraph(listOf(CarRouter.decodeTile(encode(n, listOf(
            L(1, 2, "시골길", 50, 7), L(2, 3, "", 50, 9), L(3, 4, "가고속도로", 100, 1), L(4, 5, "나고속도로", 50, 9), L(5, 6, "나고속도로", 50, 9), L(5, 20, "다고속도로", 50, 9),
            L(6, 7, "나고속도로", 100, 1), L(7, 8, "", 50, 9), L(8, 9, "읍내길", 50, 7))))))
        val r = CarRouter.route(g, LatLng(36.512, 127.3), LatLng(36.588, 127.3))!!
        assertEquals(listOf("출발", "가고속도로 방면으로 고속도로 입구", "나고속도로 방면으로 갈아타기", "읍내길 방면으로 고속도로 출구", "도착"), r.guides.map { it.guidance })
        // 길 안내 중에 말하고 배너에 나옴 (직진으로 보고 빼면 안 됨)
        val change = r.guides[2]
        assertTrue(com.eunho.tagohub.data.TurnKind.isManeuverGuide(change))
        assertEquals("갈아타기 · 나고속도로 방면", com.eunho.tagohub.data.TurnKind.bannerText(change))
    }

    @Test fun noTollAvoidsTollButNotFreeMotorway() {
        val g = tollNet(true)
        val fast = CarRouter.route(g, tn[7]!!, tn[8]!!)
        val free = CarRouter.route(g, tn[7]!!, tn[8]!!, DriveOption.NoToll)
        assertEquals(listOf("유료고속"), names(fast)); assertEquals(true, fast!!.tollRoad)
        assertEquals(listOf("국도"), names(free)); assertEquals(false, free!!.tollRoad)
        assertTrue("${free.durationSeconds}", free.durationSeconds in fast.durationSeconds..fast.durationSeconds * 4)
        val g2 = tollNet(true, listOf(L(1, 5, "무료고속", 100, 33), L(5, 3, "무료고속", 100, 33)))
        assertEquals(listOf("무료고속"), names(CarRouter.route(g2, tn[7]!!, tn[8]!!, DriveOption.NoToll)))
        assertEquals(listOf("국도"), names(CarRouter.route(g2, tn[7]!!, tn[8]!!, DriveOption.NoMotorway)))
    }

    @Test fun noTollStillFindsWayOverTollBridge() {
        val r = CarRouter.route(tollNet(true, listOf(L(3, 6, "유료다리", 80, 51))), tn[7]!!, tn[6]!!, DriveOption.NoToll)
        assertEquals(listOf("국도", "유료다리"), names(r))
        assertEquals(true, r!!.tollRoad)
        assertTrue("${r.durationSeconds}", r.durationSeconds < 1800)
    }

    @Test fun oldTilesAvoidAllMotorways() {
        assertNull(CarRouter.route(tollNet(false), tn[7]!!, tn[8]!!)!!.tollRoad)
        assertEquals(listOf("국도"), names(CarRouter.route(tollNet(false), tn[7]!!, tn[8]!!, DriveOption.NoToll)))
        assertEquals(listOf("유료도로 지나요", "통행료 없음", "통행료 정보 없음"), listOf(true, false, null).map { CarRouter.tollText(it) })
    }

    @Test fun 휴게소_정류장은_고속도로에_바로_붙임() {
        val nn = mapOf(1L to LatLng(36.5, 127.3), 2L to LatLng(36.53, 127.3), 3L to LatLng(36.5, 127.3015), 4L to LatLng(36.53, 127.3015))
        val g = CarRouter.buildGraph(listOf(CarRouter.decodeTile(encode(nn, listOf(L(1, 2, "고속도로", 100, 1), L(3, 4, "마을길"), L(4, 3, "마을길"))))))
        val a = LatLng(36.505, 127.301); val b = LatLng(36.525, 127.301)
        assertEquals("마을길", CarRouter.route(g, a, b)!!.roads[0].name)
        assertEquals("고속도로", CarRouter.route(g, a, b, restA = true, restB = true)!!.roads[0].name)
    }

    /** 웹 carroute.test.js 와 같은 시험: 길에서 400m 넘게 떨어졌거나 가까운 길이 큰길과 끊겨 있어도 찾음 (2026-12-25 광주~강진) */
    @Test fun 멀리_떨어지거나_끊긴_길_옆이어도_이어진_길로() {
        val nn = HashMap<Long, LatLng>(); val ll = ArrayList<L>()
        for (i in 0..301) nn[100L + i] = LatLng(36.5 + i * 0.0003, 127.3)
        for (i in 0 until 301) { ll += L(100L + i, 101L + i, "큰길", 60, 3); ll += L(101L + i, 100L + i, "큰길", 60, 3) }
        nn[1L] = LatLng(36.501, 127.3101); nn[2L] = LatLng(36.502, 127.3101)
        ll += L(1, 2, "단지길", 30); ll += L(2, 1, "단지길", 30)
        val g = CarRouter.buildGraph(listOf(CarRouter.decodeTile(encode(nn, ll))))
        val a = LatLng(36.5015, 127.31); val b = LatLng(36.58, 127.306)
        assertNull(CarRouter.route(g, a, b))
        val r = CarRouter.routeFar(g, a, b)!!
        assertEquals(listOf("큰길"), r.roads.map { it.name })
        assertEquals(listOf("큰길"), CarRouter.routeFar(g, b, a)!!.roads.map { it.name })
        val head = CarRouter.plainDrive(com.eunho.tagohub.data.WalkRouter.Ride(listOf(a, r.points.first()), 1000, 120))
        val w = CarRouter.withEnds(r, a, b, head, null)
        assertEquals(r.durationSeconds + head.durationSeconds, w.durationSeconds)
        assertEquals(a, w.points.first()); assertEquals(a.lat, w.guides.first().lat, 1e-9)
        assertEquals(r.parts.size + 1, w.parts.size)
    }
}
