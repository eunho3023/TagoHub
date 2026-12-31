package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 대중교통 길찾기를 공공 자료로 (2026-12-18 사용자 "대중교통 길찾기 GTFS로 바꿔줘").
 * 국가교통DB 전국 GTFS 를 pipeline/build_transit.py 가 지역 조각(서버 data/transit/<칸>.json)으로 줄여 둔 것을 받아 폰에서 찾음.
 * 웹 site/js/transitroute.js 와 같은 규칙: 라운드마다 한 번 더 타는 RAPTOR (최대 4번 타기), 기다림은 배차의 절반(최대 15분),
 * 첫차 전·막차 뒤 노선은 뺌. 결과는 ([TransitPlan.Route])이라 [TransitPlan.toPlan] 으로 앱 경로가 됨.
 */
object TransitRouter {
    const val TILE = 0.5
    const val BUS = 0; const val EXPRESS = 1; const val AIRPORT = 2; const val SUBWAY = 3
    const val WALK_MPS = 4000.0 / 3600
    const val DETOUR = 1.25
    const val ACCESS_M = 900.0
    /** 900m 안에 정류장이 하나도 없는 곳(화엄사는 1.7km)에서만 */
    const val FAR_ACCESS_M = 2000.0
    const val TRANSFER_M = 300.0
    const val MAX_RIDES = 4
    const val MAX_WAIT_S = 900.0
    /** 갈아탈 때는 시각을 맞춰 나갈 수 없어 드문 노선은 배차 절반을 1시간까지 그대로 봄 (웹과 같음, 2026-12-22) */
    const val MAX_TRANSFER_WAIT_S = 3600.0
    const val UNKNOWN_WAIT_S = 600.0
    const val TRANSFER_EXTRA_S = 60.0
    /** 첫차를 이만큼까지는 기다림 */
    const val FIRST_WAIT_S = 3 * 3600
    const val MAX_KM = 600.0
    const val TRANSFER_COST_S = 300
    const val SOURCE = "공공 자료(국가교통DB 전국 대중교통)"

    private const val KY = 110574.0
    private const val RAD = Math.PI / 180
    fun meters(aLat: Double, aLng: Double, bLat: Double, bLng: Double) =
        hypot((aLat - bLat) * KY, (aLng - bLng) * 111320 * cos((aLat + bLat) / 2 * RAD))
    internal fun walkSec(m: Double) = m * DETOUR / WALK_MPS

    /** 서지 않고 지나기만 하는 지점: "한남대교(가상)" · "금산IC(미정차)" · "(가상)양산JC" (웹 passOnly 와 같음) */
    private val PASS = Regex("^\\((가상|미정차|무정차)\\)|\\((가상|미정차|무정차)\\)$")
    fun passOnly(name: String) = PASS.containsMatchIn(name)

    /** 조각 하나 (서버 JSON 그대로): stops [id, 이름, 위도e5, 경도e5], pats [노선ID, 종류, 이름, 긴이름, 배차, 첫차, 막차, [정류장], [구간초]] */
    class TileData(val stops: List<StopRow>, val pats: List<PatRow>, /** 직선보다 많이 돌아가야 하는 정류장 짝 [정류장, 정류장, 실제로 걷는 m, …] */ val far: IntArray = IntArray(0))
    class StopRow(val id: String, val name: String, val lat: Double, val lng: Double)
    class PatRow(val live: String, val kind: Int, val name: String, val head: Int, val first: Int, val last: Int, val stops: IntArray, val gaps: IntArray, val cate: String = "", /** 토요일·일요일(공휴일) 배차 초 (평일과 다를 때만) */ val week: IntArray? = null)

