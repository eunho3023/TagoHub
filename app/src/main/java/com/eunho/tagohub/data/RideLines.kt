package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.core.MiniJson
import kotlin.math.max

/**
 * 나의 이동 지도에 직접 넣기: 지하철 노선마다 역 차례와 역 사이 선로 (웹 ridelines.js 와 같은 규칙).
 *  - 수도권 노선 subway_lines.json, 부산·대구·대전·광주·김해·양산 metro_trains.tsv·metro_paths.tsv
 *  - 나머지(인천·김포·용인·의정부·대경선·동해선)는 역 목록 subway_stations.tsv 의 자리를 가장 짧게 이어 차례를 정하고, 선로는 transit_sub.json 에서 찾음
 */
object RideLines {
    class Line(val key: String, val name: String, val stations: List<SubRide.Station>, val edges: List<Pair<Int, Int>>, private val tracks: List<List<LatLng>?>) {
        /** 역 [i] → [j] 선로 (모르면 두 역을 곧게) */
        fun path(i: Int, j: Int): List<LatLng> {
            val e = edges.indexOfFirst { (a, b) -> (a == i && b == j) || (a == j && b == i) }
            val t = tracks.getOrNull(e)?.takeIf { it.size >= 2 } ?: return listOf(stations[i].at, stations[j].at)
            return if (edges[e].first == i) t else t.asReversed()
        }
        /** 역 차례 → 선로를 따라가는 점들 */
        fun path(idx: List<Int>): List<LatLng> = idx.zipWithNext().flatMapIndexed { k, (i, j) -> path(i, j).drop(if (k > 0) 1 else 0) }
        internal val len by lazy { edges.map { (i, j) -> Shapes.length(path(i, j)) } }
        /** 역 → (다음 역, 이음 번호) */
        internal val adj by lazy {
            val one = ONE_WAY[name].orEmpty().zipWithNext()
            fun pass(i: Int, j: Int) = (stations[j].name to stations[i].name) !in one
            List(stations.size) { ArrayList<Pair<Int, Int>>() }.also { t ->
                edges.forEachIndexed { e, (i, j) -> if (pass(i, j)) t[i] += j to e; if (pass(j, i)) t[j] += i to e }
            }
        }
    }

    /** 한쪽으로만 도는 곳 (6호선 응암순환) */
    private val ONE_WAY = mapOf("6호선" to listOf("응암", "역촌", "불광", "독바위", "연신내", "구산", "응암"))
    /** 역 목록에만 있는 노선: 자료 이름 → 보일 이름 */
    private val OTHER = listOf("인천1호선" to "인천 1호선", "인천2호선" to "인천 2호선", "김포골드라인" to "김포골드라인", "에버라인" to "에버라인", "의정부" to "의정부경전철", "대경선" to "대경선", "동해선" to "동해선")
    /** 자리만으로는 차례를 잘못 잇는 곳: 이 차례로 다님 */
    private val BETWEEN = mapOf("동해선" to listOf("교대", "동래", "안락"), "의정부" to listOf("경전철의정부", "의정부시청", "흥선", "의정부중앙"))
    private const val MAX_LINK_M = 40_000.0

    private fun m(a: LatLng, b: LatLng) = Geo.meters(a.lat, a.lng, b.lat, b.lng)

    @Volatile private var saved: List<Line>? = null
    /** 파일을 읽으므로 화면 스레드에서 부르지 않음 */
    @Synchronized fun all(): List<Line> = saved ?: build(AssetText.read("subway_lines.json"), MetroTrains.load(), AssetText.read("subway_stations.tsv"), SubRide.data()?.tracks?.values.orEmpty())
        .also { if (it.isNotEmpty()) saved = it }

