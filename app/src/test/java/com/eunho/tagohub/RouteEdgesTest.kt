package com.eunho.tagohub

import com.eunho.tagohub.data.Amenity
import com.eunho.tagohub.data.DayKind
import com.eunho.tagohub.data.RouteEdges
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

/** 첫차·막차를 실제로 지난 시각에 맞춤 (웹 test/routerows.test.js 와 같은 값) */
class RouteEdgesTest {
    private val pred = listOf(400.0, 410.0, 420.0, 430.0, 440.0)
    private val no = emptyList<Int>()

    @Test fun `사흘 넘게 잰 곳은 그 시각 사이는 이어서`() {
        assertEquals(listOf(400.0, 412.5, 425.0, 435.0, 445.0), RouteEdges.realTimes(pred, listOf(no, no, listOf(424, 426, 425), no, no), 20))
        assertEquals(pred, RouteEdges.realTimes(pred, listOf(listOf(405, 405, 405), no, listOf(424, 425), no, no), 20))
        assertEquals(pred, RouteEdges.realTimes(pred, listOf(no, no, listOf(431, 432, 433), no, no), 20))
    }

    @Test fun `서버 답을 읽어 같은 종류의 요일만`() {
        fun d(s: String) = LocalDate.parse(s).toEpochDay()
        val m = RouteEdges.parse("""{"nodes":{"A":[[${d("2026-12-22")},424,1390],[${d("2026-12-21")},425,1391],[${d("2026-12-18")},426,1392],[${d("2026-12-20")},480,1300]]}}""")
        assertEquals(3, RouteEdges.same(m["A"], DayKind.Weekday).size)
        val t = RouteEdges.adjust(mapOf(1 to (411 to 1373), 2 to (421 to 1383)), listOf(1 to "O", 2 to "A"), m, DayKind.Weekday, null)
        assertEquals(mapOf(1 to (411 to 1373), 2 to (425 to 1391)), t)
    }

    @Test fun `카드 종류와 역 아이콘 거리`() {
        fun at(k: String, n: String, m: Int) = k to Amenity.Place(n, n, 36 + m / 110540.0, 127.0, emptyList())
        val l = listOf(at("amenity_drowsy", "가", 500), at("amenity_drowsy", "나", 600), at("amenity_repair", "다", 300), at("amenity_transfer", "라", 150))
        assertEquals(listOf("라"), Amenity.nearOf(l, 36.0, 127.0).map { it.name })
        assertEquals(Amenity.CARD, Amenity.CARD_ONLY)
        assertEquals(3000.0, Amenity.tapSlack(36.0, 8.0), 0.0)
        assertEquals(0.0, Amenity.tapSlack(36.0, 99.0), 0.0)
    }
}
