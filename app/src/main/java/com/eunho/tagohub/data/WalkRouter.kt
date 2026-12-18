package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.PriorityQueue
import java.util.concurrent.TimeUnit
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * 걷기·자전거 길찾기 (공공 자료, 2026-12-18): 국토지리정보원 도로중심선을 0.05° 칸으로 나눈 조각
 * (서버 data/walk/<칸>.bin, pipeline/build_walk_tiles.py)을 출발·도착 둘레만 받아 폰에서 가장 짧은 길(A*)을 찾음.
 * 웹 site/js/walkroute.js 와 같은 방법. 고속국도·도시고속도로는 조각에 없음. 좁은 길(폭 3m 안)은 자전거만 조금 멀게 침.
 */
object WalkRouter {
    private const val TILE_E5 = 5000
    const val WALK_MPS = 4000.0 / 3600     // 걷기 시속 4km
    const val BIKE_MPS = 15000.0 / 3600    // 자전거 시속 15km
    const val MAX_WALK_M = 20000.0
    const val MAX_BIKE_M = 50000.0
    private const val SNAP_M = 300.0
    private const val KX = 88000.0
    private const val KY = 111000.0

    class Link(val flag: Int, val lat: DoubleArray, val lng: DoubleArray) {
        val size get() = lat.size
        fun at(i: Int) = LatLng(lat[i], lng[i])
    }

    /**
     * [points] 길 위만 (출발·도착에서 가장 가까운 길 위 점부터·까지). [off] 는 길에서 떨어진 출발·도착 점
     * (학교 운동장·건물 안처럼 길이 없는 곳, 1m 넘을 때만, 아니면 null) → [gaps] 로 지도에 옅은 점선으로 따로.
     * [meters] 에는 그 연결도 넣음
     */
    data class Ride(val points: List<LatLng>, val meters: Int, val seconds: Int, val offStart: LatLng? = null, val offEnd: LatLng? = null) {
        val gaps: List<List<LatLng>> get() = listOfNotNull(offStart?.let { listOf(it, points.first()) }, offEnd?.let { listOf(points.last(), it) })
        /** 연결까지 한 줄로 (대중교통 걷기처럼 따로 그리지 않을 때) */
        val full: List<LatLng> get() = listOfNotNull(offStart) + points + listOfNotNull(offEnd)
    }

