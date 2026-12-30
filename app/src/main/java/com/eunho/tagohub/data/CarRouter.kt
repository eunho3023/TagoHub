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
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 자동차 길찾기 (공공 자료, 2026-12-18): 국토교통부 표준노드링크를 층·칸으로 나눈 조각
 * (서버 data/car/<층>/<칸>.bin, pipeline/build_car_tiles.py)을 필요한 곳만 받아 폰에서 가장 빠른 길을 찾음.
 * 웹 site/js/carroute.js 와 같은 방법. 링크는 한 방향씩이라 일방통행이 그대로 지켜지고, 회전 제한과 유턴 허용 지점을 따름.
 * 시간은 제한속도와 도로 등급으로 어림 (지금 도로 속도는 찾은 뒤 [CarLive] 가 넣음). 결과는 [DriveRoute] 꼴이라
 * 미리보기·안내(DriveGuidance)를 그대로 씀.
 */
object CarRouter {
    /** 층마다 칸 크기(°): 0층 고속국도·도시고속·국도, 1층 + 시도·지방도, 2층 모든 길 */
    val LAYER_DEG = doubleArrayOf(0.5, 0.2, 0.05)
    const val MAX_M = 700_000.0
    private const val SNAP_M = 400.0
    private const val TWIN_M = 25.0
    private const val ON_HW_M = 12.0       // 고속도로 본선 가운데에서 이만큼 안이면 고속도로 위
    private const val HW_TWIN_M = 8.0      // 고속도로 위·휴게소는 그쪽 방향 차로에만 붙임 (반대쪽에서는 못 들어감)
    private const val REST_M = 350.0       // 휴게소·졸음쉼터가 고속도로에서 이만큼 안
    /** 400m 안에 길이 없거나 큰길과 끊긴 길뿐이면 이만큼까지 붙임 (그 사이는 도로중심선으로 이음, 웹 SNAP_FAR_M) */
    private const val SNAP_FAR_M = 3000.0
    /** 이보다 적은 링크만 이어진 곳은 끊긴 길 조각으로 봄 (새 산업단지 안 길 등) */
    private const val ISLAND = 300
    private const val NEAR_PLAIN_M = 5000.0
    private const val NEAR_M = 15_000.0
    private const val MID_M = 80_000.0
    private val FACTOR = doubleArrayOf(0.5, 0.88, 0.78, 0.72, 0.55, 0.68, 0.68, 0.5)
    private const val RAMP = 0.65
    /** 무료도로 길찾기에서 유료 링크 하나에 더 치는 값(초): 막지 않고 크게 피함 (영종도처럼 유료 다리뿐인 곳도 길은 나오게). 요금소 링크는 수십 m 라 곱하기로는 모자라서 더함 */
    private const val TOLL_ADD = 1800.0
    private const val TOP_MPS = 120 * 0.88 / 3.6
    private const val KY = 111_000.0
    private fun kx(lat: Double) = 111_000.0 * cos(lat * PI / 180)

