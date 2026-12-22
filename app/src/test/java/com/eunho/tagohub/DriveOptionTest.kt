package com.eunho.tagohub

import com.eunho.tagohub.data.DriveOption
import org.junit.Assert.assertEquals
import org.junit.Test

class DriveOptionTest {
    @Test
    fun optionsHaveDistinctReadableLabels() {
        val labels = DriveOption.entries.map { it.label }
        assertEquals(labels.size, labels.toSet().size)
        assertEquals(listOf("추천", "최단거리", "무료도로", "고속도로 제외"), labels)
    }
}
