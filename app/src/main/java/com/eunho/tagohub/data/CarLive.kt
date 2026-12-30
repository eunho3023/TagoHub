package com.eunho.tagohub.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** 찾은 자동차 길의 링크 한 구간 ([CarRouter] 가 만듦). [sec] 제한속도로 어림한 시간, [wait] 이 구간에 들어올 때 갈림길 대기(초) */
class DrivePart(
    val a: Long, val b: Long, val rank: Int, val ramp: Boolean, val spd: Int, val name: String,
    val m: Double, val sec: Double, val wait: Double, val pts: List<LatLng>,
    /** 통행료를 내는 링크인지 ([CarToll]) */
    val toll: Boolean = false,
)

/**
 * 자동차 길찾기 시간에 지금 도로 속도를 넣음 (2026-12-22, 웹 site/js/carlive.js 와 같은 방법).
 * 찾은 길의 링크를 시작·끝 노드로 소통 자료 링크와 맞추고, 국가교통정보센터 시속(고속도로는 한국도로공사도)으로 시간을 다시 셈.
 * 자료가 없는 구간은 어림 그대로. 막혀서 늦어지면 [avoidJam] 이 막힌 구간을 지금 속도로 쳐서 길을 다시 골라 봄. 서버에는 0.5도(약 50km) 칸 번호만 보냄.
 */
object CarLive {
    private const val FILL_HIGHWAY_M = 5000.0
    private const val FILL_M = 1000.0
    /** 소통 속도에는 신호 대기가 들어 있어서 갈림길에서 따로 더한 시간(초)을 이만큼 뺌 */
    private const val WAIT_CUT = 8.0
    private const val ROAD_TILES = 10
    private const val CITY_TILES = 8
    const val TIMEOUT_MS = 6000L
    /** 안내 중 다시 찾을 때는 더 짧게 (새 길 안내가 늦지 않게) */
    const val TIMEOUT_DRIVING_MS = 2500L

    internal fun key(a: Long, b: Long) = (a shl 32) or b   // 노드 번호는 32비트 안

    /** 링크 모양 파일 하나의 (시작, 끝 노드) → 링크·검지기. 좌표는 버리고 번호만 (메모리) */
    class Pairs(private val keys: LongArray, private val ids: LongArray, private val vds: Array<String?>) {
        val size get() = keys.size
        fun find(a: Long, b: Long): Pair<String, String?>? = keys.binarySearch(key(a, b)).takeIf { it >= 0 }?.let { ids[it].toString() to vds[it] }
    }

    fun pairs(text: String): Pairs {
        class Row(val k: Long, val id: Long, val vds: String?)
        val rows = ArrayList<Row>()
        val n = text.length
        var i = 0
        // 정규식은 안드로이드에서 찾을 때마다 글자 전체(1MB)를 복사해 앱이 멈춤 (2026-12-22 에뮬레이터) → 한 번만 훑음
        fun number(end: Char): Long {
            var v = 0L; val from = i
            while (i < n && text[i] in '0'..'9') { v = v * 10 + (text[i] - '0'); i++ }
            if (i == from || i >= n || text[i] != end) return -1
            i++
            return v
        }
        while (true) {
            i = text.indexOf("[\"", i)
            if (i < 0) break
            i += 2
            val id = number('"'); if (id < 0) continue
            if (i < n && text[i] == ',') i++ else continue
            val a = number(','); if (a < 0) continue
            val b = number(','); if (b < 0) continue
            if (i < n && text[i] == '"') i++ else continue
            while (i < n && text[i] != '"') i += if (text[i] == '\\') 2 else 1
            i++   // 선 끝 따옴표
            var vds: String? = null
            if (i + 1 < n && text[i] == ',' && text[i + 1] == '"') {
                val end = text.indexOf('"', i + 2)
                if (end > i + 2) { vds = text.substring(i + 2, end); i = end }
            }
            rows += Row(key(a, b), id, vds)
        }
        rows.sortBy { it.k }
        return Pairs(LongArray(rows.size) { rows[it].k }, LongArray(rows.size) { rows[it].id }, Array(rows.size) { rows[it].vds })
    }

    /** 소통 상태 ([DriveRoad.trafficState]): 4 원활 · 3 서행 · 1 정체. 기준은 지도 소통 색과 같게 */
    fun state(v: Double, rank: Int, spd: Int): Int {
        val (a, b) = when {
            rank <= 2 -> 70 to 40
            spd <= 30 -> 20 to 10
            rank == 4 || rank == 7 -> 30 to 15
            else -> 40 to 20
        }
        return if (v >= a) 4 else if (v >= b) 3 else 1
    }

