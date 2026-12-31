package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import java.time.LocalDateTime
import java.util.PriorityQueue
import java.util.concurrent.ConcurrentHashMap

/**
 * KTX·일반열차의 시간표상 위치 (assets/train_timetable.tsv 의 열차별 종류·정차역·시각 + assets/train_stations.tsv 의 역 좌표).
 * 실시간이 아니다 (공개된 실시간 위치·지연 API 가 없음). 최근 2주 평균 지연과 사람이 고친 오늘 지연은 [setDelays] 로 더함 ([TrainLate], 웹과 같은 계산). SR 은 2026-09-01 한국철도공사에 합쳐져 수서발 열차도 KTX.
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
    class Run(val no: String, val kind: String, val remark: String, val stops: List<Pair<String, Int>>, val destName: String, val arrivals: List<Int> = stops.map { it.second }, val train: TrainTimetable.Train? = null) {
        /** [train] 정차역마다 [stops] 의 차례 (좌표 없는 역이면 -1) */
        val stopIndex: List<Int> = train?.let { t -> var n = -1; t.stops.map { if (n + 1 < stops.size && key(it.first) == stops[n + 1].first) ++n else -1 } }.orEmpty()
    }

    /** 지연을 더한 시각. [late] 역마다 더한 분, [user] 사람이 고친 것인지 (아니면 최근 2주 평균), [avg] 평균 기록이 있는지, [today] 직접 고쳤거나 붙어 가는 짝에서 옮겨 온 오늘 값인지 (길찾기가 씀) */
    class Live(val stops: List<Pair<String, Int>>, val arrivals: List<Int>, val late: List<Int>, val user: Boolean, val avg: Boolean, val today: Boolean = user)

    /** 정차역 하나: 계획 도착·출발 분, 지연을 더한 도착·출발 분, 늦은 분. [key]: 지연을 고칠 때 쓰는 역 이름 (좌표가 없어 못 고치면 null) */
    data class StopLate(val name: String, val planArr: Int, val planDep: Int, val arr: Int, val dep: Int, val late: Int, val key: String?)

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

    /** 맞춘 역 이름의 좌표 (위도, 경도) */
    fun coordOf(name: String): Pair<Double, Double> = coords.getValue(name)

    private fun dist(a: String, b: String): Double {
        val p = coords.getValue(a)
        val q = coords.getValue(b)
        return Geo.meters(p.first, p.second, q.first, q.second)
    }

    @Volatile private var live: Map<Run, Live> = emptyMap()
    fun liveOf(r: Run): Live? = live[r]

    /** 같은 구간을 같은 계획 시각에 함께 달리는 열차 짝 (구간 차례 i, 다른 열차, 그 열차의 구간 차례 j). 웹 railtrains.js coupleIndex 와 같음 */
    private val pairs: Map<Run, List<Triple<Int, Run, Int>>> by lazy {
        val seg = HashMap<String, ArrayList<Pair<Run, Int>>>()
        for (r in runs) for (i in 0 until r.stops.lastIndex) seg.getOrPut(segOf(r, i)) { ArrayList() } += r to i
        val out = HashMap<Run, ArrayList<Triple<Int, Run, Int>>>()
        for (list in seg.values) if (list.size > 1) for ((r, i) in list) for ((q, j) in list) {
            val shareDay = r.remark == q.remark || (1..7).any { TrainTable.runsOn(r.remark, it) && TrainTable.runsOn(q.remark, it) } ||
                (TrainTimetable.datesOf(r.remark) + TrainTimetable.datesOf(q.remark)).any { TrainTimetable.runsOn(r.remark, it) && TrainTimetable.runsOn(q.remark, it) }
            // 20량 KTX 끼리는 붙일 수 없고, 종류가 다른 열차끼리도 안 붙음 (ITX-마음 1018 과 무궁화호 1286 은 천안~평택 시각만 같음, 웹 canJoin)
            fun fam(k: String) = if (k.startsWith("KTX") || k.startsWith("SRT")) "KTX" else k
            if (q.no != r.no && shareDay && fam(r.kind) == fam(q.kind) && (r.kind != "KTX" || q.kind != "KTX")) out.getOrPut(r) { ArrayList() } += Triple(i, q, j)
        }
        out
    }

    /** 중련 짝이 혼자 달리는 구간 (붙기 전·갈라진 뒤). [first] 는 처음 역, 마지막 역까지 [stops] */
    class Solo(val title: String, val stops: List<StopLate>)

    /** 그날([date]) [r] 와 붙어 가는 열차들이 따로 달리는 구간 (웹 railtrains.js coupledGroups 처럼: "390 · 진주 출발 → 동대구에서 연결"). 처음부터 끝까지 같이 가면 빈 목록 */
    fun solosOf(r: Run, date: java.time.LocalDate): List<Solo> = pairs[r].orEmpty().filter { TrainTimetable.runsOn(it.second.remark, date) }.groupBy { it.second }.flatMap { (q, seg) ->
        val all = stopsOf(q)
        val s = q.stopIndex.indexOf(seg.minOf { it.third }); val e = q.stopIndex.indexOf(seg.maxOf { it.third } + 1)
        if (s < 0 || e < 0) emptyList() else listOfNotNull(
            if (s > 0) Solo("${q.no} · ${all.first().name} 출발 → ${all[s].name}에서 연결", all.subList(0, s + 1)) else null,
            if (e < all.lastIndex) Solo("${q.no} · ${all[e].name}에서 갈라져 ${all.last().name}행", all.subList(e, all.size)) else null)
    }

    /** 열차 [no] 가 역 [name](없으면 어디든)을 지날 때 붙어 가는 열차 번호들 */
    fun matesAt(no: String, name: String? = null): Set<String> = runs.filter { it.no == no }.flatMap { r ->
        pairs[r].orEmpty().filter { (i, _, _) -> name == null || r.stops[i].first == name || r.stops[i + 1].first == name }.map { it.second.no }
    }.toSet()

    /**
     * 계획 시각에 지연을 더함: [avg] 최근 2주 평균 {번호: {역: 분}} (기록이 없는 역은 앞 역 지연을 이어 씀),
     * [edits] 사람이 고친 오늘 지연 (그 역부터 다음 고친 역 전까지 그 분, 처음 고친 역 앞은 평균). 붙어 가는 구간은 두 열차 지연을 하나로.
     * 웹 railtrains.js withDelays·lateRun·syncCoupled 와 같은 계산
     */
    fun setDelays(avg: Map<String, Map<String, Int>>, edits: Map<String, Map<String, Int>>) { live = delays(avg, edits) }

    /** [setDelays] 의 계산만 (지도에 그리는 것은 그대로 두고 길찾기에서 씀) */
    fun delays(avg: Map<String, Map<String, Int>>, edits: Map<String, Map<String, Int>>): Map<Run, Live> {
        val late = HashMap<Run, IntArray>()
        val base = HashSet<Run>()
        val user = HashSet<Run>()
        val today = HashSet<Run>()
        for (r in runs) {
            var last = 0
            val a = avg[r.no]?.let { d -> base += r; IntArray(r.stops.size) { k -> d[r.stops[k].first]?.let { last = maxOf(0, it) }; last } }
            val e = edits[r.no]
            if (e != null) {
                user += r; today += r
                var cur: Int? = null
                late[r] = IntArray(r.stops.size) { k -> e[r.stops[k].first]?.let { cur = maxOf(0, it) }; cur ?: a?.get(k) ?: 0 }
            } else if (a != null) late[r] = a
        }
        if (late.isNotEmpty()) repeat(2) {
            for (r in runs) for ((i, q, j) in pairs[r].orEmpty()) for (d in 0..1) {
                val x = late[r]?.get(i + d) ?: 0
                val y = late[q]?.get(j + d) ?: 0
                val v = if (r in user && q !in user) x else if (q in user && r !in user) y else maxOf(x, y)
                if ((r in today) != (q in today) && (r in user || q in user)) { today += r; today += q }
                if (x != v) late.getOrPut(r) { IntArray(r.stops.size) }[i + d] = v
                if (y != v) late.getOrPut(q) { IntArray(q.stops.size) }[j + d] = v
            }
        }
        return late.mapValues { (r, l) ->
            val (arr, dep) = shifted(r.stops.indices.map { r.arrivals.getOrNull(it) ?: r.stops[it].second }, r.stops.map { it.second }, l.toList())
            Live(r.stops.mapIndexed { k, s -> s.first to dep[k] }, arr, l.toList(), r in user, r in base, r in today)
        }
    }

    /** 늦춘 뒤에도 도착 ≤ 출발, 앞 역 출발 ≤ 뒤 역 도착 */
    private fun shifted(arr: List<Int>, dep: List<Int>, late: List<Int>): Pair<List<Int>, List<Int>> {
        var prev = Int.MIN_VALUE
        val a = ArrayList<Int>()
        val d = ArrayList<Int>()
        for (k in arr.indices) {
            a += maxOf(arr[k] + late[k], prev)
            d += maxOf(dep[k] + late[k], a[k])
            prev = d[k]
        }
        return a to d
    }

    /** [r] 의 모든 정차역(좌표 없는 역까지) 계획 시각과 지연을 더한 시각 */
    fun stopsOf(r: Run): List<StopLate> {
        val t = r.train ?: return emptyList()
        val l = live[r]
        var cur = 0
        val late = t.stops.indices.map { k -> r.stopIndex[k].takeIf { it >= 0 }?.let { cur = l?.late?.get(it) ?: 0 }; cur }
        val planArr = t.stops.indices.map { k -> if (k == 0) t.stops[k].second else t.arr(k) }
        val (arr, dep) = shifted(planArr, t.stops.map { it.second }, late)
        return t.stops.mapIndexed { k, s -> StopLate(display(s.first), planArr[k], s.second, arr[k], dep[k], late[k], r.stopIndex[k].takeIf { it >= 0 }?.let { r.stops[it].first }) }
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
        val today = now.toLocalDate()
        val yesterday = today.minusDays(1)
        val m = now.toLocalTime().toSecondOfDay() / 60.0
        val out = ArrayList<Planned>()
        for (r in runs) {
            // 지난 운행 기록에만 있고 앞으로 시간표에 없는 임시·관광열차는 지도에 그리지 않음 (웹 railtrains.js 와 같음)
            if (r.kind == IRREGULAR_KIND) continue
            if (TrainTimetable.runsOn(r.remark, today)) at(r, m)?.let { out += it }
            if (TrainTimetable.runsOn(r.remark, yesterday)) at(r, m + 1440)?.let { out += it }
        }
        return couple(out.distinctBy { it.no })
    }

    /** 같은 구간을 같은 시각에 달리는 열차(중련)를 번호가 작은 쪽 하나로 (웹 railtrains.js coupleTrains 와 같음, 2026-12-24) */
    private fun couple(list: List<Planned>): List<Planned> = list.groupBy { if (it.kind == "KTX" && list.none { o -> o !== it && o.seg == it.seg && o.kind != "KTX" }) it.no else it.seg.ifEmpty { it.no } }.values.flatMap { g ->
        if (g.size == 1) return@flatMap g
        val s = g.sortedBy { it.no.toIntOrNull() ?: Int.MAX_VALUE }
        // 지연을 따로 고쳐 떨어져 있으면 따로 (웹과 같이 1.5km)
        val len by lazy { s[0].path.zipWithNext().sumOf { (p, q) -> Geo.meters(p.first, p.second, q.first, q.second) } }
        val (near, far) = s.drop(1).partition { it.frac == s[0].frac || Math.abs(it.frac - s[0].frac) * len < NEAR_M }
        listOf(if (near.isEmpty()) s[0] else s[0].copy(coupled = near.map { it.no to it.destName })) + far
    }

    /** 지금 달리는 [no] 열차와 그 운행일 기준 지금 분 (어제 출발해 자정을 넘긴 열차는 1440 더함). 열차를 누르면 보이는 정차역 시각표용 */
    fun running(no: String, now: LocalDateTime): Pair<Run, Double>? {
        val today = now.toLocalDate()
        val yesterday = today.minusDays(1)
        val m = now.toLocalTime().toSecondOfDay() / 60.0
        for (r in runs) {
            if (r.no != no || r.kind == IRREGULAR_KIND) continue
            if (TrainTimetable.runsOn(r.remark, today) && at(r, m) != null) return r to m
            if (TrainTimetable.runsOn(r.remark, yesterday) && at(r, m + 1440) != null) return r to m + 1440
        }
        return null
    }

    /** 운행일이 어제([yesterday])인지 오늘인지 정해 둔 [no] 열차 (이미 도착했어도): 열어 둔 열차 창을 다시 그릴 때 */
    fun runOf(no: String, now: LocalDateTime, yesterday: Boolean): Run? {
        val day = (if (yesterday) now.minusDays(1) else now).toLocalDate()
        return runs.filter { it.no == no && it.kind != IRREGULAR_KIND && TrainTimetable.runsOn(it.remark, day) }.minByOrNull { r ->
            Math.abs((live[r]?.stops ?: r.stops).last().second - now.toLocalTime().toSecondOfDay() / 60 - if (yesterday) 1440 else 0)
        }
    }

    private fun segOf(r: Run, i: Int) = "${r.stops[i].first}|${r.stops[i].second}|${r.stops[i + 1].first}|${r.arrivals.getOrNull(i + 1) ?: r.stops[i + 1].second}"

    /** 운행일 [m] 분에 [r] 이 있는 곳 (중간 역 시각은 출발, 끝 역은 도착 기준이라 역에 서 있는 시간은 없음) */
    fun at(r: Run, m: Double): Planned? {
        val l = live[r]
        val s = l?.stops ?: r.stops
        val arrivals = l?.arrivals ?: r.arrivals
        if (m < s.first().second || m >= s.last().second) return null
        for (i in 0 until s.lastIndex) {
            val (a, ta) = s[i]
            val b = s[i + 1].first
            // 다음 역 도착 시각까지 달리고, 도착~출발 사이는 그 역에 서 있음 (웹 railtrains.js 와 같음)
            val tb = arrivals.getOrNull(i + 1)?.toDouble()?.coerceAtMost(s[i + 1].second.toDouble()) ?: s[i + 1].second.toDouble()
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
        private const val NEAR_M = 1500.0

        /** pipeline/fill_train_kinds.mjs 가 다음 3주 시간표에서 찾지 못한 열차에 적는 종류 */
        const val IRREGULAR_KIND = "임시열차"

        /** 평균 지연을 부를 이름과 기록 기간 [span] (없으면 null) */
        data class AvgLabel(val name: String, val span: String?)

        /** 파일이 멈춰 마지막 기록([to], "20261230")이 7일보다 오래됐으면 "최근 2주"라고 하지 않음 (웹 railtrains.js avgLabel 과 같음) */
        fun avgLabel(from: String?, to: String?, today: java.time.LocalDate): AvgLabel {
            fun day(v: String?) = v?.let { runCatching { java.time.LocalDate.parse(it, java.time.format.DateTimeFormatter.BASIC_ISO_DATE) }.getOrNull() }
            val a = day(from)
            val b = day(to)
            if (a == null || b == null) return AvgLabel("최근 2주 평균", null)
            val span = "${a.monthValue}.${a.dayOfMonth}~${b.monthValue}.${b.dayOfMonth}"
            return if (java.time.temporal.ChronoUnit.DAYS.between(b, today) > 7) AvgLabel("$span 평균", null) else AvgLabel("최근 2주 평균", "$span 운행 기록")
        }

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

        /** 만들 때 쓴 시간표: 새 자료를 받아 바뀌면 다시 만듦 */
        private var from: List<TrainTimetable.Train>? = null

        fun peek(): RailTrains? = loaded

        /** 처음 부를 때 시간표·역 파일을 읽어 철도망을 만듦 (화면 스레드 밖에서) */
        fun load(): RailTrains? {
            val trains = TrainTimetable.all().ifEmpty { return null }
            loaded?.let { if (from === trains) return it }
            return synchronized(this) {
                loaded?.takeIf { from === trains } ?: run {
                    val st = AssetText.readNewer("train_stations.tsv")?.let(::parseStations) ?: return null
                    val tracks = AssetText.read("rail_paths.tsv")?.let(::parseTracks).orEmpty()
                    RailTrains(trains, st, tracks).also { from = trains; loaded = it }
                }
            }
        }
    }
}