    fun build(seoul: String?, metro: MetroTrains.Data?, stations: String?, tracks: Collection<String>): List<Line> {
        val out = ArrayList<Line>()
        val root = seoul?.let { runCatching { MiniJson.parse(it) }.getOrNull() } as? Map<*, *>
        val plain = SubRide.parseLines(seoul)
        root?.forEach { (k, v) ->
            val o = v as? Map<*, *> ?: return@forEach
            val st = plain[k.toString()]?.stations ?: return@forEach
            val edges = (o["edges"] as? List<*>).orEmpty().map { e -> (e as List<*>).map { it.toString().toDouble().toInt() } }.map { it[0] to it[1] }
            val paths = (o["paths"] as? List<*>).orEmpty().map { p -> p?.toString()?.takeIf { it.isNotEmpty() }?.let { Polyline.decode(it, 5) } }
            out += Line(k.toString(), o["name"].toString(), st, edges, paths)
        }
        metro?.lines?.forEach { (key, all) ->
            // 역 차례는 그 노선에서 가장 많은 역을 지나는 열차의 정차 차례
            val order = metro.trains.values.asSequence().flatten().filter { it.lineKey == key }.maxByOrNull { it.stops.size }?.stops?.mapNotNull { metro.stations["$key:${it.code}"] } ?: all
            if (order.size < 2) return@forEach
            val st = order + all.filter { it !in order }
            val edges = (0 until order.size - 1).map { it to it + 1 }
            out += Line(key, MetroTrains.displayLine(order[0]), st.map { SubRide.Station(it.name, it.lat, it.lng) }, edges,
                edges.map { (i, j) -> MetroTrains.track(metro, key, st[i], st[j]).map { LatLng(it.first, it.second) } })
        }
        val rows = stations.orEmpty().lines().drop(1).map { it.trimEnd('\r').split('\t') }.filter { it.size >= 5 }
        val ends by lazy { tracks.map { Polyline.decode(it, 5) }.filter { it.size >= 2 } }
        fun trackOf(a: LatLng, b: LatLng): List<LatLng>? {
            // 선로 양 끝이 두 역에서 400m 안인 것 (이 자료는 역 번호 체계가 달라 자리로 맞춤)
            var best: List<LatLng>? = null
            var bd = 800.0
            for (t in ends) {
                if (Math.abs(t.first().lat - a.lat) > 0.3) continue
                val d1 = m(t.first(), a); val d2 = m(t.last(), b); val e1 = m(t.first(), b); val e2 = m(t.last(), a)
                if (max(d1, d2) < 400 && d1 + d2 < bd) { bd = d1 + d2; best = t }
                if (max(e1, e2) < 400 && e1 + e2 < bd) { bd = e1 + e2; best = t.asReversed() }
            }
            return best
        }
        for ((raw, name) in OTHER) {
            val st = rows.filter { it[2] == raw }.mapNotNull { c -> StationName.norm(c[1]).takeIf { it.isNotEmpty() }?.let { SubRide.Station(it, c[3].toDoubleOrNull() ?: return@mapNotNull null, c[4].toDoubleOrNull() ?: return@mapNotNull null) } }.distinctBy { it.name }
            if (st.size < 2) continue
            val links = fixed(st, tree(st), BETWEEN[raw].orEmpty())
            val order = chain(st.size, links)
            val at = order.withIndex().associate { (i, o) -> o to i }
            val s2 = order.map { st[it] }
            val edges = links.map { (i, j) -> at.getValue(i) to at.getValue(j) }
            out += Line("x:$raw", name, s2, edges, edges.map { (i, j) -> trackOf(s2[i].at, s2[j].at) })
        }
        return out
    }