    fun dist(a: LatLng, b: LatLng) = hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * kx((a.lat + b.lat) / 2))
    private fun dist(la1: Double, ln1: Double, la2: Double, ln2: Double) = hypot((la1 - la2) * KY, (ln1 - ln2) * kx((la1 + la2) / 2))

    /** 좌표는 위도·경도 ×10만 정수를 번갈아 담음: 먼 길은 링크가 30만 개를 넘어서 점마다 객체를 만들면 폰 메모리가 모자람 (2026-12-22) */
    class Link(val a: Long, val b: Long, val spd: Int, val rank: Int, val ramp: Boolean, val name: String, private val xy: IntArray,
        /** 통행료를 내는 구간인지. 유료 여부가 없는 옛 조각이면 null */
        val toll: Boolean? = null) {
        val count get() = xy.size / 2
        fun lat(i: Int) = xy[i * 2] / 1e5
        fun lng(i: Int) = xy[i * 2 + 1] / 1e5
        fun at(i: Int) = LatLng(lat(i), lng(i))
        val len: Double = run { var s = 0.0; for (i in 1 until count) s += dist(lat(i - 1), lng(i - 1), lat(i), lng(i)); s }
    }
    class Turn(val a: Long, val v: Long, val b: Long, val kind: Int)
    class Tile(val links: List<Link>, val turns: List<Turn>)

    /** 칸 파일 → 링크·회전 (모양이 다르면 빈 칸) */
    fun decodeTile(b: ByteArray): Tile {
        val empty = Tile(emptyList(), emptyList())
        if (b.size < 7 || b[0] != 'C'.code.toByte() || b[1] != 'R'.code.toByte() || b[2] != '1'.code.toByte()) return empty
        var o = 3
        fun u32(): Long { val v = (b[o].toLong() and 0xff) or ((b[o + 1].toLong() and 0xff) shl 8) or ((b[o + 2].toLong() and 0xff) shl 16) or ((b[o + 3].toLong() and 0xff) shl 24); o += 4; return v }
        fun uv(): Long { var v = 0L; var s = 0; while (true) { val c = b[o++].toInt() and 0xff; v = v or ((c and 0x7f).toLong() shl s); s += 7; if (c and 0x80 == 0) return v } }
        fun zz(): Long { val v = uv(); return if (v and 1L == 1L) -((v + 1) / 2) else v / 2 }
        return runCatching {
            val names = List(u32().toInt()) { val n = uv().toInt(); val s = String(b, o, n, Charsets.UTF_8); o += n; s }
            val nn = u32().toInt()
            val ids = LongArray(nn); val la = LongArray(nn); val ln = LongArray(nn)
            var id = 0L; var y = 0L; var x = 0L
            for (i in 0 until nn) { id += uv(); y += zz(); x += zz(); ids[i] = id; la[i] = y; ln[i] = x }
            val links = List(u32().toInt()) {
                val a = uv().toInt(); val c = uv().toInt()
                val spd = b[o++].toInt() and 0xff; val info = b[o++].toInt() and 0xff
                val nm = uv().toInt(); val cnt = uv().toInt()
                var py = la[a]; var px = ln[a]
                val xy = IntArray((cnt + 2) * 2)
                xy[0] = py.toInt(); xy[1] = px.toInt()
                for (i in 1..cnt) { py += zz(); px += zz(); xy[i * 2] = py.toInt(); xy[i * 2 + 1] = px.toInt() }
                xy[cnt * 2 + 2] = la[c].toInt(); xy[cnt * 2 + 3] = ln[c].toInt()
                Link(ids[a], ids[c], spd, info and 7, info and 8 != 0, if (nm > 0 && names[nm - 1] != "-") names[nm - 1] else "", xy, if (info and 32 != 0) info and 16 != 0 else null)
            }
            val turns = List(u32().toInt()) { val a = uv().toInt(); val v = uv().toInt(); val c = uv().toInt(); Turn(ids[a], ids[v], ids[c], b[o++].toInt()) }
            Tile(links, turns)
        }.getOrDefault(empty)
    }

    private class Proj(val d: Double, val at: LatLng)
    private fun proj(p: LatLng, a: LatLng, b: LatLng): Proj {
        val k = kx(p.lat)
        val ax = a.lng * k; val ay = a.lat * KY; val dx = b.lng * k - ax; val dy = b.lat * KY - ay
        val px = p.lng * k - ax; val py = p.lat * KY - ay
        val ll = dx * dx + dy * dy
        val t = if (ll == 0.0) 0.0 else ((px * dx + py * dy) / ll).coerceIn(0.0, 1.0)
        return Proj(hypot(px - t * dx, py - t * dy), LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t))
    }

    private fun band(layer: Int, a: LatLng, b: LatLng, margin: Double): List<Triple<Int, Int, Int>> {
        val deg = LAYER_DEG[layer]; val n = 1 / deg
        val mlat = margin / KY; val mlng = margin / kx((a.lat + b.lat) / 2)
        val y0 = floor((min(a.lat, b.lat) - mlat) * n).toInt(); val y1 = floor((max(a.lat, b.lat) + mlat) * n).toInt()
        val x0 = floor((min(a.lng, b.lng) - mlng) * n).toInt(); val x1 = floor((max(a.lng, b.lng) + mlng) * n).toInt()
        val half = dist(LatLng(0.0, 0.0), LatLng(deg / 2, deg / 2))
        val out = ArrayList<Triple<Int, Int, Int>>()
        for (ty in y0..y1) for (tx in x0..x1) {
            val c = LatLng((ty + 0.5) * deg, (tx + 0.5) * deg)
            if (proj(c, a, b).d <= margin + half) out += Triple(layer, ty, tx)
        }
        return out
    }

    /** 받을 칸 (층, ty, tx): 가까우면 모든 길 띠, 중간은 양 끝 4km 모든 길 + 큰 길 띠, 멀면 + 양 끝 30km 큰 길 + 고속국도·국도 띠 */
    fun tilesFor(a: LatLng, b: LatLng, wide: Boolean = false): List<Triple<Int, Int, Int>> {
        val d = dist(a, b)
        // 바다를 끼고 크게 돌아가는 곳은 띠 안에 길이 없음 (인천→서산: 서해대교가 40km 밖. 2026-12-27, 웹 carroute.js 와 같음)
        if (wide) return band(2, a, a, 4000.0) + band(2, b, b, 4000.0) + band(1, a, a, 30000.0) + band(1, b, b, 30000.0) + band(0, a, b, max(60000.0, d * 0.3))
        if (d <= NEAR_M) return band(2, a, b, max(1500.0, d * 0.2))
        val ends = band(2, a, a, 4000.0) + band(2, b, b, 4000.0)
        if (d <= MID_M) return ends + band(1, a, b, max(5000.0, d * 0.2))
        return ends + band(1, a, a, 30000.0) + band(1, b, b, 30000.0) + band(0, a, b, max(20000.0, d * 0.12))
    }

    private data class TurnKey(val a: Long, val v: Long, val b: Long)

    /** from(정렬된 노드 번호)의 i 번째 노드에서 나가는 링크 = out[start[i] until start[i + 1]] */
    class Graph internal constructor(val links: List<Link>, private val from: LongArray, private val start: IntArray, private val out: IntArray, private val turns: Map<Any, Int>) {
        internal fun outs(node: Long): IntArray {
            val i = from.binarySearch(node)
            return if (i < 0) NONE else out.copyOfRange(start[i], start[i + 1])
        }
        internal fun turn(a: Long, v: Long, b: Long): Int? = if (turns.isEmpty()) null else turns[TurnKey(a, v, b)]
    }
    private val NONE = IntArray(0)

    fun buildGraph(tiles: List<Tile>): Graph = buildGraph(tiles.asSequence())

    /** 칸을 하나씩 풀면서 이음 (한꺼번에 풀어 두지 않으려고 Sequence). 여러 칸에 걸쳐 두 번 나온 링크는 하나만 */
    fun buildGraph(tiles: Sequence<Tile>): Graph {
        val all = ArrayList<Link>(); val turns = HashMap<Any, Int>()
        for (t in tiles) {
            all += t.links
            for (r in t.turns) turns[TurnKey(r.a, r.v, r.b)] = r.kind
        }
        val sorted = LongArray(all.size) { all[it].a }.also { it.sort() }
        var n = 0
        for (i in sorted.indices) if (i == 0 || sorted[i] != sorted[i - 1]) sorted[n++] = sorted[i]
        val from = sorted.copyOf(n)
        fun index(links: List<Link>): Pair<IntArray, IntArray> {
            val at = IntArray(links.size) { from.binarySearch(links[it].a) }
            val start = IntArray(n + 1)
            for (k in at) start[k + 1]++
            for (k in 0 until n) start[k + 1] += start[k]
            val next = start.copyOf(); val out = IntArray(links.size)
            for (i in at.indices) out[next[at[i]]++] = i
            return start to out
        }
        val (s, o) = index(all)
        val dup = BooleanArray(all.size)
        for (k in 0 until n) for (x in s[k] until s[k + 1]) for (y in s[k] until x) {
            val p = all[o[x]]; val q = all[o[y]]
            if (p.b == q.b && p.len.roundToInt() == q.len.roundToInt()) { dup[o[x]] = true; break }
        }
        if (dup.none { it }) return Graph(all, from, s, o, turns)
        val links = ArrayList<Link>(dup.count { !it })
        for (i in all.indices) if (!dup[i]) links += all[i]
        val (start, out) = index(links)
        return Graph(links, from, start, out, turns)
    }

    private class Snap(val li: Int, val d: Double, val off: Double, val at: LatLng)

    /** 출발·도착이 고속도로에서만 닿는 곳일 때: [area] 휴게소·졸음쉼터(아니면 고속도로 위), [ok] 고속도로로 찾았는지 (고속도로 제외면 일반도로까지만) */
    data class HwEnd(val area: Boolean, val ok: Boolean)
    /** 고속도로 위 / 고속도로 옆 휴게소 / 연결로만 닿는 휴게소 (웹 "on"·"area"·"ramp") */
    internal enum class HwKind { On, Area, Ramp }

    /** 이름이 휴게소·졸음쉼터인 곳의 자리 ([noteName]): 길 안내 중 다시 찾을 때는 자리만 넘어와서 기억해 둠 */
    private val restAreas = java.util.Collections.synchronizedSet(HashSet<LatLng>())
    /** 이름은 달라도 휴게소·졸음쉼터 자리인 곳 ([Roadside]) */
    fun noteRest(p: LatLng) { restAreas += p }
    fun noteName(name: String, p: LatLng) { if ("휴게소" in name || "졸음쉼터" in name) restAreas += p }

    /** 고속도로에서만 닿는 곳인지: 본선·연결로 바로 위, 고속도로 옆 휴게소·졸음쉼터, 아니면 null (웹 highwayOnly 와 같음).
     *  예전엔 언제나 일반도로에 붙여 고속도로 위나 휴게소를 찍으면 옆 농로로 안내했음 (2026-12-25 강진 분기점) */
    internal fun highwayOnly(g: Graph, p: LatLng, area: Boolean): HwKind? {
        var hw = Double.POSITIVE_INFINITY; var on = hw; var side = hw; var big = hw
        for (l in g.links) {
            if (dist(l.lat(0), l.lng(0), p.lat, p.lng) > REST_M + l.len) continue
            var d = Double.POSITIVE_INFINITY
            for (i in 0 until l.count - 1) d = min(d, proj(p, l.at(i), l.at(i + 1)).d)
            if (l.rank <= 2) { on = min(on, d); if (!l.ramp) hw = min(hw, d) }
            else { side = min(side, d); if (l.rank < 7) big = min(big, d) }
        }
        // 국도 휴게소일 수도 있어, 국도·지방도가 훨씬 가까우면 아님. 본선이 멀고 연결로만 닿는 휴게소(내린천·고삼호수)는 연결로에
        if (area && on <= REST_M && on + 100 < hw && on < big) return HwKind.Ramp
        if (area && hw <= REST_M && hw < big + 80) return HwKind.Area
        // 지도에서 갓길 쪽을 눌러도 잡히게, 일반도로가 멀면 20m 까지
        return if ((on <= ON_HW_M && side >= on + 6) || (on <= 20 && side >= on + 40)) HwKind.On else null
    }

    private fun snap(g: Graph, p: LatLng, highway: Boolean = false, reach: Double = SNAP_M, skip: Set<Int> = emptySet(), twin: Double = TWIN_M, ramps: Boolean = false): List<Snap> {
        val c = ArrayList<Snap>()
        g.links.forEachIndexed { li, l ->
            // highway: 고속도로에만 (휴게소 정류장)
            if ((l.rank <= 2) != highway || (l.ramp && !ramps) || li in skip) return@forEachIndexed
            // 멀리 있는 링크는 바로 넘김 (도로망 전체를 훑으므로)
            val far = reach + l.len
            if (dist(l.lat(0), l.lng(0), p.lat, p.lng) > far) return@forEachIndexed
            var best: Snap? = null; var off = 0.0
            for (i in 0 until l.count - 1) {
                val s = l.at(i); val e = l.at(i + 1); val r = proj(p, s, e)
                if (best == null || r.d < best.d) best = Snap(li, r.d, off + dist(s, r.at), r.at)
                off += dist(s, e)
            }
            if (best != null && best.d <= reach) c += best
        }
        if (c.isEmpty()) return if (highway) snap(g, p, false, reach, skip) else c
        val m = c.minOf { it.d }
        return c.filter { it.d <= m + twin }
    }

    private fun bearing(p: LatLng, q: LatLng) = atan2((q.lng - p.lng) * kx(p.lat), (q.lat - p.lat) * KY) * 180 / PI
    private fun turnAngle(inA: LatLng, inB: LatLng, outA: LatLng, outB: LatLng): Double {
        var d = bearing(outA, outB) - bearing(inA, inB)
        while (d > 180) d -= 360
        while (d < -180) d += 360
        return d
    }

    private fun linkCost(l: Link, len: Double, shortest: Boolean): Double {
        if (shortest) return len
        val v = l.spd * FACTOR[l.rank] * (if (l.ramp) RAMP else 1.0) / 3.6
        return len / max(2.0, v)
    }

    /** 갈림길에서 기다리는 시간(초): 좌회전·유턴은 신호를 더 기다림 */
    private fun turnWait(l: Link, m: Link, choices: Int): Double {
        if (choices < 2 || m.ramp || m.rank < 3) return 0.0
        val t = turnAngle(l.at(l.count - 2), l.at(l.count - 1), m.at(0), m.at(1))
        return if (m.b == l.a) 40.0 else if (t < -45) 22.0 else if (t > 45) 8.0 else 4.0
    }

    /** 안내 문구 (TurnKind 가 읽는 말) */
    fun turnText(t: Double, fromHighway: Boolean, toHighway: Boolean): String? = when {
        !fromHighway && toHighway -> "고속도로 입구"
        fromHighway && !toHighway -> "고속도로 출구"
        abs(t) > 150 -> "유턴"
        t <= -60 -> "좌회전"
        t >= 60 -> "우회전"
        t <= -25 -> "10시 방향"
        t >= 25 -> "2시 방향"
        else -> null
    }

    /** 요금 자리에 쓰는 말 (금액은 공공 자료에 없음) */
    fun tollText(r: DriveRoute?) = r?.toll?.let(CarToll::text) ?: tollText(r?.tollRoad)
    fun tollText(tollRoad: Boolean?) = when (tollRoad) { true -> "유료도로 지나요"; false -> "통행료 없음"; null -> "통행료 정보 없음" }

    private class Item(val f: Double, val i: Int)

    /** over: 유료 구간을 피하려고 더 친 만큼 (걸리는 시간에서 뺌) */
    private class Part(val l: Link, val pts: List<LatLng>, val m: Double, val sec: Double, val over: Double)

    /**
     * a → b 가장 빠른 길 (링크 단위 A*: 들어온 링크에 따라 회전 제한이 다름). 못 찾으면 null.
     * [heading] 달리는 중인 방향(도): 주면 반대 방향으로 출발하는 링크는 1분 더 침 (재탐색 때 유턴 안내를 줄임)
     */
    fun route(g: Graph, a: LatLng, b: LatLng, option: DriveOption = DriveOption.Recommend, heading: Double? = null, restA: Boolean = false, restB: Boolean = false, known: Map<Long, Double>? = null): DriveRoute? =
        route(g, a, b, option, heading, restA, restB, a in restAreas, b in restAreas, known)

    /** [restA]·[restB]: 시외버스 휴게소 정류장(고속도로에 바로 붙임), [areaA]·[areaB]: 휴게소·졸음쉼터 */
    internal fun route(g: Graph, a: LatLng, b: LatLng, option: DriveOption, heading: Double?, restA: Boolean, restB: Boolean, areaA: Boolean, areaB: Boolean, known: Map<Long, Double>? = null): DriveRoute? {
        val ka = if (restA) null else highwayOnly(g, a, areaA); val kb = if (restB) null else highwayOnly(g, b, areaB)
        // 달리는 중이면 방향을 아니까 양쪽 차로를 모두 후보로 (반대쪽은 search 가 더 침)
        fun at(p: LatLng, k: HwKind?, rest: Boolean, twin: Double) = if (k != null) snap(g, p, true, twin = twin, ramps = k != HwKind.Area) else snap(g, p, rest)
        // 고속도로로 못 가면(고속도로 제외) 출발·도착을 차례로 일반도로에 붙임
        for ((x, y) in listOf(ka to kb, null to kb, ka to null, null to null).distinct()) {
            val r = search(g, a, b, option, heading, at(a, x, restA, if (heading != null) TWIN_M else HW_TWIN_M), at(b, y, restB, HW_TWIN_M), known = known) ?: continue
            return r.copy(hwFrom = ka?.let { HwEnd(it != HwKind.On, x != null) }, hwTo = kb?.let { HwEnd(it != HwKind.On, y != null) })
        }
        return null
    }

    /** 출발·도착이 고속도로에 있어 알려 줄 말 (웹 places.js highwayNote 와 같음) */
    fun highwayNote(r: DriveRoute?): String? = when {
        r?.hwTo?.ok == false -> "도착 지점이 고속도로에 있어서 가까운 일반도로까지만 안내해요. 그 길에서는 차로 들어갈 수 없으니 '추천'으로 찾아보세요"
        r?.hwFrom?.ok == false -> "출발 지점이 고속도로에 있어서 가까운 일반도로에서 출발하는 길이에요"
        r?.hwTo?.area == false -> "도착 지점이 고속도로 위예요. 고속도로에는 차를 세울 수 없으니 그 자리를 지나가는 길로 봐 주세요"
        else -> null
    }

    /** 이 링크들로 올 수 있는 링크 (거꾸로 따라감, ISLAND 개를 넘으면 멈춤) */
    private fun backFrom(g: Graph, from: List<Int>): Set<Int> {
        val into = HashMap<Long, MutableList<Int>>()
        g.links.forEachIndexed { i, l -> into.getOrPut(l.b) { ArrayList(2) } += i }
        val seen = HashSet(from); val q = ArrayDeque(from)
        while (q.isNotEmpty() && seen.size < ISLAND) for (j in into[g.links[q.removeLast()].a].orEmpty()) if (seen.add(j)) q += j
        return seen
    }

    /**
     * [route] 로 못 찾았을 때: 길에서 400m 넘게 떨어졌거나(새 고속도로 옆 들판) 가장 가까운 길이 큰길과 끊겨 있으면(새 산업단지),
     * 3km 안에서 이어진 길에 붙여 다시 찾음. 예전엔 고속도로가 있어도 일반도로 어림 길만 나왔음 (2026-12-25 광주~강진, 웹 routeFar 와 같음)
     */
    fun routeFar(g: Graph, a: LatLng, b: LatLng, option: DriveOption = DriveOption.Recommend, heading: Double? = null, restA: Boolean = false, restB: Boolean = false): DriveRoute? {
        val skipA = HashSet<Int>(); val skipB = HashSet<Int>()
        repeat(8) {
            val sa = snap(g, a, restA, SNAP_FAR_M, skipA); val sb = snap(g, b, restB, SNAP_FAR_M, skipB)
            if (sa.isEmpty() || sb.isEmpty()) return null
            val seen = ArrayList<Int>()
            search(g, a, b, option, heading, sa, sb, seen)?.let { r ->
                fun end(p: LatLng, rest: Boolean) = if (rest) null else highwayOnly(g, p, p in restAreas)?.let { HwEnd(it != HwKind.On, false) }
                return r.copy(hwFrom = end(a, restA), hwTo = end(b, restB))
            }
            if (seen.size < ISLAND) { skipA += seen; skipA += sa.map { it.li } }
            else {
                val back = backFrom(g, sb.map { it.li })
                if (back.size >= ISLAND) return null
                skipB += back
            }
        }
        return null
    }

    /** 길 [r] 의 앞뒤에 도로중심선 길([head]: 출발 → 큰 도로망, [tail]: 큰 도로망 → 도착, 없으면 null)을 이어 붙임 (웹 withEnds 와 같음) */
    fun withEnds(r: DriveRoute, a: LatLng, b: LatLng, head: DriveRoute?, tail: DriveRoute?): DriveRoute {
        // 연결로처럼 다룸(ramp): 지금 속도를 찾지 않고 어림한 시간 그대로
        fun part(l: DriveRoute) = DrivePart(0L, 0L, 7, true, 30, "", l.distanceMeters.toDouble(), l.durationSeconds.toDouble(), 0.0, l.points)
        var x = r
        if (head != null) {
            val p = head.points.first()
            x = x.copy(
                distanceMeters = x.distanceMeters + head.distanceMeters - dist(a, r.points.first()).roundToInt(), durationSeconds = x.durationSeconds + head.durationSeconds,
                points = head.points + x.points, roads = head.roads + x.roads, parts = listOf(part(head)) + x.parts,
                guides = x.guides.mapIndexed { i, gd -> when (i) { 0 -> gd.copy(name = "", lat = p.lat, lng = p.lng); 1 -> gd.copy(distanceFromPrev = gd.distanceFromPrev + head.distanceMeters); else -> gd } },
            )
        }
        if (tail != null) {
            val p = tail.points.last()
            x = x.copy(
                distanceMeters = x.distanceMeters + tail.distanceMeters - dist(r.points.last(), b).roundToInt(), durationSeconds = x.durationSeconds + tail.durationSeconds,
                points = x.points + tail.points, roads = x.roads + tail.roads, parts = x.parts + part(tail),
                guides = x.guides.mapIndexed { i, gd -> if (i == x.guides.lastIndex) gd.copy(distanceFromPrev = gd.distanceFromPrev + tail.distanceMeters, lat = p.lat, lng = p.lng) else gd },
            )
        }
        return x
    }

    /** 붙인 자리 [sa] → [sb] 찾기. 못 찾으면 null 이고 가 본 링크를 [seen] 에 담음 */
    private fun search(g: Graph, a: LatLng, b: LatLng, option: DriveOption, heading: Double?, sa: List<Snap>, sb: List<Snap>, seen: MutableList<Int>? = null, known: Map<Long, Double>? = null): DriveRoute? {
        if (sa.isEmpty() || sb.isEmpty()) return null
        val shortest = option == DriveOption.Shortest
        val noToll = option == DriveOption.NoToll
        val L = g.links; val n = L.size; val goal = n
        // 옛 조각(유료 여부 없음)이면 예전처럼 고속국도를 모두 뺌
        val noMotorway = option == DriveOption.NoMotorway || (noToll && L.any { it.toll == null })
        fun extra(l: Link) = if (noToll && l.toll == true) TOLL_ADD else 0.0
        val cost = DoubleArray(n) { linkCost(L[it], L[it].len, shortest) + extra(L[it]) }
        // 지금 속도를 아는 링크는 제한속도 어림 대신 그 속도로 (CarLive.avoidJam)
        if (known != null && !shortest) for ((k, v) in known) {
            val to = k and 0xffffffffL
            for (i in g.outs(k ushr 32)) if (L[i].b == to && !L[i].ramp) cost[i] = L[i].len / minOf(TOP_MPS, v / 3.6) + extra(L[i])
        }
        fun usable(l: Link) = !(noMotorway && l.rank == 1)
        val goalAt = sb.associateBy { it.li }
        val gs = DoubleArray(n + 1) { Double.POSITIVE_INFINITY }; val prev = IntArray(n + 1) { -1 }; val done = BooleanArray(n + 1)
        val startOff = HashMap<Int, Snap>()
        fun h(li: Int): Double { val l = L[li]; val e = l.count - 1; val d = dist(l.lat(e), l.lng(e), b.lat, b.lng); return if (shortest) d else d / TOP_MPS }
        val heap = PriorityQueue<Item>(11) { x, y -> x.f.compareTo(y.f) }
        var direct: Triple<Double, Snap, Snap>? = null
        for (s in sa) {
            val l = L[s.li]
            if (!usable(l)) continue
            var c = cost[s.li] * (1 - s.off / max(1.0, l.len))
            if (heading != null && l.count >= 2) {
                var d = abs(bearing(l.at(0), l.at(l.count - 1)) - heading) % 360
                if (d > 180) d = 360 - d
                if (d > 100) c += 60
            }
            if (c < gs[s.li]) { gs[s.li] = c; startOff[s.li] = s; heap += Item(c + h(s.li), s.li) }
            val e = goalAt[s.li]
            if (e != null && e.off >= s.off) {
                val dc = cost[s.li] * ((e.off - s.off) / max(1.0, l.len))
                if (direct == null || dc < direct.first) direct = Triple(dc, s, e)
            }
        }
        direct?.let { gs[goal] = it.first; heap += Item(it.first, goal) }
        var goalFrom = -1; var goalSnap: Snap? = null
        while (heap.isNotEmpty()) {
            val u = heap.poll()!!.i
            if (done[u]) continue
            done[u] = true
            if (u == goal) break
            val l = L[u]; val outs = g.outs(l.b)
            val choices = outs.count { L[it].b != l.a }
            for (j in outs) {
                val m = L[j]
                if (!usable(m)) continue
                val k = g.turn(l.a, l.b, m.b)
                if (k == 0) continue
                val back = m.b == l.a
                if (back && k != 1 && choices > 0) continue
                val pen = if (shortest) 0.0 else turnWait(l, m, choices)
                val base = gs[u] + pen
                goalAt[j]?.let { e ->
                    val gc = base + cost[j] * (e.off / max(1.0, m.len))
                    if (gc < gs[goal]) { gs[goal] = gc; goalFrom = u; goalSnap = e; heap += Item(gc, goal) }
                }
                val nc = base + cost[j]
                if (nc < gs[j]) { gs[j] = nc; prev[j] = u; heap += Item(nc + h(j), j) }
            }
        }
        if (!done[goal]) { if (seen != null) for (i in 0 until n) if (done[i]) seen += i; return null }
        // (링크, 시작 m, 끝 m)
        val chain = ArrayList<Triple<Int, Double, Double>>()
        val s0: Snap; val e0: Snap
        if (goalFrom < 0) {
            val dr = direct ?: return null
            s0 = dr.second; e0 = dr.third
            chain += Triple(s0.li, s0.off, e0.off)
        } else {
            e0 = goalSnap ?: return null
            val ids = ArrayList<Int>()
            var u = goalFrom
            while (u >= 0) { ids += u; u = prev[u] }
            ids.reverse()
            s0 = startOff[ids[0]] ?: return null
            ids.forEachIndexed { i, li -> chain += Triple(li, if (i == 0) s0.off else 0.0, L[li].len) }
            chain += Triple(e0.li, 0.0, e0.off)
        }
        val parts = chain.map { (li, from, to) ->
            val l = L[li]; val m = max(0.0, to - from)
            val share = m / max(1.0, l.len)
            Part(l, piece(l, from, to), m, if (shortest) linkCost(l, m, false) else (cost[li] - extra(l)) * share, extra(l) * share)
        }
        val pts = ArrayList<LatLng>()
        for (p in parts) for (q in p.pts) if (pts.lastOrNull() != q) pts += q
        if (pts.size < 2) return null
        val meters = parts.sumOf { it.m } + s0.d + e0.d
        // 최단거리도 시간에는 갈림길 대기를 넣음 (안 넣으면 추천보다 빠르게 보임)
        val sec = if (shortest) parts.sumOf { it.sec } + parts.zipWithNext { p, q -> turnWait(p.l, q.l, g.outs(p.l.b).count { L[it].b != p.l.a }) }.sum() else gs[goal] - parts.sumOf { it.over }
        val toll = if (parts.any { it.l.toll == true }) true else if (parts.any { it.l.toll == null }) null else false
        val roads = ArrayList<DriveRoad>()
        for (p in parts) {
            val last = roads.lastOrNull()
            roads += if (last != null && last.name == p.l.name) {
                roads.removeAt(roads.lastIndex)
                last.copy(distance = last.distance + p.m.roundToInt(), duration = last.duration + p.sec.roundToInt(), points = last.points + p.pts.drop(1))
            } else DriveRoad(p.l.name, p.m.roundToInt(), p.sec.roundToInt(), 0, p.pts)
        }
        val steps = parts.mapIndexed { i, p ->
            val wait = if (i == 0) 0.0 else parts[i - 1].l.let { q -> turnWait(q, p.l, g.outs(q.b).count { L[it].b != q.a }) }
            DrivePart(p.l.a, p.l.b, p.l.rank, p.l.ramp, p.l.spd, p.l.name, p.m, p.sec, wait, p.pts, p.l.toll == true)
        }
        return DriveRoute(meters.roundToInt(), sec.roundToInt(), pts, guides = guides(parts, g), roads = roads, tollRoad = toll, parts = steps)
    }

    private fun piece(l: Link, fromOff: Double, toOff: Double): List<LatLng> {
        val out = ArrayList<LatLng>()
        var acc = 0.0
        for (i in 0 until l.count - 1) {
            val p = l.at(i); val q = l.at(i + 1); val s = dist(p, q)
            val lo = max(fromOff, acc); val hi = min(toOff, acc + s)
            if (hi >= lo && s > 0) {
                fun at(x: Double): LatLng { val t = (x - acc) / s; return LatLng(p.lat + (q.lat - p.lat) * t, p.lng + (q.lng - p.lng) * t) }
                if (out.isEmpty()) out += at(lo)
                out += at(hi)
            }
            acc += s
        }
        // 끝 거리가 잰 길이보다 소수점만큼 길면 한 점도 안 들어와 안내를 만들다 멈췄음 (웹 carroute.js 와 같음, 2026-12-22)
        if (out.isEmpty()) out += l.at(if (fromOff > 0) l.count - 1 else 0)
        return out
    }

    /** parts[i] 로 들어설 때 고속도로를 타는지·나가는지·갈아타는지와 연결로 끝에 나오는 길 이름 (웹 roadChange 와 같음).
     *  예전엔 분기점에서도, 연결로 갈림길마다도 "고속도로 출구"라고 했음 (2026-12-25) */
    private fun roadChange(parts: List<Part>, i: Int): Pair<String?, String> {
        var j = i; var k = i - 1
        while (j < parts.lastIndex && parts[j].l.ramp) j++
        while (k > 0 && parts[k].l.ramp) k--
        val at = parts[i].l; val to = parts[j].l; val from = parts[k].l
        val name = if (at.ramp && to.name.isNotEmpty()) to.name else at.name
        if (parts[i - 1].l.ramp) return null to name          // 연결로 안의 갈림길·합류: 도는 방향만
        val a = from.rank <= 2; val b = to.rank <= 2
        return when {
            !a && b -> "고속도로 입구"
            a && !b -> "고속도로 출구"
            a && at.ramp && to.name.isNotEmpty() && to.name != from.name -> "갈아타기"
            else -> null
        } to name
    }

    private fun guides(parts: List<Part>, g: Graph): List<DriveGuide> {
        val first = parts.first().pts.first()
        val out = arrayListOf(DriveGuide(parts.first().l.name, "출발", 0, DriveGuide.TYPE_START, first.lat, first.lng))
        var acc = parts.first().m
        for (i in 1 until parts.size) {
            val q = parts[i - 1]; val p = parts[i]; val l = q.l; val m = p.l
            val choices = g.outs(l.b).count { g.links[it].b != l.a }
            val t = turnAngle(q.pts.getOrElse(q.pts.size - 2) { q.pts[0] }, q.pts.last(), p.pts[0], p.pts.getOrElse(1) { p.pts[0] })
            val (way, name) = roadChange(parts, i); val turn = turnText(t, false, false)
            val ask = choices >= 2 || abs(t) > 150 || (l.name != m.name && abs(t) >= 60)
            // 일반도로에서 꺾어 들어가는 입구는 도는 방향이 먼저 ("경부고속도로 방면으로 우회전")
            val text = if (way == "고속도로 입구") turn ?: way else way ?: if (ask) turn else null
            if (text != null) {
                val at = p.pts[0]
                val type = when { "좌" in text -> 1; "우" in text -> 2; "유턴" in text -> 6; else -> 0 }
                out += DriveGuide(name, (if (name.isNotEmpty()) "$name 방면으로 " else "") + text, acc.roundToInt(), type, at.lat, at.lng)
                acc = 0.0
            }
            acc += p.m
        }
        val end = parts.last().pts.last()
        out += DriveGuide("", "도착", acc.roundToInt(), DriveGuide.TYPE_DESTINATION, end.lat, end.lng)
        return out
    }

    // ── 받기 ──
    private val client: OkHttpClient by lazy { Http.builder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build() }
    /** 받은 칸은 압축된 원본 그대로 둠 (풀면 열 배쯤 커짐). 서울~부산이 4.4MB */
    private const val CACHE_BYTES = 10_000_000
    private val cache = LinkedHashMap<String, ByteArray>(64, 0.75f, true)
    private var cached = 0

    private fun keep(key: String, b: ByteArray) = synchronized(cache) {
        cached += b.size - (cache.put(key, b)?.size ?: 0)
        val it = cache.entries.iterator()
        while (cached > CACHE_BYTES && it.hasNext()) { cached -= it.next().value.size; it.remove() }
    }

    /** 도로망은 한 번에 한 벌만: 추천·무료도로 등 옵션마다 따로 만들면 메모리가 모자라 앱이 꺼졌음 (2026-12-22). 같은 구간이면 그대로 다시 씀 */
    @Volatile private var lastGraph: Pair<String, SoftReference<Graph>>? = null

    /** 도로망을 준비해(받기는 잠금 밖, 만들기는 안) [use] 에 넘김. 칸을 못 받으면 null */
    private suspend fun <T> withGraph(base: String, p: LatLng, q: LatLng, wide: Boolean = false, use: (Graph) -> T?): T? {
        val want = tilesFor(p, q, wide).distinct()
        val key = base + want.joinToString()
        fun last() = lastGraph?.takeIf { it.first == key }?.second?.get()
        val raw = if (last() != null) null else coroutineScope { want.map { (l, ty, tx) -> async { tile(base, l, ty, tx) } }.awaitAll() }
        if (raw != null && raw.any { it == null }) return null
        return RouteWork.lock.withLock {
            withContext(Dispatchers.Default) {
                val g = last() ?: run {
                    lastGraph = null
                    // 그 사이 도로망이 치워졌으면 받아 둔 칸으로 다시 만듦
                    val b = raw ?: want.map { (l, ty, tx) -> synchronized(cache) { cache["$l/${ty}_$tx"] } }
                    if (b.any { it == null }) return@withContext null
                    buildGraph(b.asSequence().filterNotNull().map { decodeTile(it) }).also { lastGraph = key to SoftReference(it) }
                }
                use(g)
            }
        }
    }

    /** 못 받은 칸 수: 길이 없는 것과 못 받은 것을 가름 */
    private val lost = java.util.concurrent.atomic.AtomicInteger()
    /** 다리가 없는 먼 섬(제주·추자, 울릉·독도, 백령): 뭍과는 넓혀 찾아도 길이 없음 (웹 offshore 와 같음) */
    internal fun offshore(p: LatLng) = p.lat < 34 || p.lng > 130.5 || p.lng < 125

    private suspend fun tile(base: String, layer: Int, ty: Int, tx: Int): ByteArray? {
        val key = "$layer/${ty}_$tx"
        synchronized(cache) { cache[key] }?.let { return it }
        val got = withContext(Dispatchers.IO) {
            runCatching {
                client.newCall(Request.Builder().url("$base/data/car/$key.bin").build()).execute().use { r ->
                    when {
                        r.isSuccessful -> r.body.bytes()
                        r.code == 404 -> ByteArray(0)   // 길이 없는 칸 (바다)
                        else -> null
                    }
                }
            }.getOrNull()
        }
        if (got == null) { lost.incrementAndGet(); return null }
        keep(key, got)
        return got
    }

    private const val PLAIN_MAX_M = 50000.0
    private const val PLAIN_MPS = 30 / 3.6

    /** 표준노드링크에 도로가 없는 곳(울릉도를 뺀 섬·일부 시골길): 국토지리정보원 도로중심선 길을 자동차 경로로 (웹 carroute.js plainDrive 와 같음) */
    fun plainDrive(r: WalkRouter.Ride): DriveRoute {
        val sec = (r.meters / PLAIN_MPS).roundToInt()
        val a = r.points.first(); val b = r.points.last()
        return DriveRoute(r.meters, sec, r.points,
            guides = listOf(DriveGuide("", "출발", 0, DriveGuide.TYPE_START, a.lat, a.lng), DriveGuide("", "도착", r.meters, DriveGuide.TYPE_DESTINATION, b.lat, b.lng)),
            roads = listOf(DriveRoad("", r.meters, sec, 0, r.points)), tollRoad = false, plain = true)
    }

    /** 시외버스 정류장 사이의 길. 휴게소 정류장은 고속도로에 바로 붙임 (웹 findDrive 의 rest 와 같음) */
    suspend fun coach(a: LatLng, b: LatLng, restA: Boolean, restB: Boolean): DriveRoute? {
        val base = DataProxy.current?.url?.trimEnd('/') ?: return null
        if (dist(a, b) > MAX_M) return null
        return leg(base, a, b, DriveOption.Recommend, null, restA, restB)
    }

    private suspend fun plain(a: LatLng, b: LatLng) = if (dist(a, b) <= PLAIN_MAX_M) WalkRouter.find(a, b, WalkRouter.Mode.Car)?.let(::plainDrive) else null

    /** 멀리 붙인 길의 양 끝을 도로중심선으로 이음. 실제로 이어진 길이 없으면(바다 건너) null */
    private suspend fun joined(r: DriveRoute?, a: LatLng, b: LatLng): DriveRoute? {
        if (r == null) return null
        val s = r.points.first(); val e = r.points.last()
        val head = if (dist(a, s) <= SNAP_M) null else plain(a, s) ?: return null
        val tail = if (dist(e, b) <= SNAP_M) null else plain(e, b) ?: return null
        return withEnds(r, a, b, head, tail)
    }

    /** 한 구간 찾기 (웹 findDrive 와 같은 차례): 도로망 → 없으면 3km 안 이어진 길에 붙이거나 도로중심선 길 */
    private suspend fun leg(base: String, a: LatLng, b: LatLng, option: DriveOption, heading: Double?, restA: Boolean = false, restB: Boolean = false, known: Map<Long, Double>? = null): DriveRoute? {
        val before = lost.get()
        withGraph(base, a, b) { route(it, a, b, option, heading, restA, restB, known) }?.let { return it }
        if (known != null) return null   // 막힘을 피해 다시 고르는 것은 큰 도로망에서만
        // 가까운 곳은 큰 도로망까지 나갔다 오는 것보다 마을길로 바로 가는 편이 빠를 수 있어 둘 다 보고 고름
        val near = if (dist(a, b) <= NEAR_PLAIN_M) plain(a, b) else null
        val far = joined(withGraph(base, a, b) { routeFar(it, a, b, option, heading, restA, restB) }, a, b)
        if (near != null && far != null) return if (near.durationSeconds <= far.durationSeconds) near else far
        (near ?: far)?.let { return it }
        // 못 찾았을 때만 둘레를 넓혀 한 번 더 (칸을 못 받은 것이면 기다림만 길어져 안 함)
        if (dist(a, b) > NEAR_M && offshore(a) == offshore(b) && lost.get() == before) {
            withGraph(base, a, b, true) { route(it, a, b, option, heading, restA, restB) }?.let { return it }
            if (lost.get() == before) joined(withGraph(base, a, b, true) { routeFar(it, a, b, option, heading, restA, restB) }, a, b)?.let { return it }
        }
        return plain(a, b)
    }

    /** 공공 표준노드링크로 a → (경유지) → b. 한 구간이라도 못 찾으면 null. [known] 지금 속도를 아는 링크 ([CarLive.avoidJam]) */
    suspend fun find(a: LatLng, b: LatLng, option: DriveOption = DriveOption.Recommend, vias: List<LatLng> = emptyList(), heading: Double? = null, known: Map<Long, Double>? = null): DriveRoute? {
        val stops = listOf(a) + vias + b
        val base = DataProxy.current?.url?.trimEnd('/') ?: return null
        val legs = stops.zipWithNext().mapIndexed { i, (p, q) ->
            if (dist(p, q) > MAX_M) return null
            leg(base, p, q, option, if (i == 0) heading else null, known = known) ?: return null
        }
        // 통행료는 이 기기에서 표를 찾아 셈. 운전 중 다시 찾은 길은 들어온 요금소를 모르므로 안 셈
        val fare = if (heading == null) CarToll.of(legs) else null
        if (legs.size == 1) return legs[0].copy(toll = fare)
        // 경유지: 구간을 이어 붙이고, 가운데 구간의 출발 안내는 빼고 도착 안내는 경유지로
        val guides = ArrayList<DriveGuide>()
        legs.forEachIndexed { i, r ->
            r.guides.forEach { gd ->
                when {
                    gd.isStart && i > 0 -> {}
                    gd.isDestination && i < legs.lastIndex -> guides += gd.copy(guidance = "경유지", type = DriveGuide.TYPE_WAYPOINT)
                    else -> guides += gd
                }
            }
        }
        return DriveRoute(
            legs.sumOf { it.distanceMeters }, legs.sumOf { it.durationSeconds }, legs.flatMap { it.points },
            guides = guides, roads = legs.flatMap { it.roads },
            tollRoad = if (legs.any { it.tollRoad == true }) true else if (legs.any { it.tollRoad == null }) null else false, toll = fare,
            plain = legs.any { it.plain }, hwFrom = legs.first().hwFrom, hwTo = legs.last().hwTo,
            // 섬처럼 도로중심선으로 찾은 구간이 섞이면 지금 속도를 넣지 않음 (구간 시간을 모름)
            parts = if (legs.any { it.plain }) emptyList() else legs.flatMap { it.parts },
        )
    }
}

