package com.eunho.tagohub

import com.eunho.tagohub.data.FlowAge
import com.eunho.tagohub.data.HighwayFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 오래된 도로 소통 지우기 (웹 test/exflow.test.js 와 같은 값) */
class FlowAgeTest {
    private val now = java.time.Instant.parse("2026-12-22T00:30:00Z").toEpochMilli()   // 한국 09:30

    @Test
    fun readsKoreanTime() {
        assertEquals(now, FlowAge.time("202612220930"))
        assertEquals(now, FlowAge.time("20261222093000"))
        assertNull(FlowAge.time(null))
        assertNull(FlowAge.time("null"))
        assertNull(FlowAge.time("202613990930"))
    }

    @Test
    fun oldAfterTwentyMinutes() {
        assertFalse(FlowAge.isOld(FlowAge.time("202612220911")!!, now))
        assertTrue(FlowAge.isOld(FlowAge.time("202612220910")!!, now))
        assertFalse(FlowAge.isOld(FlowAge.time("202612220935")!!, now))   // 시계가 조금 어긋난 것
        assertTrue(FlowAge.isOld(FlowAge.time("202612222355")!!, now))    // 미래
        assertTrue(FlowAge.isOld(FlowAge.read("925")!!, now))             // 못 읽는 시각
        assertNull(FlowAge.read(""))
        assertNull(FlowAge.read("null"))
    }

    @Test
    fun highwayKeepsOnlyTheFreshSource() {
        fun now(t: String?, vt: String?) = HighwayFlow.Now(mapOf("a" to 80), mapOf("d" to 1), mapOf("d" to 80), FlowAge.time(t), FlowAge.time(vt)).fresh(now, now)
        now("202612220925", "202612220925")!!.let { assertEquals(1, it.speeds.size); assertEquals(1, it.ex.size) }
        now("202612220800", "202612220925")!!.let { assertTrue(it.speeds.isEmpty()); assertEquals(1, it.ex.size); assertNull(it.at) }
        now("202612220925", "202612220800")!!.let { assertEquals(1, it.speeds.size); assertTrue(it.ex.isEmpty()); assertTrue(it.exSpeed.isEmpty()) }
        assertNull(now("202612220800", "202612220800"))
        assertEquals(now, now(null, null)!!.at)   // 시각을 모르면 받은 때
    }
}
