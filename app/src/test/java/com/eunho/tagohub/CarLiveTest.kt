package com.eunho.tagohub

import com.eunho.tagohub.data.CarLive
import com.eunho.tagohub.data.DrivePart
import com.eunho.tagohub.data.DriveRoute
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.XlsxColumn
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/carlive.test.js 와 같은 값 */
class CarLiveTest {
    private fun part(a: Long, b: Long, rank: Int = 3, ramp: Boolean = false, spd: Int = 80, name: String = "국도", m: Double = 1000.0, sec: Double = 60.0, wait: Double = 0.0) =
        DrivePart(a, b, rank, ramp, spd, name, m, sec, wait, listOf(LatLng(37.1, 127.1), LatLng(37.1, 127.11)))
    private fun route(vararg p: DrivePart) = DriveRoute(0, 0, emptyList(), parts = p.toList())

    @Test fun pairsFromFile() {
        val p = CarLive.pairs("""{"l": [["11",1220042803,1220299300,"a\\\"[b",0],["12",2,3,"zz",1,["11",""]],["13",3,4,"q[","VDS1"]]}""")
        assertEquals("11" to null, p.find(1220042803, 1220299300))
        assertEquals("12" to null, p.find(2, 3))
        assertEquals("13" to "VDS1", p.find(3, 4))
        assertNull(p.find(3, 2))
        assertEquals(0, CarLive.pairs("<html>").size)
    }

    @Test fun slowPartsTakeLonger() {
        val r = route(part(1, 2), part(2, 3))
        assertSame(r, CarLive.apply(r, doubleArrayOf(0.0, 0.0)))
        val x = CarLive.apply(r, doubleArrayOf(10.0, 80.0))
        assertEquals(405, x.durationSeconds)
        assertEquals(listOf(1, 4), x.roads.map { it.trafficState })
        assertEquals(100, x.livePercent)
    }

    @Test fun fillsOnlySameRoadNearby() {
        val x = CarLive.apply(route(part(1, 2), part(2, 3, m = 500.0, sec = 30.0), part(3, 4), part(4, 5, name = "다른길"), part(5, 6, ramp = true)), doubleArrayOf(20.0, 0.0, 40.0, 0.0, 0.0))
        assertEquals(450, x.durationSeconds)
        assertEquals(0, x.roads.last().trafficState)
    }

    @Test fun capsAtLimitAndDoesNotCountSignalsTwice() {
        assertEquals(45, CarLive.apply(route(part(1, 2)), doubleArrayOf(140.0)).durationSeconds)
        assertEquals(104, CarLive.apply(route(part(1, 2), part(2, 3, wait = 22.0)), doubleArrayOf(80.0, 80.0)).durationSeconds)
    }

    @Test fun notes() {
        assertTrue("72%" in CarLive.note(72))
        assertTrue("반영되지 않아요" in CarLive.note(0))
    }

    /** 칸 번호(r)가 빠진 엑셀도 차례로 칸 이름을 앎 (2026-12 경찰청 안전정보) */
    @Test fun xlsxColumns() {
        assertEquals(listOf("A", "M", "Z", "AA", "AZ"), listOf(0, 12, 25, 26, 51).map(XlsxColumn::name))
        assertEquals(listOf(0, 12, 26), listOf("A5", "M12", "AA3").map(XlsxColumn::index))
    }
}
