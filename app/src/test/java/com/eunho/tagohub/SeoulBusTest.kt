package com.eunho.tagohub

import com.eunho.tagohub.data.SeoulBus
import com.eunho.tagohub.data.SeoulMappers2
import com.eunho.tagohub.data.SeoulBusXml
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 서울시 버스 API 명세의 필드·구조로 만든 응답 */
class SeoulBusTest {
    private fun wrap(items: String, cd: String = "0") =
        """<?xml version="1.0" encoding="UTF-8"?><ServiceResult><comMsgHeader/><msgHeader><headerCd>$cd</headerCd><headerMsg>정상적으로 처리되었습니다.</headerMsg><itemCount>0</itemCount></msgHeader><msgBody>$items</msgBody></ServiceResult>"""

    @Test
    fun routeStopsFromSeoulApiAreOrderedAndSplitAtTheTurn() {
        // 부천 88번(서울 정류장에서 연 경기 노선) 모양을 줄인 것: 순서가 섞여 와도 seq 로 정렬, 회차(transYn=Y)에서 상·하행이 나뉨
        val rows = SeoulBusXml.parse(wrap(listOf(
            Triple(2, "200000002", "봉오고가교(미정차)"), Triple(1, "200000001", "대장공영차고지"),
            Triple(3, "100000003", "여의도환승센터"), Triple(4, "100000004", "여의나루역"),
        ).joinToString("") { (seq, id, name) ->
            "<itemList><seq>$seq</seq><station>$id</station><stationNm>$name</stationNm><arsId>${if (seq == 2) "0" else "1900$seq"}</arsId>" +
                "<gpsX>126.9$seq</gpsX><gpsY>37.5$seq</gpsY><transYn>${if (seq == 3) "Y" else "N"}</transYn></itemList>"
        }))
        val stops = SeoulMappers2.routeStops(rows)
        assertEquals(listOf("대장공영차고지", "봉오고가교(미정차)", "여의도환승센터", "여의나루역"), stops.map { it.name })
        assertEquals("SEB200000001", stops[0].nodeId)
        assertEquals(null, stops[1].nodeNo)                      // 번호 없는 정류장(0)은 비움
        assertEquals("19001", stops[0].nodeNo)
        assertEquals(37.51, stops[0].lat!!, 1e-9)
        assertTrue(stops.first().upDown != stops.last().upDown)  // 회차 정류장 앞뒤로 방향이 나뉨
    }

    @Test
    fun arsIsPaddedToFiveDigits() {
        assertEquals("01001", SeoulBus.ars("1001"))     // 엑셀을 거치며 앞의 0 이 빠진 번호도
        assertEquals("01001", SeoulBus.ars(" 01001 "))
        assertEquals("11486", SeoulBus.ars("11486"))
        assertEquals("", SeoulBus.ars(""))
    }

    @Test
    fun arrMsg_parsing() {
        assertEquals(482 to 4, SeoulBus.parseArrMsg("8분2초후[4번째 전]"))
        assertEquals(720 to 5, SeoulBus.parseArrMsg("12분후[5번째 전]"))
        assertEquals(30 to 0, SeoulBus.parseArrMsg("곧 도착"))
        assertEquals(null, SeoulBus.parseArrMsg("운행종료"))
        assertEquals(null, SeoulBus.parseArrMsg("출발대기"))
    }

    /** 회차대기·출발대기: 사라지지 않고 상태로 (웹 crowd.test.js 와 같음) */
    @Test
    fun holdingBusesKeepTheirState() {
        assertEquals("회차 대기", SeoulBus.waitState("회차대기"))
        assertEquals("출발 대기", SeoulBus.waitState("출발대기"))
        assertEquals(null, SeoulBus.waitState("운행종료"))
        assertEquals(null, SeoulBus.waitState(null))
        fun list(a: String, b: String) = SeoulBusXml.parse(wrap("""<itemList><arrmsg1>$a</arrmsg1><arrmsg2>$b</arrmsg2><busRouteAbrv>147</busRouteAbrv><busRouteId>100100026</busRouteId><routeType>3</routeType></itemList>""")).flatMap(SeoulMappers2::arrivals)
        val one = list("3분5초후[2번째 전]", "회차대기")
        assertEquals(listOf("3분 · 2정류장 전", "회차 대기"), one.map { com.eunho.tagohub.data.ArrivalText.line(it) })
        val both = list("출발대기", "출발대기")
        assertEquals(listOf("출발 대기"), both.map { com.eunho.tagohub.data.ArrivalText.line(it, 500) })
        assertEquals(null, both[0].arrSeconds)
        assertEquals("출발 대기", com.eunho.tagohub.ui.home.HomeText.routeEtas(both).single().text)
        assertEquals(false, com.eunho.tagohub.data.BoardRule(stops = 2).reached(both[0]))
        assertEquals(0, list("운행종료", "운행종료").size)
    }

