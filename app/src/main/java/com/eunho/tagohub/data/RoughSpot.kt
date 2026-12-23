package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import java.math.BigDecimal
import java.math.RoundingMode

/**
 * 위치를 서버로 보내기 전에 뭉뚱그림 (웹 site/js/rough.js 와 같은 규칙, 2026-12-22 사용자 요청).
 * 정확한 자리(GPS)는 기기 밖으로 내보내지 않고, 가까운 순서와 거리는 받은 뒤 기기 안에서 계산
 */
object RoughSpot {
    private fun round(v: Double, digits: Int) = BigDecimal(v).setScale(digits, RoundingMode.HALF_UP).toDouble()

    /** 약 1km 칸 (0.01도) */
    fun km(lat: Double, lng: Double) = LatLng(round(lat, 2), round(lng, 2))

    /** 약 100m 단위 (0.001도): 「현 지도에서 검색」의 지도 가운데 */
    fun block(lat: Double, lng: Double) = LatLng(round(lat, 3), round(lng, 3))

    /** 1km 칸을 아홉으로 나눈 자리 (서로 약 350m, 자리마다 둘레 300m 를 받으면 칸을 다 덮음). 칸이 같으면 늘 같은 자리라 정확한 위치가 드러나지 않음 */
    fun cellSpots(c: LatLng): List<LatLng> {
        val step = listOf(-0.0035, 0.0, 0.0035)
        return step.flatMap { a -> step.map { o -> a to o } }
            .map { (a, o) -> LatLng(round(c.lat + a, 4), round(c.lng + o, 4)) }
    }

    /** 거리를 정확한 자리에서 다시 재고 가까운 순으로 (같은 곳은 하나) */
    fun nearest(list: List<Place2>, lat: Double, lng: Double): List<Place2> =
        list.distinctBy { Triple(it.name, it.lat, it.lng) }
            .map { it.copy(distance = Geo.meters(lat, lng, it.lat, it.lng).toInt()) }.sortedBy { it.distance }

    /** 가까운 순의 기준 자리. [mine] 내 위치인지 (아니면 지도 가운데) */
    data class Base(val lat: Double, val lng: Double, val mine: Boolean)

    /**
     * 검색 결과를 가까운 순으로 세울 자리: 내 위치가 보이는 지도([box] 남, 서, 북, 동) 안이거나 지도 가운데에서 20km 안이면 내 위치,
     * 다른 도시를 보고 있으면 지도 가운데 (웹 rough.js baseSpot 과 같음). 둘 다 모르면 null
     */
    fun base(me: LatLng?, center: LatLng?, box: DoubleArray?): Base? {
        if (me != null) {
            val seen = box != null && me.lat in box[0]..box[2] && me.lng in box[1]..box[3]
            if (center == null || seen || Geo.meters(me.lat, me.lng, center.lat, center.lng) < 20_000) return Base(me.lat, me.lng, true)
        }
        return center?.let { Base(it.lat, it.lng, false) }
    }

    private val TRANSIT = Regex("철도|지하철|승강장|정류장|터미널|공항|여객선|항만|역사")

    /** 장소 검색 결과를 정확한 자리에서 다시 줄 세움: 이름이 꼭 맞음 → 20km 안 → 검색어로 시작 → 나머지, 그 안에서 가까운 순 (서버 vworldPlaces 와 같음) */
    fun sortPlaces(list: List<Place2>, query: String, at: LatLng?): List<Place2> {
        if (at == null) return list
        val space = Regex("\\s+")
        val q = query.replace(space, "")
        return list.map { p ->
            val d = Geo.meters(at.lat, at.lng, p.lat, p.lng).toDouble()
            val n = p.name.replace(space, "")
            val r = (if (n == q) 0 else if (d <= 20_000) 1 else if (n.startsWith(q)) 2 else 3) * 2 + (if (TRANSIT.containsMatchIn(p.category.orEmpty())) 0 else 1)
            Triple(p, r, d)
        }.sortedWith(compareBy({ it.second }, { it.third })).map { it.first }
    }
}
