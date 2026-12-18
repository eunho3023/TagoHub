package com.eunho.tagohub.data

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * 대중교통 길찾기 요금 어림 (교통카드 성인, 원). 웹 site/js/transitfare.js 와 같은 표·규칙.
 * 노선분류는 국가교통DB GTFS 부속 자료(route_cate), 요금은 지자체·운영기관 공지로 확인한 것만.
 * 모르는 노선이 하나라도 있거나 권역이 섞이면 null (요금을 보이지 않음).
 */
object TransitFare {
    class Ride(val subway: Boolean, val name: String, val cate: String, val kind: Int, val meters: Int)

    /** 서울 2023-08-12 · 경기 2025-10-25 · 인천 2023-10-07 · 대구 2024-01-13 · 부산 · 대전 (교통카드 성인) */
    val BUS = mapOf(
        "1100_1" to 1500, "1100_2" to 1500, "1100_3" to 1400, "1100_4" to 3000, "1100_5" to 2500, "1100_6" to 1200,
        "3100_01" to 1650, "3100_02" to 2650, "3100_03" to 3200,
        "2300_01" to 1500, "2300_02" to 1200,
        "2200_1" to 1950, "2200_3" to 1500, "2200_4" to 1500, "2200_5" to 1500,
        "2100_1" to 1550,
        "2500_02" to 1500,
    )
    private val WIDE = setOf("1100_4", "3100_03")
    private val CAPITAL = setOf("1100", "3100", "2300")
    private val CAPITAL_LINES = listOf("서울1호선", "서울2호선", "서울3호선", "서울4호선", "서울5호선", "서울6호선", "서울7호선", "서울8호선", "서울9호선",
        "경의중앙선", "경춘선", "경강선", "수인분당선", "공항철도", "서해선", "신림선", "우이신설경전철", "김포도시철도", "인천1호선", "인천2호선")
    /** 지하철 노선 이름 → (권역, 10km 이하, 10km 넘을 때). 수도권 전철 기본 1,550 (2025-06-28) */
    val SUBWAY: Map<String, Triple<String, Int, Int>> = CAPITAL_LINES.associateWith { Triple("capital", 1550, 1550) } +
        listOf("부산1호선", "부산2호선", "부산3호선", "부산4호선").associateWith { Triple("2100", 1600, 1800) } +
        listOf("대구1호선", "대구2호선", "대구3호선").associateWith { Triple("2200", 1500, 1500) } +
        mapOf("대전1호선" to Triple("2500", 1550, 1650))

    /** 수도권 거리 추가: free km 까지 기본, 50km 까지 5km마다 100원, 그 뒤 8km마다 100원 */
    fun capitalExtra(km: Double, free: Int = 10): Int {
        if (km <= free) return 0
        val mid = max(0.0, min(km, 50.0) - free)
        val far = max(0.0, km - max(50, free))
        return ceil(mid / 5).toInt() * 100 + ceil(far / 8).toInt() * 100
    }

    fun fareOf(rides: List<Ride>): Int? {
        if (rides.isEmpty()) return null
        var area: String? = null; var base = 0; var wide = false; var km = 0.0
        for (s in rides) {
            val a: String; val f: Int
            if (s.subway) {
                val t = SUBWAY[s.name] ?: return null
                a = t.first; f = if (s.meters > 10000) t.third else t.second
            } else {
                f = BUS[s.cate] ?: return null
                if (s.kind != 0) return null
                val region = s.cate.substringBefore("_")
                a = if (region in CAPITAL) "capital" else region
                if (s.cate in WIDE) wide = true
            }
            if (area != null && area != a) return null
            area = a
            base = max(base, f)
            km += s.meters / 1000.0
        }
        if (area != "capital") return base
        if (rides.size == 1 && !rides[0].subway) return base
        return base + capitalExtra(km, if (wide) 30 else 10)
    }
}