/** 자동차 길찾기 한 곳: 공공 표준노드링크(CarRouter)만 */
object Drive {
    /** [avoid] 막히면 다른 길도 찾아 견줌. 길을 벗어나 다시 찾을 때는 안내가 늦지 않게 안 함 */
    suspend fun route(a: LatLng, b: LatLng, option: DriveOption = DriveOption.Recommend, vias: List<LatLng> = emptyList(), bearing: Double? = null, live: (Int) -> Boolean = { true }, avoid: Boolean = bearing == null): Pair<String, DriveRoute?> {
        try {
            CarRouter.find(a, b, option, vias, bearing)?.let {
                if (!live(it.durationSeconds)) return "OK" to it
                val ms = if (bearing == null) CarLive.TIMEOUT_MS else CarLive.TIMEOUT_DRIVING_MS
                val now = CarLive.refresh(it, ms)
                val best = if (!avoid || option == DriveOption.Shortest) now
                    else CarLive.avoidJam(now, { known ->
                        // 무료도로를 골랐으면 막혀도 유료 길로 바꾸지 않음
                        CarRouter.find(a, b, option, vias, bearing, known)?.takeUnless { x -> option == DriveOption.NoToll && x.tollRoad == true && it.tollRoad != true }
                    }, { x -> CarLive.refresh(x, ms) })
                return "OK" to if (avoid && bearing == null) OnWay.attach(best) else best
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("TagoMap", "공공 자동차 길찾기 실패: ${e.message}")
        }
        return "NOT_FOUND" to null
    }
}
