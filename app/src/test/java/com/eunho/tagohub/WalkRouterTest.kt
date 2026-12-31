package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.WalkRouter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import kotlin.math.abs
import kotlin.math.roundToLong

/** 걷기·자전거 길찾기 (공공 도로중심선 조각, 웹 test/walkroute.test.js 와 같은 경우) */
class WalkRouterTest {
    private val ty = 730
    private val tx = 2546

    /** pipeline/build_walk_tiles.py encode_link 와 같은 방법으로 칸 파일 만들기 */
    private fun tile(vararg links: Pair<Int, List<Pair<Double, Double>>>): ByteArray {
        val o = ByteArrayOutputStream()
        o.write("WK1".toByteArray())
        val n = links.size
        o.write(n and 255); o.write((n shr 8) and 255); o.write((n shr 16) and 255); o.write((n ushr 24) and 255)
        fun uv(v0: Long) { var v = v0; while (v >= 0x80) { o.write(((v and 0x7f) or 0x80).toInt()); v = v shr 7 }; o.write(v.toInt()) }
        fun zz(v: Long) = uv(if (v >= 0) v * 2 else -v * 2 - 1)
        for ((flag, pts) in links) {
            uv(pts.size.toLong()); o.write(flag)
            var py = ty * 5000L; var px = tx * 5000L
            for ((la, ln) in pts) {
                val a = (la * 1e5).roundToLong(); val b = (ln * 1e5).roundToLong()
                zz(a - py); zz(b - px); py = a; px = b
            }
        }
        return o.toByteArray()
    }

    private val y0 = 36.5
    private val y1 = 36.502
    private val x = listOf(127.3, 127.302, 127.304)
    private fun net(b: ByteArray, y: Int = ty, x: Int = tx) = WalkRouter.buildNet(listOf(WalkRouter.Tile(b, y, x)))
    private fun grid() = net(
        tile(
            0 to listOf(y0 to x[0], y0 to x[1]), 0 to listOf(y0 to x[1], y0 to x[2]),
            0 to listOf(y1 to x[0], y1 to x[1]), 0 to listOf(y1 to x[1], y1 to x[2]),
            0 to listOf(y0 to x[0], y1 to x[0]), 0 to listOf(y0 to x[1], y1 to x[1]), 0 to listOf(y0 to x[2], y1 to x[2]),
        ),
    )

    @Test fun decodeTile_keepsCoordinatesAndFlag() {
        val links = net(tile(1 to listOf(36.50001 to 127.30002, 36.49999 to 127.31)))
        assertEquals(1, links.size)
        assertEquals(1, links.flag(0))
        assertEquals(36.50001, links.lat(0, 0), 1e-9)
        assertEquals(127.31, links.lng(0, 1), 1e-9)
        assertEquals(0, net("<html>".toByteArray(), 0, 0).size)
        // 중간에 잘린 칸은 온전한 길까지만
        val cut = tile(0 to listOf(y0 to x[0], y0 to x[1]), 0 to listOf(y1 to x[0], y1 to x[1]))
        assertEquals(1, net(cut.copyOf(cut.size - 3)).size)
    }

    /** 출발점 바로 옆에 바깥과 이어지지 않은 짧은 길(광장·주차장 안)이 있어도 이어진 길에 붙음 */
    @Test fun route_skipsIslandsNextToTheStart() {
        val g = net(
            tile(
                0 to listOf(y0 to x[0], y0 to x[1]), 0 to listOf(y0 to x[1], y0 to x[2]),
                0 to listOf(y0 + 0.0004 to x[0], y0 + 0.0004 to x[0] + 0.0002),
            ),
        )
        val r = WalkRouter.route(g, LatLng(y0 + 0.0004, x[0] + 0.0001), LatLng(y0, x[2]), WalkRouter.Mode.Walk)
        assertNotNull(r)
        assertTrue(r!!.meters.toString(), r.meters in 340..420)
    }

