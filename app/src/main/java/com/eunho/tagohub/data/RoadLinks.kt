package com.eunho.tagohub.data

import android.content.Context
import com.eunho.tagohub.core.HeadingMath
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot

/**
 * 국토교통부 표준 노드·링크(구간단위)에서 뽑은 도로 선분 (assets/road_links.bin, pipeline/build_link_speed.py 가 만듦).
 * 지금 위치가 어느 도로 위인지 찾아 그 도로의 제한속도·차로 수를 알려 준다.
 * 차로마다의 정보는 없다 — 도로 전체 차로 수만 있다.
 */
class RoadLinkIndex(private val buf: ByteBuffer) {
    /** [speedKmh] 는 모르면 null. [lanes] 는 도로 전체 차로 수(모르면 0). [rank] 1 고속국도 · 2 도시고속 · 3 일반국도 · 4 특별/광역시도 · 5 지원지방도 · 6 지방도 */
    class Hit(val speedKmh: Int?, val lanes: Int, val rank: Int, val distM: Double)

    val count: Int = if (buf.limit() >= HEADER && buf.getInt(0) == MAGIC) buf.getInt(4) else 0

    private fun lat1(i: Int) = buf.getInt(HEADER + i * REC)
    private fun lng1(i: Int) = buf.getInt(HEADER + i * REC + 4)

    private fun cellOf(lat: Int, lng: Int): Long = Math.floorDiv(lat, 1000).toLong() * 100_000L + Math.floorDiv(lng, 1000)

