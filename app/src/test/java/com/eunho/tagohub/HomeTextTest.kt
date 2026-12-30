package com.eunho.tagohub

import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.ui.home.HomeText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HomeTextTest {
    private fun arr(no: String, sec: Int?, type: String? = null) = BusArrival("r$no", no, type, null, null, sec)

    @Test
    fun agedCountsDownSavedArrivalsAndDropsPassedBuses() {
        val saved = HomeText.routeEtas(listOf(arr("5", 100), arr("300", 600), arr("9", null)))
        val two = HomeText.aged(saved, 120)        // 2분 지남: 5번(100초)은 이미 지나감
        assertEquals(listOf("300", "9"), two.map { it.routeNo })
        assertEquals(480, two[0].seconds)
        assertEquals("8분", two[0].text)
        assertNull(two[1].text)
        val old = HomeText.aged(saved, null)       // 너무 오래됨: 노선만, 시간 없이
        assertEquals(3, old.size)
        assertNull(old.first { it.routeNo == "300" }.text)
    }

    @Test
    fun routeEtasListsEveryRouteSoonestFirstWithOneEntryPerRoute() {
        val list = HomeText.routeEtas(listOf(arr("300", 600, "간선"), arr("5", 190, "지선"), arr("5", 400, "지선"), arr("9", null)))
        assertEquals(listOf("5", "300", "9"), list.map { it.routeNo })
        assertEquals("4분", list[0].text)   // 5번은 두 대 중 빠른 쪽
        assertNull(list[2].text)            // 도착 시각을 모르는 노선도 목록에는 나옴
    }

    @Test
    fun shortEtaRoundsUpAndSaysSoonUnderHalfAMinute() {
        assertEquals("곧", HomeText.shortEta(0))
        assertEquals("곧", HomeText.shortEta(30))
        assertEquals("1분", HomeText.shortEta(31))
        assertEquals("1분", HomeText.shortEta(60))
        assertEquals("2분", HomeText.shortEta(61))
        assertEquals("12분", HomeText.shortEta(700))
    }

    @Test
    fun 안_오는_것과_못_받은_것은_다르게() {
        assertEquals("지금 오는 버스 없음" to false, HomeText.favoriteNote(0, false))
        assertEquals("운행 종료 · 첫차 05:40" to false, HomeText.favoriteNote(0, false, "운행 종료 · 첫차 05:40"))
        assertEquals("도착 정보를 받지 못했어요" to true, HomeText.favoriteNote(0, true, "운행 종료 · 첫차 05:40"))
        assertEquals("도착 정보를 받지 못했어요" to true, HomeText.favoriteNote(null, true))
        assertEquals("새로 받지 못해 조금 전 정보예요" to true, HomeText.favoriteNote(3, true))
        assertEquals("확인하는 중" to false, HomeText.favoriteNote(null, false))
        assertNull(HomeText.favoriteNote(3, false))
    }

    @Test
    fun 연동_상태_한_줄() {
        val now = 100L * 60_000
        fun s(busy: Boolean = false, at: Long = now - 5 * 60_000, failed: Boolean = false) = com.eunho.tagohub.data.CloudSync.State(busy, at, failed)
        assertEquals("연동 안 함", HomeText.syncLine(false, s(), now).first)
        assertEquals("연동 켜짐" to "마지막 연동 5분 전", HomeText.syncLine(true, s(), now))
        assertEquals("연동하지 못했어요", HomeText.syncLine(true, s(failed = true), now).first)
        assertEquals("연동 중" to "아직 맞춘 적이 없어요", HomeText.syncLine(true, s(busy = true, at = 0), now))
    }
}
