package com.eunho.tagohub.data

import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 대중교통 길찾기에 기차 (KTX·ITX·무궁화 …) 넣기 (2026-12-26). 웹 site/js/railroute.js 와 같은 규칙.
 * 국가교통DB 조각([TransitRouter])에는 버스·지하철만 있어, 역까지 가는 길 + 한국철도공사 열차 시간표 + 역에서 가는 길을 이어 붙임.
 * 배차 어림이 아니라 열차마다 실제 출발·도착 시각. 도착은 계획에 지연(최근 2주 평균, 오늘 직접 고친 것)을 더함 (2026-12-31). 매진은 모름.
 */
object RailRouter {
    /** 이보다 가까우면(km) 기차를 찾지 않음 */
    const val MIN_KM = 15.0
    /** 출발·도착에서 역을 찾는 거리(m), 가까운 역 수, 그 밖에 KTX 가 서는 가까운 역 수 */
    private const val STATION_M = 35000.0
    private const val NEAR_N = 4
    private const val KTX_N = 2
    /** 기차가 가는 두 역 사이 최소 거리(m) */
    private const val RIDE_MIN_M = 8000.0
    /** 표를 보고 승강장까지 가는 여유(초), 기차끼리 갈아타는 여유(초), 이보다 오래 기다려야 하면 없는 것으로 봄 */
    const val BOARD_S = 300
    const val CHANGE_S = 600
    const val WAIT_S = 3 * 3600
    /** 역까지 걸어갈 수 있는 직선거리(m) */
    private const val WALK_M = 1500.0
    /** 버스가 없거나 걷는 것보다 훨씬 오래 걸리면(새벽) 여기까지 */
    private const val WALK_FAR_M = 3000.0
    private const val EXTRA_S = 60   // TransitRouter.TRANSFER_EXTRA_S 와 같음
    const val SOURCE = " · 기차는 열차 시간표"

    /** 지연: [dep] 늦게 떠나는 분, [arr] 늦게 닿는 분, [user] 오늘 직접 고친 것인지 (아니면 평소) */
    data class Late(val dep: Int, val arr: Int, val user: Boolean)

    /**
     * 그날 다니는 열차 한 편. 시각은 초 (그날 0시부터, 어제 떠나 자정을 넘긴 열차는 하루 뺀 시각).
     * [arr] 는 지연을 더한 시각. [dep] 는 오늘 직접 고친 열차만 늦추고, 평소 지연은 더하지 않음 (오늘은 제때 떠날 수 있으므로).
     * [by] 는 역에 닿아 있어야 하는 때: 늘 계획 출발 시각 (늦는다고 믿고 갔다가 놓치지 않게). [late] 역마다 늦게 닿는 분
     */
    class Train(val run: RailTrains.Run, val dep: IntArray, val arr: IntArray, val by: IntArray = dep, val late: IntArray = IntArray(arr.size), val user: Boolean = false) {
        val st: List<String> = run.stops.map { it.first }
        val ktx: Boolean get() = run.kind.startsWith("KTX")
    }

    /** 두 역을 바로 가는 열차 하나. 앞 버스가 늦으면 [take] 로 다음 것으로 바꿈 */
    class Option(private val rail: RailTrains, val train: Train, private val i: Int, private val j: Int) {
        val boardKey: String get() = train.st[i]
        val dep: Int = train.dep[i]
        val arr: Int = train.arr[j]
        val by: Int = train.by[i]
        val late: Late? = if (train.user || train.late[j] > 0) Late((dep - by) / 60, train.late[j], train.user) else null
        /** "KTX 101" */
        val label: String get() = "${train.run.kind} ${train.run.no}"
        val dest: String get() = train.run.destName
        val stops: List<String> by lazy { (i..j).map { nameOf(train.run, it) } }
        /** 선로를 따라가는 선 */
        val path: List<LatLng> by lazy {
            val out = arrayListOf(at(rail, train.st[i]))
            for (k in i until j) rail.hopPath(train.st[k], train.st[k + 1], train.run.kind).forEach { out += LatLng(it.first, it.second) }
            out += at(rail, train.st[j])
            out
        }
        val meters: Int by lazy { path.zipWithNext { a, b -> far(a, b) }.sum().roundToInt() }
    }

