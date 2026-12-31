package com.eunho.tagohub.data

import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sqrt

/**
 * 도보·자전거 길이 교통사고가 잦았던 곳 근처를 지나는지 (알리기만 하고 길은 바꾸지 않음, 2026-12-31).
 * 자료: 전국교통사고다발지역표준데이터의 보행자(보행노인·보행어린이·스쿨존어린이)와 자전거 사고 지점 (assets/accident_spots.csv, pipeline/merge_datago_zones.py).
 * 지난 통계라 지금 위험하다거나 그 밖의 곳이 안전하다는 뜻은 아님. 웹 site/js/accidentspots.js 와 같은 규칙
 */
object AccidentSpots {
    /** 길에서 이 안(m)의 지점만, 길을 따라 이보다(m) 가까운 지점은 한 곳으로 */
    private const val NEAR_M = 30.0
    private const val MERGE_M = 100.0

    class Spots(val walk: List<LatLng>, val bicycle: List<LatLng>)

    @Volatile private var loaded: Spots? = null

    /** 앱 안 파일을 처음 부를 때 읽음 (화면 스레드 밖에서). 없으면 null */
    fun load(): Spots? = loaded ?: AssetText.asset("accident_spots.csv")?.let(::parse)?.also { loaded = it }

    /** "w,위도,경도"(보행자) · "b,위도,경도"(자전거) 줄들 */
    fun parse(text: String): Spots {
        val walk = ArrayList<LatLng>()
        val bicycle = ArrayList<LatLng>()
        for (l in text.lineSequence()) {
            val f = l.trim().split(',')
            val list = when (f[0]) { "w" -> walk; "b" -> bicycle; else -> null } ?: continue
            val lat = f.getOrNull(1)?.toDoubleOrNull() ?: continue
            val lng = f.getOrNull(2)?.toDoubleOrNull() ?: continue
            list += LatLng(lat, lng)
        }
        return Spots(walk, bicycle)
    }

    /** 길 [pts] 이 지나는 사고 잦은 곳 수 */
    fun near(pts: List<LatLng>, spots: Spots?, bicycle: Boolean): Int {
        val list = (if (bicycle) spots?.bicycle else spots?.walk).orEmpty()
        if (list.isEmpty() || pts.size < 2) return 0
        val ky = 110574.0
        val kx = 111320.0 * cos(Math.toRadians(pts[0].lat))
        val pad = 0.0006
        val s = pts.minOf { it.lat } - pad
        val n = pts.maxOf { it.lat } + pad
        val w = pts.minOf { it.lng } - pad
        val e = pts.maxOf { it.lng } + pad
        val at = ArrayList<Double>()
        for (p in list) {
            if (p.lat < s || p.lat > n || p.lng < w || p.lng > e) continue
            var along = 0.0
            var best = Double.MAX_VALUE
            var where = 0.0
            for (i in 1 until pts.size) {
                val a = pts[i - 1]
                val b = pts[i]
                val ax = (a.lng - p.lng) * kx
                val ay = (a.lat - p.lat) * ky
                val dx = (b.lng - a.lng) * kx
                val dy = (b.lat - a.lat) * ky
                val l2 = dx * dx + dy * dy
                val t = if (l2 > 0) (-(ax * dx + ay * dy) / l2).coerceIn(0.0, 1.0) else 0.0
                val len = sqrt(l2)
                val d = hypot(ax + t * dx, ay + t * dy)
                if (d < best) { best = d; where = along + t * len }
                along += len
            }
            if (best <= NEAR_M) at += where
        }
        at.sort()
        return at.indices.count { it == 0 || at[it] - at[it - 1] > MERGE_M }
    }

    /** 안내 한 줄 */
    fun text(n: Int, bicycle: Boolean): String =
        if (bicycle) "지난 사고 통계에서 자전거 교통사고가 잦았던 곳 ${n}곳 근처를 지나요. 차와 보행자를 조심하세요"
        else "지난 사고 통계에서 보행자 교통사고가 잦았던 곳 ${n}곳 근처를 지나요. 길을 건널 때 차를 조심하세요"
}
