package com.eunho.tagohub

import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.ui.bus.jeonjuWithGps
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class JeonjuGpsTest {
    private fun bus(no: String, lat: Double?, low: Boolean? = null, ord: Int = 3, node: String = "JUB1") = BusLocation(node, null, ord, no, lat, lat?.let { 127.1 }, low)

    @Test fun jeonjuPositionWinsWithTagoGpsAtSameStop() {
        val tago = listOf(bus("전북71자1234", 35.8), bus("전북71자5678", 35.81))
        val jeonju = listOf(bus("1234", null, low = true), bus("5678", null, low = false))
        val got = jeonjuWithGps(tago, jeonju)!!
        assertEquals(listOf(35.8, 35.81), got.map { it.lat })
        assertEquals(listOf(true, false), got.map { it.lowFloor })
        assertEquals(listOf("1234", "5678"), got.map { it.vehicleNo })
    }

    @Test fun laggingTagoDoesNotPullBusBack() {
        // TAGO 는 아직 이전 정류장(JUB0, 4번째), 전주시 API 는 벌써 다음 정류장(JUB1, 5번째): 전주시 위치를 쓰고 뒤처진 GPS 는 버림
        val tago = listOf(bus("전북71자1526", 35.8, ord = 4, node = "JUB0"))
        val jeonju = listOf(bus("1526", null, low = true, ord = 5, node = "JUB1"))
        val got = jeonjuWithGps(tago, jeonju)!!.single()
        assertEquals("JUB1", got.nodeId)
        assertEquals(5, got.ord)
        assertNull(got.lat)
    }

    @Test fun fallsBackWhenOneSideMissing() {
        val jeonju = listOf(bus("1234", null, low = true))
        assertEquals(jeonju, jeonjuWithGps(emptyList(), jeonju))
        assertEquals(jeonju, jeonjuWithGps(listOf(bus("9999", 35.8)), jeonju))
        val tago = listOf(bus("전북71자1234", 35.8))
        assertEquals(tago, jeonjuWithGps(tago, emptyList()))
        assertEquals(tago, jeonjuWithGps(tago, null))
        assertNull(jeonjuWithGps(null, null))
    }
}

class StopPositionTest {
    private val stops = listOf(
        com.eunho.tagohub.data.RouteStop("A", "가", null, 1, null, 37.0, 127.0),
        com.eunho.tagohub.data.RouteStop("B", "나", null, 2, null, 37.1, 127.1),
        com.eunho.tagohub.data.RouteStop("A", "가", null, 9, null, 37.0, 127.0),
    )

    @Test fun byStopIdThenOrder() {
        val b = BusLocation("B", null, 5, "경기70아1234", null, null)
        assertEquals(com.eunho.tagohub.data.LatLng(37.1, 127.1), com.eunho.tagohub.ui.bus.stopPosition(b, stops))
        val byOrd = BusLocation("Z", null, 2, "x", null, null)
        assertEquals(37.1, com.eunho.tagohub.ui.bus.stopPosition(byOrd, stops)!!.lat, 0.0)
        assertNull(com.eunho.tagohub.ui.bus.stopPosition(BusLocation("Z", null, 7, "x", null, null), stops))
    }
}