    /** 기차역: 가장 가까운 길이 선로 건너편이어도 역 앞 길로, 역이 아니면 그대로 (웹 walkroute.test.js 와 같은 경우) */
    @Test fun route_stationUsesTheFrontRoad() {
        val y = ty / 20.0; val w = tx / 20.0
        val g = net(tile(
            0 to listOf(y + 0.0014 to w, y + 0.0014 to w + 0.01), 0 to listOf(y + 0.0014 to w + 0.01, y to w + 0.01), 0 to listOf(y to w, y to w + 0.01),
        ))
        val st = LatLng(y + 0.001, w + 0.001); val stop = LatLng(y, w + 0.003)
        val old = WalkRouter.route(g, st, stop, WalkRouter.Mode.Walk)!!
        val near = WalkRouter.route(g, st, stop, WalkRouter.Mode.Walk, stationA = true)!!
        val home = WalkRouter.route(g, stop, st, WalkRouter.Mode.Walk, stationB = true)!!
        assertTrue(old.meters.toString(), old.meters > 1200)
        assertTrue(near.meters.toString(), near.meters in 200..330)
        assertEquals(near.meters, home.meters)
        assertEquals(st, near.offStart)
        assertTrue(WalkRouter.nearStation(st, listOf(LatLng(y + 0.0015, w + 0.001))) && !WalkRouter.nearStation(st, listOf(LatLng(y + 0.004, w + 0.001))))
    }

    /** 지도에 색을 나눠 그릴 구간: 이어진 같은 종류는 하나로, 자전거와 도보는 좋은 길이 다름 */
    @Test fun route_splitsSpansByKind() {
        val g = net(tile(8 to listOf(y0 to x[0], y0 to x[1]), 64 to listOf(y0 to x[1], y0 to x[2])))
        val bike = WalkRouter.route(g, LatLng(y0, x[0]), LatLng(y0, x[2]), WalkRouter.Mode.Bicycle)!!
        assertEquals(listOf(WalkRouter.SpanKind.Good, WalkRouter.SpanKind.Tunnel), bike.spans.map { it.kind })
        assertEquals(bike.spans[0].points.last(), bike.spans[1].points.first())
        assertEquals(bike.meters.toDouble(), bike.spans.sumOf { it.meters }, 2.0)
        val walk = WalkRouter.route(g, LatLng(y0, x[0]), LatLng(y0, x[2]), WalkRouter.Mode.Walk)!!
        assertEquals(WalkRouter.SpanKind.Road, walk.spans[0].kind)
    }

    /** 300m 안에 이어진 길이 없으면 1km 까지 찾음 (섬 선착장) */
    @Test fun route_snapsFartherWhenNothingIsClose() {
        val g = net(tile(0 to listOf(y0 to x[0], y0 to x[2])))
        assertNotNull(WalkRouter.route(g, LatLng(y0 + 0.006, x[0]), LatLng(y0, x[2]), WalkRouter.Mode.Walk))
        assertNull(WalkRouter.route(g, LatLng(y0 + 0.012, x[0]), LatLng(y0, x[2]), WalkRouter.Mode.Walk))
    }

    /** 표준노드링크에 도로가 없는 섬: 도로중심선 길을 시속 30km 자동차 경로로 */
    @Test fun plainDrive_keepsTheLineAndSaysSo() {
        val r = WalkRouter.route(grid(), LatLng(y0, x[0]), LatLng(y1, x[2]), WalkRouter.Mode.Bicycle)!!
        val d = com.eunho.tagohub.data.CarRouter.plainDrive(r)
        assertTrue(d.plain)
        assertEquals(r.points, d.points)
        assertEquals(r.meters * 3.6 / 30, d.durationSeconds.toDouble(), 1.0)
        assertTrue(d.guides.first().isStart && d.guides.last().isDestination)
        assertEquals(r.meters, d.guides.sumOf { it.distanceFromPrev })
    }

    @Test fun route_turnsAtCrossings() {
        val a = LatLng(y0 + 0.0001, x[0]); val b = LatLng(y1, x[2] - 0.0001)
        val r = WalkRouter.route(grid(), a, b, WalkRouter.Mode.Walk)
        assertNotNull(r)
        assertTrue(r!!.meters.toString(), r.meters in 521..619)
        assertEquals(a, r.points.first())
        assertEquals(b, r.points.last())
        assertTrue(r.gaps.isEmpty())
        assertEquals((r.meters / WalkRouter.WALK_MPS), r.seconds.toDouble(), 1.0)
    }