    class Pat(val live: String, val kind: Int, val name: String, val head: Int, val first: Int, val last: Int, val stops: IntArray, val cum: IntArray, val cate: String = "")
    class Net(
        val id: List<String>, val name: List<String>, val lat: DoubleArray, val lng: DoubleArray,
        /** 지하철 환승역 → (다른 노선 역, 거리m): 공식 환승 시간을 걷기 어림과 셈이 같게 거리로 바꾼 것 (웹 transitroute.js xfer 와 같음) */
        val xfer: Map<Int, List<Pair<Int, Double>>> = emptyMap(),
        /** 갈아탈 때 직선보다 많이 돌아가야 하는 짝 ([pair]) → 거리m (걷기 어림과 셈이 같게 DETOUR 로 나눈 것, 웹 far 와 같음) */
        val far: Map<Long, Double> = emptyMap(),
        val pats: List<Pat>, val at: Array<IntArray>, private val grid: Map<Long, IntArray>, val pass: BooleanArray = BooleanArray(name.size) { passOnly(name[it]) },
    ) {
        /** 점에서 r(m) 안 정류장 (정류장, 거리m) 가까운 순 */
        fun near(la: Double, lo: Double, r: Double): List<Pair<Int, Double>> {
            val out = ArrayList<Pair<Int, Double>>()
            val dy = ceil(r / KY / G).toInt() + 1
            val dx = ceil(r / (111320 * cos(la * RAD)) / G).toInt() + 1
            val cy = floor(la / G).toLong(); val cx = floor(lo / G).toLong()
            for (y in cy - dy..cy + dy) for (x in cx - dx..cx + dx) {
                for (i in grid[key(y, x)] ?: continue) {
                    val m = meters(la, lo, lat[i], lng[i])
                    if (m <= r) out += i to m
                }
            }
            out.sortBy { it.second }
            return out
        }
        companion object {
            const val G = 0.003
            fun key(y: Long, x: Long) = y * 1_000_003L + x
            fun pair(a: Int, b: Int) = minOf(a, b).toLong() * 10_000_000L + maxOf(a, b)
        }
    }

    private fun Any?.l(): List<*> = this as? List<*> ?: emptyList<Any?>()
    private fun Any?.i(): Int = this?.toString()?.toDoubleOrNull()?.toInt() ?: 0
    private fun Any?.s(): String = this?.toString() ?: ""

    fun parseTile(text: String): TileData? {
        val root = runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *> ?: return null
        val stops = root["stops"].l().mapNotNull { r ->
            val a = r.l(); if (a.size < 4) return@mapNotNull null
            StopRow(a[0].s(), a[1].s(), a[2].i() / 1e5, a[3].i() / 1e5)
        }
        val pats = root["pats"].l().mapNotNull { r ->
            val a = r.l(); if (a.size < 9) return@mapNotNull null
            PatRow(a[0].s(), a[1].i(), a[2].s(), a[4].i(), a[5].i(), a[6].i(),
                a[7].l().map { it.i() }.toIntArray(), a[8].l().map { it.i() }.toIntArray(), a.getOrNull(9).s(), a.getOrNull(10)?.l()?.map { it.i() }?.toIntArray())
        }
        return TileData(stops, pats, root["far"].l().map { it.i() }.toIntArray())
    }

    /** 조각들 → 노선망. 같은 정류장·같은 묶음은 한 번만 (조각마다 겹쳐 들어 있음) */
    fun buildNet(tiles: List<TileData>, day: Int = 0): Net {
        val idx = HashMap<String, Int>()
        val id = ArrayList<String>(); val name = ArrayList<String>(); val lat = ArrayList<Double>(); val lng = ArrayList<Double>()
        val pats = ArrayList<Pat>(); val seen = HashSet<String>()
        val far = HashMap<Long, Double>()
        for (t in tiles) {
            val map = IntArray(t.stops.size) { k ->
                val s = t.stops[k]
                idx.getOrPut(s.id) { id += s.id; name += s.name; lat += s.lat; lng += s.lng; id.size - 1 }
            }
            for (k in 0 until t.far.size / 3) far[Net.pair(map[t.far[k * 3]], map[t.far[k * 3 + 1]])] = t.far[k * 3 + 2] / DETOUR
            for (p in t.pats) {
                val stops = IntArray(p.stops.size) { map[p.stops[it]] }
                if (!seen.add(p.live + "|" + p.name + "|" + p.first + "|" + stops.joinToString(","))) continue
                val cum = IntArray(stops.size)
                for (k in 1 until stops.size) cum[k] = cum[k - 1] + (p.gaps.getOrNull(k - 1) ?: 0)
                pats += Pat(p.live, p.kind, p.name, p.week?.getOrNull(day - 1)?.takeIf { it > 0 } ?: p.head, p.first, p.last, stops, cum, p.cate)
            }
        }
        val atL = Array(id.size) { ArrayList<Int>() }
        pats.forEachIndexed { pi, p -> p.stops.forEachIndexed { pos, s -> atL[s].add(pi); atL[s].add(pos) } }
        val gridL = HashMap<Long, ArrayList<Int>>()
        for (i in id.indices) gridL.getOrPut(Net.key(floor(lat[i] / Net.G).toLong(), floor(lng[i] / Net.G).toLong())) { ArrayList() }.add(i)
        val xfer = HashMap<Int, List<Pair<Int, Double>>>()
        id.forEachIndexed { i, x ->
            val l = TransferWalk.of(x).mapNotNull { (b, sec) -> idx[b]?.let { it to sec * WALK_MPS / DETOUR } }
            if (l.isNotEmpty()) xfer[i] = l
        }
        return Net(id, name, lat.toDoubleArray(), lng.toDoubleArray(), xfer, far, pats,
            Array(id.size) { atL[it].toIntArray() }, gridL.mapValues { it.value.toIntArray() })
    }

