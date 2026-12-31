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
    /** 노선·정류장 번호표에서 지역. 경기(GGB)·교통안전공단(TSB)은 여러 시군이 함께 써서 뒤의 세 숫자까지 */
    private val AREA = Regex("^(?:GGB|TSB)\\d{3}|^[A-Z]+")
    private fun area(id: String?) = AREA.find(id.orEmpty())?.value.orEmpty()
    private fun nameOf(r: MyTrips.Ride) = if (r.kind == MyTrips.Kind.Train) trainName(r.no) else r.no
    /** 노선 하나를 가르는 열쇠: 다른 도시의 같은 번호는 노선 번호표 앞 글자(JUB·GGB…)로 가름. 기차는 편마다 번호가 달라 종류(KTX…)로 */
    private fun routeKey(r: MyTrips.Ride) = "${r.kind}|${nameOf(r)}|" + if (r.kind == MyTrips.Kind.Train) "" else area(r.routeId)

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

    // ── 노선 완주율, 안 타 본 노선 ──
    /** 이름이 바뀐 역: 길찾기 자료의 옛 이름 → 노선 자료의 이름 */
    private val OLD = mapOf("당고개" to "불암산", "뚝섬유원지" to "자양", "화전" to "한국항공대", "서구청" to "서해구청", "큰고개" to "동구청", "성당못" to "서부정류장", "이수" to "총신대입구", "총신대입구" to "이수")
    private val MARKS = Regex("[\\s.·,]")
    private fun station(s: String) = StationName.norm(s).replace(MARKS, "")
    private fun plain(s: String) = bare(s).replace(MARKS, "")
    private const val SPOT_M = 500
    private const val TRIM = 6
    /** 탄 구간 찾기: 길찾기 자료와 노선 자료의 정류장 이름이 조금 달라도(「합정역」·「합정역1번출구」) 가운데 정류장들로 맞춤 */
    fun locate(stops: List<RouteStop>, names: List<String>): Pair<Int, Int>? {
        MyTrips.findCut(stops, names)?.let { return it }
        val s = stops.map { it.copy(name = plain(it.name)) }; val n = names.map(::plain)
        for (k in 0..minOf(TRIM, n.size - 2)) for (a in 0..k) {
            val mid = n.subList(a, n.size - (k - a)); val c = MyTrips.findCut(s, mid) ?: continue
            // 덜어 냈을 때는 정류장 수가 맞아야 하고, 덜어 낸 만큼 앞뒤로 늘림
            if (k > 0 && kotlin.math.abs(MyTrips.cut(s, c.first, c.second)!!.size - mid.size) > 1) continue
            val i = c.first - a; val j = c.second + k - a
            if (i >= 0 && j < stops.size) return i to j
        }
        return null
    }
    /** 자료에서 찾은 노선: 기점·종점(모르면 null)과 정류장 차례 */
    class RouteBook(val start: String?, val end: String?, val stops: List<RouteStop>)
    /** [from]·[to] 는 지하철이면 null. [got]/[all]: 지나간 정류장·역 */
    data class Done(val kind: MyTrips.Kind, val no: String, val from: String?, val to: String?, val got: Int, val all: Int, val n: Int) {
        /** 다 지났을 때만 100 */
        val percent get() = 100 * got / all
    }
    data class Spot(val name: String, val n: Int, val at: List<RouteStop>)
    private class Place(val name: String, val lat: Double, val lng: Double) { var n = 0; val at = LinkedHashMap<String, RouteStop>() }
    /** [unknown]: 정류장 차례를 모르는 노선 번호 */
    data class Progress(val rows: List<Done>, val unknown: List<String>, val stops: List<Spot>)
    private class Seen(val kind: MyTrips.Kind, val no: String, val from: String?, val to: String?, val all: Int) { val got = HashSet<Any>(); var n = 0 }

    /** 노선마다 지나간 정류장 (많이 지난 차례), 자주 타고 내린 정류장. 예정은 세지 않음. [routes] 의 열쇠는 TagoIds.legacy */
    fun progress(list: List<MyTrips.Trip>, routes: Map<String, RouteBook>, lineOf: (String) -> RideLines.Line?, now: Long): Progress {
        val by = LinkedHashMap<String, Seen>(); val unknown = LinkedHashSet<String>()
        val places = ArrayList<Place>()
        for (t in list) {
            if (t.atMs > now) continue
            val here = LinkedHashSet<Place>()
            for (r in t.rides) {
                val names = if (r.stops.size > 1) r.stops else listOf(r.board, r.alight)
                if (r.kind == MyTrips.Kind.Subway) {
                    val l = lineOf(r.no)
                    if (l == null) { unknown += r.no.ifBlank { r.kind.label }; continue }
                    val all = l.stations.map { station(it.name) }.toSet()
                    val v = by.getOrPut("S|" + l.name) { Seen(r.kind, l.name, null, null, all.size) }
                    v.n++
                    names.mapNotNullTo(v.got) { x -> station(x).let { s -> listOf(s, OLD[s]).firstOrNull { it != null && it in all } } }
                } else if (r.kind == MyTrips.Kind.Bus && !r.no.startsWith("시외·고속")) {   // 고속·시외버스는 정류장이 두어 곳뿐이라 세지 않음
                    val id = r.routeId?.let(TagoIds::legacy)
                    val b = id?.let { routes[it] }
                    val cut = b?.let { locate(it.stops, names) }
                    // 노선이 바뀌어 탔던 정류장이 없으면 셀 수 없음
                    if (b == null || cut == null) { unknown += r.no.ifBlank { r.kind.label }; continue }
                    val v = by.getOrPut(id) { Seen(r.kind, r.no, b.start ?: b.stops.first().name, b.end ?: b.stops.last().name, b.stops.size) }
                    v.n++
                    MyTrips.cut(b.stops, cut.first, cut.second)?.let { v.got.addAll(it) }
                    // 순환 노선의 기점과 종점은 같은 곳
                    if (MyTrips.isLoop(b.stops) && (0 in v.got || b.stops.lastIndex in v.got)) { v.got += 0; v.got += b.stops.lastIndex }
                    for (i in listOf(cut.first, cut.second)) {
                        val s = b.stops[i]
                        val lat = s.lat ?: continue; val lng = s.lng ?: continue
                        if (s.nodeId.startsWith("x:")) continue
                        // 길 건너편은 한 곳으로, 이름만 같은 먼 정류장은 따로
                        val p = places.firstOrNull { it.name == bare(s.name) && Geo.meters(it.lat, it.lng, lat, lng) < SPOT_M }
                            ?: Place(bare(s.name), lat, lng).also { places += it }
                        here += p; p.at[s.nodeId] = s
                    }
                }
            }
            here.forEach { it.n++ }
        }
        return Progress(
            by.values.filter { it.got.isNotEmpty() }.map { Done(it.kind, it.no, it.from, it.to, it.got.size, it.all, it.n) }.sortedWith(compareByDescending<Done> { it.got.toDouble() / it.all }.thenByDescending { it.n }),
            unknown.toList(), places.sortedByDescending { it.n }.map { Spot(it.name, it.n, it.at.values.toList()) },
        )
    }

    data class Untried(val all: Int, val left: List<String>)
    /** 정류장에 서는 노선 가운데 안 타 본 번호. 같은 번호의 갈래는 하나로, 하나라도 타 봤으면 타 본 것 */
    fun untried(list: List<MyTrips.Trip>, at: List<BusRoute>, now: Long): Untried {
        val rides = list.filter { it.atMs <= now }.flatMap { it.rides }.filter { it.kind == MyTrips.Kind.Bus }
        val ids = rides.mapNotNull { r -> r.routeId?.let(TagoIds::legacy) }.toSet(); val nos = rides.map { area(it.routeId) + "|" + bare(it.no) }.toSet()
        val by = at.filter { it.routeNo.isNotBlank() }.groupBy { bare(it.routeNo) }
        return Untried(by.size, by.filter { (no, l) -> l.none { TagoIds.legacy(it.routeId) in ids || area(it.routeId) + "|" + no in nos } }.keys
            .sortedWith(compareBy({ it.takeWhile(Char::isDigit).toIntOrNull() ?: Int.MAX_VALUE }, { it })))
    }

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
