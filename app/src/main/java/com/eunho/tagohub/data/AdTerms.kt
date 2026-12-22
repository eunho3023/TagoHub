package com.eunho.tagohub.data

/**
 * 광고가 들어가는 앱에서 끄는 기능 (웹은 광고가 없어 그대로). 2026-12-09
 * - 주변 주유소(가격): 오피넷(한국석유공사) 자료로 수익을 얻으면 사전 협의·허락이 필요
 * 허락을 받으면 true 로 켬.
 */
object AdTerms {
    const val GAS_STATIONS = false

    /** 장소 분류 코드 중 앱에서 보여 줄 것 (주유소 OL7 은 GAS_STATIONS 일 때만) */
    fun categoryShown(code: String): Boolean = code != "OL7" || GAS_STATIONS
}
