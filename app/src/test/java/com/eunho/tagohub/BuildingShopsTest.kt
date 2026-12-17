package com.eunho.tagohub

import com.eunho.tagohub.core.MiniJson
import com.eunho.tagohub.data.BuildingShops
import com.eunho.tagohub.data.PublicGeo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 건물 가게 (서버 /w/pub/here·/w/pub/bldgs, 웹 site/js/shops.js 와 같은 층 규칙) */
class BuildingShopsTest {
    private fun root(json: String) = MiniJson.parse(json) as Map<*, *>

    @Test
    fun floors() {
        assertEquals(-1, BuildingShops.floorOrder("B1"))
        assertEquals(-2, BuildingShops.floorOrder("지하2"))
        assertEquals(-1, BuildingShops.floorOrder("지1"))
        assertEquals(2, BuildingShops.floorOrder("2층"))
        assertNull(BuildingShops.floorOrder(""))
        assertNull(BuildingShops.floorOrder("옥상"))
        assertEquals("지하 1층", BuildingShops.floorName(-1))
        assertEquals("층 정보 없음", BuildingShops.floorName(null))
        val g = BuildingShops.floorGroups(listOf(
            PublicGeo.Shop("a", null, "2"), PublicGeo.Shop("b", null, null), PublicGeo.Shop("c", null, "B1"), PublicGeo.Shop("d", null, "1"),
        ))
        assertEquals(listOf("지하 1층" to listOf("c"), "1층" to listOf("d"), "2층" to listOf("a"), "층 정보 없음" to listOf("b")), g.map { (f, v) -> f to v.map { it.name } })
    }

    @Test
    fun here() {
        val h = PublicGeo.parseHere(root("""{"key":"1114010100100250001000001","building":"원창빌딩","address":"서울특별시 중구 세종대로20길 23","places":[{"name":"카페A","category":"카페","floor":"1"}]}"""))!!
        assertEquals("원창빌딩", h.building)
        assertEquals(listOf("카페A"), h.shops.map { it.name })
        assertNull(PublicGeo.parseHere(root("""{"none":true,"places":[]}""")))
    }

    @Test
    fun mapBuildings() {
        val b = PublicGeo.parseBldgs(root("""{"places":[{"bldg":"1111111111","name":"나빌딩","address":"도로 1","lat":37.5,"lng":127.0,"count":12,"top":["c","d","e"]},{"bldg":"x","lat":1,"lng":2,"count":1}]}"""))
        assertEquals(1, b.size)
        val f = BuildingShops.feature(b[0])
        assertEquals("bldg_shops:12:1111111111", f.id)
        assertEquals("1111111111", BuildingShops.keyOf(f))
        assertEquals("도로 1\n입주 12곳: c · d · e 외", f.details)
        // 화면 가운데 칸부터 (0.002도 칸)
        val cells = BuildingShops.cellsIn(37.5005, 127.0005, 37.5035, 127.0035)
        assertEquals(37.502, cells.first().first, 1e-9)
        assertEquals(127.002, cells.first().second, 1e-9)
        assertEquals(9, cells.size)
    }
}