    /** 격자 [cell] 이 시작되는 첫 선분 번호 */
    private fun lowerBound(cell: Long): Int {
        var lo = 0
        var hi = count
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (cellOf(lat1(mid), lng1(mid)) < cell) lo = mid + 1 else hi = mid
        }
        return lo
    }

    /**
     * [lat],[lng] 에서 [maxM] 미터 안의 도로 중 가장 가까운 것.
     * [bearing] (진행 방향, 도)이 있으면 그 방향으로 난 도로만 (반대 차선·직각으로 만나는 길 제외).
     */
    fun find(lat: Double, lng: Double, bearing: Double?, maxM: Double = 25.0): Hit? {
        if (count == 0) return null
        val kx = 111_000.0 * cos(Math.toRadians(lat))
        val ky = 111_000.0
        val la = (lat * 1e5).toInt()
        val ln = (lng * 1e5).toInt()
        var best: Hit? = null
        for (dy in -1..1) for (dx in -1..1) {
            val cell = cellOf(la + dy * 1000, ln + dx * 1000)
            var i = lowerBound(cell)
            while (i < count && cellOf(lat1(i), lng1(i)) == cell) {
                val o = HEADER + i * REC
                val ax = (buf.getInt(o + 4) - ln) / 1e5 * kx
                val ay = (buf.getInt(o) - la) / 1e5 * ky
                val bx = ax + buf.getShort(o + 10) / 1e5 * kx
                val by = ay + buf.getShort(o + 8) / 1e5 * ky
                i++
                val vx = bx - ax
                val vy = by - ay
                val len2 = vx * vx + vy * vy
                val t = if (len2 == 0.0) 0.0 else ((-ax) * vx + (-ay) * vy).div(len2).coerceIn(0.0, 1.0)
                val d = hypot(ax + vx * t, ay + vy * t)
                if (d > maxM || (best != null && d >= best.distM)) continue
                if (bearing != null && len2 > 4.0) {
                    val seg = Math.toDegrees(atan2(vx, vy))
                    if (abs(HeadingMath.delta(bearing, seg)) > MAX_TURN_DEG) continue
                }
                val spd = buf.get(o + 12).toInt() and 0xFF
                best = Hit(spd.takeIf { it > 0 }, buf.get(o + 13).toInt() and 0xFF, buf.get(o + 14).toInt(), d)
            }
        }
        return best
    }

    /**
     * [lat],[lng] 를 가장 가까운 도로 링크 위로 붙인 좌표.
     * 노선 선형(모양)이 없어 정류장을 직선으로 이은 노선에서, 그 직선 대신 실제 도로 위에 버스를 그릴 때 쓴다.
     * [bearing] 이 있으면 그 방향과 50도 넘게 다른 링크는 건너뛴다(반대 차로 방지).
     */
    fun snap(lat: Double, lng: Double, bearing: Double? = null, maxM: Double = 30.0): LatLng? {
        if (count == 0) return null
        val kx = 111_000.0 * cos(Math.toRadians(lat))
        val ky = 111_000.0
        val la = (lat * 1e5).toInt()
        val ln = (lng * 1e5).toInt()
        var best: LatLng? = null
        var bestD = Double.MAX_VALUE
        for (dy in -1..1) for (dx in -1..1) {
            val cell = cellOf(la + dy * 1000, ln + dx * 1000)
            var i = lowerBound(cell)
            while (i < count && cellOf(lat1(i), lng1(i)) == cell) {
                val o = HEADER + i * REC
                val ax = (buf.getInt(o + 4) - ln) / 1e5 * kx
                val ay = (buf.getInt(o) - la) / 1e5 * ky
                val bx = ax + buf.getShort(o + 10) / 1e5 * kx
                val by = ay + buf.getShort(o + 8) / 1e5 * ky
                i++
                val vx = bx - ax
                val vy = by - ay
                val len2 = vx * vx + vy * vy
                val t = if (len2 == 0.0) 0.0 else ((-ax) * vx + (-ay) * vy) / len2
                val tc = t.coerceIn(0.0, 1.0)
                val d = hypot(ax + vx * tc, ay + vy * tc)
                if (d > maxM || d >= bestD) continue
                if (bearing != null && len2 > 4.0) {
                    val seg = Math.toDegrees(atan2(vx, vy))
                    if (abs(HeadingMath.delta(bearing, seg)) > MAX_TURN_DEG) continue
                }
                bestD = d
                // 선분 위 가장 가까운 점 (예전에는 선분 끝점을 줘서 버스가 도로 조각 끝으로 튀었음)
                best = LatLng(lat + (ay + vy * tc) / ky, lng + (ax + vx * tc) / kx)
            }
        }
        return best
    }

    private val pathMemo = java.util.concurrent.ConcurrentHashMap<String, List<LatLng>>()
    private val NO_PATH = emptyList<LatLng>()

    /**
     * [a] 에서 [b] 까지 고속국도·도시고속(등급 1·2) 도로 조각만 따라간 선. 고속도로 소통을 검지기 사이 직선 대신 도로 위에 그릴 때 씀.
     * 조각 끝점은 22m 안이면 같은 점으로 봄 (링크 끝 좌표가 조금씩 어긋나 끊기던 것: 2026-12-08 표본 300쌍 중 92% 이어짐).
     * 두 점이 도로에서 60m 넘게 떨어졌거나, 이어지지 않거나, 직선의 1.6배 + 300m 보다 길면(다른 쪽 차로로 돌아감) null
     */
    fun highwayPath(a: LatLng, b: LatLng): List<LatLng>? {
        if (count == 0) return null
        val key = "%.5f,%.5f>%.5f,%.5f".format(a.lat, a.lng, b.lat, b.lng)
        pathMemo[key]?.let { return it.takeIf { p -> p.isNotEmpty() } }
        val got = runCatching { findHighwayPath(a, b) }.getOrNull()
        pathMemo[key] = got ?: NO_PATH
        return got
    }

    private fun findHighwayPath(a: LatLng, b: LatLng): List<LatLng>? {
        val q = 20
        fun nodeKey(la: Int, ln: Int): Long = Math.floorDiv(la + q / 2, q).toLong() * 10_000_000L + Math.floorDiv(ln + q / 2, q)
        val pos = HashMap<Long, LatLng>()
        val adj = HashMap<Long, MutableList<Pair<Long, Double>>>()
        val segs = ArrayList<LongArray>()   // [u, v]
        val kx = 111_000.0 * cos(Math.toRadians((a.lat + b.lat) / 2))
        fun meters(p: LatLng, r: LatLng) = hypot((p.lat - r.lat) * 111_000.0, (p.lng - r.lng) * kx)
        val pad = 2_000   // 0.02도: 시작 칸 기준으로만 넣은 긴 조각도 잡게
        val la0 = (minOf(a.lat, b.lat) * 1e5).toInt() - pad
        val la1 = (maxOf(a.lat, b.lat) * 1e5).toInt() + pad
        val ln0 = (minOf(a.lng, b.lng) * 1e5).toInt() - pad
        val ln1 = (maxOf(a.lng, b.lng) * 1e5).toInt() + pad
        var cy = Math.floorDiv(la0, 1000)
        while (cy <= Math.floorDiv(la1, 1000)) {
            var cx = Math.floorDiv(ln0, 1000)
            while (cx <= Math.floorDiv(ln1, 1000)) {
                val cell = cy.toLong() * 100_000L + cx
                var i = lowerBound(cell)
                while (i < count && cellOf(lat1(i), lng1(i)) == cell) {
                    val o = HEADER + i * REC
                    i++
                    if (buf.get(o + 14).toInt() !in 1..2) continue
                    val sla = buf.getInt(o); val sln = buf.getInt(o + 4)
                    val ela = sla + buf.getShort(o + 8); val eln = sln + buf.getShort(o + 10)
                    val u = nodeKey(sla, sln); val v = nodeKey(ela, eln)
                    if (u == v) continue
                    val pu = pos.getOrPut(u) { LatLng(sla / 1e5, sln / 1e5) }
                    val pv = pos.getOrPut(v) { LatLng(ela / 1e5, eln / 1e5) }
                    val w = meters(pu, pv)
                    adj.getOrPut(u) { ArrayList() }.add(v to w)
                    adj.getOrPut(v) { ArrayList() }.add(u to w)
                    segs.add(longArrayOf(u, v))
                }
                cx++
            }
            cy++
        }
        if (segs.isEmpty()) return null
        // 가장 가까운 조각 위의 점과, 그 점에서 조각 양 끝까지 거리
        class Snap(val d: Double, val u: Long, val v: Long, val pt: LatLng, val du: Double, val dv: Double)
        fun snapTo(p: LatLng): Snap? {
            var best: Snap? = null
            for (sg in segs) {
                val pu = pos[sg[0]]!!; val pv = pos[sg[1]]!!
                val ax = (pu.lng - p.lng) * kx; val ay = (pu.lat - p.lat) * 111_000.0
                val vx = (pv.lng - pu.lng) * kx; val vy = (pv.lat - pu.lat) * 111_000.0
                val len2 = vx * vx + vy * vy
                val t = if (len2 == 0.0) 0.0 else ((-ax * vx - ay * vy) / len2).coerceIn(0.0, 1.0)
                val d = hypot(ax + vx * t, ay + vy * t)
                if (best == null || d < best.d) {
                    val len = kotlin.math.sqrt(len2)
                    best = Snap(d, sg[0], sg[1], LatLng(pu.lat + (pv.lat - pu.lat) * t, pu.lng + (pv.lng - pu.lng) * t), t * len, (1 - t) * len)
                }
            }
            return best
        }
        val s = snapTo(a) ?: return null
        val t = snapTo(b) ?: return null
        if (s.d > 60 || t.d > 60) return null
        val straight = meters(a, b)
        if ((s.u == t.u && s.v == t.v) || (s.u == t.v && s.v == t.u)) return listOf(s.pt, t.pt)
        val dist = HashMap<Long, Double>()
        val prev = HashMap<Long, Long>()
        val pq = java.util.PriorityQueue<Pair<Double, Long>>(compareBy { it.first })
        dist[s.u] = s.du; dist[s.v] = s.dv
        pq.add(s.du to s.u); pq.add(s.dv to s.v)
        val goal = mapOf(t.u to t.du, t.v to t.dv)
        var best = Double.MAX_VALUE
        var bestNode = -1L
        val limit = straight * 1.6 + 300
        while (pq.isNotEmpty()) {
            val (d, u) = pq.poll()!!
            if (d > (dist[u] ?: Double.MAX_VALUE) || d >= best || d > limit) continue
            goal[u]?.let { g -> if (d + g < best) { best = d + g; bestNode = u } }
            for ((v, w) in adj[u].orEmpty()) {
                val nd = d + w
                if (nd < (dist[v] ?: Double.MAX_VALUE)) { dist[v] = nd; prev[v] = u; pq.add(nd to v) }
            }
        }
        if (bestNode == -1L || best > limit) return null
        val nodes = ArrayList<LatLng>()
        var cur = bestNode
        nodes.add(pos[cur]!!)
        while (cur != s.u && cur != s.v) { cur = prev[cur] ?: return null; nodes.add(pos[cur]!!) }
        nodes.reverse()
        return listOf(s.pt) + nodes + t.pt
    }

    companion object {
        const val ASSET = "road_links.bin"
        const val MAGIC = 0x4C4E4B31
        private const val HEADER = 8
        private const val REC = 15
        private const val MAX_TURN_DEG = 50.0

        @Volatile private var cached: RoadLinkIndex? = null

        /** 이미 읽어 둔 것 또는 지금 읽음 (IO 스레드에서 부를 것). 없거나 깨졌으면 null */
        fun load(context: Context): RoadLinkIndex? = cached ?: synchronized(this) {
            cached ?: runCatching {
                val bytes = context.applicationContext.assets.open(ASSET).use { it.readBytes() }
                RoadLinkIndex(ByteBuffer.wrap(bytes)).takeIf { it.count > 0 }
            }.getOrNull()?.also { cached = it }
        }

        /** 앱 안 파일을 한 번만 읽음 (약 14MB). 없거나 깨졌으면 null */
        suspend fun get(context: Context): RoadLinkIndex? = cached ?: withContext(Dispatchers.IO) {
            cached ?: runCatching {
                val bytes = context.applicationContext.assets.open(ASSET).use { it.readBytes() }
                RoadLinkIndex(ByteBuffer.wrap(bytes)).takeIf { it.count > 0 }
            }.getOrNull()?.also { cached = it }
        }
    }
}

/** 지금 도로 제한속도를 넘어 달릴 때 한 번 알려 주는 판단 (지점 안내와 겹치지 않게 간격을 둠) */
class SpeedLimitWatch {
    private var armed = true
    private var lastAt = Long.MIN_VALUE / 2

    /** 알릴 말이 있으면 문구, 아니면 null. 제한속도를 모르면 아무 말 없음 */
    fun update(speedKmh: Int, limitKmh: Int?, nowMs: Long): String? {
        if (limitKmh == null) { armed = true; return null }
        if (speedKmh <= limitKmh) { armed = true; return null }
        if (speedKmh < limitKmh + MARGIN_KMH || !armed || nowMs - lastAt < MIN_GAP_MS) return null
        armed = false
        lastAt = nowMs
        return "제한속도 ${limitKmh}킬로미터입니다. 속도를 줄이세요."
    }

    private companion object {
        const val MARGIN_KMH = 10
        const val MIN_GAP_MS = 90_000L
    }
}
