package com.eunho.tagohub

import com.eunho.tagohub.data.AppShapes
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.Polyline
import org.junit.Assert.assertEquals
import org.junit.Test

class AppShapesTest {
    /** 앱이 올리는 폴리라인은 웹·서버(정밀도 5)와 같은 글자: 구글 예시 값 */
    @Test fun encodeMatchesGoogleExample() {
        val pts = listOf(LatLng(38.5, -120.2), LatLng(40.7, -120.95), LatLng(43.252, -126.453))
        assertEquals("_p~iF~ps|U_ulLnnqC_mqNvxq`@", AppShapes.encode(pts))
        assertEquals(pts, Polyline.decode(AppShapes.encode(pts), 5))
    }

    /** 자료 조각 묶음 번호가 웹·서버·pipeline/build_web_data.py 와 같음 (같은 파일을 읽게) */
    @Test fun bucketMatchesWebData() {
        assertEquals(243, AppShapes.bucket("BSB5200017000"))
        assertEquals(512, AppShapes.bucket("ICB168000033"))
        assertEquals(86, AppShapes.bucket("TSB316000042"))
        assertEquals(789, AppShapes.bucket("가"))
    }
}