    @Test fun route_offRoadEndsAreGaps() {
        // 가로 길에서 북쪽으로 약 33m 떨어진 출발 (운동장 한가운데처럼): 길 위는 points, 떨어진 부분은 gaps
        val a = LatLng(y0 + 0.0003, (x[0] + x[1]) / 2); val b = LatLng(y0, x[2])
        val r = WalkRouter.route(grid(), a, b, WalkRouter.Mode.Walk)!!
        assertEquals(y0, r.points.first().lat, 1e-7)
        assertEquals((x[0] + x[1]) / 2, r.points.first().lng, 1e-7)
        assertEquals(1, r.gaps.size)
        assertEquals(a, r.gaps[0][0])
        assertEquals(a, r.full.first())
        assertTrue(r.meters.toString(), r.meters in 291..319)
    }

    @Test fun route_sameLinkGoesStraight() {
        val r = WalkRouter.route(grid(), LatLng(y0, 127.3005), LatLng(y0, 127.3015), WalkRouter.Mode.Walk)!!
        assertTrue(r.meters.toString(), r.meters in 86..91)
        assertTrue(r.points.all { it.lat == y0 })
    }

    @Test fun bicycle_avoidsNarrowRoad() {
        val w = x[1] + 0.0002
        val links = net(
            tile(
                0 to listOf(y0 to x[1], y0 to w), 0 to listOf(y1 to x[1], y1 to w),
                1 to listOf(y0 to x[1], y1 to x[1]), 0 to listOf(y0 to w, y1 to w),
            ),
        )
        val a = LatLng(y0, x[1]); val b = LatLng(y1, x[1])
        val walk = WalkRouter.route(links, a, b, WalkRouter.Mode.Walk)!!
        val bike = WalkRouter.route(links, a, b, WalkRouter.Mode.Bicycle)!!
        assertTrue(walk.points.none { abs(it.lng - w) < 1e-7 })
        assertTrue(bike.points.any { abs(it.lng - w) < 1e-7 })
        assertTrue(bike.meters > walk.meters)
    }

    @Test fun route_nullWhenDisconnectedOrFar() {
        val links = net(tile(0 to listOf(y0 to x[0], y0 to x[1]), 0 to listOf(y1 + 0.02 to x[2], y1 + 0.02 to 127.306)))
        assertNull(WalkRouter.route(links, LatLng(y0, x[0]), LatLng(y1 + 0.02, 127.305), WalkRouter.Mode.Walk))
        assertNull(WalkRouter.route(links, LatLng(y0, x[0]), LatLng(36.6, 127.3), WalkRouter.Mode.Walk))
    }

    @Test fun tilesFor_coversCorridorOnly() {
        assertTrue(WalkRouter.tilesFor(LatLng(36.5, 127.3), LatLng(36.5, 127.31)).contains(730 to 2546))
        assertTrue(WalkRouter.tilesFor(LatLng(36.0, 127.0), LatLng(36.3, 127.3)).size < 60)
    }

    @Test fun 자전거도로를_먼저_고르고_자동차는_자전거길로_안_감() {
        assertEquals(1.0, WalkRouter.costOf(8, WalkRouter.Mode.Bicycle), 0.0)
        assertEquals(1.25, WalkRouter.costOf(0, WalkRouter.Mode.Bicycle), 0.0)
        assertEquals(1.1, WalkRouter.costOf(0, WalkRouter.Mode.Walk), 0.0)
        assertEquals(1.0, WalkRouter.costOf(4, WalkRouter.Mode.Walk), 0.0)
        assertTrue(WalkRouter.costOf(16, WalkRouter.Mode.Car).isInfinite() && WalkRouter.costOf(32, WalkRouter.Mode.Car).isInfinite())
        assertEquals("인도 있는 길 1.2km (80%) · 육교 1곳", WalkRouter.kindText(1500, 1200, 0, 1, false))
        assertEquals(3.0, WalkRouter.costOf(64, WalkRouter.Mode.Walk), 0.0)
        assertEquals(3.0, WalkRouter.costOf(64, WalkRouter.Mode.Bicycle), 0.0)
        assertEquals(1.0, WalkRouter.costOf(64, WalkRouter.Mode.Car), 0.0)
        assertEquals("인도 표시된 길 거의 없음 · 인도 표시 없는 터널·지하차도 2곳", WalkRouter.kindText(1500, 0, 0, 0, false, 2))
        assertEquals("자전거도로 거의 없음", WalkRouter.kindText(1500, 1200, 0, 0, true))
    }
}