    fun waitOf(p: Pat, transfer: Boolean = false) = if (p.head > 0) min(if (transfer) MAX_TRANSFER_WAIT_S else MAX_WAIT_S, p.head / 2.0) else UNKNOWN_WAIT_S

    /**
     * 그 정류장에 닿은 때(at, 하루 중 초)와 그 정류장의 첫차·막차(초)로 기다림 (초, 첫차를 기다리는지). 탈 차가 없으면 null.
     * w: 다니는 동안의 기다림 어림. 첫차 전이면 첫차까지(3시간 안), 막차가 가까우면 막차까지만, 막차가 지났으면 없음 (웹 hoursWait 와 같음, 2026-12-30)
     */
    fun hoursWait(first: Int, last: Int, at: Double?, w: Double): Pair<Double, Boolean>? {
        if (at == null) return w to false
        var best: Pair<Double, Boolean>? = null
        // GTFS 의 24:xx 는 새벽 → 하루 더한 시각으로도 봄
        // 밤을 넘겨 가는 경로는 at 이 24시를 넘음 → 다음 날 아침 첫차도 봄
        for (d in doubleArrayOf(at - 86400, at, at + 86400)) {
            if (d < 0 || d > last || first - d > FIRST_WAIT_S) continue
            val x = if (d < first) first - d to true else min(w, last - d) to false
            if (best == null || x.first < best.first) best = x
        }
        return best
    }
    /** 하루 중 초(at)에 그 정류장(pos)에 닿으면 탈 수 있는지 */
    fun runs(p: Pat, pos: Int, at: Double?): Boolean = hoursWait(p.first + p.cum[pos], p.last + p.cum[pos], at, waitOf(p)) != null

    sealed class Leg {
        class Ride(val p: Int, val i: Int, val j: Int, val w: Double) : Leg()
        class Walk(val a: Int, val b: Int, val m: Double) : Leg()
    }
    class Found(val rides: Int, val total: Double, val legs: List<Leg>, val first: Int, val access: Double, val last: Int, val egress: Double)

    private sealed class Par {
        class Ride(val p: Int, val i: Int, val j: Int, val w: Double) : Par()
        class Walk(val from: Int, val m: Double) : Par()
    }

