package com.eunho.tagohub

import com.eunho.tagohub.data.DriveGuide
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.TurnKind
import com.eunho.tagohub.data.ViaTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 자동차 길찾기 경유지: 경유지 안내, 지난 경유지 걸러내기 */
class DriveWaypointsTest {
    @Test
    fun aWaypointIsAnnouncedAsAManeuverAndReadAloud() {
        val g = DriveGuide("경유", "경유지", 500, DriveGuide.TYPE_WAYPOINT, 37.0, 127.0)
        assertTrue(TurnKind.Waypoint.isManeuver)
        assertEquals("경유지", TurnKind.text(g))
    }

    @Test
    fun viaIsDroppedOnlyOnceTheCarIsWithinRangeAndInOrder() {
        val a = LatLng(37.0, 127.0)
        val b = LatLng(37.1, 127.1)
        // 멀리 있으면 그대로
        assertEquals(listOf(a, b), ViaTracker.remaining(listOf(a, b), 37.05, 127.05))
        // 첫 경유지 가까이 오면 첫 것만 뺌
        assertEquals(listOf(b), ViaTracker.remaining(listOf(a, b), 37.0003, 127.0003))
        // 둘째 경유지 근처라도 첫 것을 지나기 전엔 빼지 않음 (순서대로 지남)
        assertEquals(listOf(a, b), ViaTracker.remaining(listOf(a, b), 37.1, 127.1))
        assertTrue(ViaTracker.remaining(emptyList(), 37.0, 127.0).isEmpty())
    }
}
