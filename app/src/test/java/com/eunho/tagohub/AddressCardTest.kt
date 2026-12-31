package com.eunho.tagohub

import com.eunho.tagohub.data.EventTime
import com.eunho.tagohub.data.SeoulMappers
import com.eunho.tagohub.data.StationNear
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/addresscard.test.js 와 같은 값 (2026-12-23) */
class AddressCardTest {
    private val now = java.time.OffsetDateTime.parse("2026-12-23T22:00:00+09:00").toInstant().toEpochMilli()

    @Test fun eventPeriodHasYear() {
        assertEquals("2026.12.23 14:03부터 2026.12.24 18:00까지", EventTime.period("20261223140300", "2026-12-24 18:00"))
        assertEquals("2026.12.23부터", EventTime.period("2026-12-23", null))
        assertNull(EventTime.period(null, ""))
    }

    @Test fun endedEventsAreDropped() {
        assertTrue(EventTime.on("공사", "20261223140300", "20261224180000", now))
        assertFalse(EventTime.on("공사", "20261223140300", "20261223215900", now))
        assertTrue(EventTime.on("공사", "20210630000000", null, now))
        assertFalse(EventTime.on("교통사고", "20261222200000", null, now))
        assertTrue(EventTime.on("기타돌발", "20261223200000", null, now) && EventTime.on("공사", null, "2026-12-23", now))
    }

    @Test fun sameIncidentOnce() {
        fun s(from: String?, lat: Double = 36.345564, lng: Double = 127.487174) = EventTime.Spot(from, lat, lng)
        val ev = listOf(s("20261231082200"), s("2026-12-31", 35.0, 127.0))
        assertTrue(EventTime.copyOf(s("2026.12.31 08:22"), ev))
        assertTrue(EventTime.copyOf(s("2026.12.31 08:22", 36.3468), ev))
        assertFalse(EventTime.copyOf(s("2026.12.31 08:22", 36.3470), ev))
        assertFalse(EventTime.copyOf(s("2026.12.31 08:23"), ev))
        assertFalse(EventTime.copyOf(s("2026.12.31", 35.0, 127.0), ev))
        assertFalse(EventTime.copyOf(s(null), ev) || EventTime.copyOf(s("2026.12.31 08:22"), emptyList()))
    }

    @Test fun placeNamesStation() {
        assertTrue(StationNear.names("서울역 1번출구", "서울") && StationNear.names("전주역", "전주"))
        assertFalse(StationNear.names("동전주역", "전주") || StationNear.names("전주시청", "전주") || StationNear.names(null, "전주"))
    }

    @Test fun sameTrainOnce() {
        fun t(no: String, st: String, at: String) = SeoulMappers.train(com.eunho.tagohub.core.Row(mapOf("subwayId" to "1001", "trainNo" to no, "statnNm" to st, "recptnDt" to at)))
        val got = SeoulMappers.newest(listOf(t("0221", "종각", "2026-12-23 22:48:16"), t("0221", "종로3가", "2026-12-23 22:46:57"), t("0815", "서울", "2026-12-23 22:47:46")))
        assertEquals(listOf("0221" to "종각", "0815" to "서울"), got.map { it.trainNo to it.stationName })
    }
}