    /** RAPTOR (배차 기반). now 하루 중 초(null 이면 시간 안 봄), ban 뺄 묶음. 라운드마다 더 빠른 도착만 */
    fun raptor(net: Net, fromLat: Double, fromLng: Double, toLat: Double, toLng: Double, now: Int? = null, ban: Set<Int> = emptySet()): List<Found> {
        val n = net.id.size
        fun around(la: Double, lo: Double) = net.near(la, lo, ACCESS_M).take(80).ifEmpty { net.near(la, lo, FAR_ACCESS_M).take(12) }
        val origin = around(fromLat, fromLng)
        val dest = around(toLat, toLng)
        if (origin.isEmpty() || dest.isEmpty()) return emptyList()
        val best = DoubleArray(n) { Double.POSITIVE_INFINITY }
        var prev = DoubleArray(n) { Double.POSITIVE_INFINITY }
        val parents = ArrayList<Map<Int, Par>>()
        val start = HashSet<Int>()
        val access = HashMap<Int, Double>()
        for ((s, m) in origin) { prev[s] = walkSec(m); best[s] = prev[s]; start += s; access[s] = m }
        var marked: Set<Int> = start
        parents += emptyMap()
        val egress = dest.associate { (s, m) -> s to m }
        val out = ArrayList<Found>()
        var bestTotal = Double.POSITIVE_INFINITY
        var k = 1
        while (k <= MAX_RIDES && marked.isNotEmpty()) {
            val cur = prev.copyOf()
            val par = HashMap<Int, Par>()
            val queue = HashMap<Int, Int>()
            for (s in marked) {
                val at = net.at[s]
                var j = 0
                while (j < at.size) {
                    val pi = at[j]; val pos = at[j + 1]; j += 2
                    if (pi in ban) continue
                    val q = queue[pi]
                    if (q == null || pos < q) queue[pi] = pos
                }
            }
            val improved = HashSet<Int>()
            for ((pi, start) in queue) {
                val p = net.pats[pi]
                val w = waitOf(p, k > 1); val extra = if (k > 1) TRANSFER_EXTRA_S else 0.0
                var base = Double.POSITIVE_INFINITY; var board = -1; var bw = 0.0
                for (pos in start until p.stops.size) {
                    val s = p.stops[pos]
                    if (net.pass[s]) continue   // 서지 않는 지점에서는 타지도 내리지도 않음
                    if (board >= 0) {
                        val t = base + p.cum[pos]
                        if (t < cur[s] && t < best[s] && t < bestTotal) { cur[s] = t; best[s] = t; par[s] = Par.Ride(pi, board, pos, bw); improved += s }
                    }
                    val a = prev[s]
                    if (a < Double.POSITIVE_INFINITY && a + extra - p.cum[pos] < base + 1) {
                        val h = hoursWait(p.first + p.cum[pos], p.last + p.cum[pos], now?.let { it + a + extra }, w) ?: continue
                        val b = a + extra + h.first - p.cum[pos]
                        // 같은 첫차를 기다리면 가까운 정류장에서
                        if (b < base - 1 || (b < base + 1 && (b < base && !h.second || a < prev[p.stops[board]]))) { base = b; board = pos; bw = h.first }
                    }
                }
            }
            // 갈아타기 걷기 (한 번만): 이번 라운드에 내린 정류장에서 300m 안. 내린 정류장은 걷기로 덮지 않음
            val rode = improved.map { it to cur[it] }
            val rodeSet = HashSet(improved)
            for ((s, arr) in rode) {
                val own = net.xfer[s].orEmpty()
                val near = net.near(net.lat[s], net.lng[s], TRANSFER_M)
                for ((t, d) in if (own.isEmpty()) near else near.filter { (t, _) -> own.none { it.first == t } } + own) {
                    if (t == s || t in rodeSet) continue
                    val m = net.far[Net.pair(s, t)] ?: d
                    val v = arr + walkSec(m)
                    if (v < cur[t] && v < best[t]) { cur[t] = v; best[t] = v; par[t] = Par.Walk(s, m); improved += t }
                }
            }
            parents += par
            var bt = Double.POSITIVE_INFINITY; var bs = -1
            for ((s, m) in egress) { val v = cur[s] + walkSec(m); if (v < bt && par.containsKey(s)) { bt = v; bs = s } }
            if (bs >= 0 && bt < bestTotal) {
                trace(net, parents, k, bs, access)?.let { (legs, first) ->
                    out += Found(k, bt, legs, first, access[first] ?: 0.0, bs, egress[bs] ?: 0.0)
                    bestTotal = bt
                }
            }
            prev = cur
            marked = improved
            k++
        }
        return out
    }

    private fun trace(net: Net, parents: List<Map<Int, Par>>, k0: Int, s0: Int, access: Map<Int, Double>): Pair<List<Leg>, Int>? {
        val legs = ArrayList<Leg>()
        var k = k0; var s = s0; var guard = 0
        while (k > 0 && guard++ < 40) {
            when (val par = parents[k][s]) {
                null -> k--
                is Par.Walk -> { legs.add(0, Leg.Walk(par.from, s, par.m)); s = par.from }
                is Par.Ride -> { legs.add(0, Leg.Ride(par.p, par.i, par.j, par.w)); s = net.pats[par.p].stops[par.i]; k-- }
            }
        }
        return if (access.containsKey(s)) legs to s else null
    }

    /** 화면에 보일 노선 이름 (웹 busLabel 과 같게) */
    fun label(p: Pat): String = when (p.kind) {
        SUBWAY -> p.name
        EXPRESS -> "시외·고속 " + p.name.replace(Regex("<[^>]*>"), "")
        AIRPORT -> "공항 " + p.name
        else -> p.name
    }

    internal fun walkStep(guidance: String, m: Double, a: LatLng, b: LatLng): TransitPlan.Step {
        val d = (m * DETOUR).roundToInt()
        return TransitPlan.Step("WALKING", guidance, d, (d / WALK_MPS).roundToInt(), emptyList(), emptyList(), listOf(a, b))
    }

    /** 지하철 시간표: 역 → [(출발 초(그날 0시부터, 자정 넘으면 86400 이상), 그 열차가 서는 역 차례)] */
    class Timetable(val deps: Map<String, List<Pair<Int, List<String>>>>, /** 주말·공휴일인데 평일 시간표뿐인 역 */ val weekday: Set<String> = emptySet())

