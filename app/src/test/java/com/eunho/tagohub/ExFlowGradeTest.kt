package com.eunho.tagohub

import com.eunho.tagohub.data.ExMapLayers
import org.junit.Assert.assertEquals
import org.junit.Test

/** 고속도로 소통 등급: 속도로 매기고, 차가 몇 대 없으면 정체로 보지 않음 (웹 서버 exflow.test.js 와 같은 경우) */
class ExFlowGradeTest {
    private fun row(grade: Int, speed: Int, cars: Int, share: Int) =
        mapOf("grade" to "$grade", "speed" to "$speed", "trafficAmout" to "$cars", "shareRatio" to "$share")

    @Test
    fun gradeBySpeedAndTraffic() {
        assertEquals(1, ExMapLayers.flowGrade(row(2, 93, 1, 0)))    // 도로공사는 '서행'인데 시속 93km
        assertEquals(1, ExMapLayers.flowGrade(row(3, 28, 3, 2)))    // 호남선 서전주IC 밤: 5분에 3대
        assertEquals(3, ExMapLayers.flowGrade(row(3, 25, 5, 5)))    // 경부선 회덕JC→대전IC: 정체
        assertEquals(2, ExMapLayers.flowGrade(row(2, 52, 20, 45)))  // 차 많고 점유율 높음: 서행
        assertEquals(3, ExMapLayers.flowGrade(row(1, 35, 2, 30)))   // 차는 적어도 점유율이 높으면 (서 있는 차) 정체
        assertEquals(2, ExMapLayers.flowGrade(mapOf("grade" to "2")))
        assertEquals(0, ExMapLayers.flowGrade(row(0, 0, 0, 0)))
    }

    @Test
    fun linesUseOwnGrade() {
        // 이웃 검지기 둘(약 900m): 도로공사 등급은 정체지만 차 3대 → 원활 선 하나
        val coords = mapOf("0251VDE15100" to (35.84 to 127.04), "0251VDE15300" to (35.848 to 127.04))
        val rows = coords.keys.map { mapOf("vdsId" to it, "grade" to "3", "speed" to "28", "trafficAmout" to "3", "shareRatio" to "2", "routeName" to "호남선") }
        val (lines, _) = ExMapLayers.flowLines(rows, coords)
        assertEquals(listOf(true), lines.map { it.id.startsWith("ex_flow:1:") })
    }
}