    fun dist(a: LatLng, b: LatLng) = hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * KX)

    /** 칸 파일 → 길 목록 (형식은 build_walk_tiles.py) */
    fun decodeTile(b: ByteArray, ty: Int, tx: Int): List<Link> {
        if (b.size < 7 || b[0] != 'W'.code.toByte() || b[1] != 'K'.code.toByte() || b[2] != '1'.code.toByte()) return emptyList()
        var o = 3
        val n = (b[o].toInt() and 0xff) or ((b[o + 1].toInt() and 0xff) shl 8) or ((b[o + 2].toInt() and 0xff) shl 16) or ((b[o + 3].toInt() and 0xff) shl 24)
        o += 4
        fun uv(): Long {
            var v = 0L; var s = 0; var c: Int
            do { c = b[o++].toInt() and 0xff; v = v or ((c and 0x7f).toLong() shl s); s += 7 } while (c and 0x80 != 0)
            return v
        }
        fun zz(): Long { val v = uv(); return if (v and 1L == 1L) -((v + 1) / 2) else v / 2 }
        val out = ArrayList<Link>(n)
        runCatching {
            repeat(n) {
                val cnt = uv().toInt()
                val flag = b[o++].toInt() and 0xff
                var la = ty.toLong() * TILE_E5; var ln = tx.toLong() * TILE_E5
                val lat = DoubleArray(cnt); val lng = DoubleArray(cnt)
                for (i in 0 until cnt) { la += zz(); ln += zz(); lat[i] = la / 1e5; lng[i] = ln / 1e5 }
                out.add(Link(flag, lat, lng))
            }
        }
        return out
    }

    /** 출발·도착 사이 띠(양옆 max(1km, 거리 15%))에 걸치는 칸 */
    fun tilesFor(a: LatLng, b: LatLng): List<Pair<Int, Int>> {
        val margin = max(1000.0, dist(a, b) * 0.15)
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

    private fun snap(links: List<Link>, p: LatLng): Snap? {
        var best: Snap? = null
        for ((li, l) in links.withIndex()) for (i in 0 until l.size - 1) {
            if (min(l.lat[i], l.lat[i + 1]) - p.lat > 0.003 || p.lat - max(l.lat[i], l.lat[i + 1]) > 0.003 ||
                min(l.lng[i], l.lng[i + 1]) - p.lng > 0.004 || p.lng - max(l.lng[i], l.lng[i + 1]) > 0.004) continue
            val (d, at) = project(p, l.at(i), l.at(i + 1))
            if (d <= SNAP_M && (best == null || d < best.d)) best = Snap(li, i, d, at)
        }
        return best
    }

    private class Edge(val from: Int, val to: Int, val cost: Double, val len: Double, val pts: List<LatLng>)

    private fun length(pts: List<LatLng>) = pts.zipWithNext().sumOf { (p, q) -> dist(p, q) }

    /** 길 목록에서 a → b 가장 짧은 길 (A*), 못 찾으면 null */
    fun route(links: List<Link>, a: LatLng, b: LatLng, bicycle: Boolean): Ride? {
        val sa = snap(links, a) ?: return null
        val sb = snap(links, b) ?: return null
        val narrow = if (bicycle) 1.3 else 1.0
        val ids = HashMap<Long, Int>(); val at = ArrayList<LatLng>()
        fun node(p: LatLng): Int {
            val key = (p.lat * 1e5).roundToLong() * 20_000_000L + (p.lng * 1e5).roundToLong()
            return ids.getOrPut(key) { at.add(p); at.size - 1 }
        }
        val out = ArrayList<ArrayList<Edge>>()
        fun edge(u: Int, v: Int, pts: List<LatLng>, f: Double, len: Double = length(pts)) {
            while (out.size <= max(u, v)) out.add(ArrayList(2))
            out[u].add(Edge(u, v, len * f, len, pts))
        }
        fun lf(l: Link) = if (l.flag and 1 != 0) narrow else 1.0
        for (l in links) {
            val pts = List(l.size) { l.at(it) }
            val u = node(pts.first()); val v = node(pts.last())
            val len = length(pts)
            edge(u, v, pts, lf(l), len)
            edge(v, u, pts.asReversed(), lf(l), len)
        }
        val s = at.size; at.add(sa.at); val t = at.size; at.add(sb.at)
        while (out.size <= t) out.add(ArrayList(2))
        val la = links[sa.li]; val lb = links[sb.li]
        val pa = List(la.size) { la.at(it) }; val pb = List(lb.size) { lb.at(it) }
        edge(s, node(pa.first()), listOf(sa.at) + pa.subList(0, sa.i + 1).asReversed(), lf(la))
        edge(s, node(pa.last()), listOf(sa.at) + pa.subList(sa.i + 1, pa.size), lf(la))
        edge(node(pb.first()), t, pb.subList(0, sb.i + 1) + sb.at, lf(lb))
        edge(node(pb.last()), t, pb.subList(sb.i + 1, pb.size).asReversed() + sb.at, lf(lb))
        if (sa.li == sb.li) {
            val fwd = sa.i < sb.i || (sa.i == sb.i && dist(pa[sa.i], sa.at) <= dist(pa[sa.i], sb.at))
            val mid = if (fwd) pa.subList(sa.i + 1, sb.i + 1) else pa.subList(sb.i + 1, sa.i + 1).asReversed()
            edge(s, t, listOf(sa.at) + mid + sb.at, lf(la))
        }
        val g = DoubleArray(at.size) { Double.POSITIVE_INFINITY }
        val prev = arrayOfNulls<Edge>(at.size)
        val done = BooleanArray(at.size)
        val heap = PriorityQueue<Pair<Double, Int>>(compareBy { it.first })
        g[s] = 0.0; heap.add(dist(at[s], at[t]) to s)
        while (heap.isNotEmpty()) {
            val u = heap.poll()!!.second
            if (done[u]) continue
            done[u] = true
            if (u == t) break
            for (e in out[u]) {
                val ng = g[u] + e.cost
                if (ng < g[e.to]) { g[e.to] = ng; prev[e.to] = e; heap.add((ng + dist(at[e.to], at[t])) to e.to) }
            }
        }
        if (!done[t]) return null
        val chain = ArrayList<Edge>()
        var n = t
        while (n != s) { val e = prev[n]!!; chain.add(e); n = e.from }
        chain.reverse()
        val pts = arrayListOf(sa.at)
        var m = dist(a, sa.at)
        for (e in chain) {
            m += e.len
            for (p in e.pts) if (pts.last() != p) pts.add(p)
        }
        m += dist(sb.at, b)
        if (pts.last() != sb.at) pts.add(sb.at)
        return Ride(pts, m.roundToInt(), (m / (if (bicycle) BIKE_MPS else WALK_MPS)).roundToInt(),
            offStart = a.takeIf { dist(it, sa.at) >= 1.0 }, offEnd = b.takeIf { dist(sb.at, it) >= 1.0 })
    }

    private val client: OkHttpClient by lazy { Http.builder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build() }
    private val tiles = object : LinkedHashMap<String, List<Link>>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<Link>>?) = size > 60
    }

    private suspend fun tile(base: String, ty: Int, tx: Int): List<Link> {
        val key = "${ty}_$tx"
        synchronized(tiles) { tiles[key] }?.let { return it }
        val got = withContext(Dispatchers.IO) {
            runCatching {
                client.newCall(Request.Builder().url("$base/data/walk/$key.bin").build()).execute().use { r ->
                    when {
                        r.isSuccessful -> decodeTile(r.body.bytes(), ty, tx)
                        r.code == 404 -> emptyList()     // 길이 없는 칸 (바다·산)
                        else -> null
                    }
                }
            }.getOrNull()
        } ?: return emptyList()
        synchronized(tiles) { tiles[key] = got }
        return got
    }

    /** 공공 도로중심선으로 a → b 걷기(또는 자전거) 길. 멀거나 자료가 없거나 못 찾으면 null */
    suspend fun find(a: LatLng, b: LatLng, bicycle: Boolean): Ride? {
        if (dist(a, b) > (if (bicycle) MAX_BIKE_M else MAX_WALK_M)) return null
        val base = DataProxy.current?.url?.trimEnd('/') ?: return null
        val links = coroutineScope { tilesFor(a, b).map { (ty, tx) -> async { tile(base, ty, tx) } }.awaitAll() }.flatten()
        if (links.isEmpty()) return null
        return withContext(Dispatchers.Default) { route(links, a, b, bicycle) }
    }
}
