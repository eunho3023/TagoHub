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
    data class Base(val lat: Double, val lng: Double, val mine: Boolean, val label: String? = null) {
        /** "○○에서 가까운 순" 의 ○○ */
        val name: String get() = label ?: if (mine) "내 위치" else "지도 가운데"
    }

    /**
     * 검색 결과를 가까운 순으로 세울 자리: 「내 위치 중심」이면 내 위치(모르면 지도 가운데), 「지도 중심」([map])이면 지도 가운데(모르면 내 위치).
     * 웹 rough.js baseSpot 과 같음, 둘 다 모르면 null (2026-12-23 사용자가 고르게, [SearchBase])
     */
    fun base(me: LatLng?, center: LatLng?, map: Boolean = false): Base? {
        val mine = me?.let { Base(it.lat, it.lng, true) }
        val mid = center?.let { Base(it.lat, it.lng, false) }
        return if (map) mid ?: mine else mine ?: mid
    }

    /**
     * 길찾기에서 곳을 고를 때 가까운 순의 기준: 도착·경유([pickingOrigin] 아님)는 정해 둔 출발에서 가까운 순
     * (전주역에서 떠나며 "전북대학교"를 찾으면 익산 캠퍼스가 먼저 나왔음, 2026-12-24). 「지도 중심」([map])을 골랐으면 그대로.
     * 출발을 고를 때는 내 위치, 모르면 정해 둔 도착. 웹 rough.js tripSpot 과 같음. 기기 안에서 줄 세우기에만 쓰고 서버로 보내지 않음
     */
    fun trip(base: Base?, map: Boolean, pickingOrigin: Boolean, from: Pair<String, LatLng>?, to: Pair<String, LatLng>?): Base? {
        fun named(p: Pair<String, LatLng>?, what: String) =
            p?.takeIf { it.first != "내 위치" }?.let { Base(it.second.lat, it.second.lng, false, "$what 「${it.first}」") }
        return when {
            map -> base
            !pickingOrigin -> named(from, "출발") ?: base
            base?.mine == true -> base
            else -> named(to, "도착") ?: base
        }
    }

    /** 흔한 말: 이름이 꼭 "약국"인 210km 밖 가게가 가까운 약국보다 먼저 나오지 않게 (2026-12-23) */
    private val COMMON = Regex("^(약국|병원|의원|치과|한의원|내과|카페|편의점|은행|마트|식당|음식점|주유소|주차장|미용실|빵집|학교|도서관|공원|화장실|호텔|모텔)$")
    private val TRANSIT = Regex("철도|지하철|승강장|정류장|터미널|공항|여객선|항만|역사")

    /** 찾는 곳에 딸린 자리: 검색어에 없으면 그곳 자체보다 뒤로 */
    private val PART = Regex("(번 ?출구|정문|후문|주차장|ATM|365코너|금연구역|흡연구역|충전소)$")

    /** 장소 검색 결과를 정확한 자리에서 다시 줄 세움: 이름이 꼭 맞음 → 20km 안 → 검색어로 시작 → 나머지, 그 안에서 가까운 순.
     * 20km 안에서는 검색어로 시작하지 않는 이름은 1km, 딸린 자리(주차장·출구)는 3km 더 먼 것으로 침 (웹 rough.js 와 같음) */
    fun sortPlaces(list: List<Place2>, query: String, at: LatLng?): List<Place2> {
        if (at == null) return list
        val space = Regex("\\s+")
        val q = query.replace(space, "")
        return list.map { p ->
            val d = Geo.meters(at.lat, at.lng, p.lat, p.lng).toDouble()
            val n = p.name.replace(space, "")
            val r = (if (n == q && (d <= 20_000 || !COMMON.matches(q))) 0 else if (d <= 20_000) 1 else if (n.startsWith(q)) 2 else 3) * 2 + (if (TRANSIT.containsMatchIn(p.category.orEmpty())) 0 else 1)
            Triple(p, r, d + (if (n.startsWith(q)) 0 else 1000) + (if (PART.containsMatchIn(n) && !PART.containsMatchIn(q)) 3000 else 0))
        }.sortedWith(compareBy({ it.second }, { it.third })).map { it.first }
    }
}
