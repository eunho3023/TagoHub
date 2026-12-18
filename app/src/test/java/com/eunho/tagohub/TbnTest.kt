package com.eunho.tagohub

import com.eunho.tagohub.data.Tbn
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TbnTest {
    private fun at(lat: Double, lng: Double) = Tbn.near(lat, lng)!!.let { "${it.name} ${it.mhz}" }

    @Test
    fun 위치에서_가까운_방송국과_주파수() {
        assertEquals("전북 102.5", at(35.8242, 127.148))
        assertEquals("경인 100.5", at(37.5665, 126.978))
        assertEquals("제주 105.5", at(33.4996, 126.5312))
        assertEquals("강원 105.5", at(37.7519, 128.8761))
        assertEquals("울산 104.1", at(35.5384, 129.3114))
        assertEquals("충북 103.3", at(36.6424, 127.489))
        assertEquals("부산 94.9", at(35.1796, 129.0756))
        assertEquals("전남광주 103.5", at(34.9506, 127.4872))
        assertNull(Tbn.near(Double.NaN, 1.0))
        assertEquals("FM 102.5", Tbn.fm(102.5))
        assertEquals(true, Tbn.near(34.9506, 127.4872)!!.relay)
    }
}
