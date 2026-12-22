package com.eunho.tagohub.core

/**
 * "대전시청" → 대전의 "시청": 검색어 앞이 지역 이름이면 (도시코드, 나머지).
 * 정류장 이름에는 지역이 안 붙어 있어 대전시청·울산시청·포항시청이 0건이었음 (2026-12-23). 웹 busdata.js cityPrefix 와 같은 규칙
 */
object CityPrefix {
    private val TAIL = Regex("(특별자치시|특별자치도|특별시|광역시|시|군)$")
    private val HEAD = Regex("^(특별자치|광역|특별)(?=[시도])")

    /** key: 공백을 뺀 검색어, names: 도시코드 → "경기도 광주시" */
    fun parts(key: String, names: Map<String, String>): List<Pair<String, String>> = names.mapNotNull { (code, full) ->
        val short = full.substringAfterLast(' ').replace(TAIL, "")
        if (short.length < 2 || !key.startsWith(short)) return@mapNotNull null
        key.removePrefix(short).replace(HEAD, "").takeIf { it.length >= 2 }?.let { code to it }
    }
}
