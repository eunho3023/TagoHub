package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor

/**
 * 나의 이동 지도의 셈: 타임라인, 많이 다닌 길, 탄 노선·들른 정류장(도감), 같은 구간 견주기, 재생할 길 (웹 tripstats.js 와 같은 규칙).
 * 이 휴대폰에 남긴 기록으로만 셈하고 결과를 저장하거나 보내지 않음 (사용자 요청 2027-01-01)
 */
object TripStats {
    private val KST = ZoneId.of("Asia/Seoul")
    fun dayOf(ms: Long): LocalDate = Instant.ofEpochMilli(ms).atZone(KST).toLocalDate()
    private fun bare(s: String) = s.replace(Regex("\\(.*?\\)"), "").trim()
    private fun trainName(no: String) = no.replace(Regex("\\d.*$"), "").trim().ifEmpty { "기차" }
    private fun nameOf(r: MyTrips.Ride) = if (r.kind == MyTrips.Kind.Train) trainName(r.no) else r.no
    /** 노선 하나를 가르는 열쇠: 다른 도시의 같은 번호는 노선 번호표 앞 글자(JUB·GGB…)로 가름. 기차는 편마다 번호가 달라 종류(KTX…)로 */
    private fun routeKey(r: MyTrips.Ride) = "${r.kind}|${nameOf(r)}|" + if (r.kind == MyTrips.Kind.Train) "" else r.routeId.orEmpty().takeWhile { it in 'A'..'Z' }

    enum class What(val label: String) { Go("출발"), On("승차"), Off("하차"), End("도착") }
    /** [atMs] 를 모르면 null, [sure] 는 직접 적은 때(아니면 예상) */
    data class Step(val atMs: Long?, val what: What, val name: String, val ride: MyTrips.Ride? = null, val sure: Boolean = false)
    fun timeline(t: MyTrips.Trip): List<Step> {
        val end = if (t.sec > 0) t.atMs + t.sec * 1000L else null
        // 고친 기록이나 앞뒤가 맞지 않는 때는 쓰지 않음
        var last = t.atMs - 60_000
        val ok = !t.edited && t.rides.all { r ->
            val a = r.boardMs; val b = r.alightMs
            (a != null && b != null && a >= last && b >= a && (end == null || b <= end + 60_000)).also { if (it) last = b!! }
        }
        return listOf(Step(t.atMs, What.Go, t.from, sure = true)) +
            t.rides.flatMap { r -> listOf(Step(r.boardMs.takeIf { ok }, What.On, r.board, r), Step(r.alightMs.takeIf { ok }, What.Off, r.alight, r)) } +
            Step(end, What.End, t.to, sure = t.real)
    }

    data class Item(val kind: MyTrips.Kind, val name: String, val n: Int, val meters: Long, val lastMs: Long)
    data class Usage(val n: Int, val days: Int, val transfers: Int, val routes: List<Item>, val stops: List<Item>, val month: Pair<YearMonth, Int>?)
    /** 다닌 날·환승, 탄 노선과 타고 내린 곳 (많은 차례), 가장 많이 다닌 달. 예정은 세지 않음 */
    fun usage(list: List<MyTrips.Trip>, now: Long): Usage {
        val went = list.filter { it.atMs <= now }
        val routes = LinkedHashMap<String, Item>(); val stops = LinkedHashMap<String, Item>()
        fun put(m: MutableMap<String, Item>, key: String, kind: MyTrips.Kind, name: String, meters: Int, at: Long) {
            val v = m[key]
            m[key] = if (v == null) Item(kind, name, 1, meters.toLong(), at) else v.copy(n = v.n + 1, meters = v.meters + meters, lastMs = maxOf(v.lastMs, at))
        }
        for (t in went) {
            t.rides.forEach { put(routes, routeKey(it), it.kind, nameOf(it), it.meters, t.atMs) }
            // 같은 정류장에서 갈아탄 것은 한 번 들른 것
            t.rides.flatMap { r -> listOf(r.kind to bare(r.board), r.kind to bare(r.alight)) }.filter { it.second.isNotEmpty() }.distinct().forEach { (k, s) -> put(stops, "$k|$s", k, s, 0, t.atMs) }
        }
        fun top(m: Map<String, Item>) = m.values.sortedWith(compareByDescending<Item> { it.n }.thenByDescending { it.lastMs })
        return Usage(went.size, went.map { dayOf(it.atMs) }.distinct().size, went.sumOf { (it.rides.size - 1).coerceAtLeast(0) }, top(routes), top(stops),
            went.groupingBy { YearMonth.from(dayOf(it.atMs)) }.eachCount().entries.maxWithOrNull(compareBy({ it.value }, { it.key }))?.let { it.key to it.value })
    }