    private fun far(a: LatLng, b: LatLng) = TransitRouter.meters(a.lat, a.lng, b.lat, b.lng)
    private fun at(rail: RailTrains, s: String): LatLng = rail.coordOf(s).let { LatLng(it.first, it.second) }
    /** 화면에 보일 역 이름 (괄호 설명 뺌) */
    private fun nameOf(r: RailTrains.Run, k: Int): String {
        val raw = r.stopIndex.indexOf(k).takeIf { it >= 0 }?.let { r.train!!.stops[it].first } ?: return r.stops[k].first
        return RailTrains.display(raw).replace(Regex("\\(.*?\\)"), "").trim()
    }

    /** 그날([date]) 다니는 열차. [live]: 지연 ([RailTrains.delays]) */
    fun dayTrains(rail: RailTrains, date: java.time.LocalDate, live: Map<RailTrains.Run, RailTrains.Live> = emptyMap()): List<Train> {
        val yday = date.minusDays(1)
        val out = ArrayList<Train>()
        for (r in rail.runs) {
            if (r.kind == RailTrains.IRREGULAR_KIND) continue
            val q = live[r]; val n = r.stops.size
            fun add(off: Int) {
                val by = IntArray(n) { r.stops[it].second * 60 + off }
                out += Train(r, if (q?.today == true) IntArray(n) { q.stops[it].second * 60 + off } else by, IntArray(n) { (q?.arrivals ?: r.arrivals)[it] * 60 + off },
                    by, IntArray(n) { (q?.arrivals ?: r.arrivals)[it] - r.arrivals[it] }, q?.today == true)
            }
            if (TrainTimetable.runsOn(r.remark, date)) add(0)
            if (r.arrivals.last() > 1440 && TrainTimetable.runsOn(r.remark, yday)) add(-86400)
        }
        return out
    }

    /** 점에서 갈 만한 역들 (가까운 순): 가까운 역 몇 + KTX 가 서는 가까운 역 */
    fun stationsFor(rail: RailTrains, trains: List<Train>, p: LatLng): List<String> {
        val ktx = HashMap<String, Boolean>()
        for (t in trains) for (s in t.st) if (ktx[s] != true) ktx[s] = t.ktx
        val list = ktx.keys.map { it to far(p, at(rail, it)) }.filter { it.second <= STATION_M }.sortedWith(compareBy({ it.second }, { it.first })).map { it.first }
        return list.take(NEAR_N) + list.drop(NEAR_N).filter { ktx[it] == true }.take(KTX_N)
    }

    class Hop(val a: String, val z: String, val train: Train)
    class Reach(val arr: Int, val hops: List<Hop>)

    /** [ready](역 → 탈 수 있는 시각)에서 기차 한 번 또는 두 번으로 가장 빨리 닿는 역들. 두 번은 한 번보다 20분 넘게 빠를 때만 */
    fun reachable(trains: List<Train>, ready: Map<String, Int>, ok: (Train) -> Boolean = { true }): Map<String, Reach> {
        fun ride(from: Map<String, Int>, extra: Int): Map<String, Reach> {
            val got = HashMap<String, Reach>()
            for (t in trains) {
                if (!ok(t)) continue
                var b = -1; var br = Int.MAX_VALUE
                for (i in t.st.indices) {
                    val s = t.st[i]
                    if (b >= 0 && t.arr[i] < (got[s]?.arr ?: Int.MAX_VALUE)) got[s] = Reach(t.arr[i], listOf(Hop(t.st[b], s, t)))
                    val f = from[s] ?: continue
                    // 같은 열차면 더 일찍 닿는(역까지 덜 가는) 역에서 탐
                    if (f + extra <= t.by[i] && t.dep[i] - f <= WAIT_S && f < br) { b = i; br = f }
                }
            }
            return got
        }
        val one = ride(ready, 0)
        val out = HashMap(one)
        for ((s, y) in ride(one.mapValues { it.value.arr }, EXTRA_S + CHANGE_S)) {
            val hop = y.hops[0]; val x = one.getValue(hop.a).hops[0]; val cur = out[s]
            if (x.train === hop.train || (cur != null && y.arr > cur.arr - 1200)) continue
            out[s] = Reach(y.arr, listOf(x, hop))
        }
        return out
    }

