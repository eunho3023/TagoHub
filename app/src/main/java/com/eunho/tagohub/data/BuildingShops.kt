package com.eunho.tagohub.data

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlin.math.hypot
import kotlin.math.round

/**
 * 건물 가게 (소상공인시장진흥공단 상가정보, 2026-12-16 사용자 요청 "건물 하나에 여러 가게").
 * - 장소 카드: 누른 자리 건물의 가게를 층별로 ([PublicGeo.here])
 * - 지도 "건물 가게" 층: 건물마다 점 하나에 가게 수, 누르면 층별 목록 ([PublicGeo.buildings], 0.002도 칸)
 * 웹 site/js/shops.js·stores.js 와 같은 모양
 */
object BuildingShops {
    const val LAYER = "bldg_shops"

    /** 이보다 넓게 보이면(약 1km) 받지 않음: 칸이 너무 많아짐 */
    const val MAX_SPAN = 0.009
    private const val MAX_CELLS = 20

    /** 상가정보 층 값 → 차례 (지하는 음수, 모르면 null): "B1"·"지하1"·"지1"·"-1" → -1, "2"·"2층" → 2 */
    fun floorOrder(f: String?): Int? {
        val t = f.orEmpty().replace(Regex("""\s|층"""), "")
        if (t.isEmpty()) return null
        Regex("""^(?:B|b|지하|지|-)(\d+)$""").matchEntire(t)?.let { m -> return -(m.groupValues[1].toIntOrNull()?.takeIf { it > 0 } ?: 1) }
        return t.toIntOrNull()?.takeIf { t.all(Char::isDigit) }
    }

    fun floorName(n: Int?): String = when {
        n == null -> "층 정보 없음"
        n < 0 -> "지하 ${-n}층"
        n == 0 -> "지상"
        else -> "${n}층"
    }

    /** 층별 [층 이름 to 가게들] (지하부터 위로, 층 모르는 가게는 맨 뒤) */
    fun floorGroups(list: List<PublicGeo.Shop>): List<Pair<String, List<PublicGeo.Shop>>> =
        list.groupBy { floorOrder(it.floor) }.entries
            .sortedWith(compareBy<Map.Entry<Int?, List<PublicGeo.Shop>>> { it.key == null }.thenBy { it.key ?: 0 })
            .map { floorName(it.key) to it.value }

    /** 화면(s,w,n,e)에 걸친 0.002도 칸 가운데들, 화면 가운데 칸부터 */
    fun cellsIn(s: Double, w: Double, n: Double, e: Double): List<Pair<Double, Double>> {
        val cla = (s + n) / 2
        val clo = (w + e) / 2
        val out = ArrayList<Pair<Double, Double>>()
        for (a in round(s * 500).toInt()..round(n * 500).toInt()) for (o in round(w * 500).toInt()..round(e * 500).toInt()) out += a / 500.0 to o / 500.0
        return out.sortedBy { hypot(it.first - cla, it.second - clo) }.take(MAX_CELLS)
    }

    /** 지도 점 (id = "bldg_shops:<가게 수>:<건물관리번호>", 가게 수는 VWorldCanvas 배지 글자) */
    fun feature(b: PublicGeo.Bldg): ItsRoadFeature = ItsRoadFeature(
        "$LAYER:${b.count}:${b.key}", LAYER, b.name ?: b.address ?: "건물",
        listOfNotNull(b.address?.takeIf { b.name != null }, "입주 ${b.count}곳" + if (b.top.isNotEmpty()) ": " + b.top.joinToString(" · ") + if (b.count > b.top.size) " 외" else "" else "")
            .joinToString("\n"),
        b.lat, b.lng,
    )

    fun keyOf(f: ItsRoadFeature): String? = f.id.split(':').getOrNull(2)

    /** 화면 범위의 건물 점 (넓게 보면 없음) */
    suspend fun features(s: Double, w: Double, n: Double, e: Double): List<ItsRoadFeature> {
        if (n - s > MAX_SPAN * 1.6 || e - w > MAX_SPAN * 2) return emptyList()
        val got = coroutineScope { cellsIn(s, w, n, e).map { (a, o) -> async { PublicGeo.buildings(a, o) } }.awaitAll() }
        // 이웃 칸에 같은 건물이 겹치면 가게를 더 많이 센 쪽
        return got.flatten().groupBy { it.key }.values.map { v -> v.maxBy { it.count } }.map(::feature)
    }
}