    data class Way(val rides: List<MyTrips.Ride>, val n: Int, val avgSec: Int, val bestSec: Int, val mine: Boolean)
    data class Same(val n: Int, val real: Int, val ways: List<Way>)
    /** 같은 곳에서 같은 곳으로 간 이동을 탄 것마다 견줌. 두 번이 안 되면 null. 걸린 시간을 모르는 것은 뺌 */
    fun sameWay(list: List<MyTrips.Trip>, t: MyTrips.Trip, now: Long): Same? {
        val l = list.filter { it.from == t.from && it.to == t.to && it.atMs <= now && it.sec > 0 }
        if (l.size < 2) return null
        return Same(l.size, l.count { it.real }, l.groupBy { x -> x.rides.joinToString(">") { routeKey(it) } }.values.map { g ->
            Way(g[0].rides.map { it.copy(no = nameOf(it)) }, g.size, (g.sumOf { it.sec.toLong() } / g.size).toInt(), g.minOf { it.sec }, g.any { it.id == t.id })
        }.sortedBy { it.avgSec })
    }

    /** 1년 보기의 마지막 달: 이번 달까지 열두 달. 보던 달이 그보다 앞이면 그 달이 든 열두 달 */
    fun yearEnd(month: YearMonth, now: YearMonth): YearMonth { var e = now; while (month < e.minusMonths(11)) e = e.minusMonths(12); return e }

    // ── 많이 다닌 길 ──
    /** (몇 번부터, 색, 이름) */
    val HEAT = listOf(Triple(1, 0xFF7DB8F0.toInt(), "1번"), Triple(2, 0xFF2F6FD6.toInt(), "2번"), Triple(3, 0xFF7C3AED.toInt(), "3~5번"), Triple(6, 0xFFD6277A.toInt(), "6~10번"), Triple(11, 0xFFA61B1B.toInt(), "11번 이상"))
    fun heatColor(n: Int) = HEAT.last { n >= it.first || it.first == 1 }.second
    data class Hot(val points: List<LatLng>, val n: Int)
    private const val KY = 110_540.0
    /** 횟수를 세는 칸(m). 짧은 길과 긴 길이 같은 도로를 지나도 함께 세게 모두 같은 크기 */
    private const val CELL = 60
    private fun walkAlong(p: List<LatLng>, step: Int): List<LatLng> = buildList {
        add(p[0])
        p.zipWithNext { a, b ->
            val n = maxOf(1, ceil(Geo.meters(a.lat, a.lng, b.lat, b.lng) / step).toInt())
            for (j in 1..n) add(LatLng(a.lat + (b.lat - a.lat) * j / n, a.lng + (b.lng - a.lng) * j / n))
        }
    }
    /** 지나간 횟수로 나눈 선. 같은 길을 오간 것은 합침 (한 칸 옆까지 같은 길로 봄: 오가는 차로). 걷기는 뺌 */
    fun heat(list: List<MyTrips.Trip>): List<Hot> {
        // 똑같은 길로 다닌 이동은 묶어서 한 번만 셈
        val same = list.groupingBy { t -> t.lines.filter { it.kind != MyTrips.Kind.Walk && it.points.size >= 2 }.map { it.points }.toSet() }.eachCount()
        val cells = HashMap<Long, Int>()
        val dy = CELL / KY; val dx = CELL / (111_320 * cos(Math.toRadians(36.0)))
        fun key(y: Int, x: Int) = (y.toLong() shl 32) or (x.toLong() and 0xffffffffL)
        val ways = LinkedHashMap<List<LatLng>, Pair<List<LatLng>, List<Long>>>()
        for ((ps, n) in same) {
            // 이동마다 한 칸은 한 번: 갈아탄 곳이 두 번 다닌 것으로 세어지지 않게
            val mine = HashSet<Long>()
            for (p in ps) {
                val keys = ways.getOrPut(p) { walkAlong(p, CELL).let { way -> way to way.map { key(floor(it.lat / dy).toInt(), floor(it.lng / dx).toInt()) } } }.second
                for (k in keys) for (i in -1..1) for (j in -1..1) mine += key((k shr 32).toInt() + i, k.toInt() + j)
            }
            mine.forEach { cells.merge(it, n, Int::plus) }
        }
        val out = ArrayList<Hot>()
        for ((way, keys) in ways.values) {
            var run = arrayListOf(way[0]); var n0 = 0
            for (i in 1 until way.size) {
                val n = maxOf(cells[keys[i - 1]] ?: 1, cells[keys[i]] ?: 1)
                if (n0 > 0 && heatColor(n0) != heatColor(n)) { out += Hot(run, n0); run = arrayListOf(way[i - 1]); n0 = 0 }
                run += way[i]; n0 = maxOf(n0, n)
            }
            if (run.size > 1) out += Hot(run, n0)
        }
        // 많이 다닌 길이 위에
        return out.sortedBy { it.n }
    }

