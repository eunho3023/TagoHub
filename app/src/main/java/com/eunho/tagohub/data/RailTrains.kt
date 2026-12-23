package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import java.time.LocalDateTime
import java.util.PriorityQueue
import java.util.concurrent.ConcurrentHashMap

/**
 * KTX·일반열차의 시간표상 위치 (assets/train_timetable.tsv 의 열차별 종류·정차역·시각 + assets/train_stations.tsv 의 역 좌표).
 * 실시간이 아니다 (공개된 실시간 위치·지연 API 가 없음). SR 은 2026-09-01 한국철도공사에 합쳐져 수서발 열차도 KTX.
 *
 * 정차역 사이는 선로 모양(assets/rail_paths.tsv: pipeline/build_rail_paths.mjs 가 지도 그림의 철도 선을 따라 만듦)이 있으면 그 길로 그린다.
 * 없으면 시간표의 모든 열차가 잇는 역(완행이 서는 역 포함)으로 철도망을 만들고 그 사이 역들을 거쳐 가는 길로 그린다.
 * 짧은 구간을 고르도록 구간 길이의 제곱을 비용으로 쓰고, 거쳐 가는 길이 직선보다 30% 넘게 길면 직선으로 둔다.
 */
class RailTrains(
    trains: List<TrainTimetable.Train>,
    /** 맞춘 역 이름([key]) → (위도, 경도) */
    private val coords: Map<String, Pair<Double, Double>>,
    /** "역A	역B" → A→B 선로 모양 */
    private val tracks: Map<String, List<Pair<Double, Double>>> = emptyMap(),
) {
    /** [stops] 역·출발 분, [arrivals] 같은 차례의 도착 분 */
    /** [train]: 시간표 원래 줄 (좌표 없는 역까지 모든 정차역: 열차를 누르면 보이는 정차역 시각표) */
    class Run(val no: String, val kind: String, val remark: String, val stops: List<Pair<String, Int>>, val destName: String, val arrivals: List<Int> = stops.map { it.second }, val train: TrainTimetable.Train? = null)

    data class Planned(
        val no: String,
        val kind: String,
        val destName: String,
        /** 지금 달리는 구간의 길 (역 → 다음 정차역) */
        val path: List<Pair<Double, Double>>,
        val frac: Double,
        val toArriveSec: Int,
        /** 지금 달리는 구간 "역|출발|다음 역|도착" (중련을 알아보는 열쇠) */
        val seg: String = "",
        /** 붙어 가는 다른 열차 (번호, 행선지) */
        val coupled: List<Pair<String, String>> = emptyList(),
    ) {
        /** "366·390" */
        val nos: String get() = (listOf(no) + coupled.map { it.first }).joinToString("·")
        /** "수서" 또는 갈라지면 "부산·진주" */
        val dests: String get() = (listOf(destName) + coupled.map { it.second }).distinct().joinToString("·")
    }

    /** 좌표가 있는 정차역이 둘 넘는 열차 (좌표 없는 역은 건너뜀) */
    val runs: List<Run> = trains.mapNotNull { t ->
        val kind = kindOf(t)
        val kept = t.stops.indices.filter { key(t.stops[it].first) in coords }
        val stops = kept.map { key(t.stops[it].first) to t.stops[it].second }
        if (stops.size < 2) null else Run(t.no, kind, t.remark, stops, display(t.stops.last().first), kept.map { t.arr(it) }, t)
    }

    /** 역 → (이웃 역, 거리 m) */
    private val graph: Map<String, Map<String, Double>> = HashMap<String, HashMap<String, Double>>().also { g ->
        for (r in runs) for ((a, b) in r.stops.zipWithNext()) {
            if (a.first == b.first) continue
            val d = dist(a.first, b.first)
            g.getOrPut(a.first) { HashMap() }[b.first] = d
            g.getOrPut(b.first) { HashMap() }[a.first] = d
        }
    }

    private fun dist(a: String, b: String): Double {
        val p = coords.getValue(a)
        val q = coords.getValue(b)
        return Geo.meters(p.first, p.second, q.first, q.second)
    }

    private val hops = ConcurrentHashMap<String, List<Pair<Double, Double>>>()

    /**
     * 이웃한 두 역 사이 선로 모양 (없으면 null). [ktx] 면 "KTX:역" 모양(역을 고속선 본선에 붙인 길)이 있으면 그것:
     * 같은 두 역 사이를 KTX 는 고속선으로, 무궁화는 일반선으로 다니는 곳이 있음 (오송, 2026-12-09, 웹 railtrains.js 와 같음)
     */
    private fun track(a: String, b: String, ktx: Boolean = false): List<Pair<Double, Double>>? {
        if (ktx) (tracks["KTX:$a\tKTX:$b"] ?: tracks["KTX:$b\tKTX:$a"]?.asReversed())?.let { return it }
        return tracks["$a\t$b"] ?: tracks["$b\t$a"]?.asReversed()
    }

    /** [a] → [b] 정차역 사이 길 (선로 모양, 없으면 거쳐 가는 역 좌표들). [kind]: 열차 종류 (KTX 는 고속선 모양을 먼저) */
    fun hopPath(a: String, b: String, kind: String = ""): List<Pair<Double, Double>> {
        val ktx = kind.startsWith("KTX")
        return hops.getOrPut((if (ktx) "KTX" else "") + "$a>$b") { hopPathOf(a, b, ktx) }
    }

    private fun hopPathOf(a: String, b: String, ktx: Boolean): List<Pair<Double, Double>> {
        track(a, b, ktx)?.let { return it }
        val straight = listOf(coords.getValue(a), coords.getValue(b))
        val via = shortest(a, b) ?: return straight
        val len = via.zipWithNext().sumOf { (x, y) -> dist(x, y) }
        if (via.size <= 2 || len > dist(a, b) * DETOUR_MAX) return straight
        // 거쳐 가는 역 사이도 선로 모양이 있으면 그 길로
        // 첫 점도 선로 모양의 첫 점 (역 좌표는 역 건물이라 선로 밖, 2026-12-08)
        val out = arrayListOf((track(via[0], via[1], ktx) ?: listOf(coords.getValue(via.first())))[0])
        for ((x, y) in via.zipWithNext()) out += (track(x, y, ktx) ?: listOf(coords.getValue(x), coords.getValue(y))).drop(1)
        return out
    }

    /** 구간 길이 제곱의 합이 가장 작은 길 (짧은 구간 여럿 = 선로를 따라감) */
    private fun shortest(a: String, b: String): List<String>? {
        val cost = HashMap<String, Double>().apply { put(a, 0.0) }
        val prev = HashMap<String, String>()
        val q = PriorityQueue<Pair<Double, String>>(compareBy { it.first })
        q += 0.0 to a
        while (q.isNotEmpty()) {
            val (c, u) = q.poll()
            if (u == b) break
            if (c > (cost[u] ?: Double.MAX_VALUE)) continue
            for ((v, d) in graph[u].orEmpty()) {
                val nc = c + (d / 1000) * (d / 1000)
                if (nc < (cost[v] ?: Double.MAX_VALUE)) {
                    cost[v] = nc
                    prev[v] = u
                    q += nc to v
                }
            }
        }
        if (b !in cost) return null
        val path = ArrayList<String>()
        var at: String? = b
        while (at != null) { path += at; at = prev[at] }
        return path.reversed()
    }

    /** [now] 에 달리는 열차. 어제 출발해 자정을 넘긴 열차도 셈 */
    fun positions(now: LocalDateTime): List<Planned> {
        val today = now.dayOfWeek.value
        val yesterday = now.minusDays(1).dayOfWeek.value
        val m = now.toLocalTime().toSecondOfDay() / 60.0
        val out = ArrayList<Planned>()
        for (r in runs) {
            // 지난 운행 기록에만 있고 앞으로 시간표에 없는 임시·관광열차는 지도에 그리지 않음 (웹 railtrains.js 와 같음)
            if (r.kind == IRREGULAR_KIND) continue
            if (TrainTable.runsOn(r.remark, today)) at(r, m)?.let { out += it }
            if (TrainTable.runsOn(r.remark, yesterday)) at(r, m + 1440)?.let { out += it }
        }
        return couple(out.distinctBy { it.no })
    }

    /** 같은 구간을 같은 시각에 달리는 열차(중련)를 번호가 작은 쪽 하나로 (웹 railtrains.js coupleTrains 와 같음, 2026-12-24) */
    private fun couple(list: List<Planned>): List<Planned> = list.groupBy { if (it.kind == "KTX" && list.none { o -> o !== it && o.seg == it.seg && o.kind != "KTX" }) it.no else it.seg.ifEmpty { it.no } }.values.map { g ->
        if (g.size == 1) g[0] else g.sortedBy { it.no.toIntOrNull() ?: Int.MAX_VALUE }.let { s -> s[0].copy(coupled = s.drop(1).map { it.no to it.destName }) }
    }

    /** 지금 달리는 [no] 열차와 그 운행일 기준 지금 분 (어제 출발해 자정을 넘긴 열차는 1440 더함). 열차를 누르면 보이는 정차역 시각표용 */
    fun running(no: String, now: LocalDateTime): Pair<Run, Double>? {
        val today = now.dayOfWeek.value
        val yesterday = now.minusDays(1).dayOfWeek.value
        val m = now.toLocalTime().toSecondOfDay() / 60.0
        for (r in runs) {
            if (r.no != no || r.kind == IRREGULAR_KIND) continue
            if (TrainTable.runsOn(r.remark, today) && at(r, m) != null) return r to m
            if (TrainTable.runsOn(r.remark, yesterday) && at(r, m + 1440) != null) return r to m + 1440
        }
        return null
    }

    private fun segOf(r: Run, i: Int) = "${r.stops[i].first}|${r.stops[i].second}|${r.stops[i + 1].first}|${r.arrivals.getOrNull(i + 1) ?: r.stops[i + 1].second}"

    /** 운행일 [m] 분에 [r] 이 있는 곳 (중간 역 시각은 출발, 끝 역은 도착 기준이라 역에 서 있는 시간은 없음) */
    fun at(r: Run, m: Double): Planned? {
        val s = r.stops
        if (m < s.first().second || m >= s.last().second) return null
        for (i in 0 until s.lastIndex) {
            val (a, ta) = s[i]
            val b = s[i + 1].first
            // 다음 역 도착 시각까지 달리고, 도착~출발 사이는 그 역에 서 있음 (웹 railtrains.js 와 같음)
            val tb = r.arrivals.getOrNull(i + 1)?.toDouble()?.coerceAtMost(s[i + 1].second.toDouble()) ?: s[i + 1].second.toDouble()
            if (m >= ta && m < tb) {
                return Planned(r.no, r.kind, r.destName, hopPath(a, b, r.kind), (m - ta) / maxOf(0.01, tb - ta), ((tb - m) * 60).toInt(), segOf(r, i))
            }
            if (i + 1 < s.lastIndex && m >= tb && m < s[i + 1].second) {
                return Planned(r.no, r.kind, r.destName, hopPath(b, s[i + 2].first, r.kind), 0.0, 0, segOf(r, i + 1))
            }
        }
        return null
    }

    companion object {
        private const val DETOUR_MAX = 1.3

        /** pipeline/fill_train_kinds.mjs 가 다음 3주 시간표에서 찾지 못한 열차에 적는 종류 */
        const val IRREGULAR_KIND = "임시열차"

        /** KTX 만 서는 역 (종류를 모를 때 KTX 로 봄) */
        private val KTX_STOPS = setOf("광명", "천안아산", "오송", "김천구미", "신경주", "울산", "공주", "진부", "평창", "둔내", "횡성", "만종")

        /** 시간표 역 이름 → 좌표 찾는 이름 (SRT 역은 앞에 "S": "S수서" → "수서") */
        fun key(name: String): String = TrainTable.norm(display(name))

        fun display(name: String): String = if (name.length > 1 && name[0] == 'S' && name[1] !in 'A'..'Z') name.substring(1) else name

        fun kindOf(t: TrainTimetable.Train): String = t.kind.ifBlank { null }
            ?: TrainKinds.get(t.no)
            ?: when {
                t.stops.any { it.first.startsWith("S") && it.first.getOrNull(1)?.let { c -> c !in 'A'..'Z' } == true } -> "KTX"
                t.stops.any { key(it.first) in KTX_STOPS } -> "KTX"
                else -> TrainKinds.UNKNOWN
            }

        /** train_stations.tsv (id, 이름, 지역, 위도, 경도, …) → 맞춘 이름 → 좌표 */
        fun parseStations(text: String): Map<String, Pair<Double, Double>> = text.lineSequence().mapNotNull { l ->
            val f = l.trimEnd('\r').split('\t')
            if (f.size < 5) return@mapNotNull null
            val lat = f[3].toDoubleOrNull() ?: return@mapNotNull null
            val lng = f[4].toDoubleOrNull() ?: return@mapNotNull null
            TrainTable.norm(f[1]) to (lat to lng)
        }.toMap()

        /** rail_paths.tsv (역A, 역B, "위도,경도;…") → "역A\t역B" → 선로 모양 */
        fun parseTracks(text: String): Map<String, List<Pair<Double, Double>>> = text.lineSequence().mapNotNull { l ->
            val f = l.trimEnd('\r').split('\t')
            if (f.size < 3) return@mapNotNull null
            val pts = f[2].split(';').mapNotNull { p ->
                val q = p.split(',')
                val lat = q.getOrNull(0)?.toDoubleOrNull()
                val lng = q.getOrNull(1)?.toDoubleOrNull()
                if (lat == null || lng == null) null else lat to lng
            }
            if (pts.size < 2) null else "${f[0]}\t${f[1]}" to pts
        }.toMap()

        @Volatile private var loaded: RailTrains? = null

        fun peek(): RailTrains? = loaded

        /** 처음 부를 때 시간표·역 파일을 읽어 철도망을 만듦 (화면 스레드 밖에서) */
        fun load(): RailTrains? {
            loaded?.let { return it }
            return synchronized(this) {
                loaded ?: run {
                    val st = AssetText.read("train_stations.tsv")?.let(::parseStations) ?: return null
                    val trains = TrainTimetable.all().ifEmpty { return null }
                    val tracks = AssetText.read("rail_paths.tsv")?.let(::parseTracks).orEmpty()
                    RailTrains(trains, st, tracks).also { loaded = it }
                }
            }
        }
    }
}
