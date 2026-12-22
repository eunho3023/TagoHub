package com.eunho.tagohub.data

/**
 * 광고가 들어가는 앱에서 끄는 기능 (웹은 광고가 없어 그대로). 2026-12-09
 * - 카카오모빌리티 길찾기 API: 상업적 목적이면 무료 한도 안이라도 사전 제휴 계약이 필요.
 *   자동차 길찾기·길 안내는 공공 자료([CarRouter])로만 해서 이 값과 관계없이 켜져 있음 (2026-12-22)
 * - 주변 주유소(가격): 오피넷(한국석유공사) 자료로 수익을 얻으면 사전 협의·허락이 필요
 * 제휴·허락을 받으면 true 로 켬.
 */
object AdTerms {
    const val KAKAO_DRIVE = false
    const val GAS_STATIONS = false

    /** 장소 분류 코드 중 앱에서 보여 줄 것 (주유소 OL7 은 GAS_STATIONS 일 때만) */
    fun categoryShown(code: String): Boolean = code != "OL7" || GAS_STATIONS
}
