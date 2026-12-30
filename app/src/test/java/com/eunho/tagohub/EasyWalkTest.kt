package com.eunho.tagohub

import com.eunho.tagohub.data.EasyWalk
import com.eunho.tagohub.data.SeoulTopis
import com.eunho.tagohub.data.WalkRouter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 「육교 적게」 (웹 test/easywalk.test.js 와 같은 값) */
class EasyWalkTest {
    @Test fun overpassCostsMore() {
        assertEquals(1.0, WalkRouter.costOf(32, WalkRouter.Mode.Walk, easy = false), 0.0)
        assertEquals(4.0, WalkRouter.costOf(32, WalkRouter.Mode.Walk, easy = true), 0.0)
        assertEquals(1.1, WalkRouter.costOf(0, WalkRouter.Mode.Walk, easy = true), 0.0)
        assertEquals(3.0, WalkRouter.costOf(32, WalkRouter.Mode.Bicycle, easy = true), 0.0)
    }

    @Test fun stationsOnSeoulLines() {
        fun leg(line: String, a: String, b: String, lat: Double, lng: Double) = com.eunho.tagohub.data.TripLeg("r", line, "", a, "", b, 0, 1, 1, subway = true, boardLat = lat, boardLng = lng, alightLat = lat, alightLng = lng)
        assertEquals(listOf("강남", "교대", "양재"), EasyWalk.stations(listOf(leg("서울2호선", "강남", "교대(법원)", 37.49, 127.02), leg("서울3호선<하행>", "교대역", "양재", 37.49, 127.02),
            leg("부산1호선", "서면", "시청", 35.1, 129.0), leg("신분당선", "강남", "판교", 37.49, 127.02))))
    }

    @Test fun brokenLift() {
        fun l(kind: String, place: String, ok: Boolean) = SeoulTopis.Lift(kind, place, "", ok, "2")
        assertEquals("강남역 엘리베이터 1대를 지금 쓸 수 없어요 (3번 출구 앞)", EasyWalk.broken("강남", listOf(l("EV", "3번 출구 앞", false), l("ES", "가", false), l("EV", "나", true))))
        assertNull(EasyWalk.broken("강남", listOf(l("ES", "가", false))))
    }
}
