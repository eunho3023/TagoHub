package com.eunho.tagohub

import com.eunho.tagohub.data.TransitFare
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 웹 test/transitfare.test.js 와 같은 경우 */
class TransitFareTest {
    private fun bus(cate: String, km: Double, kind: Int = 0) = TransitFare.Ride(false, "x", cate, kind, (km * 1000).toInt())
    private fun sub(name: String, km: Double) = TransitFare.Ride(true, name, "", 3, (km * 1000).toInt())

    @Test fun capitalExtra() {
        assertEquals(0, TransitFare.capitalExtra(10.0))
        assertEquals(100, TransitFare.capitalExtra(12.0))
        assertEquals(800, TransitFare.capitalExtra(50.0))
        assertEquals(900, TransitFare.capitalExtra(58.0))
        assertEquals(100, TransitFare.capitalExtra(35.0, 30))
    }

    @Test fun capital() {
        assertEquals(1500, TransitFare.fareOf(listOf(bus("1100_1", 25.0))))
        assertEquals(1750, TransitFare.fareOf(listOf(bus("1100_2", 4.0), sub("서울2호선", 14.0))))
        assertEquals(3100, TransitFare.fareOf(listOf(bus("1100_4", 20.0), bus("1100_1", 15.0))))
        assertEquals(1750, TransitFare.fareOf(listOf(sub("서울2호선", 18.0))))
    }

    @Test fun regional() {
        assertEquals(1800, TransitFare.fareOf(listOf(bus("2100_1", 5.0), sub("부산1호선", 12.0))))
        assertEquals(1500, TransitFare.fareOf(listOf(bus("2200_4", 5.0), sub("대구2호선", 9.0))))
        assertEquals(1650, TransitFare.fareOf(listOf(sub("대전1호선", 11.0))))
    }

    @Test fun unknown() {
        assertNull(TransitFare.fareOf(listOf(bus("3100_05", 3.0))))
        assertNull(TransitFare.fareOf(listOf(sub("신분당선", 10.0))))
        assertNull(TransitFare.fareOf(listOf(bus("2100_1", 3.0), bus("1100_1", 3.0))))
        assertNull(TransitFare.fareOf(emptyList()))
    }
}
