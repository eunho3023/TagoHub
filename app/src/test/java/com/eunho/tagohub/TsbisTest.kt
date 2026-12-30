package com.eunho.tagohub

import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.Tsbis
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 교통안전공단 버스정보시스템(tsbis.kr) 노선 버스 응답 (2026-12-08 실제 모양) */
class TsbisTest {
    @org.junit.Test fun 버스_수_자리에_받는_중과_운행_종료를_구별() {
        fun t(n: Int, got: Boolean, failed: Boolean, now: Int) = com.eunho.tagohub.ui.bus.busCountText(n, got, failed, "06:10", "21:00", now)
        org.junit.Assert.assertEquals("운행 중 2대", t(2, true, false, 600))
        org.junit.Assert.assertEquals("버스 위치를 받는 중", t(0, false, false, 600))
        org.junit.Assert.assertEquals("버스 위치를 받지 못했어요", t(0, false, true, 600))
        org.junit.Assert.assertEquals("지금 운행 중인 버스가 없어요", t(0, true, false, 600))
        org.junit.Assert.assertTrue(t(0, true, false, 120).startsWith("운행 종료 · 첫차 06:10"))
    }

    private val now = Tsbis.time("20261208183500")!!
    private val body = """{"success":true,"data":[
        {"vehId":"371000001","plateNo":"경북70자9508","lowYn":"N","coordsX":128.7301,"coordsY":36.8931,"vehAngle":10,"vehVelocity":30,"eventTime":"20261208183353","curPnodeRouteSeq":null,"curStationId":null,"curStationNm":null},
        {"vehId":"371000002","plateNo":"경북70자9509","lowYn":"Y","coordsX":128.75,"coordsY":36.9,"eventTime":"20261208183400","curPnodeRouteSeq":52,"curStationId":"371000777","curStationNm":"봉화터미널"},
        {"vehId":"262000026","plateNo":"강원74자7107","lowYn":"N","coordsX":127.21,"coordsY":38.2,"eventTime":"20260421111223"}
    ],"error":null}"""
    private val stops = listOf(RouteStop("TSB371000100", "봉화읍", null, 3, null, 36.8932, 128.7302), RouteStop("TSB371000777", "봉화터미널", null, 7, null, 36.9, 128.75))

    @Test
    fun freshOnly_nearestStop_lowFloor() {
        val b = Tsbis.buses(body, stops, now)
        assertEquals(2, b.size)
        assertEquals(listOf("TSB371000100", "TSB371000777"), b.map { it.nodeId })
        assertEquals(listOf(3, 7), b.map { it.ord })
        assertEquals(listOf(false, true), b.map { it.lowFloor })
        assertEquals("경북70자9508", b[0].vehicleNo)
    }

    @Test
    fun routeIds() {
        assertTrue(Tsbis.isTsbis("TSB371000011"))
        assertFalse(Tsbis.isTsbis("CCB250000100"))
        assertFalse(Tsbis.isTsbis("TSB37100001"))
    }

    private val arrNow = Tsbis.time("20261230165435")!!
    private fun arr(r: String, sec: Int, n: Int) = com.eunho.tagohub.data.BusArrival(r, "1", null, null, n, sec)

    @Test
    fun arrivals_minusAge_dropsOld() {
        val l = Tsbis.arrivals("""{"success":true,"data":[
            {"routeId":"331000061","routeNm":"7-4","routeTyNm":"일반형농어촌버스","buses":[{"arrvTimeSeconds":492,"remainStaCnt":4,"curStationNm":"사림","procTime":"20261230165413"}]},
            {"routeId":"331000012","routeNm":"4-6","routeTyNm":"일반형농어촌버스","buses":[{"arrvTimeSeconds":300,"remainStaCnt":9,"curStationNm":"구만","procTime":"20261230164000"}]},
            {"routeId":"331000033","routeNm":"2-11","buses":[]}],"error":null}""", arrNow)
        assertEquals(1, l.size)
        assertEquals(listOf("TSB331000061", "7-4", "농어촌", 4, 470, null), l[0].let { listOf(it.routeId, it.routeNo, it.routeType, it.prevStops, it.arrSeconds, it.atStop) })
        assertTrue(runCatching { Tsbis.arrivals("""{"success":false,"data":null}""", arrNow) }.isFailure)
        assertEquals("36330", Tsbis.cityOf("TSB331000061"))
        assertEquals(null, Tsbis.cityOf("GNB331000061"))
    }

    /** 웹 tsbis.test.js 와 같은 경우 */
    @Test
    fun farOnly_neverTwice() {
        assertEquals(listOf(arr("A", 3157, 49)), Tsbis.farOnly(listOf(arr("A", 74, 1)), listOf(arr("A", 3167, 49), arr("A", 74, 1)), 10))
        assertEquals(emptyList<Any>(), Tsbis.farOnly(listOf(arr("B", 391, 8)), listOf(arr("B", 1002, 28)), 0))
        assertEquals(emptyList<Any>(), Tsbis.farOnly(listOf(arr("E", 1200, 19)), listOf(arr("E", 60, 1), arr("E", 1500, 24)), 60))
        assertEquals(listOf(arr("C", 2791, 63)), Tsbis.farOnly(emptyList(), listOf(arr("C", 2791, 63), arr("D", 120, 2)), 0))
        assertEquals(emptyList<Any>(), Tsbis.farOnly(emptyList(), listOf(arr("C", 30, 25)), 60))
    }

    @Test
    fun unfinished_dropsBusAtLastStop() {
        fun bus(id: String, ord: Int?) = com.eunho.tagohub.data.BusLocation(id, null, ord, "v$ord", null, null)
        assertEquals(listOf(3, null), Tsbis.unfinished(listOf(bus("TSB371000777", 7), bus("TSB371000100", 3), bus("TSB371000100", null)), stops).map { it.ord })
    }
}