    /** 시간표 조각 sub_<칸>.json 들 → [Timetable] ({"v":2, "ids", "seqs", "d":{역:[분, 차례 번호, …]}}) */
    fun parseSubs(texts: List<String>, allWeekday: Boolean = false): Timetable {
        val weekday = HashSet<String>()
        val out = HashMap<String, List<Pair<Int, List<String>>>>()
        for (text in texts) {
            val root = runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *> ?: continue
            val ids = root["ids"].l().map { it.s() }
            val seqs = root["seqs"].l().map { q -> q.l().map { ids.getOrElse(it.i()) { "" } } }
            if (allWeekday) (root["d"] as? Map<*, *>)?.keys?.mapTo(weekday) { it.toString() } else root["wk"].l().mapTo(weekday) { it.s() }
            for ((k, v) in (root["d"] as? Map<*, *>).orEmpty()) {
                val key = k.toString()
                if (key in out) continue
                val flat = v.l()
                out[key] = (0 until flat.size / 2).mapNotNull { n -> seqs.getOrNull(flat[2 * n + 1].i())?.let { flat[2 * n].i() * 60 to it } }
            }
        }
        return Timetable(out, weekday)
    }

    /** 지하철 구간 a → z 를 지금(at, 하루 중 초) 뒤 처음 떠나는, z 에 서는 열차 출발 초. 3시간 안에 없으면 null. 시간표에 없는 역이면 -1 */
    fun nextTrain(tt: Timetable?, a: String, z: String, at: Int, end: (String) -> Unit = {}): Int? {
        val deps = tt?.deps?.get(a) ?: return -1
        var best = Int.MAX_VALUE; var any = false; var last = ""
        for ((d, seq) in deps) {
            val i = seq.indexOf(a)
            if (i < 0 || seq.subList(i + 1, seq.size).indexOf(z) < 0) continue
            any = true
            for (v in intArrayOf(d, d - 86400, d + 86400)) if (v in at until best) { best = v; last = seq.last() }
        }
        if (!any) return -1
        return if (best != Int.MAX_VALUE && best - at <= 3 * 3600) best.also { end(last) } else null
    }

    /**
     * 찾은 것 → 경로 꼴 (출발·갈아타기·도착 걷기 포함).
     * tt·now 가 있으면 지하철 구간 기다림을 역 시간표로 (웹 subwayTimes 와 같음). 막차가 지났으면 null
     */
    fun toRoute(net: Net, r: Found, from: LatLng, to: LatLng, tt: Timetable? = null, now: Int? = null): TransitPlan.Route? {
        val steps = ArrayList<TransitPlan.Step>()
        val fareRides = ArrayList<TransitFare.Ride>()
        fun at(s: Int) = LatLng(net.lat[s], net.lng[s])
        if (r.access > 20) steps += walkStep("${net.name[r.first]}까지 걷기", r.access, from, at(r.first))
        var t = walkSec(r.access); var rideN = 0; var total = r.total
        for (L in r.legs) when (L) {
            is Leg.Walk -> { steps += walkStep("${net.name[L.a]}에서 ${net.name[L.b]}까지 걸어서 갈아타기", L.m, at(L.a), at(L.b)); t += walkSec(L.m) }
            is Leg.Ride -> {
                val p = net.pats[L.p]
                val ss = (L.i..L.j).map { p.stops[it] }
                val pts = ss.map(::at)
                var m = 0.0
                for (x in 1 until pts.size) m += meters(pts[x - 1].lat, pts[x - 1].lng, pts[x].lat, pts[x].lng)
                val sub = p.kind == SUBWAY
                if (rideN++ > 0) t += TRANSFER_EXTRA_S
                var wait = L.w; var fitted = false
                val hours = p.first + p.cum[L.i] to p.last + p.cum[L.i]
                var sched: Int? = null; var dest: String? = null
                if (sub && tt != null && now != null) {
                    val atSec = now + t.roundToInt()
                    when (val dep = nextTrain(tt, net.id[ss.first()], net.id[ss.last()], atSec) { dest = it }) {
                        null -> return null
                        -1 -> {}
                        else -> { fitted = true; total += (dep - atSec) - wait; wait = (dep - atSec).toDouble(); sched = Math.floorMod(dep, 86400) }
                    }
                }
                // 앞에서 탄 지하철을 시간표로 옮겼으면 닿는 때가 달라짐: 그 시각으로 다시 봄 (막차가 지났으면 못 탐, 첫차를 기다리면 그 시각을 앎). 웹 retime 과 같음
                if (now != null && !fitted) {
                    val (w, isFirst) = hoursWait(hours.first, hours.second, now + t, waitOf(p, rideN > 1)) ?: return null
                    total += w - wait; wait = w
                    if (isFirst) sched = Math.floorMod(hours.first, 86400)
                }
                val ride = p.cum[L.j] - p.cum[L.i]
                fareRides += TransitFare.Ride(sub, p.name, p.cate, p.kind, (m * 1.15).roundToInt(), net.name[ss.first()], net.name[ss.last()],
                    LatLng(net.lat[ss.first()], net.lng[ss.first()]), LatLng(net.lat[ss.last()], net.lng[ss.last()]))
                t += wait + ride
                steps += TransitPlan.Step(if (sub) "SUBWAY" else "BUS", null, (m * 1.15).roundToInt(), ride,
                    ss.map { net.name[it] }, listOf(TransitPlan.Vehicle(label(p), if (sub) null else when (p.kind) { EXPRESS -> "시외·고속"; AIRPORT -> "공항"; else -> null })), pts,
                    stopIds = ss.map { net.id[it] }, routeId = p.live, waitSec = wait.roundToInt(), headSec = p.head, sched = sched,
                    estSec = waitOf(p, rideN > 1).roundToInt(), hours = hours,
                    lineEnd = net.name[p.stops.last()], destId = dest)
            }
        }
        if (r.egress > 20) steps += walkStep("${net.name[r.last]}에서 내려 걷기", r.egress, at(r.last), to)
        val rides = steps.filter { it.type != "WALKING" }
        val type = when {
            rides.all { it.type == "SUBWAY" } -> "SUBWAY"
            rides.all { it.type == "BUS" } -> "BUS"
            else -> "BUS_AND_SUBWAY"
        }
        return TransitPlan.Route(type, steps.sumOf { it.distance }, max(1.0, total).roundToInt(), max(0, rides.size - 1), TransitFare.fareOf(fareRides), steps, TransitFare.groundOf(fareRides))
    }