    // ── 재생 ──
    /** 지나는 차례로 이은 길: 탈것 차례에, 걷는 길은 끝이 가까운 탈것 앞(맨 끝이면 뒤)에 */
    fun ordered(t: MyTrips.Trip): List<LatLng> {
        val rides = t.lines.filter { it.ride >= 0 && it.points.isNotEmpty() }.sortedBy { it.ride }
        val walks = t.lines.filter { it.ride < 0 && it.points.isNotEmpty() }
        if (rides.isEmpty()) return walks.flatMap { it.points }
        fun d(a: LatLng, b: LatLng) = Geo.meters(a.lat, a.lng, b.lat, b.lng)
        val slot = walks.groupBy { w -> (0..rides.size).minByOrNull { i -> if (i < rides.size) d(w.points.last(), rides[i].points.first()) else d(w.points.first(), rides.last().points.last()) }!! }
        return (0..rides.size).flatMap { i -> slot[i].orEmpty().flatMap { it.points } + (rides.getOrNull(i)?.points ?: emptyList()) }
    }
    /** 0~1 에서의 자리. 선이 없으면 null */
    fun replayPath(t: MyTrips.Trip): ((Double) -> LatLng)? {
        val p = ordered(t)
        if (p.size < 2) return null
        val at = DoubleArray(p.size)
        for (i in 1 until p.size) at[i] = at[i - 1] + Geo.meters(p[i - 1].lat, p[i - 1].lng, p[i].lat, p[i].lng)
        if (at.last() <= 0) return null
        return { f ->
            val m = f.coerceIn(0.0, 1.0) * at.last()
            val b = at.indexOfFirst { it >= m }.coerceAtLeast(1)
            val s = if (at[b] > at[b - 1]) (m - at[b - 1]) / (at[b] - at[b - 1]) else 0.0
            LatLng(p[b - 1].lat + (p[b].lat - p[b - 1].lat) * s, p[b - 1].lng + (p[b].lng - p[b - 1].lng) * s)
        }
    }
    /** 이동 하나를 보이는 시간(ms): 하루치가 40초를 넘지 않게 */
    fun replayMs(n: Int) = minOf(6000L, 40_000L / n.coerceAtLeast(1))
}
