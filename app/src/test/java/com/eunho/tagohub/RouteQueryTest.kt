package com.eunho.tagohub

import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.RouteQuery
import org.junit.Assert.assertEquals
import org.junit.Test

/** 웹 chosung.test.js 와 같은 값 */
class RouteQueryTest {
    private val names = mapOf("35350" to "전라북도 임실군", "35010" to "전라북도 전주시", "11" to "서울특별시", "31010" to "경기도 수원시", "35320" to "전라북도 진안군")
    private fun at(q: String) = RouteQuery.split(q, names).let { it.no to it.cities?.sorted()?.joinToString(",") }
    private fun r(id: String, no: String, city: String) = BusRoute(id, no, null, null, null, null, null, null, null, null, city)

    @Test
    fun readsTheRegion() {
        for (q in listOf("임실 201", "임실201", "임실군 201번", "201 임실", "임실 201번 버스", "전북 임실 201", "임실 201 버스", "전라북도 임실201")) assertEquals(q, "201" to "35350", at(q))
        assertEquals("201" to null, at("201번")); assertEquals("10" to "31010", at("수원 10"))
        assertEquals("201" to "35010,35320,35350", at("전북 201")); assertEquals("강남03" to null, at("강남03"))
    }

    /** 번호 자체가 지역 이름으로 시작하는 노선은 늘 맨 앞 */
    @Test
    fun regionLikeNumbersStayFirst() {
        val n = mapOf("36040" to "전라남도 나주시", "24" to "광주광역시", "TS155" to "대구광역시 수성구", "22" to "대구광역시", "11" to "서울특별시")
        val all = listOf(r("N160", "160", "36040"), r("KJB160", "나주160", "24"), r("S5", "5", "11"), r("DGB5", "수성5", "22"))
        fun ids(q: String) = RouteQuery.sort(all.filter { q.last() == it.routeNo.last() }, RouteQuery.split(q, n), emptySet()).map { it.routeId }
        assertEquals(listOf("KJB160", "N160"), ids("나주160")); assertEquals(listOf("DGB5", "S5"), ids("수성5")); assertEquals("DGB5", ids("대구 수성5").first())
    }

    @Test
    fun nearbyRoutesComeFirst() {
        val all = listOf(r("SEB1", "201", "11"), r("SEB2", "2012", "11"), r("TSB1", "201", "35350"), r("TSB2", "201", "35350"), r("GGB1", "201", "31"))
        fun ids(q: String, vararg near: String) = RouteQuery.sort(all, RouteQuery.split(q, names), near.toSet()).map { it.routeId }
        assertEquals(listOf("SEB1", "TSB1", "TSB2", "GGB1", "SEB2"), ids("201"))
        assertEquals(listOf("TSB2", "SEB1", "TSB1", "GGB1", "SEB2"), ids("201", "TSB2"))
        assertEquals(listOf("TSB1", "TSB2"), ids("임실 201")); assertEquals(listOf("GGB1"), ids("수원 201"))
        assertEquals("TSB1", ids("전주 201", "TSB1").first())
        assertEquals(listOf("TSB67"), RouteQuery.sort(listOf(r("TSB67", "진안67", "35320")), RouteQuery.split("진안67", names), emptySet()).map { it.routeId })
    }
}
