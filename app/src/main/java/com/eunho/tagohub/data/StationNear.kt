package com.eunho.tagohub.data

/** 지도에서 고른 곳 이름이 그 역인지 (웹 site/js/placestations.js namesStation 과 같음) */
object StationNear {
    private val PAREN = Regex("\\([^)]*\\)")

    /** [place] 에 [station] 이 "OO역"으로 들었는지: "서울역 1번출구"·"전주역"은 맞고 "동전주역"·"전주시청"은 아님 */
    fun names(place: String?, station: String): Boolean {
        val n = station.replace(PAREN, "").replace(" ", "").removeSuffix("역")
        return n.isNotEmpty() && Regex("(^|[^가-힣])" + Regex.escape(n) + "역").containsMatchIn(place.orEmpty().replace(PAREN, ""))
    }
}
