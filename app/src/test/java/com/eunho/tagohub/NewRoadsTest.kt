package com.eunho.tagohub

import com.eunho.tagohub.data.NewRoads
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class NewRoadsTest {
    @Test fun `선과 나들목을 읽음`() {
        val r = NewRoads.parse("""{"roads":[{"name":"강진광주고속도로","no":"255","main":["_p~iF~ps|U_ulLnnqC"],"ramp":[],"ic":[["영암IC",34.78,126.74]]}]}""").single()
        assertEquals("255", r.no)
        assertEquals(38.5, r.main[0][0].lat, 1e-6)
        assertEquals("영암IC", r.ics[0].name)
    }

    @Test fun `새 도시철도는 서버에 올린 파일 그대로 읽음`() {
        val f = listOf("server/tago-proxy/site/new_rails.json", "../server/tago-proxy/site/new_rails.json").map(::File).first { it.exists() }
        val all = NewRoads.parseRails(f.readText())
        assertEquals(listOf("부산 2호선", "양산선"), all.map { it.name })
        assertEquals(0xFF59C3B8.toInt(), all[1].color)
        assertEquals(6, all[1].main.size)
        assertEquals(listOf("사송", "내송", "양산시청", "양산중앙", "신기", "북정"), all[1].stations.map { it.name })
        assertTrue(all[1].main.flatten().all { it.lat in 35.28..35.37 && it.lng in 129.02..129.11 })
        assertTrue(NewRoads.parseRails("<html>").isEmpty())
    }

    @Test fun `깨진 자료는 빈 목록`() {
        assertTrue(NewRoads.parse(null).isEmpty())
        assertTrue(NewRoads.parse("<html>").isEmpty())
    }
}
