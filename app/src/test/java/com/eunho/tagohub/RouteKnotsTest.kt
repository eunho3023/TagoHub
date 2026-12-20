package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.Shapes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RouteKnotsTest {
    /** 정류장 앞 둘레 약 24m 고리는 가로지르는 점에서 잘라 내고, 둘레 약 120m 고리(회차)는 남김 (웹 roadline.test.js 와 같은 모양) */
    @Test fun removesSmallKnotKeepsLoop() {
        fun shape(k: Double) = listOf(
            LatLng(35.5, 127.0), LatLng(35.5, 127 + 10 * k), LatLng(35.5, 127 + 12 * k), LatLng(35.5 - 2 * k, 127 + 13 * k),
            LatLng(35.5 - 3 * k, 127 + 11 * k), LatLng(35.5 + k, 127 + 11 * k), LatLng(35.5 + k, 127 + 20 * k), LatLng(35.5 + k, 127 + 30 * k),
        )
        val knot = shape(0.00004)
        val out = Shapes.removeKnots(knot)
        assertEquals(knot.size - 2, out.size)
        assertTrue(Math.abs(out[2].lat - 35.5) < 1e-9 && Math.abs(out[2].lng - (127 + 11 * 0.00004)) < 1e-9)
        assertEquals(knot.first(), out.first())
        assertEquals(knot.last(), out.last())
        val loop = shape(0.0002)
        assertEquals(loop, Shapes.removeKnots(loop))
    }
}
