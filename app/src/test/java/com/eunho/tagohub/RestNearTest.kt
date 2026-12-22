package com.eunho.tagohub

import com.eunho.tagohub.data.ExFood
import com.eunho.tagohub.data.ExGas
import com.eunho.tagohub.data.ExRestDetail
import com.eunho.tagohub.data.ExRestParser
import com.eunho.tagohub.data.ItsRoadFeature
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 고른 곳 카드의 휴게소 (웹 test/restnear.test.js 와 같은 자리) */
class RestNearTest {
    private val list = listOf(
        ItsRoadFeature("ex_rest:a", "ex_rest", "가나(부산)휴게소", "", 36.5, 127.3),
        ItsRoadFeature("ex_rest:b", "ex_rest", "가나(서울)휴게소", "", 36.5, 127.302),
    )
    private fun near(lat: Double, lng: Double, name: String = "") = ExRestParser.near(list, lat, lng, name)?.id

    @Test fun nearest() {
        assertEquals("ex_rest:a", near(36.5001, 127.3002))
        assertEquals("ex_rest:b", near(36.5001, 127.3018))
        assertEquals("ex_rest:b", near(36.5001, 127.3002, "가나휴게소(서울방향)"))
    }

    @Test fun farOnlyWhenNamed() {
        assertNull(near(36.5025, 127.3, "충청북도 어딘가 12-3"))
        assertEquals("ex_rest:a", near(36.5025, 127.3, "가나휴게소"))
    }

    @Test fun lines() {
        val d = ExRestDetail(ExGas("AD", "1,600원", "1,500원", null, null), listOf("수유실", "쉼터"), emptyList(), listOf(ExFood("국밥", "9000", true)))
        assertEquals(listOf("주유 AD" to "휘발유 1,600원 · 경유 1,500원", "편의시설" to "수유실 · 쉼터", "메뉴" to "국밥 9000원"), ExRestParser.lines(d))
    }
}
