package com.eunho.tagohub

import com.eunho.tagohub.data.ExMapLayers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ExCongestTest {
    private fun vdsText(): String {
        val f = listOf("src/main/assets/ex_vds.json", "app/src/main/assets/ex_vds.json").map { File(it) }.first { it.exists() }
        return f.readText(Charsets.UTF_8)
    }

    @Test
    fun bundledVdsFileHasCoordinatesInsideKorea() {
        val vds = ExMapLayers.parseVds(vdsText())
        assertTrue("VDS 수 ${vds.size}", vds.size > 6000)
        assertTrue(vds.values.all { (lat, lng) -> lat in 32.0..39.5 && lng in 123.0..133.0 })
        // 실제 API 값(경부선 1.4km, 부산 구서IC 근처)이 맞게 변환됐는지
        val (lat, lng) = vds.getValue("0010VDE00100")
        assertEquals(35.257, lat, 0.01)
        assertEquals(129.102, lng, 0.01)
    }

    @Test
    fun oldCongestionIsDropped() {
        val now = com.eunho.tagohub.data.FlowAge.time("202612241755")!!
        val old = mapOf("stdDate" to "20261224", "stdHour" to "1606")
        val fresh = mapOf("stdDate" to "20261224", "stdHour" to "1750")
        val noTime = mapOf("vdsId" to "x")
        assertEquals(listOf(fresh), ExMapLayers.freshCongest(listOf(old, fresh, noTime), now))   // 시각을 모르는 것도 뺌
    }

    @Test
    fun stoppedDetectorsAreDropped() {
        val now = com.eunho.tagohub.data.FlowAge.time("202612252220")!!
        fun row(h: String?) = mapOf("vdsId" to "v$h", "stdDate" to "20261225") + (h?.let { mapOf("stdHour" to it) } ?: emptyMap())
        val rows = listOf(row("1000"), row("2200"), row("2145"), row("2355"), row(null))
        assertEquals(listOf("v2200", "v2145"), com.eunho.tagohub.data.FlowAge.dropBehind(rows, now).map { it["vdsId"] })
        assertEquals(2, com.eunho.tagohub.data.FlowAge.dropBehind(listOf(row("1000"), row("1005")), now).size)   // 모두 늦으면 시각으로 화면이 판단
        assertEquals(1, com.eunho.tagohub.data.FlowAge.dropBehind(listOf(row(null)), now).size)
    }

    @Test
    fun congestionBecomesMarkersAndSkipsUnknownPositions() {
        val coords = mapOf("0010VDE26500" to (36.8 to 127.15))
        val rows = listOf(
            mapOf("stdHour" to "2203", "routeName" to "경부선", "updownTypeCode" to "E", "vdsId" to "0010VDE26500", "conzoneId" to "0010CZE380", "conzoneName" to "천안IC-북천안IC", "speed" to "29", "grade" to "3"),
            // 같은 구간의 다른 검지기: 더 느린 쪽만 남김
            mapOf("stdHour" to "2203", "routeName" to "경부선", "updownTypeCode" to "E", "vdsId" to "0010VDE26600", "conzoneId" to "0010CZE380", "conzoneName" to "천안IC-북천안IC", "speed" to "40", "grade" to "3"),
            // 위치를 모르는 검지기
            mapOf("stdHour" to "2203", "routeName" to "논산천안선", "vdsId" to "0252VDE18870", "conzoneId" to "0252CZE080", "conzoneName" to "정안IC-남풍세IC", "speed" to "11"),
        )
        val f = ExMapLayers.congest(rows, coords)
        assertEquals(1, f.size)
        assertEquals("경부선 천안IC-북천안IC 정체", f.single().title)
        assertTrue("속도 29km/h" in f.single().details)
        assertTrue("22:03 기준" in f.single().details)
        assertEquals(36.8, f.single().lat, 1e-9)
    }

    /** 정체 목록만 멈추고 고속도로 소통은 새것이면 안내하지 않음 (2026-12-26) */
    @Test
    fun lateNotice_onlyWhenHighwayFlowIsLateToo() {
        assertEquals(false, ExMapLayers.tellCongestLate(congestOn = true, flowOn = true, late = true, flowLate = false))
        assertEquals(true, ExMapLayers.tellCongestLate(congestOn = true, flowOn = true, late = true, flowLate = true))
        assertEquals(true, ExMapLayers.tellCongestLate(congestOn = true, flowOn = false, late = true, flowLate = false))
        assertEquals(false, ExMapLayers.tellCongestLate(congestOn = false, flowOn = false, late = true, flowLate = true))
        assertEquals(false, ExMapLayers.tellCongestLate(congestOn = true, flowOn = false, late = false, flowLate = true))
    }
}
