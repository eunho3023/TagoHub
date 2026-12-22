package com.eunho.tagohub

import com.eunho.tagohub.core.CityPrefix
import org.junit.Assert.assertEquals
import org.junit.Test

class CityPrefixTest {
    private val names = mapOf("25" to "대전광역시", "24" to "광주광역시", "31250" to "경기도 광주시", "37010" to "경상북도 포항시")

    @Test
    fun cityNameInFrontIsSplit() {
        assertEquals(listOf("25" to "시청"), CityPrefix.parts("대전시청", names))
        assertEquals(listOf("25" to "시청"), CityPrefix.parts("대전광역시청", names))
        assertEquals(listOf("24" to "시청", "31250" to "시청"), CityPrefix.parts("광주시청", names))
        assertEquals(emptyList<Pair<String, String>>(), CityPrefix.parts("대전역", names))
        assertEquals(emptyList<Pair<String, String>>(), CityPrefix.parts("포항", names))
    }
}
