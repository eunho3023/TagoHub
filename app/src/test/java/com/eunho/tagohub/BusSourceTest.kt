package com.eunho.tagohub

import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.BusSource
import com.eunho.tagohub.data.RouteStop
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BusSourceTest {
    private val stops = listOf(RouteStop("A", "가", null, 1, null, 35.8, 127.1), RouteStop("B", "나", null, 2, null, 35.81, 127.1))
    private fun bus(lat: Double?, ord: Int? = 1, node: String? = "A", at: Long? = null) =
        BusLocation(node, null, ord, "1", lat, lat?.let { 127.1 }, dataAtMs = at)

    @Test fun `정류장 좌표만 오면 GPS 가 아님`() {
        assertFalse(BusSource.gps(bus(null), stops))
        assertFalse(BusSource.gps(bus(35.8), stops))
        assertFalse(BusSource.gps(bus(35.8, ord = null), stops))
        assertFalse(BusSource.gps(bus(35.81, ord = 9, node = "Z"), stops))   // 어느 정류장인지 몰라도 정류장 자리
        assertTrue(BusSource.gps(bus(35.805), stops))
    }

    @Test fun `오래된 위치의 버스는 뺌`() {
        val now = 1_000_000_000_000L
        val min = 60_000L
        fun left(vararg ago: Long?) = BusSource.dropOld(ago.map { bus(35.8, at = it?.let { a -> now - a * min }) }, now).size
        assertEquals(3, left(0, 9, 12, null))
        assertEquals(2, left(20, 25))
        assertEquals(0, left(120))
        assertEquals(3, left(-30, 0, 5))   // 한 대의 시각이 앞서 있어도 나머지가 사라지지 않음
        assertEquals(2, left(-30, -28))
    }
}
