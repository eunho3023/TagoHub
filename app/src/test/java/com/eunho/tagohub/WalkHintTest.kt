package com.eunho.tagohub

import com.eunho.tagohub.data.WalkHint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WalkHintTest {
    @Test
    fun hint() {
        assertNull(WalkHint.of(null, 20))
        assertNull(WalkHint.of(45, 60))
        assertNull(WalkHint.of(30, 20))
        assertEquals(WalkHint.Hint("걸어서 약 18분 · 대중교통(24분)보다 빨라요", true), WalkHint.of(18, 24))
        assertEquals(false, WalkHint.of(22, 20)?.faster)
        assertEquals("걸어서 약 26분 · 대중교통과 비슷해요", WalkHint.of(26, 26)?.text)
        assertEquals("걸어서 약 10분이면 가요", WalkHint.of(10, null)?.text)
    }
}
