package com.eunho.tagohub

import com.eunho.tagohub.data.TransitFare
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 웹 test/transitfare.test.js 와 같은 경우 */
class TransitFareTest {
    private fun bus(cate: String, km: Double, kind: Int = 0, name: String = "x") = TransitFare.Ride(false, name, cate, kind, (km * 1000).toInt())
    private fun sbd(from: String, to: String, km: Double) = TransitFare.Ride(true, "신분당선", "", 3, (km * 1000).toInt(), from, to)
    private fun sub(name: String, km: Double) = TransitFare.Ride(true, name, "", 3, (km * 1000).toInt())

    /** 웹 test/transitfare.test.js 「시·군 버스」와 같은 값 */
    @Test fun towns() {
        fun at(name: String, a: LatLng, b: LatLng) = TransitFare.Ride(false, name, "2400_04", 0, 3000, "", "", a, b)
        val city = LatLng(35.15, 126.85)
        assertEquals(1650, TransitFare.fareOf(listOf(bus("3501_02", 8.0, name = "61"))))
        assertNull(TransitFare.fareOf(listOf(bus("3501_02", 8.0), bus("3501_02", 3.0))))
        assertEquals(1500, TransitFare.fareOf(listOf(bus("3401_01", 8.0), bus("3401_01", 3.0))))
        assertEquals(1500, TransitFare.fareOf(listOf(bus("3710_02", 8.0), sub("대구2호선", 9.0))))
        assertEquals(2000, TransitFare.fareOf(listOf(bus("3758_01", 8.0, name = "250"))))
        assertEquals(1250, TransitFare.fareOf(listOf(at("18", city, LatLng(35.16, 126.9)))))
        assertNull(TransitFare.fareOf(listOf(at("18", city, LatLng(35.02, 126.8)))))
        assertNull(TransitFare.fareOf(listOf(at("나주160", city, city))))
        assertNull(TransitFare.fareOf(listOf(bus("2400_04", 3.0, name = "18"))))
        assertNull(TransitFare.fareOf(listOf(bus("3304_03", 3.0, name = "1005"))))
    }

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

    @Test fun ulsan() {
        assertEquals(1500, TransitFare.fareOf(listOf(bus("2600_03", 8.0))))
        assertEquals(2300, TransitFare.fareOf(listOf(bus("2600_02", 20.0, name = "1114"))))
        assertEquals(2900, TransitFare.fareOf(listOf(bus("2600_02", 30.0, name = "1214"))))
        assertEquals(3900, TransitFare.fareOf(listOf(bus("2600_01", 30.0, name = "5003"))))
        assertEquals(1500, TransitFare.fareOf(listOf(bus("2600_04", 3.0), bus("2600_03", 6.0))))
    }

    @Test fun sinbundang() {
        assertEquals(700, TransitFare.sinbundangExtra("신사(신분당선)", "강남(신분당선)"))
        assertEquals(1500, TransitFare.sinbundangExtra("광교중앙", "양재"))
        assertEquals(1700, TransitFare.sinbundangExtra("신논현", "정자"))
        assertEquals(2200, TransitFare.sinbundangExtra("신사", "광교"))
        assertNull(TransitFare.sinbundangExtra("서울역", "광교"))
        assertEquals(2750, TransitFare.fareOf(listOf(sbd("강남(신분당선)", "판교(신분당선)", 18.0))))
        assertEquals(2950, TransitFare.fareOf(listOf(sub("서울2호선", 6.0), sbd("강남", "정자역", 21.0))))
        assertNull(TransitFare.fareOf(listOf(sbd("어디", "광교", 10.0))))
    }
}
