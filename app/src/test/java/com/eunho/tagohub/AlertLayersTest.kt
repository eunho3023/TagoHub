package com.eunho.tagohub

import com.eunho.tagohub.data.AlertLayers
import com.eunho.tagohub.data.Ferry
import com.eunho.tagohub.data.LayerGot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 웹 test/warn.test.js·topis 와 같은 규칙 */
class AlertLayersTest {
    @Test fun 특보_구역_이름() {
        assertEquals(listOf("jeonnam"), AlertLayers.zoneKeys("전남광주통합시"))
        assertEquals(listOf("sea-jj"), AlertLayers.zoneKeys("제주도남동쪽안쪽먼바다"))
        assertEquals(listOf("jeju"), AlertLayers.zoneKeys("제주도"))
        assertEquals(listOf("sea-ec", "sea-es"), AlertLayers.zoneKeys("동해전해상"))
        assertEquals(emptyList<String>(), AlertLayers.zoneKeys("어딘가"))
        assertEquals(listOf("강원도" to "삼척산지, 고성산지", "울릉도.독도" to ""), AlertLayers.splitAreas("강원도(삼척산지, 고성산지), 울릉도.독도"))
    }

    @Test fun 특보_글을_구역마다() {
        val body = """{"response":{"body":{"items":{"item":[{"t6":"o 대설경보 : 강원도(삼척산지, 고성산지)\r\no 대설주의보 : 강원도(태백)\r\no 풍랑주의보 : 동해전해상","t7":"(1) 풍랑 예비특보\r\no 12월 10일 오전(06시~12시) : 서해중부북쪽바깥먼바다\r\n","tmFc":"202612092200"}]}}}}"""
        val z = AlertLayers.warns(body)!!.associateBy { it.id }
        assertEquals("대설경보 · 삼척산지, 고성산지\n대설주의보 · 태백\n12-09 22:00 발표", z.getValue("warn:2:gangwon").details)
        assertTrue("warn:1:sea-es" in z)
        assertTrue(z.getValue("warn:0:sea-wc").details.startsWith("지금 발효 중인 특보 없음\n예비 풍랑 · 12월 10일 오전(06시~12시)"))
        assertNull(AlertLayers.warns("<html>"))
    }

    @Test fun 댐과_하천_수위() {
        val d = AlertLayers.dams("""{"items":[{"id":"1","name":"충주댐","agency":"한국수자원공사","lat":37.0,"lng":128.0,"at":"2026-12-22 15:30","level":130.5,"inflow":20,"outflow":1234.5}]}""").single()
        assertEquals("dam:2:1", d.id)
        assertEquals("방류 중 · 초당 1,235㎥ · 유입 초당 20㎥\n저수위 130.50m\n12-22 15:30 기준 · 한국수자원공사", d.details)   // 반나절 지난 값은 날짜도
        val r = AlertLayers.rivers("""{"items":[{"id":"7","name":"평창군(송정교)","lat":37.6,"lng":128.5,"at":"15:30","wl":3.51,"stage":1,"att":3.1,"wrn":4.1,"alm":5,"srs":6}]}""").single()
        assertEquals("river:1:7", r.id)
        assertEquals("수위 3.51m · 관심\n기준 수위(m) 관심 3.1 · 주의 4.1 · 경보 5 · 심각 6\n15:30 기준", r.details)
    }

    @Test fun 여객선_통제() {
        fun s(t: String, kind: String, why: String?) = Ferry.Sailing("20261222", t, "배", "A", "목포", "B", "제주", "", false, "", kind, "출항전", why)
        val f = AlertLayers.ferries(listOf(s("0900", "정상", null), s("1300", "비운", "정기검사"), s("1500", "통제", "풍랑주의보")), listOf(Ferry.Port("A", "목포", 34.78, 126.38, "전남"))).single()
        assertEquals("ferry:2:A", f.id)
        assertEquals("목포항", f.title)
        assertEquals("오늘 3편 중 통제 1편 · 운항 안 함 1편\n15:00 → 제주 · 통제(풍랑주의보)\n13:00 → 제주 · 운항 안 함(정기검사)", f.details)
    }

    @Test fun 받은_때_한_줄() {
        assertEquals("방금 받음", LayerGot(1000).note(20_000))
        assertEquals("연결 지연 · 12분 전", LayerGot(1000, true).note(1000 + 12 * 60_000))
        assertEquals("받지 못했어요", LayerGot(null, true).note(0))
    }

    /** 웹 test/databadge.test.js 와 같은 값 */
    @Test fun 오래된_레이어는_자료마다_다른_때에_뺌() {
        assertEquals(listOf(30L, 30L, 30L, 30L, 60L, 60L, 60L, 60L), listOf("its_events", "utic_incidents", "seoul_bike", "ev", "dam", "river", "warn", "ferry").map { LayerGot.dropMs(it)!! / 60_000 })
        assertNull(LayerGot.dropMs("ex_rest"))
        val got = LayerGot(1000, true)
        assertEquals("연결 지연 · 30분 전", got.note(1000 + 1_800_000, LayerGot.dropMs("its_events")))
        assertEquals("새로 받지 못해 지도에서 뺐어요 · 31분 전 자료", got.note(1000 + 1_860_000, LayerGot.dropMs("its_events")))
        assertEquals("연결 지연 · 31분 전", got.note(1000 + 1_860_000, LayerGot.dropMs("dam")))
        assertTrue(LayerGot.old("its_events", got, 1000 + 1_860_000) && !LayerGot.old("dam", got, 1000 + 1_860_000))
        assertTrue(!LayerGot.old("ex_rest", got, Long.MAX_VALUE) && !LayerGot.old("dam", null, Long.MAX_VALUE))
    }

    @Test fun 댐_잰_때가_오래됐으면_날짜도() {
        val now = java.time.OffsetDateTime.parse("2026-12-31T15:00:00+09:00").toInstant().toEpochMilli()
        assertEquals("14:40 기준", AlertLayers.damAt("2026-12-31 14:40", now))
        assertEquals("12-30 21:30 기준", AlertLayers.damAt("2026-12-30 21:30", now))
        assertNull(AlertLayers.damAt(null, now))
    }

    @Test fun 점마다_제공_기관() {
        fun of(id: String, layer: String) = com.eunho.tagohub.data.LayerSource.of(com.eunho.tagohub.data.ItsRoadFeature(id, layer, "", "", 37.0, 127.0))
        assertEquals("서울시 따릉이", of("seoul_bike:7:ST-1", "seoul_bike"))
        assertEquals("한국지역정보개발원", of("seoul_bike:3:3611000000:A1", "seoul_bike"))
        assertEquals("전국자전거대여소표준데이터", of("seoul_bike:-:std:1", "seoul_bike"))
        assertEquals("서울시 교통정보(TOPIS)", of("seoul_acc:1", "seoul_acc"))
        assertEquals("한국도로공사", of("ex_burst:1", "ex_burst"))
        assertEquals("공공데이터포털 표준데이터", of("amenity_oneway:1", "amenity_oneway"))
        assertEquals("국토교통부 국가교통정보센터", of("its_events:1", "its_events"))
    }
}
