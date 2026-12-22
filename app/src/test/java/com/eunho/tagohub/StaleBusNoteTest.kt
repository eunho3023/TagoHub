package com.eunho.tagohub

import com.eunho.tagohub.ui.bus.staleBusNote
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalTime

class StaleBusNoteTest {
    private val now = LocalTime.of(12, 0, 0)

    @Test
    fun freshOrNothingShowsNoNote() {
        assertNull(staleBusNote(now.minusSeconds(30), now, hasBuses = true))
        // 방금 받은 시각이 10초마다 바뀌는 화면 시계보다 앞섬
        assertNull(staleBusNote(now.plusSeconds(8), now, hasBuses = true))
        assertNull(staleBusNote(LocalTime.of(0, 0, 3), LocalTime.of(23, 59, 58), hasBuses = true))
        assertNull(staleBusNote(null, now, hasBuses = true))
        assertNull(staleBusNote(now.minusSeconds(300), now, hasBuses = false))
    }

    @Test
    fun oldPositionSaysHowOld() {
        assertEquals("연결이 불안정해요 · 3분 전에 받은 위치예요 (다시 받는 중)", staleBusNote(now.minusSeconds(200), now, hasBuses = true))
        assertEquals("연결이 불안정해요 · 10분 넘게 새 위치를 못 받았어요", staleBusNote(now.minusSeconds(900), now, hasBuses = true))
    }

    @Test
    fun acrossMidnight() {
        assertEquals("연결이 불안정해요 · 2분 전에 받은 위치예요 (다시 받는 중)", staleBusNote(LocalTime.of(23, 59, 0), LocalTime.of(0, 1, 0), hasBuses = true))
    }
}
