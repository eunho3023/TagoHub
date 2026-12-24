package com.eunho.tagohub

import com.eunho.tagohub.data.NewRoads
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NewRoadsTest {
    @Test fun `선과 나들목을 읽음`() {
        val r = NewRoads.parse("""{"roads":[{"name":"강진광주고속도로","no":"255","main":["_p~iF~ps|U_ulLnnqC"],"ramp":[],"ic":[["영암IC",34.78,126.74]]}]}""").single()
        assertEquals("255", r.no)
        assertEquals(38.5, r.main[0][0].lat, 1e-6)
        assertEquals("영암IC", r.ics[0].name)
    }

    @Test fun `깨진 자료는 빈 목록`() {
        assertTrue(NewRoads.parse(null).isEmpty())
        assertTrue(NewRoads.parse("<html>").isEmpty())
    }
}