    /** 구간마다 [speeds] (시속, 모르면 0) 를 넣어 시간·도로별 상태를 다시 셈. 자료가 하나도 없으면 [r] 그대로 */
    fun apply(r: DriveRoute, speeds: DoubleArray): DriveRoute {
        val ps = r.parts
        if (ps.isEmpty() || speeds.none { it > 0 }) return r
        fun near(i: Int, step: Int): Double {
            val limit = if (ps[i].rank == 1) FILL_HIGHWAY_M else FILL_M
            var j = i + step; var d = 0.0
            while (j in ps.indices && d <= limit && !ps[j].ramp && ps[j].rank == ps[i].rank && ps[j].name == ps[i].name) {
                if (speeds[j] > 0) return speeds[j]
                d += ps[j].m; j += step
            }
            return 0.0
        }
        val v = DoubleArray(ps.size) { i ->
            val p = ps[i]
            if (p.ramp) return@DoubleArray 0.0
            val s = if (speeds[i] > 0) speeds[i] else listOf(near(i, -1), near(i, 1)).filter { it > 0 }.let { if (it.isEmpty()) 0.0 else it.average() }
            if (s > 0) max(3.0, min(s, p.spd.toDouble())) else 0.0
        }
        class Acc(val name: String, val state: Int) { var m = 0.0; var sec = 0.0; val pts = ArrayList<LatLng>() }
        val roads = ArrayList<Acc>()
        var sec = 0.0; var have = 0.0; var all = 0.0
        ps.forEachIndexed { i, p ->
            val wait = if (i > 0 && v[i - 1] > 0) max(0.0, p.wait - WAIT_CUT) else p.wait
            val t = (if (v[i] > 0) p.m / (v[i] / 3.6) else p.sec) + wait
            val st = if (v[i] > 0) state(v[i], p.rank, p.spd) else 0
            sec += t; all += p.m; if (v[i] > 0) have += p.m
            val road = roads.lastOrNull()?.takeIf { it.name == p.name && it.state == st } ?: Acc(p.name, st).also { roads += it }
            road.m += p.m; road.sec += t
            road.pts += if (road.pts.isEmpty()) p.pts else p.pts.drop(1)
        }
        val known = HashMap<Long, Double>()
        ps.forEachIndexed { i, p -> if (v[i] > 0) known[key(p.a, p.b)] = v[i] }
        return r.copy(estSeconds = if (r.estSeconds > 0) r.estSeconds else r.durationSeconds, speeds = known, durationSeconds = sec.roundToInt(), livePercent = (have / max(1.0, all) * 100).roundToInt(),
            roads = roads.map { DriveRoad(it.name, it.m.roundToInt(), it.sec.roundToInt(), it.state, it.pts) })
    }

