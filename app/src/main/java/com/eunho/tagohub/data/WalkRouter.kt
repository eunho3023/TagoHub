package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.lang.ref.SoftReference
import java.util.PriorityQueue
import java.util.concurrent.TimeUnit
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 걷기·자전거 길찾기 (공공 자료, 2026-12-18): 국토지리정보원 도로중심선을 0.05° 칸으로 나눈 조각
 * (서버 data/walk/<칸>.bin, pipeline/build_walk_tiles.py)을 출발·도착 둘레만 받아 폰에서 가장 짧은 길(A*)을 찾음.
 * 인도·자전거도로·육교 표시는 pipeline/build_walk_paths.mjs (2026-12-22). 웹 site/js/walkroute.js 와 같은 방법. 고속국도·도시고속도로와 자동차 전용도로는 조각에 없음. 좁은 길(폭 3m 안)은 자전거만 조금 멀게 침.
 */
object WalkRouter {
    private const val TILE_E5 = 5000
    const val WALK_MPS = 4000.0 / 3600     // 걷기 시속 4km
    const val BIKE_MPS = 15000.0 / 3600    // 자전거 시속 15km
    const val MAX_WALK_M = 20000.0
    const val MAX_BIKE_M = 50000.0
    private const val SNAP_M = 300.0
    /** 그 안에 서로 이어지는 길이 없으면 여기까지 (섬 선착장·넓은 부지) */
    private const val SNAP_FAR_M = 1000.0
    private const val ALT_FROM_M = 25.0
    private const val ALT_MORE_M = 120.0
    private const val ALT_MAX = 40
    private const val STATION_M = 100.0
    private const val KX = 88000.0
    private const val KY = 111000.0

    /** 무엇으로 가는지. Car 는 표준노드링크에 도로가 없는 곳의 자동차 길 (자전거·보행자 길과 육교로는 못 감) */
    enum class Mode { Walk, Bicycle, Car }
    /** 길 표시: 좁은 길, 인도 있음, 자전거도로 있음, 자전거·보행자 길, 육교 */
    private const val NARROW = 1
    private const val SIDEWALK = 4
    private const val BIKE = 8
    private const val PATH = 16
    private const val OVERPASS = 32
    /** 인도 표시 없는 터널·지하차도: 3배 멀게 쳐서 다른 길이 있으면 피함 */
    private const val TUNNEL = 64
    /** 길마다 거리에 곱하는 값 (웹 walkroute.js costOf 와 같음). 못 가는 길은 무한대 */
    fun costOf(flag: Int, mode: Mode, easy: Boolean = EasyWalk.on.value): Double = when (mode) {
        Mode.Car -> if (flag and (PATH or OVERPASS) != 0) Double.POSITIVE_INFINITY else if (flag and NARROW != 0) 1.3 else 1.0
        Mode.Bicycle -> if (flag and TUNNEL != 0) 3.0 else if (flag and OVERPASS != 0) 3.0 else if (flag and (BIKE or PATH) != 0) 1.0 else if (flag and NARROW != 0) 1.6 else 1.25
        // easy: 「육교 적게」 (EasyWalk.kt)
        Mode.Walk -> if (flag and TUNNEL != 0) 3.0 else if (easy && flag and OVERPASS != 0) 4.0 else if (flag and (SIDEWALK or PATH or OVERPASS or NARROW) != 0) 1.0 else 1.1
    }

    /** 터널: 인도 표시 없는 터널·지하차도, 좋은 길: 인도(자전거는 자전거도로) 있는 길, 그 밖 (웹 walkroute.js spans 와 같음) */
    enum class SpanKind { Good, Road, Tunnel }
    class Span(val kind: SpanKind, val points: List<LatLng>, val meters: Double)

    /** 길 종류 한 줄: "인도 있는 길 1.2km (78%) · 육교 1곳", 자전거는 "자전거도로 3.1km (45%)" (웹 kindText 와 같음) */
    fun kindText(meters: Int, side: Int, bike: Int, over: Int, bicycle: Boolean, tunnel: Int = 0): String {
        if (meters <= 0) return ""
        val part = if (bicycle) bike else side
        val km = if (part >= 1000) String.format(java.util.Locale.US, "%.1fkm", part / 1000.0) else "${part}m"
        val pct = min(100, (part * 100.0 / meters).roundToInt())
        val head = if (bicycle) (if (part < 50) "자전거도로 거의 없음" else "자전거도로 $km ($pct%)")
        else if (part < 50) "인도 표시된 길 거의 없음" else "인도 있는 길 $km ($pct%)"
        return head + (if (over > 0) " · 육교 ${over}곳" else "") + if (tunnel > 0) " · 인도 표시 없는 터널·지하차도 ${tunnel}곳" else ""
    }

