package com.eunho.tagohub

import com.eunho.tagohub.data.CoachAll
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 웹 test/coachall.test.js 와 같은 값 */
class CoachAllTest {
    private val net = CoachAll.parse(
        listOf("V\t202503", "M\tNAEK010\t0", "M\tNAEK602\t2", "M\tNAI1\t0", "S\t0\t37.0,127.0\t\t서울경부[서울]", "S\t1\t36.5,127.0\tR\t정안휴게소", "S\t2\t36.0,127.0\t\t전주<고속>[전주]",
            "T\t서울경부-전주<고속>\t0@600@600;1@670@660;2@730@730", "T\t밤차\t0@1430@1430;2@1490@1490").joinToString("\n"), "")

    private fun at(m: Double) = CoachAll.now(net, m).map { Triple(it.i, Math.round(it.at.lat * 1000) / 1000.0, it.where.stopped) }

    @Test fun positionsByTimetable() {
        assertEquals(emptyList<Any>(), at(599.0))
        assertEquals(listOf(Triple(0, 36.75, false)), at(630.0))
        assertEquals(listOf(Triple(0, 36.5, true)), at(665.0))
        assertEquals(listOf(Triple(0, 36.25, false)), at(700.0))
        assertEquals(emptyList<Any>(), at(730.0))
        assertEquals(listOf(Triple(1, 36.5, false)), at(20.0))   // 어제 떠나 자정을 넘긴 버스
    }

    @Test fun namesAndKind() {
        assertEquals("전주", CoachAll.stopName("전주<시외>[전주]"))
        assertEquals("고속", net.kind(net.trips[0]))
        assertEquals(0, CoachAll.now(net, 630.0, doubleArrayOf(36.0, 126.0, 36.7, 128.0)).size)
    }

    @Test fun realFiles() {
        fun f(n: String) = File("src/main/assets/$n").readText()
        val real = CoachAll.parse(f("coach_weekday.tsv"), f("coach_paths.tsv"))
        val now = CoachAll.now(real, 14 * 60.0)
        assertTrue("${now.size}", now.size > 2000)
        assertTrue(now.all { it.at.lat in 33.0..38.7 && it.at.lng in 125.5..130.0 })
        assertTrue(CoachAll.thin(now, 3000.0).size < now.size)
    }

    @Test fun layer_onUntilTurnedOff_andOffSurvivesSync() {
        assertEquals(setOf("train", "coach"), CoachAll.layersIn(setOf("train")))
        val off = CoachAll.layersOut(setOf("train"))
        assertEquals(setOf("train"), CoachAll.layersIn(off))
        assertEquals(setOf("train"), CoachAll.layersIn(off + "coach"))   // 두 기기 값을 합쳐 둘 다 남으면 끈 것
        assertEquals(setOf("coach"), CoachAll.layersIn(CoachAll.layersOut(setOf("coach"))))
    }

    @Test fun farIslandsHaveNoRoad() {
        val far = listOf(33.5 to 126.5, 37.48 to 130.9, 37.97 to 124.7, 34.3 to 126.52).map { com.eunho.tagohub.data.CarRouter.offshore(LatLng(it.first, it.second)) }
        assertEquals(listOf(true, true, true, false), far)
    }
}
