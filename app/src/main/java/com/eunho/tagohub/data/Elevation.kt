package com.eunho.tagohub.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.tan

/**
 * 도보·자전거 경로의 고도 그래프용 지형 높이. Mapzen Terrain Tiles(AWS 공개 자료, 우리나라는 NASA SRTM 30m)의
 * Terrarium 그림 타일에서 경로를 고르게 나눈 점들의 높이를 읽는다. 대략적인 지형 높이라 고가도로·지하도·다리 위는 실제와 다를 수 있음.
 * (2026-12-09 까지는 Open-Meteo 고도 API: 무료 API 는 비상업 용도만이라 광고를 넣으면 쓸 수 없어 바꿈. 출처 표시: 설정 화면 DATA_SOURCES)
 */
object Elevation {
    private const val TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png"
    /** 타일 단계: 13 이면 한 칸 약 15m (우리나라 위도), 타일 한 장 약 3.9km */
    const val ZOOM = 13
    /** 한 경로에 받는 타일 수 한도 (아주 먼 경로는 그래프를 안 보임) */
    private const val MAX_TILES = 12

    /** [meters] 는 경로를 따라 고르게 나눈 점의 높이(m). 거리 순서. */
    class Profile(val meters: List<Double>) {
        /** 올라간 총합(m) */
        val ascent: Int get() = meters.zipWithNext { a, b -> (b - a).coerceAtLeast(0.0) }.sum().toInt()
        /** 내려간 총합(m) */
        val descent: Int get() = meters.zipWithNext { a, b -> (a - b).coerceAtLeast(0.0) }.sum().toInt()
        val max: Double get() = meters.max()
        val min: Double get() = meters.min()
    }

    /** 타일 안 한 점: 타일 x·y 와 그 안의 픽셀 (256×256) */
    data class TilePx(val x: Int, val y: Int, val px: Int, val py: Int)

    /** 위도·경도 → [zoom] 단계 웹 메르카토르 타일과 픽셀 */
    fun tilePx(lat: Double, lng: Double, zoom: Int = ZOOM): TilePx {
        val n = (1 shl zoom).toDouble()
        val fx = (lng + 180.0) / 360.0 * n
        val r = lat * PI / 180.0
        val fy = (1.0 - ln(tan(r) + 1.0 / cos(r)) / PI) / 2.0 * n
        val x = floor(fx).toInt(); val y = floor(fy).toInt()
        return TilePx(x, y, ((fx - x) * 256).toInt().coerceIn(0, 255), ((fy - y) * 256).toInt().coerceIn(0, 255))
    }

    /** Terrarium 색 → 높이(m): (빨강 × 256 + 초록 + 파랑 / 256) − 32768 */
    fun terrarium(r: Int, g: Int, b: Int): Double = r * 256.0 + g + b / 256.0 - 32768.0

    private val client = Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(12, TimeUnit.SECONDS).build()
    private val cache = ConcurrentHashMap<String, Profile>()
    private val tiles = object : LinkedHashMap<String, Bitmap>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap>?) = size > 24
    }

    private fun tile(x: Int, y: Int): Bitmap? {
        val key = "$x/$y"
        synchronized(tiles) { tiles[key]?.let { return it } }
        val url = String.format(Locale.ROOT, TILES, ZOOM, x, y)
        val bmp = client.newCall(Request.Builder().url(url).build()).execute().use { res ->
            if (!res.isSuccessful) null else res.body?.bytes()?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        } ?: return null
        synchronized(tiles) { tiles[key] = bmp }
        return bmp
    }

    /** 경로를 [samples] 개 점으로 나눠 높이를 읽음. 실패하면 null (그래프를 안 보임) */
    suspend fun profile(path: List<LatLng>, samples: Int = 60): Profile? = withContext(Dispatchers.IO) {
        if (path.size < 2) return@withContext null
        val n = samples.coerceIn(2, 100)
        val points = List(n) { Shapes.along(path, it / (n - 1).toDouble()) }
        val key = points.joinToString("|") { String.format(Locale.ROOT, "%.4f,%.4f", it.lat, it.lng) }
        cache[key]?.let { return@withContext it }
        runCatching {
            val at = points.map { tilePx(it.lat, it.lng) }
            if (at.map { it.x to it.y }.distinct().size > MAX_TILES) return@runCatching null
            val list = at.map { t ->
                val bmp = tile(t.x, t.y) ?: return@runCatching null
                val c = bmp.getPixel(t.px, t.py)
                terrarium((c shr 16) and 0xff, (c shr 8) and 0xff, c and 0xff)
            }
            Profile(list).also { cache[key] = it }
        }.getOrNull()
    }
}
