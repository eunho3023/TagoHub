package com.eunho.tagohub

import com.eunho.tagohub.data.Mappers
import org.junit.Assert.assertEquals
import org.junit.Test

/** 포항 TAGO 노선 번호 "(기본)" 떼기 (웹 cleanNo, 자료 clean_no 와 같음) */
class RouteNoCleanTest {
    @Test
    fun dropsBasic() {
        assertEquals("206", Mappers.routeNo("206(기본)"))
        assertEquals("206(자명경유)", Mappers.routeNo("206(기본-자명경유)"))
        assertEquals("219(행복주택경유)", Mappers.routeNo("219(행복주택경유)"))
        assertEquals("용흥1", Mappers.routeNo("용흥1(기본)"))
    }
}