    private const val KEEP_FILES = 24
    private val files = object : LinkedHashMap<String, Pairs>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pairs>) = size > KEEP_FILES
    }

    private suspend fun file(path: String): Pairs? {
        synchronized(files) { files[path] }?.let { return it }
        val text = RoadFlow.get(path) ?: return null
        return withContext(Dispatchers.Default) { pairs(text) }.takeIf { it.size > 0 }?.also { synchronized(files) { files[path] = it } }
    }

    private fun tile(p: DrivePart, n: Int): String { val c = p.pts[p.pts.size / 2]; return "${floor(c.lng * n).toInt()}_${floor(c.lat * n).toInt()}" }
    /** 지나는 거리가 긴 칸부터 */
    private fun topTiles(ps: List<DrivePart>, n: Int, limit: Int, least: Double) =
        ps.groupBy { tile(it, n) }.entries.map { (k, v) -> Triple(k, v, v.sumOf { it.m }) }.filter { it.third >= least }.sortedByDescending { it.third }.take(limit)

    /** 지금 속도를 받아 넣은 길. [ms] 안에 받은 것까지만 쓰고, 하나도 못 받으면 [r] 그대로 */
    suspend fun refresh(r: DriveRoute, ms: Long = TIMEOUT_MS): DriveRoute {
        if (r.plain || r.parts.isEmpty()) return r
        val speed = ConcurrentHashMap<Long, Double>()
        fun put(ps: List<DrivePart>, f: Pairs, flow: (String, String?) -> Int?) = ps.forEach { p ->
            f.find(p.a, p.b)?.let { (id, vds) -> flow(id, vds)?.takeIf { it > 0 }?.let { speed[key(p.a, p.b)] = it.toDouble() } }
        }
        val main = r.parts.filter { !it.ramp && it.pts.isNotEmpty() }
        try {
            withTimeoutOrNull(ms) {
                coroutineScope {
                    val hw = main.filter { it.rank == 1 }
                    if (hw.isNotEmpty()) launch {
                        val now = HighwayFlow.current() ?: return@launch
                        put(hw, file("data/files/ex_links.json") ?: return@launch) { id, vds -> now.speeds[id] ?: vds?.let { now.exSpeed[it] } }
                    }
                    for ((t, ps, _) in topTiles(main.filter { it.rank in 3..6 }, 2, ROAD_TILES, 300.0)) launch {
                        val s = RoadFlow.speedsNow(t, city = false) ?: return@launch
                        put(ps, file("data/files/road_links/$t.json") ?: return@launch) { id, _ -> s[id] }
                    }
                    // 도시고속도로(강변북로·올림픽대로·신천대로…): 링크 목록은 한 파일, 속도는 국도와 같은 칸 (웹 carlive.js 와 같음)
                    for ((t, ps, _) in topTiles(main.filter { it.rank == 2 }, 2, ROAD_TILES, 100.0)) launch {
                        val s = RoadFlow.speedsNow(t, city = false) ?: return@launch
                        put(ps, file("data/files/road_links/express.json") ?: return@launch) { id, _ -> s[id] }
                    }
                    for ((t, ps, _) in topTiles(main.filter { it.rank == 7 }, 10, CITY_TILES, 200.0)) launch {
                        val s = RoadFlow.speedsNow(RoadFlow.townParent(t), city = true) ?: return@launch
                        put(ps, file("data/files/road_links_city/$t.json") ?: return@launch) { id, _ -> s[id] }
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("TagoMap", "지금 도로 속도를 넣지 못함: ${e.message}")
        }
        return withContext(Dispatchers.Default) { apply(r, DoubleArray(r.parts.size) { i -> speed[key(r.parts[i].a, r.parts[i].b)] ?: 0.0 }) }
    }

    /** 막힘 피하기: 이만큼(초, 비율) 늦어졌을 때만 다시 찾고, 이만큼 빨라야 바꿈 (웹 carlive.js avoidJam 과 같음) */
    private const val JAM_S = 120.0
    private const val JAM_PART = 0.05
    private const val ROUNDS = 3
    /** 지금 속도를 모르는 구간은 그만큼 더 걸릴 수 있다고 보고 견줌 (자료 없는 길이 빨라 보이기만 하는 것을 막음) */
    private fun cautious(r: DriveRoute) = r.durationSeconds * (1 + 0.2 * (1 - r.livePercent / 100.0))

    /** 지금 속도를 넣은 길 [r] 이 막혀 늦어졌으면 아는 속도로 쳐서 다시 찾아([find]) 지금 속도를 넣어([live]) 더 빠른 쪽 */
    suspend fun avoidJam(r: DriveRoute, find: suspend (Map<Long, Double>) -> DriveRoute?, live: suspend (DriveRoute) -> DriveRoute): DriveRoute {
        fun need(sec: Int) = max(JAM_S, sec * JAM_PART)
        if (r.speeds.isEmpty() || r.durationSeconds - r.estSeconds < need(r.estSeconds)) return r
        fun way(x: DriveRoute) = x.parts.map { key(it.a, it.b) }
        val known = HashMap(r.speeds); val seen = hashSetOf(way(r))
        var best = r
        for (i in 0 until ROUNDS) {
            val found = find(known)?.takeIf { it.parts.isNotEmpty() } ?: break
            if (!seen.add(way(found))) break
            val x = live(found)
            known.putAll(x.speeds)
            if (cautious(x) < cautious(best)) best = x
        }
        return if (best !== r && cautious(r) - cautious(best) >= need(best.durationSeconds) && best.durationSeconds < r.durationSeconds) best.copy(savedSeconds = r.durationSeconds - best.durationSeconds) else r
    }

    /** 화면 안내 글 (웹 liveNote 와 같음) */
    fun note(percent: Int): String =
        if (percent >= 1) "길의 ${percent}%는 지금 도로 속도로, 나머지는 제한속도로 어림한 시간이에요"
        else "시간은 제한속도로 어림해서 지금 막힘은 반영되지 않아요"
}
