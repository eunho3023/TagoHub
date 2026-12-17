package com.eunho.tagohub

import com.eunho.tagohub.data.AlightProgress
import com.eunho.tagohub.data.LatLng
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AlightProgressTest {
    // 북쪽으로 약 300m 마다 정류장 5곳, 마지막이 내릴 곳
    private val stops = (0..4).map { LatLng(37.50 + it * 0.0027, 127.0) }

    @Test
    fun remainingStopsAndBar() {
        val p = AlightProgress(stops)
        assertNull(p.remaining)
        // 두 번째 정류장 근처에서 탐 → 남은 3정거장, 진행 막대는 탄 곳부터 (전체 3칸 중 0)
        assertEquals(3, p.update(37.5027, 127.0001))
        assertEquals(3 to 0, p.bar)
        assertEquals(2, p.update(37.5054, 127.0))
        assertEquals(3 to 1, p.bar)
        // 뒤로 가지 않음 (신호가 튀어 앞 정류장 근처로 잡혀도)
        assertEquals(2, p.update(37.5027, 127.0))
        assertEquals(0, p.update(37.5108, 127.0))
    }

    @Test
    fun farFromStopsKeepsUnknown() {
        val p = AlightProgress(stops)
        assertNull(p.update(37.60, 127.10))
        assertNull(AlightProgress(emptyList()).update(37.5, 127.0))
    }

    @Test
    fun sliceAndChip() {
        val all = listOf(LatLng(1.0, 1.0), null, LatLng(3.0, 3.0), LatLng(4.0, 4.0))
        assertEquals(listOf(LatLng(1.0, 1.0), LatLng(3.0, 3.0)), AlightProgress.slice(all, 2))
        assertEquals(emptyList<LatLng>(), AlightProgress.slice(all, 9))
        assertEquals("3정거장", AlightProgress.chip(3))
        assertEquals("이번", AlightProgress.chip(0))
        assertNull(AlightProgress.chip(null))
    }
}