    private fun key(net: Net, r: Found) = r.legs.filterIsInstance<Leg.Ride>().joinToString(">") { net.pats[it.p].name + "@" + net.pats[it.p].stops[it.i] }

    /** 경로 여러 개: 가장 빠른 경로의 가장 오래 탄 노선을 빼고 다시 찾기를 몇 번 + 지하철 위주·버스만 하나씩 */
    fun plan(net: Net, from: LatLng, to: LatLng, now: Int? = null, tt: Timetable? = null): List<TransitPlan.Route> {
        val found = ArrayList<Found>(); val seen = HashSet<String>(); val ban = HashSet<Int>()
        for (round in 0 until 5) {
            val rs = raptor(net, from.lat, from.lng, to.lat, to.lng, now, ban)
            if (rs.isEmpty()) break
            var added = false
            for (r in rs) if (seen.add(key(net, r))) { found += r; added = true }
            val longest = rs.last().legs.filterIsInstance<Leg.Ride>()
                .maxByOrNull { net.pats[it.p].cum[it.j] - net.pats[it.p].cum[it.i] } ?: break
            val nm = net.pats[longest.p].name
            net.pats.forEachIndexed { i, p -> if (p.name == nm) ban += i }
            if (!added && round > 1) break
        }
        val subway = HashSet<Int>(); val other = HashSet<Int>()
        net.pats.forEachIndexed { i, p -> (if (p.kind == SUBWAY) subway else other) += i }
        if (subway.isNotEmpty()) for (b in listOf(other, subway)) {
            for (r in raptor(net, from.lat, from.lng, to.lat, to.lng, now, b)) if (seen.add(key(net, r))) found += r
        }
        // 시간표로 맞추고, 막차가 지난 지하철을 타는 경로는 다른 경로가 있으면 뺌
        val timed = found.mapNotNull { toRoute(net, it, from, to, tt, now) }
        return pick(timed.ifEmpty { found.mapNotNull { toRoute(net, it, from, to)?.copy(missed = true) } })
    }

    private fun score(r: TransitPlan.Route) = r.totalTime + TRANSFER_COST_S * r.transfers
    private fun hasSub(r: TransitPlan.Route) = r.steps.any { it.type == "SUBWAY" }

