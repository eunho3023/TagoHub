package com.eunho.tagohub.data

import kotlin.math.cos

/**
 * 교통방송 TBN 주파수 (2026-12-18 사용자 "주파수 표시랑 TBN 앱 여는 단추"). 자료는 [TbnData] (pipeline/build_tbn.py:
 * TBN 누리집 방송국 대표 주파수 + 공공데이터포털 지역별 라디오 주파수). 방송을 앱 안에서 트는 것은 TBN 허락 전이라 하지 않음.
 * 웹 site/js/radio.js 와 같음
 */
object Tbn {
    /** TBN 공식 앱 (한국도로교통공단) */
    const val PACKAGE = "com.mtelo.tbn"

    /** [mhz] 가 [main] 과 다르면 그 지역 중계 주파수 */
    data class Near(val name: String, val main: Double, val areaCode: Int, val mhz: Double) {
        val relay get() = mhz != main
    }

    fun near(lat: Double, lng: Double): Near? {
        if (!lat.isFinite() || !lng.isFinite()) return null
        val c = cos(Math.toRadians(lat))
        val p = TbnData.points.minByOrNull { val dy = it.lat - lat; val dx = (it.lng - lng) * c; dx * dx + dy * dy } ?: return null
        val s = TbnData.stations[p.station]
        return Near(s.name, s.mhz, s.areaCode, p.mhz)
    }

    fun fm(mhz: Double) = "FM %.1f".format(java.util.Locale.ROOT, mhz)
    fun webUrl(areaCode: Int) = "https://www.tbn.or.kr/main.tbn?area_code=$areaCode"
}
