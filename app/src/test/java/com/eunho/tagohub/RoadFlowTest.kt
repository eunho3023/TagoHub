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
}
