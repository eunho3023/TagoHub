package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.core.TagoResult
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.LocalDate

/**
 * 길찾기 경로의 표 요금: 기차(어른 일반실)와 고속·시외버스(가장 싼 등급), 국토교통부 자료. 웹 trainfare.js 와 같은 규칙.
 * 앞 버스가 늦어 다른 열차로 바뀌면 요금도 바뀌므로 두 역 사이 요금표를 받아 두고, 보일 때마다 지금 열차로 셈
 */
object TrainFare {
    /** [no] 열차 번호, [kind] 열차 종류 → 요금. 고속·시외버스는 [coach] 하나 */
    class Table(val no: Map<String, Int>, val kind: Map<String, Int>, val coach: Int? = null)
    /** [all] 모두 더한 요금(하나라도 모르면 null). [rail]·[coach] 는 표 값(표를 사지 않는 경로이거나 하나라도 모르면 둘 다 null) */
    data class Cost(val all: Int?, val rail: Int?, val coach: Int?) {
        val ticket: Int? get() = if (rail != null && coach != null) rail + coach else null
    }

    /** "서울>부산"(역 이름) 또는 정류장 번호 짝 → 요금표 */
    val known = MutableStateFlow<Map<String, Table>>(emptyMap())
    /** 물어 봤지만 요금이 없던 짝 + 날짜 (다른 날에는 다시 물음) */
    private val none = java.util.Collections.synchronizedSet(HashSet<String>())

    private fun family(kind: String) = if (kind.startsWith("KTX")) "KTX" else kind
    private val paren = Regex("\\(.*?\\)")
    private fun name(n: String) = TrainTimetable.norm(paren.replace(n, ""))
    private fun ticketed(l: TripLeg) = l.train || l.intercity
    private fun keyOf(l: TripLeg) = if (l.train) name(l.boardName) + ">" + name(l.alightName) else "${l.liveStopId}>${l.liveAlightId}"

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
        if (p.legs.none(::ticketed)) return Cost(p.fare, null, null)
        val unknown = Cost(null, null, null)
        val rail = p.legs.filter { it.train }.sumOf { fareIn(tables[keyOf(it)], it.routeNo) ?: return unknown }
        val coach = p.legs.filter { it.intercity }.sumOf { tables[keyOf(it)]?.coach ?: return unknown }
        return Cost(p.groundFare?.plus(rail + coach), rail, coach)
    }

    /** 이름이 같은 역 가운데 타고 내리는 자리에서 가장 가까운 역 (판교는 경기·충남 두 곳) */
    fun stationAt(list: List<TrainStationGeo.Station>, n: String, lat: Double, lng: Double): TrainStationGeo.Station? =
        list.filter { it.served && it.point != null && name(it.name) == name(n) }.minByOrNull { Geo.meters(lat, lng, it.point!!.lat, it.point.lng) }

    /** 길찾기 자료의 정류장 자리에서 가까운 국토교통부 터미널 짝, 가까운 순. 고속(NAEK)·시외(NAI)끼리만. 한 터미널에 번호가 여럿이고 그중 하나에만 요금이 있어(동서울→부산) 10짝까지 */
    fun terminalPairs(rows: Map<String, Pair<Double, Double>>, a: LatLng, z: LatLng, max: Int = 10, near: Double = 400.0): List<Pair<String, String>> {
        fun by(p: LatLng) = rows.entries.filter { it.key.startsWith("NAEK") || it.key.startsWith("NAI") }.map { it.key to Geo.meters(p.lat, p.lng, it.value.first, it.value.second) }.filter { it.second <= near }
        fun exp(id: String) = id.startsWith("NAEK")
        val ends = by(z)
        return by(a).flatMap { x -> ends.filter { it.first != x.first && exp(it.first) == exp(x.first) }.map { y -> (x.first to y.first) to Math.round((x.second + y.second) / 50) } }
            .sortedWith(compareBy({ it.second }, { if (exp(it.first.first)) 0 else 1 }, { it.first.first }, { it.first.second })).take(max).map { it.first }
    }

    /** 두 역 요금표. 요금이 없으면 null, 못 받으면 오류 */
    private suspend fun askTrain(repo: TagoRepository, l: TripLeg, day: LocalDate): Table? {
        val list = TrainStationGeo.stations()
        val a = stationAt(list, l.boardName, l.boardLat ?: return null, l.boardLng ?: return null) ?: return null
        val z = stationAt(list, l.alightName, l.alightLat ?: return null, l.alightLng ?: return null) ?: return null
        // 그날 열차를 주지 않는 날이 있음 → 다음 날 요금으로 (같은 구간·종류면 날마다 같음)
        for (d in listOf(day, day.plusDays(1))) table(ok(repo.trainFares(a.id, z.id, d))).takeIf { it.no.isNotEmpty() }?.let { return it }
        return null
    }

    /** 고속·시외버스: 가까운 터미널 짝부터 요금이 나올 때까지. 시외는 그날 것만 주므로 고른 날이 아니라 오늘 것으로.
     * 한쪽 방향만 자료에 있는 곳이 있어(광주→전주시외) 없으면 반대 방향 요금으로 (2026-12-30 양쪽이 다 있는 9구간은 모두 같았음) */
    private suspend fun askCoach(repo: TagoRepository, l: TripLeg): Table? {
        val a = LatLng(l.boardLat ?: return null, l.boardLng ?: return null); val z = LatLng(l.alightLat ?: return null, l.alightLng ?: return null)
        var failed: Exception? = null
        val pairs = terminalPairs(CoachTerminalGeo.points(), a, z)
        for ((d, r) in pairs + pairs.map { it.second to it.first }) {
            try {
                ok(repo.coachFares(d, r, LocalDate.now(java.time.ZoneId.of("Asia/Seoul")))).mapNotNull { it.prices.firstOrNull()?.second }.minOrNull()?.let { return Table(emptyMap(), emptyMap(), it) }
            } catch (e: NoAnswer) { failed = e }
        }
        failed?.let { throw it }
        return null
    }
    private class NoAnswer : Exception()
    private fun ok(r: TagoResult<List<Trip>>) = (r as? TagoResult.Success)?.data ?: throw NoAnswer()

    /** 경로들의 표 요금을 받음 (받은 것은 다시 묻지 않음, 못 받은 것은 다음에 다시, 없던 것은 다른 날에 다시) */
    suspend fun load(repo: TagoRepository, plans: List<TripPlan>, day: LocalDate) = coroutineScope {
        plans.flatMap { it.legs }.filter(::ticketed).distinctBy(::keyOf).filter { keyOf(it) !in known.value && "${keyOf(it)} $day" !in none }.map { l ->
            async {
                try {
                    val t = if (l.train) askTrain(repo, l, day) else askCoach(repo, l)
                    if (t != null) known.update { it + (keyOf(l) to t) } else none += "${keyOf(l)} $day"
                } catch (e: NoAnswer) { }
            }
        }.awaitAll()
        Unit
    }
}
