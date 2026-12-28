package com.eunho.tagohub

import com.eunho.tagohub.data.CarRouter
import com.eunho.tagohub.data.CarToll
import com.eunho.tagohub.data.DrivePart
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 웹 test/cartoll.test.js 와 같은 자료·같은 답 */
class CarTollTest {
    // 라(개방식 900원)·가(표의 거리가 5km 더 김)·나·다. 짝: 라가 라나 라다 없음, 가나 2000원 25km, 가다 3600원 45km, 나다 1500원 20km
    private val table = CarToll.parse(
        """{"v":1,"date":"2026-12-27","gates":[["라",900,"7-8"],["가",0,"1-2",5],["나",0,"3-4"],["다",0,"5-6"]],"fare":"0000000000000K0P0a0j0F0K"}""")!!

    private fun p(a: Long, b: Long, km: Double, toll: Boolean = true) = DrivePart(a, b, 1, false, 100, "", km * 1000, 0.0, 0.0, emptyList(), toll)
    private fun fare(vararg parts: DrivePart) = CarToll.fare(table, parts.toList())

    @Test fun pairs() = assertEquals(listOf(3600 to 45, 3600 to 45, 1500 to 20, null, null),
        listOf(table.pair(1, 3), table.pair(3, 1), table.pair(2, 3), table.pair(0, 1), table.pair(1, 1)))

    @Test fun inAndOut() = assertEquals(CarToll.Fare(3600, false),
        fare(p(90, 91, 3.0, false), p(1, 2, .2), p(20, 21, 19.0), p(3, 4, .2), p(21, 22, 1.0, false), p(22, 23, 19.7), p(5, 6, .2)))

    @Test fun unknownWhenRoadDiffers() {
        assertNull(fare(p(1, 2, .2), p(20, 21, 25.0), p(5, 6, .2)))
        assertNull(fare(p(1, 2, .2), p(20, 21, 25.0)))
        assertNull(fare(p(50, 51, 2.0)))
    }

    @Test fun openGatesAndOthers() {
        assertEquals(CarToll.Fare(2400, false), fare(p(7, 8, 1.0), p(30, 31, 10.0, false), p(3, 4, .2), p(20, 21, 20.0), p(5, 6, .2)))
        assertEquals(CarToll.Fare(2400, true), fare(p(7, 8, 1.0), p(30, 31, 26.0), p(3, 4, .2), p(20, 21, 20.0), p(5, 6, .2)))
        assertEquals(CarToll.Fare(900, true), fare(p(7, 8, 1.0), p(30, 31, 10.0, false), p(50, 51, 2.0)))
    }

    // 가 –20km– 나 –20km– 다 (표의 가~다는 30km 짜리 다른 길), 가 –40km– 경계 –30km– 민자끝(기본요금 없음)
    private val split = CarToll.parse(
        """{"v":1,"date":"","nobase":"3-4","gates":[["가",0,"1-2",0,"10"],["나",0,"3-4",0,"20"],["다",0,"5-6",0,"30"],["경계",0,"-",0,"40",2],["민자끝",0,"7-8",0,"50",1]],"fare":"0I0K0K0U0R0e00000I0K0000000000000o0o0U0U"}""")!!

    private fun q(a: Long, b: Long, km: Double, ramp: Boolean = false, toll: Boolean = true, name: String = "") = DrivePart(a, b, 1, ramp, 100, name, km * 1000, 0.0, 0.0, emptyList(), toll)
    private fun cut(vararg parts: DrivePart) = CarToll.fare(split, parts.toList())

    @Test fun splitsAtPassedInterchanges() {
        assertEquals(CarToll.Fare(2700, false), cut(q(1, 2, .2, true), q(10, 20, 20.0), q(20, 30, 20.0), q(5, 6, .2, true)))
        assertEquals(CarToll.Fare(2000, false), cut(q(1, 2, .2, true), q(10, 30, 30.0), q(5, 6, .2, true)))
        assertEquals(CarToll.Fare(5700, false), cut(q(1, 2, .2, true), q(10, 40, 40.0), q(40, 50, 30.0), q(7, 8, .2, true)))
        assertNull(cut(q(1, 2, .2, true), q(10, 60, 20.0), q(60, 30, 20.0), q(5, 6, .2, true)))
    }

    @Test fun findsGatesByRampNode() {
        val inn = q(90, 10, .3, true, false)
        val out = q(20, 91, .3, true, false)
        assertEquals(CarToll.Fare(1800, false), cut(inn, q(10, 20, 20.0), out))
        assertEquals(CarToll.Fare(1800, false), cut(inn, q(10, 11, 3.0, toll = false, name = "가나고속도로"), q(11, 20, 17.0), out))
        assertEquals(CarToll.Fare(1800, false), cut(inn, q(10, 20, 20.0), q(20, 21, 2.0), q(21, 92, 1.0, toll = false)))
        assertNull(cut(inn, q(10, 11, 3.0, toll = false, name = "국도"), q(11, 20, 17.0), out))
    }

    @Test fun unknownRatherThanWrong() {
        val g = q(1, 2, .2, true)
        assertNull(cut(g, q(10, 20, 20.0), q(20, 21, 2.0)))
        assertNull(cut(g, q(10, 20, 20.0), q(3, 4, .2, true), q(20, 25, 60.0), q(25, 92, 1.0, toll = false)))
        assertEquals(CarToll.Fare(3600, false),
            cut(g, q(10, 20, 20.0), q(3, 4, .2, true), q(91, 92, 1.0, toll = false), q(3, 4, .2, true), q(20, 30, 20.0), q(5, 6, .2, true)))
        assertEquals(CarToll.Fare(2000, false), cut(g, q(10, 20, 20.0), q(20, 21, 1.0), q(21, 30, 9.0), q(5, 6, .2, true, false)))
        assertEquals(CarToll.Fare(2000, false), cut(g, q(10, 20, 22.0), q(20, 21, 2.0), q(21, 30, 6.0, toll = false, name = "가나고속도로"), q(30, 92, .2, true, false)))
    }

    @Test fun words() {
        assertEquals("통행료 약 18,600원", CarToll.text(CarToll.Fare(18600, false)))
        assertEquals("통행료 정보 없음", CarRouter.tollText(null as com.eunho.tagohub.data.DriveRoute?))
        assertNull(CarToll.parse("깨짐"))
    }
}