    /** [a] → [z] 로 바로 가는 그날 열차들 (떠나는 순) */
    private fun direct(rail: RailTrains, trains: List<Train>, a: String, z: String, ok: (Train) -> Boolean): List<Option> = trains.mapNotNull { t ->
        val i = t.st.indexOf(a)
        val j = if (i < 0) -1 else (i + 1 until t.st.size).firstOrNull { t.st[it] == z } ?: -1
        if (j > 0 && ok(t)) Option(rail, t, i, j) else null
    }.sortedWith(compareBy({ it.dep }, { it.arr }))

    /**
     * 역에 [at](초)에 닿았을 때 탈 열차: 여유(기차끼리면 더 길게) 뒤에 떠나는 것 중 가장 먼저 도착하는 것과 떠나는 시각([at] 과 같은 기준).
     * 3시간 안에 없으면 null. 자정을 넘겨 다음 날로 넘어간 구간은 하루 더한 시각으로도 봄
     */
    fun take(options: List<Option>, at: Int, afterTrain: Boolean): Pair<Option, Int>? {
        val from = at + if (afterTrain) CHANGE_S else BOARD_S
        for (day in intArrayOf(0, 86400)) options.filter { it.by + day >= from && it.dep + day - at <= WAIT_S }.minByOrNull { it.arr }?.let { return it to it.dep + day }
        return null
    }

    /** 기차 차례가 같은 경로를 알아보는 글 (기차가 없으면 null) */
    fun trainKey(p: TripPlan): String? = p.legs.filter { it.train }.joinToString(">") { it.routeNo + "@" + it.boardName }.ifEmpty { null }
    /** 경유지로 이어 붙인 경로는 뒤 구간의 버스가 다르면 다른 경로 */
    fun rideKey(p: TripPlan): String? = p.legs.joinToString(">") { it.routeNo + "@" + it.boardName }
    /** 다시 맞춘 뒤 같은 기차를 타게 된 경로는 앞의 것만 */
    fun dropSame(list: List<TripPlan>, key: (TripPlan) -> String? = ::trainKey): List<TripPlan> { val seen = HashSet<String>(); return list.filter { p -> key(p)?.let { seen.add(it) } ?: true } }

    private class Way(val sec: Int, val steps: List<TransitPlan.Step>, val meters: Double, val fare: Int? = 0)

