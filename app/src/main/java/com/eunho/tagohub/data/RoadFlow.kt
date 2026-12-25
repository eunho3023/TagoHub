package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot

/**
 * 국도·지방도 소통 (2026-12-21 사용자 "국도나 지방도 교통상황은 못해?" → "앱에도 넣어줘"). 웹 site/js/exflow.js 와 같은 자료·기준.
 *  - 링크 모양: 서버 data/files/road_links/<칸>.json (pipeline/build_road_links.py, 0.5도 칸, 일반국도·국가지원지방도·지방도)
 *  - 실시간 속도: 서버 /w/its/roadflow?tile=칸 (국가교통정보센터 소통을 국내 중계가 칸별로 골라 줌, 2분 저장)
 * 같은 등급으로 이어진 링크는 한 선으로 합쳐 그림 수를 줄이고, 상·하행이 겹치지 않게 비키는 것은 그릴 때 확대에 맞춰 (PathMath.flowSide).
 */
object RoadFlow {
    const val LAYER = "road_flow"
    const val TILE = 0.5
    /** 이보다 넓게 보면 받지 않음 (확대 11 언저리, 칸이 너무 많아짐) */
    const val MAX_SPAN = 0.7
    /** 한 번에 받는 칸 수 (가운데에서 가까운 순) */
    const val TILES_MAX = 9
    private const val SPEED_KEEP_MS = 2 * 60_000L
    /** 선 자료가 길 가운데에서 이미 벌어진 m (pipeline/lane_side.py, 웹 flowSide(z, 2)) */
    private const val SIDE_HAVE_M = 2.0

    /** 빈 링크를 앞뒤 몇 링크까지 보고 이을지 (pipeline/build_road_links.py BRIDGE_HOPS, 웹 ROAD_BRIDGE 와 같게) */
    const val BRIDGE = 5

    /**
     * 시속 → 등급 (웹 roadGrade 와 같음). 0 자료 없음.
     * 국도·지방도: 40 이상 원활 · 20 이상 서행 · 그 밑 정체. 광역시 시내 큰길([city]): 서울시 교통정보 일반도로처럼 30 · 15
     */
    fun grade(kmh: Int?, city: Boolean = false, slow: Boolean = false): Int = when {
        kmh == null || kmh <= 0 -> 0
        slow -> if (kmh >= 20) 1 else if (kmh >= 10) 2 else 3   // 제한속도 30 이하인 좁은 길
        kmh >= (if (city) 30 else 40) -> 1
        kmh >= (if (city) 15 else 20) -> 2
        else -> 3
    }

    fun tileKey(lat: Double, lng: Double): String = "${floor(lng / TILE).toInt()}_${floor(lat / TILE).toInt()}"

    /** 화면 (남, 서, 북, 동) 에 걸친 칸 열쇠 (가운데에서 가까운 순, [max] 개까지). [have] 가 있으면 그 안의 칸만 */
    fun tilesIn(s: Double, w: Double, n: Double, e: Double, have: Set<String>? = null, max: Int = TILES_MAX, t: Double = TILE): List<String> {
        val cy = (s + n) / 2
        val cx = (w + e) / 2
        val out = ArrayList<Pair<String, Double>>()
        for (y in floor(s / t).toInt()..floor(n / t).toInt()) for (x in floor(w / t).toInt()..floor(e / t).toInt()) {
            val k = "${x}_$y"
            if (have != null && k !in have) continue
            out += k to hypot((y + 0.5) * t - cy, ((x + 0.5) * t - cx) * 0.8)
        }
        return out.sortedBy { it.second }.take(max).map { it.first }
    }