    /** 역들을 가장 짧게 잇는 이음 */
    private fun tree(st: List<SubRide.Station>): List<Pair<Int, Int>> {
        val n = st.size
        val done = BooleanArray(n); val best = DoubleArray(n) { Double.MAX_VALUE }; val from = IntArray(n) { -1 }
        val out = ArrayList<Pair<Int, Int>>()
        repeat(n) {
            val u = (0 until n).filter { !done[it] }.minBy { best[it] }
            done[u] = true
            if (from[u] >= 0 && best[u] <= MAX_LINK_M) out += from[u] to u
            for (v in 0 until n) if (!done[v]) { val d = m(st[u].at, st[v].at); if (d < best[v]) { best[v] = d; from[v] = u } }
        }
        return out
    }
    private fun fixed(st: List<SubRide.Station>, edges: List<Pair<Int, Int>>, names: List<String>): List<Pair<Int, Int>> {
        val at = names.map { n -> st.indexOfFirst { it.name == n } }
        if (at.isEmpty() || -1 in at) return edges
        val mid = at.drop(1).dropLast(1).toSet()
        val two = setOf(at.first(), at.last())
        return edges.filter { (i, j) -> i !in mid && j !in mid && setOf(i, j) != two } + at.zipWithNext()
    }
    /** 이음을 따라 한쪽 끝 역부터 늘어놓은 차례 */
    private fun chain(n: Int, edges: List<Pair<Int, Int>>): List<Int> {
        val adj = List(n) { ArrayList<Int>() }
        edges.forEach { (i, j) -> adj[i] += j; adj[j] += i }
        val out = LinkedHashSet<Int>()
        fun go(s: Int) { val todo = arrayListOf(s); while (todo.isNotEmpty()) { val u = todo.removeAt(todo.lastIndex); if (out.add(u)) todo += adj[u].filter { it !in out } } }
        for (i in 0 until n) if (adj[i].size == 1 && i !in out) go(i)
        for (i in 0 until n) if (i !in out) go(i)
        return out.toList()
    }

    /** 역 a → b 로 가는 역 차례들: 가장 짧은 길, 돌아가는 길이 따로 있으면(2호선 순환) 그것까지. 이어지지 않으면 빈 목록 */
    fun ways(l: Line, a: Int, b: Int): List<List<Int>> {
        if (a == b) return emptyList()
        class Way(val idx: List<Int>, val es: List<Int>) { val cost = es.sumOf { l.len[it] } }
        fun find(ban: Int): Way? {
            val d = DoubleArray(l.stations.size) { Double.MAX_VALUE }
            val prev = HashMap<Int, Pair<Int, Int>>()
            val done = BooleanArray(d.size)
            d[a] = 0.0
            while (true) {
                val u = d.indices.filter { !done[it] && d[it] < Double.MAX_VALUE }.minByOrNull { d[it] } ?: return null
                if (u == b) break
                done[u] = true
                for ((v, e) in l.adj[u]) if (e != ban && d[u] + l.len[e] < d[v]) { d[v] = d[u] + l.len[e]; prev[v] = u to e }
            }
            val idx = arrayListOf(b); val es = ArrayList<Int>()
            while (idx.last() != a) { val (p, e) = prev.getValue(idx.last()); idx += p; es += e }
            return Way(idx.asReversed().toList(), es)
        }
        val one = find(-1) ?: return emptyList()
        // 한 구간씩 막아 보며 돌아가는 길을 찾음: 두 길이 지선 일부를 같이 지나도(용답~강남) 나오게
        val two = one.es.mapNotNull { find(it) }.minByOrNull { it.cost }
        return listOfNotNull(one.idx, two?.idx)
    }

    /** 길찾기 자료의 노선 이름이 다른 곳 */
    private val ALIAS = mapOf("우이신설경전철" to "우이신설선", "김포도시철도" to "김포골드라인", "용인경전철" to "에버라인")
    /** 기록에 적힌 노선 이름으로 찾기 ("서울2호선"·"인천1호선"·"서울3호선<하행>"도) */
    fun byName(all: List<Line>, name: String): Line? {
        fun n(s: String) = s.substringBefore('<').replace(" ", "").removePrefix("서울").let { ALIAS[it] ?: it }
        return all.firstOrNull { n(it.name) == n(name) }
    }
}
