package com.eunho.tagohub

import com.eunho.tagohub.data.KlidBusJson
import org.junit.Assert.assertEquals
import org.junit.Test

/** 초정밀 버스: K3 는 '데이터 없음'(오류 아님) */
class KlidRegionTest {
    @Test
    fun k3_isEmpty_notError() {
        val k3 = """{"header":{"resultCode":"K3","resultMsg":"NODATA_ERROR"},"body":{"totalCount":0,"items":""}}"""
        val p = KlidBusJson.parsePage(k3, "rteId")
        assertEquals(0, p.totalCount); assertEquals(0, p.rows.size)
    }
}
