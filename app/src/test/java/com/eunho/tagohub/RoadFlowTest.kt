package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.RoadFlow
import org.junit.Assert.assertEquals
import org.junit.Test

class RoadFlowTest {
    @Test
    fun grade_usesRoadThresholds() {
        assertEquals(listOf(0, 0, 1, 1, 2, 3), listOf(null, 0, 45, 40, 25, 19).map { RoadFlow.grade(it) })
        // 광역시 시내 큰길은 30 · 15
        assertEquals(listOf(1, 2, 3), listOf(35, 20, 12).map { RoadFlow.grade(it, city = true) })
    }

    @Test
    fun tiles_nearestFirst_onlyKnown_capped() {
        assertEquals("254_71", RoadFlow.tileKey(35.82, 127.15))
        assertEquals(listOf("254_71", "253_71", "254_72", "253_72"), RoadFlow.tilesIn(35.7, 126.9, 36.1, 127.3))
        assertEquals(listOf("253_72"), RoadFlow.tilesIn(35.7, 126.9, 36.1, 127.3, setOf("253_72", "999_99")))
        assertEquals(9, RoadFlow.tilesIn(34.0, 126.0, 38.0, 130.0).size)
        // 시내 도로: 0.1도 칸, 속도는 0.5도 칸, 많이 확대했을 때만
        assertEquals(setOf("1271_358", "1272_358"), RoadFlow.tilesIn(35.81, 127.11, 35.89, 127.22, null, 12, RoadFlow.TOWN_TILE).toSet())
        assertEquals(listOf(1, 2, 3), listOf(20, 19, 9).map { RoadFlow.grade(it, slow = true) })
        assertEquals("254_71", RoadFlow.townParent("1271_358"))
        assertEquals("255_72", RoadFlow.townParent("1275_360"))
        assertEquals(true, RoadFlow.wantsTown(35.80, 127.10, 35.95, 127.20))
        assertEquals(false, RoadFlow.wantsTown(35.70, 127.10, 35.95, 127.20))
    }

    @Test
    fun segments_mergeSameGrade_fillFromNeighbour() {
        fun l(id: String, fn: String, tn: String, a: Double, b: Double) = RoadFlow.Link(id, fn, tn, listOf(LatLng(35.0, a), LatLng(35.0, b)))
        val links = listOf(l("a", "1", "2", 127.0, 127.1), l("b", "2", "3", 127.1, 127.2), l("c", "3", "4", 127.2, 127.3), l("d", "4", "5", 127.3, 127.4))
        // b 는 자료 없지만 앞(a 원활)·뒤(c 정체)가 다 있어 나은 등급(원활)으로 이음, d 는 뒤에 자료가 없어 비움
        val segs = RoadFlow.segments(links, mapOf("a" to 60, "c" to 10))
        assertEquals(2, segs.size)
        val green = segs.first { it.first == 1 }
        assertEquals(listOf(127.0, 127.1, 127.2), green.second.map { it.lng })
        val red = segs.first { it.first == 3 }
        assertEquals(listOf(127.2, 127.3), red.second.map { it.lng })
        assertEquals(emptyList<Any>(), RoadFlow.segments(links, emptyMap()))
    }

    @Test
    fun near_joinsGap_andEvensShortLink() {
        fun l(id: String, fn: String, tn: String, a: Double, b: Double, near: List<String>? = null) =
            RoadFlow.Link(id, fn, tn, listOf(LatLng(35.8, a), LatLng(35.8, b)), city = true, near = near)
        val a = l("a", "1", "2", 127.0, 127.003)
        val b = l("b", "2", "3", 127.003, 127.0031, listOf("a", "c"))
        val c = l("c", "3", "4", 127.0031, 127.006)
        val d = l("d", "4", "5", 127.006, 127.0065, listOf("c", ""))
        assertEquals(40.0, RoadFlow.speedOf(b, mapOf("a" to 40, "c" to 40))!!, 0.01)
        assertEquals(null, RoadFlow.speedOf(b, mapOf("a" to 40)))
        assertEquals(20.0, RoadFlow.speedOf(d, mapOf("c" to 20))!!, 0.01)
        // 9m 토막만 5km/h 면 앞뒤와 함께 봐 원활·서행, 앞뒤도 막히면 그대로 정체
        val segs = RoadFlow.segments(listOf(a, b, c, d), mapOf("a" to 40, "b" to 5, "c" to 40))
        assertEquals(listOf(1), segs.map { it.first })
        assertEquals(127.0065, segs[0].second.last().lng, 1e-9)
        assertEquals(listOf(3), RoadFlow.segments(listOf(a, b, c), mapOf("a" to 8, "b" to 5, "c" to 8)).map { it.first })
    }

    @Test
    fun highway_itsFirst_thenDetector_fillOneHop() {
        fun l(id: String, fn: String, tn: String, a: Double, vds: String?) = RoadFlow.Link(id, fn, tn, listOf(LatLng(36.0, a), LatLng(36.0, a + 0.1)), vds = vds)
        val ls = listOf(l("a", "1", "2", 127.0, "V1"), l("b", "2", "3", 127.1, null), l("c", "3", "4", 127.2, "V2"))
        val speeds = mapOf("a" to 90)
        val ex = mapOf("V1" to 3, "V2" to 3)
        assertEquals(1, com.eunho.tagohub.data.HighwayFlow.gradeOf(ls[0], speeds, ex))   // 국가교통정보센터 시속이 먼저
        assertEquals(3, com.eunho.tagohub.data.HighwayFlow.gradeOf(ls[2], speeds, ex))   // 없으면 검지기 등급
        assertEquals(0, com.eunho.tagohub.data.HighwayFlow.gradeOf(ls[1], speeds, ex))
        // b 는 자료 없어 바로 앞뒤(a 원활, c 정체) 중 나은 등급 → a·b 원활 한 선, c 정체
        val segs = RoadFlow.segmentsBy(ls, { com.eunho.tagohub.data.HighwayFlow.gradeOf(it, speeds, ex) }, 0)
        assertEquals(listOf(1 to 3, 3 to 2), segs.map { it.first to it.second.size })
    }
}