    /** 칸 하나: 받은 원본과 칸 번호 */
    class Tile(val bytes: ByteArray, val ty: Int, val tx: Int)

    /**
     * 길들을 이은 도로망. 자전거 길은 링크가 40만 개까지 되어 길·점마다 객체를 만들면 폰 메모리가 모자라 앱이 꺼졌음 → 숫자 배열로 (2026-12-22).
     * i 번째 길의 점은 xy[ptAt[i] until ptAt[i + 1]] (위도·경도 ×10만), 방향 있는 길 h = 길 × 2 + (0 앞으로, 1 거꾸로)
     */
    class Net internal constructor(val size: Int, private val flags: ByteArray, private val ptAt: IntArray, private val xy: IntArray) {
        fun flag(l: Int) = flags[l].toInt() and 0xff
        fun count(l: Int) = ptAt[l + 1] - ptAt[l]
        fun lat(l: Int, i: Int) = xy[(ptAt[l] + i) * 2] / 1e5
        fun lng(l: Int, i: Int) = xy[(ptAt[l] + i) * 2 + 1] / 1e5
        fun at(l: Int, i: Int) = LatLng(lat(l, i), lng(l, i))
        internal val len = DoubleArray(size) { l ->
            var m = 0.0
            for (i in 1 until count(l)) m += hypot((lat(l, i - 1) - lat(l, i)) * KY, (lng(l, i - 1) - lng(l, i)) * KX)
            m
        }
        private fun key(l: Int, i: Int) = xy[(ptAt[l] + i) * 2] * 20_000_000L + xy[(ptAt[l] + i) * 2 + 1]
        /** 길 끝점들 (좌표가 같으면 한 점), 정렬 */
        private val nodes: LongArray = run {
            val k = LongArray(size * 2) { if (it and 1 == 0) key(it / 2, 0) else key(it / 2, count(it / 2) - 1) }
            k.sort()
            var n = 0
            for (i in k.indices) if (i == 0 || k[i] != k[i - 1]) k[n++] = k[i]
            k.copyOf(n)
        }
        internal val nodeCount get() = nodes.size
        internal fun nodeAt(n: Int) = LatLng((nodes[n] / 20_000_000L) / 1e5, (nodes[n] % 20_000_000L) / 1e5)
        private val first = IntArray(size) { nodes.binarySearch(key(it, 0)) }
        private val last = IntArray(size) { nodes.binarySearch(key(it, count(it) - 1)) }
        internal fun from(h: Int) = if (h and 1 == 0) first[h / 2] else last[h / 2]
        internal fun to(h: Int) = if (h and 1 == 0) last[h / 2] else first[h / 2]
        internal val outAt = IntArray(nodes.size + 1)
        internal val out = IntArray(size * 2)
        init {
            for (h in out.indices) outAt[from(h) + 1]++
            for (n in nodes.indices) outAt[n + 1] += outAt[n]
            val next = outAt.copyOf()
            for (h in out.indices) out[next[from(h)]++] = h
        }
        /** 이어진 길 묶음: 점마다 대표 점 (합집합 찾기) */
        private val up = IntArray(nodes.size) { it }
        private fun root(n: Int): Int { var x = n; while (up[x] != x) { up[x] = up[up[x]]; x = up[x] }; return x }
        init { for (l in 0 until size) up[root(first[l])] = root(last[l]) }
        internal fun group(l: Int) = root(first[l])
        /** 자동차용 묶음: 자전거·보행자 길과 육교를 뺀 이어짐 (그 길로만 이어진 두 곳을 이어졌다고 보지 않게) */
        private val carUp: IntArray by lazy {
            val u = IntArray(nodes.size) { it }
            fun r(n: Int): Int { var x = n; while (u[x] != x) { u[x] = u[u[x]]; x = u[x] }; return x }
            for (l in 0 until size) if (flag(l) and (16 or 32) == 0) u[r(first[l])] = r(last[l])
            for (n in u.indices) u[n] = r(n)
            u
        }
        internal fun group(l: Int, car: Boolean) = if (car) carUp[first[l]] else group(l)
        internal fun line(l: Int) = List(count(l)) { at(l, it) }
    }