    /** 5개 (가장 빠른 것의 1.6배 + 10분 넘게 느린 것은 뺌). 지하철 타는 경로·버스만 경로가 있으면 하나씩은 */
    fun pick(all: List<TransitPlan.Route>, n: Int = 5): List<TransitPlan.Route> {
        if (all.isEmpty()) return all
        val routes = all.sortedBy(::score)
        val fastest = routes.minOf { it.totalTime }
        val ok = routes.filter { it.totalTime <= fastest * 1.6 + 600 }
        val out = ok.take(n).toMutableList()
        for (want in listOf(true, false)) {
            if (out.any { hasSub(it) == want }) continue
            val r = ok.firstOrNull { hasSub(it) == want } ?: continue
            for (i in out.indices.reversed()) {
                if (i == 0) break
                val kind = hasSub(out[i])
                if (out.count { hasSub(it) == kind } > 1) { out[i] = r; break }
            }
        }
        return out.sortedBy(::score)
    }

    /** 기차 말고 버스·지하철로 a → b 가장 나은 하나 (없으면 null) */
    fun ground(net: Net, a: LatLng, b: LatLng, sec: Int, tt: Timetable?): TransitPlan.Route? =
        raptor(net, a.lat, a.lng, b.lat, b.lng, sec).mapNotNull { toRoute(net, it, a, b, tt, sec) }.minByOrNull(::score)

    /** 출발·도착을 덮는 조각들: 70km 안이면 둘을 감싼 칸 전부, 멀면 두 끝 둘레만 */
    fun tilesFor(from: LatLng, to: LatLng, have: Set<String>? = null): List<String> {
        fun t(v: Double) = floor(v / TILE).toInt()
        val pad = 0.012
        val keys = LinkedHashSet<String>()
        fun box(la0: Double, lo0: Double, la1: Double, lo1: Double) {
            // 어느 쪽으로 가든 바깥으로 넓힘 (2026-12-30: 남서쪽으로 가면 거꾸로 좁아졌음)
            for (y in t(min(la0, la1) - pad)..t(max(la0, la1) + pad)) for (x in t(min(lo0, lo1) - pad)..t(max(lo0, lo1) + pad)) keys += "${y}_$x"
        }
        if (meters(from.lat, from.lng, to.lat, to.lng) / 1000 <= 70) box(from.lat, from.lng, to.lat, to.lng)
        else for (p in listOf(from, to)) box(p.lat, p.lng, p.lat, p.lng)
        return keys.filter { have == null || it in have }
    }

    /** 주말·공휴일인데 평일 시간표뿐인 역을 타는 경로의 출처 글에 붙임 (화면 경고도 이것을 봄) */
    const val WEEKDAY_NOTE = " · 이 지하철역은 평일 시간표로 맞춘 시각이에요. 주말·공휴일에는 다를 수 있어요"

    /** 그 시각의 운행 요일 0 평일 · 1 토요일 · 2 일요일과 공휴일 (새벽 2시까지는 전날 운행: 첫차를 3시간까지 기다려 주므로 그 뒤는 그날 첫차, 웹 transitroute.js dayKind 와 같음) */
    fun dayKind(ms: Long = System.currentTimeMillis()): Int =
        when (Holidays.scheduleDay(java.time.Instant.ofEpochMilli(ms - 2 * 3_600_000L).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDate())) {
            java.time.DayOfWeek.SATURDAY -> 1
            java.time.DayOfWeek.SUNDAY -> 2
            else -> 0
        }

    fun kstDaySec(ms: Long = System.currentTimeMillis()): Int = Math.floorMod(ms / 1000 + 9 * 3600, 86400L).toInt()