    /**
     * 기차를 타는 경로들. [now] 하루 중 초.
     * [reach] (a, b, 초): 버스·지하철로 a → b 경로 (양 끝 걷기 포함, 없으면 null)
     */
    fun routes(rail: RailTrains, trains: List<Train>, from: LatLng, to: LatLng, now: Int, reach: (LatLng, LatLng, Int) -> TransitPlan.Route?): List<TransitPlan.Route> {
        // 역까지(역에서) 가는 길: 걷기와 버스·지하철 가운데 빠른 것
        fun go(a: LatLng, b: LatLng, sec: Int, guidance: String): Way? {
            val m = far(a, b)
            val walk = if (m <= WALK_FAR_M) TransitRouter.walkStep(guidance, m, a, b).let { Way(it.time, if (m > 20) listOf(it) else emptyList(), m) } else null
            if (walk != null && m < 500) return walk
            val r = reach(a, b, sec) ?: return walk
            return if (walk == null || r.totalTime < walk.sec * if (m > WALK_M) 1.5 else 1.0) Way(r.totalTime, r.steps, m, r.groundFare) else walk
        }
        fun rides(w: Way) = w.steps.count { it.type != "WALKING" }
        val access = LinkedHashMap<String, Way>(); val ready = HashMap<String, Int>()
        for (s in stationsFor(rail, trains, from)) {
            val g = go(from, at(rail, s), now, "${s}역까지 걷기") ?: continue
            access[s] = g
            ready[s] = now + g.sec + (if (rides(g) > 0) EXTRA_S else 0) + BOARD_S
        }
        if (ready.isEmpty()) return emptyList()
        val ends = stationsFor(rail, trains, to)
        val egress = HashMap<String, Way?>()
        fun build(ok: (Train) -> Boolean): TransitPlan.Route? {
            val got = reachable(trains, ready, ok)
            // 어림(18km/h + 10분)으로 추려 셋만 실제로 이어 봄
            val cand = ends.filter { z -> got[z]?.let { far(at(rail, it.hops[0].a), at(rail, z)) >= RIDE_MIN_M } == true }
                .sortedBy { z -> val m = far(at(rail, z), to); got.getValue(z).arr + if (m < 800) TransitRouter.walkSec(m) else m / 5 + 600 }.take(3)
            var best: TransitPlan.Route? = null
            next@ for (z in cand) {
                val x = got.getValue(z); val acc = access.getValue(x.hops[0].a)
                val steps = ArrayList(acc.steps)
                var n = rides(acc); var t = acc.sec; var prev = false
                for (h in x.hops) {
                    if (n++ > 0) t += EXTRA_S
                    val options = direct(rail, trains, h.a, h.z, ok)
                    val (o, dep) = take(options, now + t, prev) ?: continue@next
                    steps += TransitPlan.Step("TRAIN", null, o.meters, o.arr - o.dep, o.stops, listOf(TransitPlan.Vehicle(o.label, null)), o.path,
                        waitSec = dep - now - t, sched = Math.floorMod(dep, 86400), options = options, late = o.late)
                    t = dep - now + o.arr - o.dep
                    prev = true
                }
                val eg = egress.getOrPut("$z|${(now + t) / 300}") { go(at(rail, z), to, now + t + EXTRA_S, "${z}역에서 내려 걷기") } ?: continue
                steps += eg.steps
                val k = rides(eg)
                val total = t + eg.sec + if (k > 0) EXTRA_S else 0
                val r = TransitPlan.Route("TRAIN", steps.sumOf { it.distance }, max(1, total), n + k - 1, null, steps, groundFare = acc.fare?.let { x -> eg.fare?.plus(x) })
                if (best == null || r.totalTime + 300 * r.transfers < best.totalTime + 300 * best.transfers) best = r
            }
            return best
        }
        fun key(r: TransitPlan.Route) = r.steps.filter { it.options.isNotEmpty() }.joinToString(">") { it.vehicles[0].name + "@" + it.stops[0] }
        val out = LinkedHashMap<String, TransitPlan.Route>()
        val first = build { true } ?: return emptyList()
        out[key(first)] = first
        // 그다음 열차 (먼저 떠나 늦게 닿는 열차와 붙어 떠나는 열차는 뺌), KTX 를 안 타는 길
        val s0 = first.steps.first { it.options.isNotEmpty() }
        val o0 = s0.options.first { it.label == s0.vehicles[0].name && Math.floorMod(it.dep, 86400) == s0.sched }
        val a0 = o0.boardKey
        build { t -> val i = t.st.indexOf(a0); t !== o0.train && !(i >= 0 && t.dep[i] <= o0.dep) }?.let { out.putIfAbsent(key(it), it) }
        if (first.steps.any { s -> s.vehicles.firstOrNull()?.name?.startsWith("KTX") == true && s.type == "TRAIN" }) build { !it.ktx }?.let { out.putIfAbsent(key(it), it) }
        return out.values.toList()
    }

    /** 기차 경로와 버스·지하철 경로를 한 목록으로: 가장 빠른 것의 1.6배 + 10분 넘는 기차는 빼고, 기차를 안 타는 경로도 하나는 남김 (3배까지) */
    fun merge(rail: List<TransitPlan.Route>, base: List<TransitPlan.Route>): List<TransitPlan.Route> {
        if (rail.isEmpty()) return base
        val fastest = (rail + base).minOf { it.totalTime }
        val limit = fastest * 1.6 + 600
        val r = rail.filter { it.totalTime <= limit }
        if (r.isEmpty()) return base
        val near = base.filter { it.totalTime <= limit }
        val b = if (near.isNotEmpty()) TransitRouter.pick(near, 3) else base.filter { it.totalTime <= fastest * 3 }.take(1)
        return (r + b).sortedBy { it.totalTime + TransitRouter.TRANSFER_COST_S * it.transfers }
    }
}