    /**
     * [points] 길 위만 (출발·도착에서 가장 가까운 길 위 점부터·까지). [off] 는 길에서 떨어진 출발·도착 점
     * (학교 운동장·건물 안처럼 길이 없는 곳, 1m 넘을 때만, 아니면 null) → [gaps] 로 지도에 옅은 점선으로 따로.
     * [meters] 에는 그 연결도 넣음
     */
    data class Ride(val points: List<LatLng>, val meters: Int, val seconds: Int, val offStart: LatLng? = null, val offEnd: LatLng? = null,
        /** 인도(또는 보행자 길)·자전거도로로 가는 거리 m, 지나는 육교 수 */
        val side: Int = 0, val bike: Int = 0, val over: Int = 0, val tunnel: Int = 0,
        /** 지도에 색을 나눠 그릴 구간 */
        val spans: List<Span> = emptyList()) {
        val gaps: List<List<LatLng>> get() = listOfNotNull(offStart?.let { listOf(it, points.first()) }, offEnd?.let { listOf(points.last(), it) })
        /** 연결까지 한 줄로 (대중교통 걷기처럼 따로 그리지 않을 때) */
        val full: List<LatLng> get() = listOfNotNull(offStart) + points + listOfNotNull(offEnd)
    }

    fun dist(a: LatLng, b: LatLng) = hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * KX)

    /** 칸 파일들 → 도로망 (형식은 build_walk_tiles.py, 모양이 다른 칸은 뺌) */
    fun buildNet(tiles: List<Tile>): Net {
        var flags = ByteArray(1024); var ptAt = IntArray(1025); var xy = IntArray(8192)
        var n = 0; var np = 0
        for (t in tiles) {
            val b = t.bytes
            if (b.size < 7 || b[0] != 'W'.code.toByte() || b[1] != 'K'.code.toByte() || b[2] != '1'.code.toByte()) continue
            var o = 3
            val links = (b[o].toInt() and 0xff) or ((b[o + 1].toInt() and 0xff) shl 8) or ((b[o + 2].toInt() and 0xff) shl 16) or ((b[o + 3].toInt() and 0xff) shl 24)
            o += 4
            fun uv(): Long {
                var v = 0L; var s = 0; var c: Int
                do { c = b[o++].toInt() and 0xff; v = v or ((c and 0x7f).toLong() shl s); s += 7 } while (c and 0x80 != 0)
                return v
            }
            fun zz(): Long { val v = uv(); return if (v and 1L == 1L) -((v + 1) / 2) else v / 2 }
            runCatching {
                repeat(links) {
                    val cnt = uv().toInt()
                    val flag = b[o++]
                    // 파일이 깨져 점 수가 엉뚱하면 여기서 그만 (점 하나가 2바이트 이상)
                    require(cnt in 0..(b.size - o) / 2)
                    while ((np + cnt) * 2 > xy.size) xy = xy.copyOf(xy.size * 3 / 2)
                    if (n + 2 > ptAt.size) { ptAt = ptAt.copyOf(ptAt.size * 3 / 2); flags = flags.copyOf(ptAt.size) }
                    var la = t.ty.toLong() * TILE_E5; var ln = t.tx.toLong() * TILE_E5
                    for (i in 0 until cnt) { la += zz(); ln += zz(); xy[(np + i) * 2] = la.toInt(); xy[(np + i) * 2 + 1] = ln.toInt() }
                    if (cnt >= 2) { flags[n] = flag; np += cnt; n++; ptAt[n] = np }
                }
            }
        }
        return Net(n, flags.copyOf(n), ptAt.copyOf(n + 1), xy.copyOf(np * 2))
    }

    /** 출발·도착 사이 띠(양옆 max(1km, 거리 15%))에 걸치는 칸 */
    fun tilesFor(a: LatLng, b: LatLng, wide: Int = 1): List<Pair<Int, Int>> {
        val margin = max(1000.0, dist(a, b) * 0.15) * wide
        val half = hypot(0.025 * KY, 0.025 * KX)
        val y0 = floor((min(a.lat, b.lat) - margin / KY) * 20).toInt(); val y1 = floor((max(a.lat, b.lat) + margin / KY) * 20).toInt()
        val x0 = floor((min(a.lng, b.lng) - margin / KX) * 20).toInt(); val x1 = floor((max(a.lng, b.lng) + margin / KX) * 20).toInt()
        val out = ArrayList<Pair<Int, Int>>()
        for (ty in y0..y1) for (tx in x0..x1) {
            if (project(LatLng((ty + 0.5) / 20, (tx + 0.5) / 20), a, b).first <= margin + half) out.add(ty to tx)
        }
        return out
    }

    /** p 를 a-b 조각에 내림: (거리 m, 그 점) */
    private fun project(p: LatLng, a: LatLng, b: LatLng): Pair<Double, LatLng> {
        val dx = (b.lng - a.lng) * KX; val dy = (b.lat - a.lat) * KY
        val px = (p.lng - a.lng) * KX; val py = (p.lat - a.lat) * KY
        val ll = dx * dx + dy * dy
        val t = if (ll == 0.0) 0.0 else ((px * dx + py * dy) / ll).coerceIn(0.0, 1.0)
        return hypot(px - t * dx, py - t * dy) to LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t)
    }

    private class Snap(val li: Int, val i: Int, val d: Double, val at: LatLng)

    /**
     * p 에서 maxM 안의 길을 이어진 길 묶음마다 가장 가까운 것 하나씩.
     * 가장 가까운 길 하나만 보면, 바깥과 이어지지 않은 광장·주차장 안 짧은 길에 붙어 길을 못 찾았음 (서울시청·원주시청, 웹 walkroute.js 와 같음)
     */
    private fun snaps(net: Net, p: LatLng, maxM: Double, mode: Mode, road: Boolean): Map<Int, Snap> {
        val best = HashMap<Int, Snap>()
        val padY = maxM / KY + 0.0003; val padX = maxM / KX + 0.0006
        for (l in 0 until net.size) if (costOf(net.flag(l), mode) < Double.POSITIVE_INFINITY && !(road && net.flag(l) and (PATH or OVERPASS) != 0)) for (i in 0 until net.count(l) - 1) {
            val la = net.lat(l, i); val lb = net.lat(l, i + 1)
            if (min(la, lb) - p.lat > padY || p.lat - max(la, lb) > padY) continue
            val na = net.lng(l, i); val nb = net.lng(l, i + 1)
            if (min(na, nb) - p.lng > padX || p.lng - max(na, nb) > padX) continue
            val (d, at) = project(p, LatLng(la, na), LatLng(lb, nb))
            if (d > maxM) continue
            val g = net.group(l, mode == Mode.Car); val old = best[g]
            if (old == null || d < old.d) best[g] = Snap(l, i, d, at)
        }
        return best
    }

    /** 출발·도착을 서로 이어진 길에 붙임: 두 거리의 합이 가장 짧은 묶음 */
    private fun snapPair(net: Net, a: LatLng, b: LatLng, mode: Mode, road: Boolean): Pair<Snap, Snap>? {
        for (r in doubleArrayOf(SNAP_M, SNAP_FAR_M)) {
            val sa = snaps(net, a, r, mode, road); val sb = snaps(net, b, r, mode, road)
            sa.mapNotNull { (g, x) -> sb[g]?.let { x to it } }.minByOrNull { (x, y) -> x.d + y.d }?.let { return it }
        }
        return null
    }

    /**
     * 기차역은 조금 더 먼 길에도 붙여 봄: 역 좌표가 승강장 쪽이라 가장 가까운 길이 선로 건너편이면
     * 역 뒤로 나가 0.9km 돌아갔음 (전주역 → 첫마중길 정류장, 2026-12-31). 웹 walkroute.js others 와 같음.
     * 역에서만: 다른 곳에도 쓰면 선로·하천을 가로지르는 없는 지름길이 생김
     */
    private fun others(net: Net, p: LatLng, base: Snap, mode: Mode, road: Boolean): List<Snap> {
        if (base.d < ALT_FROM_M) return emptyList()
        val g = net.group(base.li, false); val best = HashMap<Int, Snap>()
        val maxM = base.d + ALT_MORE_M
        val padY = maxM / KY + 0.0003; val padX = maxM / KX + 0.0006
        for (l in 0 until net.size) if (l != base.li && net.group(l, false) == g && costOf(net.flag(l), mode) < Double.POSITIVE_INFINITY && !(road && net.flag(l) and (PATH or OVERPASS) != 0)) for (i in 0 until net.count(l) - 1) {
            val la = net.lat(l, i); val lb = net.lat(l, i + 1)
            if (min(la, lb) - p.lat > padY || p.lat - max(la, lb) > padY) continue
            val na = net.lng(l, i); val nb = net.lng(l, i + 1)
            if (min(na, nb) - p.lng > padX || p.lng - max(na, nb) > padX) continue
            val (d, at) = project(p, LatLng(la, na), LatLng(lb, nb))
            val old = best[l]
            if (d <= maxM && (old == null || d < old.d)) best[l] = Snap(l, i, d, at)
        }
        return best.values.sortedWith(compareBy({ it.d }, { it.li })).take(ALT_MAX)
    }
    /** 기차역 자리인지 (역 좌표 100m 안. 더 넓히면 역 옆 집에서 선로를 가로지름) */
    internal fun nearStation(p: LatLng, stations: List<LatLng>) = stations.any { dist(p, it) <= STATION_M }

    /** 출발·도착 점과 가장 가까운 길을 잇는 조각 */
    private class Edge(val from: Int, val to: Int, val cost: Double, val len: Double, val pts: List<LatLng>, val flag: Int, val snap: Snap? = null)
    private class Item(val f: Double, val n: Int)

    private fun length(pts: List<LatLng>) = pts.zipWithNext().sumOf { (p, q) -> dist(p, q) }

    /** 도로망에서 a → b 가장 짧은 길 (A*), 못 찾으면 null */
    fun route(net: Net, a: LatLng, b: LatLng, mode: Mode, stationA: Boolean = false, stationB: Boolean = false): Ride? {
        val near = routeFrom(net, a, b, mode, false, stationA, stationB) ?: return null
        if (mode == Mode.Car || !near.onPath) return near.ride
        // 강가 자전거길에 붙었으면 그 옆 큰길에서도 찾아 보고 덜 드는 쪽 (제방 아래 길에 붙어 0.6km 돌아갔음, 대전 갑천 2026-12-22)
        val road = routeFrom(net, a, b, mode, true, stationA, stationB)
        return if (road != null && road.cost < near.cost) road.ride else near.ride
    }

    private class Found(val ride: Ride, val cost: Double, val onPath: Boolean)

    /** [road]: 출발·도착을 자전거·보행자 길과 육교 말고 도로에 붙임 */
    private fun routeFrom(net: Net, a: LatLng, b: LatLng, mode: Mode, road: Boolean, stationA: Boolean, stationB: Boolean): Found? {
        val (sa, sb) = snapPair(net, a, b, mode, road) ?: return null
        fun lf(l: Int) = costOf(net.flag(l), mode)
        val s = net.nodeCount; val t = s + 1
        // 붙일 곳 후보: 가장 가까운 길(s·t)과 역 둘레의 조금 더 먼 길들. 더 먼 만큼은 두 배로 셈
        val more = listOf(if (mode == Mode.Walk && stationA) others(net, a, sa, mode, road) else emptyList(), if (mode == Mode.Walk && stationB) others(net, b, sb, mode, road) else emptyList())
        val total = t + 1 + more[0].size + more[1].size
        val starts = listOf(sa to s) + more[0].mapIndexed { k, x -> x to t + 1 + k }
        val goals = listOf(sb to t) + more[1].mapIndexed { k, x -> x to t + 1 + more[0].size + k }
        val slack = more[1].maxOfOrNull { dist(it.at, sb.at) } ?: 0.0
        val ends = ArrayList<Edge>(5)
        fun edge(u: Int, v: Int, pts: List<LatLng>, l: Int) { val len = length(pts); ends += Edge(u, v, len * lf(l), len, pts, net.flag(l)) }
        for ((x, n) in starts.drop(1)) ends += Edge(s, n, 2 * (x.d - sa.d), 0.0, emptyList(), 0, x)
        for ((x, n) in goals.drop(1)) ends += Edge(n, t, 2 * (x.d - sb.d), 0.0, emptyList(), 0, x)
        for ((x, n) in starts) {
            val p = net.line(x.li)
            edge(n, net.from(x.li * 2), listOf(x.at) + p.subList(0, x.i + 1).asReversed(), x.li)
            edge(n, net.to(x.li * 2), listOf(x.at) + p.subList(x.i + 1, p.size), x.li)
        }
        for ((x, n) in goals) {
            val p = net.line(x.li)
            edge(net.from(x.li * 2), n, p.subList(0, x.i + 1) + x.at, x.li)
            edge(net.to(x.li * 2), n, p.subList(x.i + 1, p.size).asReversed() + x.at, x.li)
        }
        for ((x, n) in starts) for ((y, k) in goals) if (x.li == y.li) {
            val p = net.line(x.li)
            val fwd = x.i < y.i || (x.i == y.i && dist(p[x.i], x.at) <= dist(p[x.i], y.at))
            val mid = if (fwd) p.subList(x.i + 1, y.i + 1) else p.subList(y.i + 1, x.i + 1).asReversed()
            edge(n, k, listOf(x.at) + mid + y.at, x.li)
        }
        val byNode = ends.indices.groupBy { ends[it].from }
        val where = HashMap<Int, LatLng>().apply { starts.forEach { (x, n) -> put(n, x.at) }; goals.forEach { (x, n) -> put(n, x.at) } }
        fun h(n: Int) = if (n == t) 0.0 else maxOf(0.0, dist(if (n < s) net.nodeAt(n) else where.getValue(n), sb.at) - slack)
        val g = DoubleArray(total) { Double.POSITIVE_INFINITY }
        // 어디로 왔는지: 0 이상이면 방향 있는 길, -2 - k 면 ends[k]
        val prev = IntArray(total) { -1 }
        val done = BooleanArray(total)
        val heap = PriorityQueue<Item>(11) { x, y -> x.f.compareTo(y.f) }
        g[s] = 0.0; heap.add(Item(h(s), s))
        while (heap.isNotEmpty()) {
            val u = heap.poll()!!.n
            if (done[u]) continue
            done[u] = true
            if (u == t) break
            fun relax(to: Int, cost: Double, by: Int) {
                val ng = g[u] + cost
                if (ng < g[to]) { g[to] = ng; prev[to] = by; heap.add(Item(ng + h(to), to)) }
            }
            if (u < s) for (k in net.outAt[u] until net.outAt[u + 1]) { val e = net.out[k]; relax(net.to(e), net.len[e / 2] * lf(e / 2), e) }
            byNode[u]?.forEach { k -> relax(ends[k].to, ends[k].cost, -2 - k) }
        }
        if (!done[t]) return null
        val chain = ArrayList<Edge>()
        var n = t
        while (n != s) {
            val p = prev[n]
            val e = if (p < 0) ends[-2 - p] else {
                val line = net.line(p / 2)
                Edge(net.from(p), n, 0.0, net.len[p / 2], if (p and 1 == 0) line else line.asReversed(), net.flag(p / 2))
            }
            chain.add(e); n = e.from
        }
        chain.reverse()
        val za = chain.first().takeIf { it.from == s }?.snap ?: sa; val zb = chain.last().takeIf { it.to == t }?.snap ?: sb
        val pts = arrayListOf(za.at)
        var m = dist(a, za.at); var side = 0.0; var bike = 0.0; var over = 0; var tunnel = 0; var inside = false
        val good = if (mode == Mode.Bicycle) BIKE or PATH else SIDEWALK or PATH
        val spans = ArrayList<Triple<SpanKind, ArrayList<LatLng>, Double>>()
        for (e in chain) {
            if (e.snap != null) continue
            m += e.len
            if (e.len > 0 && e.pts.size > 1) {
                val kind = if (e.flag and TUNNEL != 0) SpanKind.Tunnel else if (e.flag and good != 0) SpanKind.Good else SpanKind.Road
                val last = spans.lastOrNull()
                if (last?.first == kind) { last.second.addAll(e.pts.drop(1)); spans[spans.lastIndex] = last.copy(third = last.third + e.len) }
                else spans += Triple(kind, ArrayList(e.pts), e.len)
            }
            if (e.flag and (SIDEWALK or PATH) != 0) side += e.len
            if (e.flag and (BIKE or PATH) != 0) bike += e.len
            if (e.flag and OVERPASS != 0) over++
            // 터널 하나가 여러 길로 나뉘어 있어도 한 곳으로 셈 (출발·도착을 길 끝에 붙인 0m 조각은 빼고)
            if (e.len >= 5) { if (e.flag and TUNNEL != 0 && !inside) tunnel++; inside = e.flag and TUNNEL != 0 }
            for (p in e.pts) if (pts.last() != p) pts.add(p)
        }
        m += dist(zb.at, b)
        if (pts.last() != zb.at) pts.add(zb.at)
        val ride = Ride(pts, m.roundToInt(), (m / (if (mode == Mode.Walk) WALK_MPS else BIKE_MPS)).roundToInt(),
            offStart = a.takeIf { dist(it, za.at) >= 1.0 }, offEnd = b.takeIf { dist(zb.at, it) >= 1.0 },
            side = side.roundToInt(), bike = bike.roundToInt(), over = over, tunnel = tunnel, spans = spans.map { (k, p, l) -> Span(k, p, l) })
        return Found(ride, g[t] + 2 * (dist(a, sa.at) + dist(sb.at, b)), (net.flag(sa.li) or net.flag(sb.li) or net.flag(za.li) or net.flag(zb.li)) and (PATH or OVERPASS) != 0)
    }

    private val client: OkHttpClient by lazy { Http.builder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build() }
    /** 받은 칸은 압축된 원본 그대로 둠 */
    private const val CACHE_BYTES = 10_000_000
    private val tiles = LinkedHashMap<String, ByteArray>(64, 0.75f, true)
    private var cached = 0
    /** 마지막 도로망: 걷기와 자전거가 같은 구간이면 함께 씀 */
    private var lastNet: Pair<String, SoftReference<Net>>? = null

    private fun keep(key: String, b: ByteArray) = synchronized(tiles) {
        cached += b.size - (tiles.put(key, b)?.size ?: 0)
        val it = tiles.entries.iterator()
        while (cached > CACHE_BYTES && it.hasNext()) { cached -= it.next().value.size; it.remove() }
    }

    private suspend fun tile(base: String, ty: Int, tx: Int): ByteArray {
        val key = "${ty}_$tx"
        synchronized(tiles) { tiles[key] }?.let { return it }
        val got = withContext(Dispatchers.IO) {
            runCatching {
                client.newCall(Request.Builder().url("$base/data/walk/$key.bin").build()).execute().use { r ->
                    when {
                        r.isSuccessful -> r.body.bytes()
                        r.code == 404 -> ByteArray(0)     // 길이 없는 칸 (바다·산)
                        else -> null
                    }
                }
            }.getOrNull()
        } ?: return ByteArray(0)
        keep(key, got)
        return got
    }

    /** 공공 도로중심선으로 a → b 걷기(또는 자전거) 길. 멀거나 자료가 없거나 못 찾으면 null */
    suspend fun find(a: LatLng, b: LatLng, mode: Mode): Ride? {
        if (dist(a, b) > (if (mode == Mode.Walk) MAX_WALK_M else MAX_BIKE_M)) return null
        val base = DataProxy.current?.url?.trimEnd('/') ?: return null
        // 띠 안에서 이어지지 않으면(산·강을 멀리 돌아가는 길) 띠를 세 배로 넓혀 한 번 더
        return ride(base, a, b, mode, 1) ?: ride(base, a, b, mode, 3)
    }

    private suspend fun ride(base: String, a: LatLng, b: LatLng, mode: Mode, wide: Int): Ride? {
        val got = coroutineScope { tilesFor(a, b, wide).map { (ty, tx) -> async { Tile(tile(base, ty, tx), ty, tx) } }.awaitAll() }.filter { it.bytes.isNotEmpty() }
        // 넓힌 띠가 너무 크면 그만 (도로망을 만들다 메모리가 모자라 앱이 꺼지지 않게)
        if (got.isEmpty() || (wide > 1 && got.sumOf { it.bytes.size } > CACHE_BYTES)) return null
        val key = got.joinToString { "${it.ty}_${it.tx}" }
        val stations = if (mode == Mode.Walk) withContext(Dispatchers.IO) { runCatching { TrainStationGeo.stations().filter { it.served }.mapNotNull { s -> s.point?.let { LatLng(it.lat, it.lng) } } }.getOrDefault(emptyList()) } else emptyList()
        return RouteWork.lock.withLock {
            withContext(Dispatchers.Default) {
                val net = lastNet?.takeIf { it.first == key }?.second?.get() ?: run {
                    lastNet = null
                    buildNet(got).also { lastNet = key to SoftReference(it) }
                }
                route(net, a, b, mode, nearStation(a, stations), nearStation(b, stations))
            }
        }
    }
}