    // ── 받기 ──
    /** 마지막 길찾기에 쓴 지하철 시간표 (버스 시각이 바뀌면 뒤 지하철 환승도 다시 맞춤, [TransitLive.retime]) */
    @Volatile var lastTrains: Timetable? = null
        private set
    private val client: OkHttpClient by lazy { Http.builder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build() }
    private var index: Set<String>? = null
    private var subIndex: Set<String> = emptySet()
    /** 토·일 시간표 조각(sat_·sun_)도 있는지 */
    private var subDays = false
    private val subCache = object : LinkedHashMap<String, String>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) = size > 8
    }
    private val cache = object : LinkedHashMap<String, TileData>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, TileData>?) = size > 8
    }

    private fun get(url: String): String? = runCatching {
        client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body.string() else null }
    }.getOrNull()

    private suspend fun tile(base: String, key: String): TileData? {
        synchronized(cache) { cache[key] }?.let { return it }
        val text = withContext(Dispatchers.IO) { get("$base/data/transit/$key.json") } ?: return null
        val got = RouteWork.lock.withLock { synchronized(cache) { cache[key] } ?: withContext(Dispatchers.Default) { parseTile(text) } } ?: return null
        synchronized(cache) { cache[key] = got }
        return got
    }

    /**
     * 공공 자료로 대중교통 경로. (결과 코드, 경로들). 결과 코드: OK · NO_RESULTS · FAR(너무 멂) · EQUAL_POINTS · NO_DATA(자료를 못 받음)
     */
    suspend fun find(fromLat: Double, fromLng: Double, toLat: Double, toLng: Double, nowMs: Long = System.currentTimeMillis(), trains: Boolean = true): Pair<String, List<TripPlan>> {
        val km = meters(fromLat, fromLng, toLat, toLng) / 1000
        if (km > MAX_KM) return "FAR" to emptyList()
        if (km < 0.3) return "EQUAL_POINTS" to emptyList()
        val base = DataProxy.current?.url?.trimEnd('/') ?: return "NO_DATA" to emptyList()
        val have = index ?: withContext(Dispatchers.IO) {
            get("$base/data/transit/index.json")?.let { body ->
                val root = runCatching { MiniJson.parse(body) }.getOrNull() as? Map<*, *>
                subDays = root?.get("days")?.toString() == "true"   // MiniJson 은 참을 글자로 줌
                subIndex = (root?.get("sub") as? List<*>)?.map { it.toString() }?.toSet().orEmpty()
                (root?.get("tiles") as? List<*>)?.map { it.toString() }?.toSet()
            }
        }?.also { index = it } ?: return "NO_DATA" to emptyList()
        val from = LatLng(fromLat, fromLng); val to = LatLng(toLat, toLng)
        val keys = tilesFor(from, to, have)
        val tiles = coroutineScope { keys.map { async { tile(base, it) } }.awaitAll() }.filterNotNull()
        if (tiles.isEmpty()) return (if (keys.isEmpty()) "NO_RESULTS" else "NO_DATA") to emptyList()
        // 지하철 시간표 (지하철이 있는 칸만, 못 받으면 배차 어림 그대로)
        val day = dayKind(nowMs)
        val part = if (subDays) listOf("sub_", "sat_", "sun_")[day] else "sub_"
        val subTexts = coroutineScope {
            tilesFor(from, to, subIndex).map { part + it }.map { k ->
                async {
                    synchronized(subCache) { subCache[k] } ?: withContext(Dispatchers.IO) { get("$base/data/transit/$k.json") }
                        ?.also { synchronized(subCache) { subCache[k] = it } }
                }
            }.awaitAll()
        }.filterNotNull()
        // 기차 지연: 최근 2주 평균, 오늘이면 직접 고친 것까지
        val date = java.time.Instant.ofEpochMilli(nowMs).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDate()
        val late = if (trains && km >= RailRouter.MIN_KM) runCatching { TrainLate.forTrip(date) }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }.getOrNull() else null
        val routes = RouteWork.lock.withLock {
            withContext(Dispatchers.Default) {
                val tt = if (subTexts.isEmpty()) null else parseSubs(subTexts, allWeekday = day > 0 && !subDays)
                lastTrains = tt
                val net = buildNet(tiles, day); val now = kstDaySec(nowMs)
                val base = plan(net, from, to, now, tt)
                // 기차 (KTX·ITX·무궁화 …): 멀 때만
                val rail = if (trains && km >= RailRouter.MIN_KM) RailTrains.load() else null
                if (rail == null) base else {
                    val got = RailRouter.routes(rail, RailRouter.dayTrains(rail, date, late?.let { rail.delays(it.first, it.second) }.orEmpty()), from, to, now) { a, b, sec -> ground(net, a, b, sec, tt) }
                    // 막차가 지난 버스·지하철은 기차 경로가 있으면 견주지 않음 (기다림을 못 맞춘 짧은 시간이라 탈 수 있는 기차가 밀려났음)
                    RailRouter.merge(got, if (got.isEmpty()) base else base.filter { !it.missed })
                }
            }
        }
        val plans = TransitPlan.dedupe(routes.mapNotNull { r ->
            TransitPlan.toPlan(r, SOURCE + (if (r.steps.any { s -> s.type == "SUBWAY" && s.stopIds.firstOrNull()?.let { it in lastTrains?.weekday.orEmpty() } == true }) WEEKDAY_NOTE else "") + if (r.steps.any { it.type == "TRAIN" }) RailRouter.SOURCE else "")
        })
        // 지하철 구간은 선로 모양으로
        val sub = if (plans.any { p -> p.legs.any { it.subway } }) withContext(Dispatchers.IO) { SubRide.data() } else null
        return (if (plans.isEmpty()) "NO_RESULTS" else "OK") to plans.map { p -> p.copy(legs = p.legs.map { SubRide.track(it, sub) }) }
    }
}