    // ── 시내 도로(시군도, 2026-12-22 사용자 "원래 교통상황이 전체 다 안 나오는게 맞아?", 웹 townflowLines 와 같음) ──
    /** 시내 도로 모양 칸 (0.1도, data/files/road_links_city). 속도는 0.5도 칸 /w/its/roadflow?tile=&city=1 */
    const val TOWN_TILE = 0.1
    const val TOWN_TILES_MAX = 12
    /** 받는 범위의 세로가 이보다 넓으면 시내 도로는 뺌 (링크가 너무 많음, 확대 13 언저리부터) */
    const val TOWN_MAX_SPAN = 0.17
    fun wantsTown(s: Double, w: Double, n: Double, e: Double) = n - s <= TOWN_MAX_SPAN && e - w <= TOWN_MAX_SPAN * 1.5
    /** 0.1도 칸 → 속도를 묻는 0.5도 칸 */
    fun townParent(key: String): String = key.split("_").joinToString("_") { Math.floorDiv(it.toInt(), 5).toString() }

    /** 짧은 구간 속도를 맞출 때 앞뒤 링크 하나를 몇 m 로 볼지 (웹 exflow.js NEAR_M 과 같게) */
    private const val NEAR_M = 100.0

    /**
     * 링크를 칠할 속도 (웹 linkSpeed 와 같음, 2026-12-22 사용자 "끊긴 선 잇고 색 맞춰서"). 자료 없으면 null.
     * 자료 없는 링크는 [Link.near] 에 적힌 링크에 자료가 다 있을 때 그 평균, 자료 있는 60m 미만 링크는 앞뒤와 함께 지나는 시간으로 낸 평균
     */
    fun speedOf(l: Link, speeds: Map<String, Int>): Double? {
        val own = speeds[l.id]?.takeIf { it > 0 }?.toDouble()
        val near = l.near ?: return own
        val ids = near.filter { it.isNotEmpty() }
        val vs = ids.mapNotNull { k -> speeds[k]?.takeIf { it > 0 } }
        if (own == null && (ids.isEmpty() || vs.size < ids.size)) return null
        val m = if (own == null) 0.0 else l.pts.zipWithNext { a, b ->
            hypot((b.lat - a.lat) * 111320, (b.lng - a.lng) * 111320 * cos(Math.toRadians(b.lat)))
        }.sum().coerceAtLeast(1.0)
        return (m + NEAR_M * vs.size) / ((if (own == null) 0.0 else m / own) + vs.sumOf { NEAR_M / it })
    }

    /** 링크 한 방향. [near]: 이 링크를 칠할 때 같이 볼 [앞, 뒤] 링크 (여섯째 값, pipeline/build_road_links.py joins). [city]: 광역시도 (road_links 다섯째 값 1), [vds]: 붙여 둔 도로공사 검지기 (ex_links 다섯째 값) */
    class Link(val id: String, val fn: String, val tn: String, val pts: List<LatLng>, val city: Boolean = false, val vds: String? = null, val slow: Boolean = false, val near: List<String>? = null)

