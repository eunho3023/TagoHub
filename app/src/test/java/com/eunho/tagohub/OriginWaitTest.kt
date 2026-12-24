package com.eunho.tagohub

import com.eunho.tagohub.data.ArrivalText
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.OriginWait
import com.eunho.tagohub.data.PassedBus
import com.eunho.tagohub.ui.bus.mergeStopRows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 기점 정류장: 도착정보가 "0정류장 전 · 곧 도착"으로 주는 버스는 출발을 기다리는 중 → "출발 대기" (웹 busdata.js atOrigin 과 같게) */
class OriginWaitTest {
    @Test fun originByName() {
        assertTrue(OriginWait.atOrigin("전주역", "전주역(종점)", "송천동"))
        assertFalse(OriginWait.atOrigin("전주역", "전주역", "전주역"))   // 회차 노선은 닿는 버스일 수도 있어 그대로
        assertFalse(OriginWait.atOrigin("한성여객", "전주역", "송천동"))
    }

    @Test fun stopRowsMarkWaitingBusAtOrigin() {
        val route = BusRoute("R1", "100", null, "전주역", "송천동", null, null, null, null, null)
        val list = listOf(BusArrival("R1", "100", null, null, 0, 30), BusArrival("R1", "100", null, null, 5, 600))
        val at = mergeStopRows(list, listOf(route), nowMin = 600, stopName = "전주역").single().arrivals
        assertEquals("출발 대기", ArrivalText.line(at[0]))
        assertFalse(PassedBus.passed(at[0], 300))
        assertEquals("10분 · 5정류장 전", ArrivalText.line(at[1]))
        // 기점이 아닌 정류장은 그대로 "정류장 도착"
        val other = mergeStopRows(list, listOf(route), nowMin = 600, stopName = "한성여객").single().arrivals
        assertEquals("정류장 도착", ArrivalText.line(other[0]))
    }

    /** 정류장 노선 줄: 도착·경유노선 자료에 종류가 없으면 앱 안 노선 자료 종류로 (있으면 그대로) */
    @Test fun stopRowsFillRouteType() {
        val routes = listOf(BusRoute("R1", "100", null, "A", "B", null, null, null, null, null),
            BusRoute("R2", "200", "마을버스", "A", "B", null, null, null, null, null))
        val rows = mergeStopRows(emptyList(), routes, nowMin = 600, typeOf = { if (it == "R1") "간선버스" else "지선버스" })
        assertEquals("간선버스", rows.first { it.routeId == "R1" }.routeType)
        assertEquals("마을버스", rows.first { it.routeId == "R2" }.routeType)
    }

    /** 전주시 API: 기점(평화동종점)에 서 있는 버스도 "5정류장 전 · 312초"로 줌 → 시간 없이 "기점 출발 전" */
    @Test fun busStillAtOriginShowsDepartingWithoutTime() {
        val route = BusRoute("R2", "2001", null, "평화동종점", "송천동종점", null, null, null, null, null)
        val list = listOf(
            BusArrival("R2", "2001", null, "저상버스", 5, 312, atStop = "평화동종점"),
            BusArrival("R2", "2001", null, null, 2, 120, atStop = "평화그린1차아파트"),
        )
        val a = mergeStopRows(list, listOf(route), nowMin = 600, stopName = "평화삼성강남아파트").single().arrivals
        assertTrue(a[0].departing)
        assertFalse(a[1].departing)
        assertEquals("기점 출발 전 · 5정류장 전 · 저상", ArrivalText.line(a[0], elapsedSec = 100))
        assertFalse(PassedBus.passed(a[0], elapsedSec = 1000))
        // 순환 노선(기점 = 종점)도 기점에 서 있으면 출발 전
        val loop = BusRoute("R3", "2", null, "평화동종점", "평화동종점", null, null, null, null, null)
        val b = mergeStopRows(listOf(BusArrival("R3", "2", null, null, 3, 200, atStop = "평화동종점")), listOf(loop), nowMin = 600, stopName = "평화삼성강남아파트").single().arrivals
        assertTrue(b[0].departing)
    }

    /** 기점에 선 버스: 노선 출발 시각표로 "12분 후 출발" */
    @Test fun departureFromTimetable() {
        val now = 21 * 3600 + 28 * 60   // 21:28:00
        assertEquals(12 * 60, OriginWait.nextDeparture(listOf(21 * 60 + 10, 21 * 60 + 40, 22 * 60 + 10), now))
        assertEquals(0, OriginWait.nextDeparture(listOf(21 * 60 + 27), now))           // 1분 전 출발 시각: 지금 출발하는 중
        assertEquals(null, OriginWait.nextDeparture(listOf(20 * 60), now))             // 막차가 떠남
        assertEquals("12분 후 출발", OriginWait.departText(720))
        assertEquals("곧 출발", OriginWait.departText(20))
        assertEquals("1시간 5분 후 출발", OriginWait.departText(3900))
        val a = BusArrival("R2", "2001", null, "저상버스", 5, 1032, atStop = "평화동종점", departing = true, departInSec = 720)
        assertEquals("10분 후 출발 · 5정류장 전 · 저상", ArrivalText.line(a, elapsedSec = 120))
        assertEquals("10분 후 출발 · 21:40 예정 · 5정류장 전 · 저상", ArrivalText.line(a.copy(departMin = 21 * 60 + 40), elapsedSec = 120))
        assertEquals("곧 출발 (21:40 예정)", OriginWait.departWhen(0, 21 * 60 + 40))
        assertEquals("21:40쯤 출발 (1시간 5분 후)", OriginWait.departWhen(3900, 21 * 60 + 40))
    }

    /** 막 지난 출발 시각의 버스가 떠났으면 다음 시각, 아직이면 늦는 중 (웹 crowd.test.js 와 같음, 2026-12-24) */
    @Test fun lateOrLeft() {
        val list = listOf(600, 630)
        fun at(m: Int) = (600 + m) * 60
        assertEquals(600, OriginWait.departMinute(list, at(4), 0, listOf(1)))
        assertEquals(0, OriginWait.nextDeparture(list, at(4), 0, listOf(1)))
        assertEquals(630, OriginWait.departMinute(list, at(4), 0, listOf(1, 7)))
        assertEquals(600, OriginWait.departMinute(list, at(4), 0, listOf(1, 25)))
        assertEquals(630, OriginWait.departMinute(list, at(1), 0, listOf(1, 2)))
        assertEquals(630, OriginWait.departMinute(list, at(6), 0, listOf(1)))
        assertEquals(630, OriginWait.departMinute(list, at(4)))
        assertEquals(630, OriginWait.departMinute(list, at(4), 1, listOf(1, 1)))
        assertTrue(OriginWait.needsLeftCheck(list, at(4)))
        assertFalse(OriginWait.needsLeftCheck(list, at(6)))
    }

    /** 예상 시간이 다 줄었는데 두 정류장 넘게 남으면 "곧 도착" 이 아니라 "잠시 후" */
    @Test fun lateBusFarAwayIsNotArrivingSoon() {
        assertEquals("잠시 후 · 2정류장 전", ArrivalText.line(BusArrival("R", "110", null, null, 2, 100), elapsedSec = 90))
        assertEquals("곧 도착 · 1정류장 전", ArrivalText.line(BusArrival("R", "110", null, null, 1, 100), elapsedSec = 90))
        assertEquals("1분 10초 · 2정류장 전", ArrivalText.line(BusArrival("R", "110", null, null, 2, 100), elapsedSec = 30))
    }
}
