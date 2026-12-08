package com.eunho.tagohub

import com.eunho.tagohub.data.ExMapLayers
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.RoadLinkIndex
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer

/** 고속도로 소통 선: 검지기 사이를 직선 대신 고속도로 위로 (앱 안 road_links.bin · ex_vds.json 실제 자료) */
class ExFlowRoadTest {
    private fun asset(name: String) = listOf(File("src/main/assets/$name"), File("app/src/main/assets/$name")).first { it.exists() }

    @Test
    fun splitHalfByLength() {
        val (a, b) = ExMapLayers.splitHalf(listOf(LatLng(37.0, 127.0), LatLng(37.0, 127.01), LatLng(37.0, 127.03)))
        assertEquals(127.015, a.last().lng, 1e-6)
        assertEquals(a.last(), b.first())
        assertEquals(3, a.size)
        assertEquals(2, b.size)
    }

    @Test
    fun mostNeighbourDetectorsFollowTheHighway() {
        val roads = RoadLinkIndex(ByteBuffer.wrap(asset("road_links.bin").readBytes()))
        val vds = ExMapLayers.parseVds(asset("ex_vds.json").readText())
        val pairs = vds.keys.sorted().groupBy { it.dropLast(5) }.values.flatMap { it.zipWithNext() }
            .map { (a, b) -> LatLng(vds[a]!!.first, vds[a]!!.second) to LatLng(vds[b]!!.first, vds[b]!!.second) }
            .filter { (a, b) -> com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, b.lat, b.lng) <= 6_000 }
        val sample = pairs.shuffled(java.util.Random(1)).take(300)
        val t0 = System.currentTimeMillis()
        val ok = sample.count { (a, b) -> roads.highwayPath(a, b) != null }
        val ms = System.currentTimeMillis() - t0
        println("고속도로 위로 이음: $ok/${sample.size}, ${ms}ms (전체 ${pairs.size}쌍)")
        assertTrue("이은 비율 $ok/300", ok >= 240)
        // 이은 선은 직선보다 점이 많고(도로 모양), 끝이 두 검지기 근처
        val (a, b) = sample.first { (a, b) -> roads.highwayPath(a, b) != null }
        val p = roads.highwayPath(a, b)!!
        assertTrue(com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, p.first().lat, p.first().lng) <= 60)
        assertTrue(com.eunho.tagohub.core.Geo.meters(b.lat, b.lng, p.last().lat, p.last().lng) <= 60)
    }
}