    /** 칸 파일 {"l": [[링크, 시작 노드, 끝 노드, 폴리라인, 시내(1) 또는 검지기 번호], …]} (고속도로 ex_links.json 도 같은 꼴) */
    fun parseLinks(text: String?): List<Link> {
        val arr = runCatching { JSONObject(text ?: return emptyList()).getJSONArray("l") }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val r = arr.optJSONArray(i) ?: return@mapNotNull null
            val pts = Polyline.decode(r.optString(3), 5)
            val x = r.opt(4)
            if (pts.size < 2) null
            else Link(r.optString(0), r.optString(1), r.optString(2), pts, city = x is Number && x.toInt() == 1, vds = (x as? String)?.takeIf { it.isNotBlank() }, slow = x is Number && x.toInt() == 2, near = r.optJSONArray(5)?.let { n -> (0 until n.length()).map(n::optString) })
        }
    }

    /** 속도 답 {"t": …, "s": {링크: 시속}} */
    fun parseSpeeds(text: String?): Map<String, Int> {
        val s = runCatching { JSONObject(text ?: return emptyMap()).getJSONObject("s") }.getOrNull() ?: return emptyMap()
        return s.keys().asSequence().associateWith { s.optInt(it) }.filterValues { it > 0 }
    }

    /** 소통 답의 측정 시각 "t" */
    fun parseTime(text: String?): String? = runCatching { JSONObject(text ?: return null).optString("t") }.getOrNull()?.takeIf { it.isNotBlank() }

    /**
     * 칸 하나의 모양·속도 → 같은 등급으로 이어진 링크를 합친 선 [(등급, 점들, 링크 하나)] (웹 linkSegments(…, ROAD_BRIDGE) 와 같음).
     * 국가교통정보센터가 한두 링크 걸러 자료를 줘서 점선처럼 끊겨 보였음 (2026-12-21 사용자) → 자료 없는 링크는
     * 앞뒤로 [BRIDGE] 링크 안에 자료 있는 링크가 둘 다 있을 때 나은 등급으로 이음
     */
    fun segments(links: List<Link>, speeds: Map<String, Int>): List<Triple<Int, List<LatLng>, Link>> =
        if (speeds.isEmpty()) emptyList() else links.associateWith { gradeOf(speedOf(it, speeds), it) }.let { g -> segmentsBy(links, { l -> g[l] ?: 0 }, BRIDGE) }

    /** 소수 속도 그대로 기준과 견줌 (웹 roadGrade 와 같게: 29.6 은 30 미만) */
    private fun gradeOf(kmh: Double?, l: Link): Int = if (kmh == null) 0 else grade(floor(kmh).toInt().coerceAtLeast(1), l.city, l.slow)

    /**
     * [own] 등급으로 같은 등급끼리 이은 선. [bridge] > 0 이면 자료 없는 링크를 앞뒤 [bridge] 링크 안 자료가 둘 다 있을 때만 이음,
     * 0 이면 (고속도로, 웹 linkSegments 기본) 바로 앞이나 뒤 링크 중 나은 등급
     */
    fun segmentsBy(links: List<Link>, own: (Link) -> Int, bridge: Int): List<Triple<Int, List<LatLng>, Link>> {
        val byFn = links.groupBy { it.fn }
        val byTn = links.groupBy { it.tn }
        fun reach(l: Link, d: Int, fwd: Boolean): Int {
            var best = 0
            for (m in (if (fwd) byFn[l.tn] else byTn[l.fn]).orEmpty()) {
                if ((if (fwd) m.tn == l.fn else m.fn == l.tn)) continue   // 되돌아가는 반대 방향 링크
                val g = own(m).takeIf { it > 0 } ?: if (d > 1) reach(m, d - 1, fwd) else 0
                if (g > 0 && (best == 0 || g < best)) best = g
            }
            return best
        }
        val gradeOf = LinkedHashMap<Link, Int>()
        for (l in links) {
            var g = own(l)
            if (g == 0 && bridge > 0) {
                val a = reach(l, bridge, false)
                val b = if (a > 0) reach(l, bridge, true) else 0
                g = if (a > 0 && b > 0) minOf(a, b) else 0
            } else if (g == 0) {
                g = (byTn[l.fn].orEmpty() + byFn[l.tn].orEmpty()).map(own).filter { it > 0 }.minOrNull() ?: 0
            }
            if (g > 0) gradeOf[l] = g
        }
        val used = HashSet<Link>()
        val out = ArrayList<Triple<Int, List<LatLng>, Link>>()
        for ((l, g) in gradeOf) {
            if (!used.add(l)) continue
            val pts = ArrayList(l.pts)
            var cur = l
            while (true) {
                val nx = byFn[cur.tn].orEmpty().firstOrNull { it !in used && gradeOf[it] == g } ?: break
                used += nx; pts.addAll(nx.pts.drop(1)); cur = nx
            }
            cur = l
            while (true) {
                val pv = byTn[cur.fn].orEmpty().firstOrNull { it !in used && gradeOf[it] == g } ?: break
                used += pv; pts.addAll(0, pv.pts.dropLast(1)); cur = pv
            }
            out += Triple(g, pts, l)
        }
        return out
    }

    // ── 받기 ──
    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(65, TimeUnit.SECONDS).build() }
    @Volatile private var index: Set<String>? = null
    private val shapes = HashMap<String, List<Link>>()
    private val speedMemo = HashMap<String, Speeds>()
    private val emptyTiles = HashSet<String>()
    /** 시내 도로 칸이 늦는지 ([late] 에 합침) */
    @Volatile private var townLate = false

    /** 칸 하나의 속도. [got] 받은 때, [at] 측정한 때 */
    private class Speeds(val got: Long, val at: Long, val map: Map<String, Int>)
    /** 지금 보는 곳에 소통이 늦거나 못 받은 칸이 있는지 (지도 위 안내) */
    @Volatile var late = false
        private set

    internal suspend fun get(path: String): String? = withContext(Dispatchers.IO) {
        val base = DataProxy.current?.url?.trimEnd('/') ?: return@withContext null
        val url = "$base/$path".toHttpUrlOrNull() ?: return@withContext null
        runCatching {
            client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.string() else null }
        }.getOrNull()
    }

    private suspend fun tileIndex(): Set<String> {
        index?.let { return it }
        val text = get("data/files/road_links/index.json") ?: return emptySet()
        return parseIndex(text).also { if (it.isNotEmpty()) index = it }
    }

    private fun parseIndex(text: String?): Set<String> {
        val arr = runCatching { JSONObject(text ?: return emptySet()).getJSONArray("tiles") }.getOrNull() ?: return emptySet()
        return (0 until arr.length()).map { arr.getString(it) }.toSet()
    }

    @Volatile private var townIndex: Set<String>? = null
    /** 시내 도로 모양은 최근 본 칸만 (휴대폰 메모리) */
    private val townShapes = object : LinkedHashMap<String, List<Link>>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<Link>>) = size > TOWN_TILES_MAX * 2
    }

    private suspend fun townLinks(key: String): List<Link> {
        synchronized(townShapes) { townShapes[key] }?.let { return it }
        val ls = withContext(Dispatchers.Default) { parseLinks(get("data/files/road_links_city/$key.json")) }
        if (ls.isNotEmpty()) synchronized(townShapes) { townShapes[key] = ls }
        return ls
    }

    private suspend fun townFeatures(s: Double, w: Double, n: Double, e: Double): List<ItsRoadFeature> {
        townLate = false
        if (!wantsTown(s, w, n, e)) return emptyList()
        val have = townIndex ?: parseIndex(get("data/files/road_links_city/index.json")).also { if (it.isNotEmpty()) townIndex = it }
        if (have.isEmpty()) return emptyList()
        val keys = tilesIn(s, w, n, e, have, TOWN_TILES_MAX, TOWN_TILE)
        return coroutineScope {
            val speeds = keys.map(::townParent).distinct().associateWith { async { tileSpeeds(it, city = true) } }
            keys.map { k -> async { townLinks(k) to speeds.getValue(townParent(k)).await() } }.awaitAll()
        }.let { got ->
            townLate = got.any { (ls, sp) -> ls.isNotEmpty() && sp.second }
            got.map { (ls, sp) -> ls to sp.first }
        }.let { parts -> withContext(Dispatchers.Default) { parts.flatMap { (ls, sp) -> if (sp == null) emptyList() else lines(ls.filter { speedOf(it, sp.map) != null }, sp, "시내 도로 소통") } } }
    }

    private suspend fun tileLinks(key: String): List<Link> {
        synchronized(shapes) { shapes[key] }?.let { return it }
        val ls = withContext(Dispatchers.Default) { parseLinks(get("data/files/road_links/$key.json")) }
        if (ls.isNotEmpty()) synchronized(shapes) { shapes[key] = ls }
        return ls
    }

    /** 칸의 속도와 늦었는지. 새로 못 받으면 [FlowAge.OLD_MS] 안의 지난 것까지만 씀 */
    private suspend fun tileSpeeds(tile: String, city: Boolean = false): Pair<Speeds?, Boolean> {
        val key = if (city) "c$tile" else tile
        val start = System.currentTimeMillis()
        val memo = synchronized(speedMemo) { speedMemo[key] }
        if (memo != null && start - memo.got < SPEED_KEEP_MS && !FlowAge.isOld(memo.at, start)) return memo to false
        val text = get("w/its/roadflow?tile=$tile" + if (city) "&city=1" else "")
        val sp = parseSpeeds(text)
        val now = System.currentTimeMillis()
        val best = if (sp.isNotEmpty()) Speeds(now, FlowAge.read(parseTime(text)) ?: now, sp).also { synchronized(speedMemo) { speedMemo[key] = it } } else memo
        val fresh = best?.takeIf { !FlowAge.isOld(it.at, now) }
        // 답은 왔는데 속도가 하나도 없는 것이 두 번 이어지면 늦는 것으로 (첫 번은 중계가 준비 중일 수 있음, 웹 topis.js roadEmpty)
        // 측정 시각은 새것인데 그 칸에 속도 온 길이 없는 것은 늦는 것이 아님
        val current = text != null && sp.isEmpty() && FlowAge.read(parseTime(text))?.let { !FlowAge.isOld(it, now) } == true
        val empty = text != null && sp.isEmpty() && !current
        val again = synchronized(emptyTiles) { if (empty) !emptyTiles.add(key) else { emptyTiles.remove(key); false } }
        return fresh to (fresh == null && !current && (best != null || text == null || again))
    }

    /** 칸의 지금 속도 (오래됐거나 못 받으면 null, [CarLive]) */
    internal suspend fun speedsNow(tile: String, city: Boolean): Map<String, Int>? = tileSpeeds(tile, city).first?.map

    /** 지도 층: 화면 (남, 서, 북, 동) 에 걸친 칸의 소통 선. 너무 넓게 보면 빈 목록 */
    suspend fun features(s: Double, w: Double, n: Double, e: Double): List<ItsRoadFeature> {
        if (n - s > MAX_SPAN * 1.6 || e - w > MAX_SPAN * 2) { late = false; return emptyList() }
        val keys = tilesIn(s, w, n, e, tileIndex())
        if (keys.isEmpty()) return townFeatures(s, w, n, e).also { late = townLate }
        val (perTile, town) = coroutineScope {
            val t = async { townFeatures(s, w, n, e) }
            keys.map { k -> async { tileLinks(k) to tileSpeeds(k) } }.awaitAll() to t.await()
        }
        late = townLate || perTile.any { (ls, sp) -> ls.isNotEmpty() && sp.second }
        return withContext(Dispatchers.Default) {
            perTile.flatMap { (ls, got) -> got.first?.let { lines(ls, it) }.orEmpty() } + town
        }
    }

    private fun lines(ls: List<Link>, got: Speeds, title: String? = null): List<ItsRoadFeature> =
        segments(ls, got.map).map { (g, pts, l) ->
            val mid = pts[pts.size / 2]
            ItsRoadFeature(
                "$LAYER:$g:${l.id}", LAYER, title ?: if (l.city) "시내 큰길 소통" else "국도·지방도 소통",
                listOfNotNull(got.map[l.id]?.let { "$it km/h" }, when (g) { 1 -> "원활"; 2 -> "서행"; else -> "정체" }, "국가교통정보센터").joinToString(" · "),
                mid.lat, mid.lng,
                path = pts,
                sideHave = SIDE_HAVE_M,
                at = got.at,
            )
        }
}
