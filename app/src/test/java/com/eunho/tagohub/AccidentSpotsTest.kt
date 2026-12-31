package com.eunho.tagohub

import com.eunho.tagohub.data.AccidentSpots
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 웹 test/accidentspots.test.js 와 같은 값 */
class AccidentSpotsTest {
    private val text = listOf("w,37.00010,127.00500", "w,37.00012,127.00520", "w,37.00000,127.01500", "w,37.00100,127.01000", "b,37.00000,127.01000", "x,37.0,127.0", "w,,", "").joinToString("\n")
    private val path = listOf(LatLng(37.0, 127.0), LatLng(37.0, 127.01), LatLng(37.0, 127.02))

    @Test fun 길에서_30m_안만_붙은_지점은_한_곳() {
        val s = AccidentSpots.parse(text)
        assertEquals(4 to 1, s.walk.size to s.bicycle.size)
        assertEquals(2, AccidentSpots.near(path, s, bicycle = false))
        assertEquals(1, AccidentSpots.near(path, s, bicycle = true))
        assertEquals(0, AccidentSpots.near(listOf(LatLng(36.0, 127.0), LatLng(36.0, 127.02)), s, bicycle = false))
        assertEquals(0, AccidentSpots.near(path, null, bicycle = false))
        assertEquals(0, AccidentSpots.near(path.take(1), s, bicycle = false))
    }

    @Test fun 지난_통계라고_적음() {
        assertEquals("지난 사고 통계에서 보행자 교통사고가 잦았던 곳 2곳 근처를 지나요. 길을 건널 때 차를 조심하세요", AccidentSpots.text(2, false))
        assertEquals("지난 사고 통계에서 자전거 교통사고가 잦았던 곳 1곳 근처를 지나요. 차와 보행자를 조심하세요", AccidentSpots.text(1, true))
        val s = AccidentSpots.parse(listOf(File("src/main/assets/accident_spots.csv"), File("app/src/main/assets/accident_spots.csv")).first { it.exists() }.readText())
        assertTrue(s.walk.size > 5000 && s.bicycle.size > 3000)
    }
}
