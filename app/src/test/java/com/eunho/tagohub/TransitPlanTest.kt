package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.TransitPlan
import com.eunho.tagohub.data.TransitPlan.Route
import com.eunho.tagohub.data.TransitPlan.Step
import com.eunho.tagohub.data.TransitPlan.Vehicle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TransitPlanTest {
    private val a = LatLng(37.3948, 127.1131)
    private val b = LatLng(37.4190, 127.1250)
    private fun walk(m: Int) = Step("WALKING", null, m, m, emptyList(), emptyList(), listOf(a, b))

    @Test
    fun toPlan_legsWalksFare() {
        val bus = Step("BUS", null, 4127, 1158, listOf("가", "나", "다"), listOf(Vehicle("76", "마을"), Vehicle("76-1", "마을")), listOf(a, LatLng(37.4, 127.12), b))
        val p = TransitPlan.toPlan(Route("BUS", 5013, 2115, 0, 1350, listOf(walk(210), bus, walk(676))), "시험")!!
        val leg = p.legs.single()
        assertEquals("76", leg.routeNo)
        assertEquals(listOf("76-1"), leg.alternatives)
        assertEquals("가", leg.boardName); assertEquals("다", leg.alightName)
        assertEquals(2, leg.stops)
        assertEquals(3, leg.path!!.size)
        assertEquals(210.0, p.walkStartM, 0.0)
        assertEquals(676.0, p.walkEndM, 0.0)
        assertEquals(36, p.minutes)                      // 2115초 → 36분
        assertEquals(1350, p.fare)
        assertEquals(2, p.walkPaths!!.size)
        assertTrue(TransitPlan.isPlanned(leg.routeId))

        val sub = Step("SUBWAY", null, 2000, 300, listOf("판교", "정자"), listOf(Vehicle("신분당선", null)), listOf(a, b))
        val mixed = TransitPlan.toPlan(Route("BUS_AND_SUBWAY", 6000, 2400, 1, null, listOf(sub, walk(150), bus)), "시험")!!
        assertEquals(listOf(true, false), mixed.legs.map { it.subway })
        assertEquals(150.0, mixed.transferWalkM, 0.0)    // 가운데 걷기 = 환승 걷기
        assertEquals(0.0, mixed.walkStartM, 0.0)
        assertNull(TransitPlan.toPlan(Route("", 100, 100, 0, null, listOf(walk(100))), "시험"))
    }

    @Test
    fun statusMessages_andRouteNo() {
        assertEquals("출발지와 도착지가 같습니다.", TransitPlan.message("EQUAL_POINTS"))
        assertTrue(TransitPlan.message("ERROR")!!.contains("인터넷"))
        assertTrue(TransitPlan.sameRouteNo("76", "76번") && TransitPlan.sameRouteNo("마을 76", "마을76") && !TransitPlan.sameRouteNo("76", "761"))
    }
}
