package com.eunho.tagohub

import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.Tsbis
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 교통안전공단 버스정보시스템(tsbis.kr) 노선 버스 응답 (2026-12-08 실제 모양) */
class TsbisTest {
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
}
