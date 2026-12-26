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

    @Test fun words() {
        assertEquals("통행료 약 18,600원", CarToll.text(CarToll.Fare(18600, false)))
        assertEquals("통행료 정보 없음", CarRouter.tollText(null as com.eunho.tagohub.data.DriveRoute?))
        assertNull(CarToll.parse("깨짐"))
    }
}
