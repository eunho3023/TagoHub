package com.eunho.tagohub

import com.eunho.tagohub.data.Ferry
import com.eunho.tagohub.data.LiveInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 서버 /w/live 답 읽기와 붙이는 규칙 (웹 test/liveinfo.test.js 와 같은 규칙) */
class LiveInfoTest {
    @Test fun 지하철_알림() {
        val n = LiveInfo.parseNotices("""{"list":[{"lines":["5호선"],"title":"5호선 굽은다리역 무정차 통과","text":"가스","at":1798328460000,"done":false},{"lines":["신분당선"],"title":"지연","text":"","at":1,"done":true}]}""")!!
        assertEquals(listOf(false, true), n.map { it.done })
        assertEquals("08:41", n[0].clock)
        assertEquals(1, LiveInfo.noticesOf(n, listOf("수도권 5호선", "8호선")).size)
        assertNull(LiveInfo.parseNotices(null))
    }

    @Test fun 인천공항() {
        val i = LiveInfo.parseIcn("""{"gates":[{"t":"T1","gate":2,"min":33,"max":47,"people":677,"hours":"06:00~19:00"},{"t":"T2","gate":1,"min":8,"max":8,"people":3,"hours":""}],"lots":[{"name":"T1 단기주차장 지하1층","free":0,"total":520}]}""")!!
        assertEquals(listOf("33~47분", "8분"), i.gates.map { it.wait })
        assertEquals(0, i.lots[0].free)
        val b = LiveInfo.parseBuses("""{"list":[{"area":"서울","name":"6100","fare":18000,"cls":"우등","co":"","route":"인천공항, 망우역","t1":[["0625","1705"],["0625"]],"t2":[[],[]],"p1":"1F : 7A","p2":""}]}""")!!
        assertEquals(listOf("17:05"), LiveInfo.nextBuses(b[0].t1[0], 600))
        assertEquals(listOf("00:10", "00:40"), LiveInfo.nextBuses(listOf("0010", "0040", "2300"), 1430))
        assertEquals("18,000원", LiveInfo.won(b[0].fare!!))
    }

    @Test fun 콜택시는_전화가_같은_가까운_센터() {
        val t = LiveInfo.parseTaxis("""{"list":[{"name":"가","lat":36.0001,"lng":127.0,"tel":"1111","wait":5,"at":"08:32"},{"name":"나","lat":36.002,"lng":127.0,"tel":"15776776","wait":9,"at":"08:32"},{"name":"다","lat":35.0,"lng":127.0,"tel":"15776776","wait":1,"at":"08:32"}]}""")!!
        assertEquals("지금 대기 9건 (08:32 기준)", LiveInfo.taxiOf(t, 36.0, 127.0, "예약 1577-6776 · 앱")!!.text)
        assertEquals("가", LiveInfo.taxiOf(t, 36.0, 127.0, "")!!.name)
        assertNull(LiveInfo.taxiOf(t, 36.5, 127.0, "1577-6776"))
    }

    @Test fun 여객선_예보는_그날_정상_편에만() {
        val fc = LiveInfo.parseFerry("""{"day":"20261228","list":[{"port":"포항","time":"0830","ship":"독도드림","why":"풍랑주의보"}]}""")
        fun s(time: String, kind: String) = Ferry.Sailing("20261228", time, "독도드림", "a", "포항", "b", "울릉", "", false, "", kind, "", null)
        val out = LiveInfo.withForecast(listOf(s("0830", "정상"), s("0830", "비운"), s("0900", "정상")), "20261228", fc)
        assertEquals(listOf("통제 예보(풍랑주의보)", "운항 안 함", null), out.map { Ferry.status(it) })
        assertNull(LiveInfo.withForecast(listOf(s("0830", "정상")), "20261229", fc)[0].forecast)
    }
}