    @Test
    fun stationArrivals_twoBusesPerRoute() {
        val rows = SeoulBusXml.parse(wrap("""<itemList><adirection>노원역</adirection><arrmsg1>3분12초후[2번째 전]</arrmsg1><arrmsg2>14분후[8번째 전]</arrmsg2>
            <arsId>11486</arsId><busRouteAbrv>147</busRouteAbrv><busRouteId>100100026</busRouteId><busType1>1</busType1><busType2>0</busType2>
            <routeType>3</routeType><rtNm>147</rtNm><stationNm1>월계동</stationNm1><stationNm2>상계동</stationNm2><stId>110000384</stId></itemList>
            <itemList><arrmsg1>운행종료</arrmsg1><arrmsg2>운행종료</arrmsg2><busRouteAbrv>N15</busRouteAbrv><busRouteId>100100999</busRouteId><routeType>15</routeType></itemList>"""))
        val a = rows.flatMap(SeoulMappers2::arrivals)
        assertEquals(2, a.size) // 운행종료 노선은 없음
        assertEquals("SEB100100026", a[0].routeId)
        assertEquals("147", a[0].routeNo)
        assertEquals("간선", a[0].routeType)
        assertEquals(192, a[0].arrSeconds)
        assertEquals(2, a[0].prevStops)
        assertEquals("저상버스", a[0].vehicleType)
        assertEquals("월계동", a[0].atStop)
        assertEquals(840, a[1].arrSeconds)
    }

    @Test
    fun busPositions_gps() {
        val b = SeoulMappers2.buses(SeoulBusXml.parse(wrap("""<itemList><busType>1</busType><gpsX>127.06447</gpsX><gpsY>37.627618</gpsY>
            <isrunyn>1</isrunyn><lastStnId>110000384</lastStnId><plainNo>서울74사1234</plainNo><sectOrd>12</sectOrd><vehId>111</vehId></itemList>
            <itemList><isrunyn>0</isrunyn><plainNo>서울74사9999</plainNo><gpsX>127.0</gpsX><gpsY>37.6</gpsY></itemList>""")))
        val x = b.single() // 운행 종료 차량은 빠짐
        assertEquals("서울74사1234", x.vehicleNo)
        assertEquals(12, x.ord)
        assertEquals(37.627618, x.lat!!, 1e-9)
        assertEquals(true, x.lowFloor)
        assertEquals(null, x.crowd)
    }

    /** 위치 API 의 혼잡: 철자가 congetion (2026-11-17 실제 응답 470번: 3 이 22대, 4 가 3대) */
    @Test
    fun busPositions_crowd() {
        val b = SeoulMappers2.buses(SeoulBusXml.parse(wrap("""<itemList><isrunyn>1</isrunyn><plainNo>서울74사1</plainNo><congetion>4</congetion><isFullFlag>0</isFullFlag></itemList>
            <itemList><isrunyn>1</isrunyn><plainNo>서울74사2</plainNo><congetion>5</congetion><isFullFlag>1</isFullFlag></itemList>""")))
        assertEquals(listOf("보통", "만차"), b.map { it.crowd })
    }

    @Test
    fun routeInfo_andErrors() {
        val r = SeoulMappers2.routeInfo(SeoulBusXml.parse(wrap("""<itemList><busRouteId>100100026</busRouteId><busRouteNm>147</busRouteNm><routeType>3</routeType>
            <stStationNm>월계동</stStationNm><edStationNm>강남역</edStationNm><term>9</term><firstBusTm>20261011040000</firstBusTm><lastBusTm>20261011223000</lastBusTm></itemList>""")).single())
        assertEquals("04:00", r.firstTime)
        assertEquals("22:30", r.lastTime)
        assertEquals(9, r.interval)
        assertEquals(0, SeoulBusXml.parse(wrap("", cd = "4")).size) // 결과 없음 = 빈 목록
        try {
            SeoulBusXml.parse(wrap("", cd = "7")); throw AssertionError("should fail")
        } catch (e: Exception) { assertTrue(e.message!!.contains("(7)")) }
    }
}
