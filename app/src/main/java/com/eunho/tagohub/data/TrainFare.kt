package com.eunho.tagohub.data

import com.eunho.tagohub.core.TagoResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.LocalDate

/**
 * 길찾기 경로의 기차 요금 (어른 일반실, 국토교통부 열차정보). 웹 trainfare.js 와 같은 규칙.
 * 앞 버스가 늦어 다른 열차로 바뀌면 요금도 바뀌므로 두 역 사이 요금표를 받아 두고, 보일 때마다 지금 열차로 셈
 */
object TrainFare {
    class Table(val no: Map<String, Int>, val kind: Map<String, Int>)
    /** [all] 모두 더한 요금(하나라도 모르면 null), [rail] 기차 요금만(기차가 없거나 모르면 null) */
    data class Cost(val all: Int?, val rail: Int?)

    /** "서울>부산" → 요금표 */
    val known = MutableStateFlow<Map<String, Table>>(emptyMap())

    private fun family(kind: String) = if (kind.startsWith("KTX")) "KTX" else kind
    private fun pairOf(l: TripLeg) = TrainTimetable.norm(l.boardName) + ">" + TrainTimetable.norm(l.alightName)

    fun table(trips: List<Trip>): Table {
        val no = HashMap<String, Int>(); val kind = HashMap<String, Int>()
        for (t in trips) {
            val won = t.prices.firstOrNull()?.second ?: continue
            t.number?.let { no[it] = won }
            for (k in setOf(t.kind, family(t.kind))) kind[k] = minOf(kind[k] ?: Int.MAX_VALUE, won)
        }
        return Table(no, kind)
    }

    /** "KTX-산천 101" 의 요금: 그 열차, 없으면 같은 종류의 가장 싼 요금 */
    fun fareIn(t: Table?, label: String): Int? {
        val kind = label.substringBeforeLast(' ')
        return t?.no?.get(label.substringAfterLast(' ')) ?: t?.kind?.get(kind) ?: t?.kind?.get(family(kind))
    }

    fun cost(p: TripPlan, tables: Map<String, Table> = known.value): Cost {
        val trains = p.legs.filter { it.train }
        if (trains.isEmpty()) return Cost(p.fare, null)
        val won = trains.map { fareIn(tables[pairOf(it)], it.routeNo) ?: return Cost(null, null) }.sum()
        return Cost(p.groundFare?.plus(won), won)
    }

    /** 경로들이 타는 두 역의 요금표를 받음 (받은 것은 다시 묻지 않음, 못 받은 것은 다음에 다시) */
    suspend fun load(repo: TagoRepository, plans: List<TripPlan>, day: LocalDate) {
        val want = plans.flatMap { it.legs }.filter { it.train }.map(::pairOf).distinct().filter { it !in known.value }
        if (want.isEmpty()) return
        val stations = (repo.trainStationsAll() as? TagoResult.Success)?.data ?: return
        fun id(n: String) = stations.firstOrNull { TrainTimetable.norm(it.name) == n }?.id
        for (k in want) {
            val a = id(k.substringBefore('>')) ?: continue
            val z = id(k.substringAfter('>')) ?: continue
            // 그날 열차를 주지 않는 날이 있음 → 다음 날 요금으로 (같은 구간·종류면 날마다 같음)
            for (d in listOf(day, day.plusDays(1))) {
                val t = table((repo.trainTrips(a, z, d, null) as? TagoResult.Success)?.data ?: break)
                if (t.no.isNotEmpty() || d != day) known.update { it + (k to t) }
                if (t.no.isNotEmpty()) break
            }
        }
    }
}
