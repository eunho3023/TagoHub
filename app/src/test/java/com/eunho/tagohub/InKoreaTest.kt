package com.eunho.tagohub

import com.eunho.tagohub.core.Geo
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 우리나라 밖 위치로는 지도를 옮기지 않음 (서해 끝에 멈춰 파란 화면만 나왔음, 2026-12-25) */
class InKoreaTest {
    @Test fun inside() {
        assertTrue(Geo.inKorea(37.57, 126.98))   // 서울
        assertTrue(Geo.inKorea(33.25, 126.56))   // 서귀포
        assertTrue(Geo.inKorea(37.24, 131.87))   // 독도
        assertTrue(Geo.inKorea(38.60, 128.35))   // 고성
    }

    @Test fun outside() {
        assertFalse(Geo.inKorea(37.42, -122.08))
        assertFalse(Geo.inKorea(35.68, 139.69))
        assertFalse(Geo.inKorea(0.0, 0.0))
    }
}
