package com.eunho.tagohub

import com.eunho.tagohub.data.Elevation
import org.junit.Assert.assertEquals
import org.junit.Test

/** 지형 높이 타일 (Mapzen Terrain Tiles, Terrarium) */
class ElevationTest {
    @Test
    fun terrariumColorToMeters() {
        assertEquals(0.0, Elevation.terrarium(128, 0, 0), 1e-9)
        assertEquals(39.0, Elevation.terrarium(128, 39, 0), 1e-9)
        assertEquals(-10.5, Elevation.terrarium(127, 245, 128), 1e-9)
    }

    @Test
    fun seoulCityHallTile() {
        // python 으로 받아 본 타일과 같은 번호 (z13 6985/3172)
        val t = Elevation.tilePx(37.5665, 126.9780)
        assertEquals(6985, t.x)
        assertEquals(3172, t.y)
        assertEquals(true, t.px in 0..255 && t.py in 0..255)
    }
}
