package com.eunho.tagohub.data

import com.eunho.tagohub.core.naturalOrder

/** 노선 번호 검색어: 「임실 201」·「임실201번」·「201 임실」처럼 지역을 함께 적은 것과 결과 차례 (웹 busdata.js splitRoute·rankRoutes 와 같음) */
object RouteQuery {
    /** [cities]: 적은 지역의 도시 코드, 지역이 없으면 null */
    data class Want(val no: String, val cities: Set<String>?, val raw: String) {
        private fun key(s: String) = s.replace(" ", "")
        fun whole(routeNo: String) = key(routeNo).equals(key(raw), true)
        fun exact(routeNo: String) = key(routeNo).equals(key(no), true) || whole(routeNo)
        fun inRegion(cityCode: String) = cities == null || cityCode in cities || Gyeonggi.isGyeonggiCity(cityCode) && gyeonggi
        /** 경기 시군을 적음 (경기 노선은 어느 시군인지 몰라 경기 전체에서 찾음) */
        val gyeonggi get() = cities?.any(Gyeonggi::isGyeonggiCity) == true
    }

    private val SHORT = mapOf("전북" to "전라북", "전남" to "전라남", "경북" to "경상북", "경남" to "경상남", "충북" to "충청북", "충남" to "충청남")
    private val BEON = Regex("([0-9A-Za-z])\\s*(번\\s*버스|번|버스)$")
    private val WORD = Regex("[가-힣]{2,}")
    private val GLUED = Regex("^([가-힣]{2,})(\\d.*)$")
    private fun bare(s: String) = s.trim().replace(BEON, "$1")

    fun split(query: String, names: Map<String, String>): Want {
        val raw = bare(query)
        fun inside(l: Map<String, List<String>>, word: String) = (SHORT[word] ?: word).let { key -> l.filterValues { parts -> parts.any { it.startsWith(key) } } }
        val (words, left) = raw.split(Regex("\\s+")).partition(WORD::matches)
        var no = left.joinToString(" ")
        val full = no   // 「대구 달성6」은 번호가 「달성6」
        var hit = words.fold(names.mapValues { it.value.split(' ') }, ::inside)
        // 붙여 쓴 것 (「임실201」). 지역이 아니면(「강남03」·「급행1」) 번호의 일부
        val glued = GLUED.find(no)?.destructured?.let { (w, n) -> inside(hit, w).takeIf { it.isNotEmpty() }?.let { n to it } }
        if (glued != null) { no = glued.first; hit = glued.second }
        return if (words.isEmpty() && glued == null || hit.isEmpty() || no.isBlank()) Want(raw, null, raw) else Want(bare(no), hit.keys.toSet(), if (glued != null) full else raw)
    }

    /**
     * 적은 말과 번호가 통째로 같은 것(「수성5」·「나주160」은 지역 이름이 든 번호) → 적은 지역 → 번호가 똑같은 것 →
     * 가까이 지나는 것([near]: 노선 id, TagoIds.legacy) → [rank] → 짧은 번호. 적은 지역에 똑같은 번호가 있으면 그 지역 것만
     */
    fun sort(list: List<BusRoute>, want: Want, near: Set<String>, rank: (BusRoute) -> Int = { 0 }): List<BusRoute> {
        val only = want.cities != null && list.any { want.inRegion(it.cityCode) && want.exact(it.routeNo) }
        return (if (only) list.filter { want.inRegion(it.cityCode) || want.whole(it.routeNo) } else list).sortedWith(
            compareBy<BusRoute>({ !want.whole(it.routeNo) }, { !want.inRegion(it.cityCode) }, { !want.exact(it.routeNo) }, { TagoIds.legacy(it.routeId) !in near }, rank, { it.routeNo.length }).thenBy(naturalOrder) { it.routeNo },
        )
    }

    /** 목록이 넘칠 때 안내 */
    fun more(all: Int, shown: Int): String? = if (all > shown) "가까운 것부터 ${shown}개만 보여요 (모두 ${all}개). 「임실 201」처럼 지역을 함께 적으면 그 지역 것만 나와요." else null
}
