package com.eunho.tagohub

import com.eunho.tagohub.ui.common.roomyFactor
import org.junit.Assert.assertEquals
import org.junit.Test

/** 큰 글씨일 때만 화면을 길게 잡는지 (보통 글씨 화면은 그대로) */
class BigTextTest {
    @Test fun normalTextKeepsLayout() {
        assertEquals(1f, roomyFactor(1f), 0f)
        assertEquals(1f, roomyFactor(1.15f), 0f)
    }

    @Test fun bigTextGrowsUpToTwice() {
        assertEquals(1.24f, roomyFactor(1.3f), 0.001f)
        assertEquals(1.8f, roomyFactor(2f), 0.001f)
        assertEquals(2f, roomyFactor(3f), 0f)
    }
}
