package com.eunho.tagohub.data

import java.time.LocalDateTime
import java.time.ZoneOffset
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
 * 고속·시외버스가 지금 어디쯤인지 (사용자 요청 2026-12-26). 웹 site/js/coachpos.js 와 같은 규칙 (까닭도 그곳에 적음).
 *
 * 고속: 고속버스도착정보(ExpBusArrInfo)의 지금 있는 곳 이름을 고속도로 노드 이름표(assets/coach_places.tsv)로 좌표로 바꾸고,
 * 자료 시각(도착 예정 - 남은 시간) 뒤로는 도착 예정까지 고르게 간 것으로 어림. 자료 뒤에 떠난 버스는 시간표로.
 * 시외: 실시간이 없어 시간표로만.
 */
object CoachPos {
    /** 이보다 길에서 먼 지점은 다른 길로 간 버스 */
    const val ON_LINE_M = 1500.0
    private const val DETOUR_X = 1.5
    private const val DETOUR_M = 15_000.0
    private const val FRESH_MIN = 3.0
    private const val DAY = 1440L

    enum class How { Place, Moved, Time, Plan }

    class Line(val pts: List<LatLng>, val cum: DoubleArray) { val len get() = cum.last() }
    class Near(val d: Double, val at: Double)

    /** 시각은 모두 한국 시각의 분 (1970년부터) */
    data class Bus(val dep: Long, val arr: Long, val place: String, val grade: String, val corp: String)
    data class Live(val snap: Long?, val buses: List<Bus>)
    data class Plan(val depMin: Int, val arrMin: Int?, val grade: String)
    /** [way] 몇째 길 위인지 (-1: 길 밖) */
    data class Pos(val bus: Bus, val at: LatLng, val left: Int, val how: How, val way: Int = 0)

    private val PAREN = Regex("\\(.*?\\)")
    private val SPACE = Regex("\\s+")
    private val JC = Regex("jct|분기점", RegexOption.IGNORE_CASE)
    private val SIDE = Regex("(.)[동서남북]측$")

    fun key(name: String?): String =
        (name ?: "").replace(PAREN, "").replace(SPACE, "").replace(JC, "JC").replace("나들목", "IC").replace(SIDE, "$1")

    fun parsePlaces(text: String): Map<String, List<LatLng>> = text.lineSequence().mapNotNull { line ->
        val f = line.split('\t')
        if (f.size < 2 || f[0].isEmpty()) return@mapNotNull null
        f[0] to f[1].split(';').mapNotNull { p -> p.split(',').let { c -> c.getOrNull(0)?.toDoubleOrNull()?.let { la -> c.getOrNull(1)?.toDoubleOrNull()?.let { LatLng(la, it) } } } }
    }.toMap()

    @Volatile private var places: Map<String, List<LatLng>>? = null
    /** 지점 이름표 (한 번만 읽음, 글 자료라 배경에서 부를 것) */
    fun places(): Map<String, List<LatLng>> = places ?: (AssetText.read("coach_places.tsv")?.let(::parsePlaces) ?: emptyMap()).also { if (it.isNotEmpty()) places = it }

    private fun dist(a: LatLng, b: LatLng) = CarRouter.dist(a, b)

    fun measure(pts: List<LatLng>): Line {
        val cum = DoubleArray(pts.size)
        for (i in 1 until pts.size) cum[i] = cum[i - 1] + dist(pts[i - 1], pts[i])
        return Line(pts, cum)
    }

    /** 정류장 사이의 찻길이 직선보다 이만큼 길면 그 정류장은 자리가 맞지 않는 것으로 보고 건너뜀 */
    private const val FAR_X = 2.2
    private const val FAR_M = 3000.0
    class Leg(val pts: List<LatLng>, val m: Int, val sec: Int)
    class Way(val pts: List<LatLng>, val sec: Int)
    /** 정류장 둘레의 짧은 되돌이(좌표가 길 건너편·옆길에 붙어 들어갔다 나오는 선)를 뺌 (웹 trimSpur 와 같음) */
    private const val SPUR_M = 900.0
    private const val SAME_M = 25.0
    private const val PASS_M = 250.0
    fun trimSpur(into: List<LatLng>, away: List<LatLng>, stop: LatLng): Pair<List<LatLng>, List<LatLng>> {
        var cut = 60.0
        var at: Pair<Int, Int>? = null
        var i = into.size - 1
        var a = 0.0
        while (i >= 0 && a <= SPUR_M) {
            if (dist(into[i], stop) <= PASS_M) {
                var j = 0
                var b = 0.0
                while (j < away.size && b <= SPUR_M) {
                    if (a + b > cut && dist(into[i], away[j]) <= SAME_M) { cut = a + b; at = i to j }
                    if (j + 1 < away.size) b += dist(away[j], away[j + 1])
                    j++
                }
            }
            if (i > 0) a += dist(into[i], into[i - 1])
            i--
        }
        return at?.let { (x, y) -> into.subList(0, x + 1) to away.subList(y, away.size) } ?: (into to away)
    }
    /** 중간 정류장을 차례로 거치는 길, 끝까지 이어지지 않으면 null (웹 coachpos.js roadVia 와 같음) */
    suspend fun roadVia(a: LatLng, b: LatLng, vias: List<CoachWeekday.Spot>, drive: suspend (LatLng, LatLng, Boolean, Boolean) -> Leg?): Way? {
        var pts: List<LatLng> = emptyList()
        var cur = a
        var rest = false
        var sec = 0
        for (v in vias + null) {
            val to = v?.at ?: b
            val far = dist(cur, to)
            if (v != null && (far < 300 || dist(to, b) < 300)) continue
            val r = drive(cur, to, rest, v?.rest == true)
            if (r == null || r.pts.size < 2 || r.m > far * FAR_X + FAR_M) { if (v != null) continue; return null }
            val (x, y) = if (pts.isNotEmpty() && !rest) trimSpur(pts, r.pts, cur) else pts to r.pts
            pts = x + y; sec += r.sec; cur = to; rest = v?.rest == true
        }
        return Way(pts, sec)
    }

    fun pointAt(line: Line, m: Double): LatLng {
        val d = m.coerceIn(0.0, line.len)
        var lo = 0
        var hi = line.pts.size - 1
        while (hi - lo > 1) { val mid = (lo + hi) / 2; if (line.cum[mid] <= d) lo = mid else hi = mid }
        val s = line.cum[hi] - line.cum[lo]
        val t = if (s > 0) (d - line.cum[lo]) / s else 0.0
        val a = line.pts[lo]
        val b = line.pts[hi]
        return LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t)
    }

    fun nearestOn(line: Line, p: LatLng): Near {
        val kx = 111320 * cos(p.lat * PI / 180)
        val ky = 110540.0
        var best = Near(Double.MAX_VALUE, 0.0)
        for (i in 0 until line.pts.size - 1) {
            val ax = (line.pts[i].lng - p.lng) * kx
            val ay = (line.pts[i].lat - p.lat) * ky
            val dx = (line.pts[i + 1].lng - p.lng) * kx - ax
            val dy = (line.pts[i + 1].lat - p.lat) * ky - ay
            val l2 = dx * dx + dy * dy
            val t = if (l2 > 0) (-(ax * dx + ay * dy) / l2).coerceIn(0.0, 1.0) else 0.0
            val d = hypot(ax + dx * t, ay + dy * t)
            if (d < best.d) best = Near(d, line.cum[i] + (line.cum[i + 1] - line.cum[i]) * t)
        }
        return best
    }

    fun minuteOf(t: LocalDateTime): Long = Math.floorDiv(t.toEpochSecond(ZoneOffset.UTC), 60L)
    /** 지금(ms) → 한국 시각의 분 */
    fun kstMin(ms: Long): Double = ms / 60000.0 + 540

    /** 고속버스도착정보 → 자료 시각과 아직 도착하지 않은 버스 */
    fun readLive(rows: List<ExpArrival>): Live {
        var snap: Long? = null
        var came: Long? = null
        val buses = ArrayList<Bus>()
        for (r in rows) {
            val arr = r.arrPredict?.let(::minuteOf) ?: continue
            val hm = r.depMinute ?: continue
            val left = r.remainMinutes
            if (r.arrived || left == null) { came = max(came ?: 0, arr); continue }
            var dep = Math.floorDiv(arr, DAY) * DAY + hm
            if (dep >= arr) dep -= DAY
            snap = max(snap ?: 0, arr - left)
            buses += Bus(dep, arr, r.location?.trim().orEmpty(), r.grade?.trim().orEmpty(), r.corp?.trim().orEmpty())
        }
        return Live(snap ?: came, buses)
    }

    /** 여러 터미널 번호 짝에서 받은 것을 하나로 */
    fun join(lists: List<Live>) = Live(lists.mapNotNull { it.snap }.maxOrNull(), lists.flatMap { it.buses }.distinct())

    fun placeOf(name: String, places: Map<String, List<LatLng>>, line: Line): LatLng? {
        val a = line.pts.first()
        val b = line.pts.last()
        val most = dist(a, b) * DETOUR_X + DETOUR_M
        return places[key(name)]?.filter { dist(a, it) + dist(it, b) <= most }?.minByOrNull { nearestOn(line, it).d }
    }

    /** 우리가 찾은 길 밖으로 다니는 버스가 있으면 그 가운데쯤 지점 */
    fun otherWay(buses: List<Bus>, places: Map<String, List<LatLng>>, line: Line): LatLng? {
        val a = line.pts.first()
        val b = line.pts.last()
        return buses.mapNotNull { placeOf(it.place, places, line) }.filter { nearestOn(line, it).d > ON_LINE_M }.minByOrNull { abs(dist(a, it) - dist(it, b)) }
    }

    /** 그 길도 버스가 서는 정류장은 거치게: 기본 길에서의 차례대로 지점 [p] 를 끼우고 휴게소는 뺌 (웹 wayStops 와 같음, 까닭도 그곳에) */
    fun wayStops(vias: List<CoachWeekday.Spot>, p: LatLng, line: Line): List<CoachWeekday.Spot> {
        val at = nearestOn(line, p).at
        val (before, after) = vias.filter { !it.rest }.partition { nearestOn(line, it.at).at <= at }
        return before + CoachWeekday.Spot(p, true) + after
    }

    /** 지금 달리고 있을 버스들 (출발 순). [lines] 첫째가 기본 길, [driveMin] 자동차 길 시간(분, 모르면 0), [days] 시간표를 댈 날 (0 오늘, -1 어제: 자정을 넘겨 달리는 버스) */
    fun buses(live: Live?, trips: List<Plan>, lines: List<Line>, places: Map<String, List<LatLng>>, nowMs: Long, driveMin: Double, days: List<Int> = listOf(-1, 0)): List<Pos> {
        val now = kstMin(nowMs)
        val day0 = floor(now / DAY).toLong() * DAY
        val snap = live?.snap
        val out = ArrayList<Pos>()
        val used = IntArray(lines.size)
        fun put(bus: Bus, at: LatLng, how: How, way: Int) { out += Pos(bus, at, max(0, (bus.arr - now).roundToInt()), how, way) }
        for (x in live?.buses.orEmpty()) {
            if (now >= x.arr || x.dep > now) continue
            val known = if (snap != null) min(snap.toDouble(), now) else now
            val p = placeOf(x.place, places, lines[0])
            var li = 0
            var m: Double? = null
            var d = Double.MAX_VALUE
            if (p != null) lines.forEachIndexed { i, l -> val n = nearestOn(l, p); if (n.d < d - 50) { d = n.d; li = i; m = n.at } }
            val line = lines[li]
            val on = m
            if (on != null) used[li]++
            if (p != null && on != null && now - known <= FRESH_MIN) {
                put(x, if (d > ON_LINE_M) p else pointAt(line, on), How.Place, if (d > ON_LINE_M) -1 else li)
                continue
            }
            val from = if (on != null) on / line.len else ((known - x.dep) / (x.arr - x.dep)).coerceIn(0.0, 1.0)
            val f = if (x.arr > known) ((now - known) / (x.arr - known)).coerceIn(0.0, 1.0) else 1.0
            put(x, pointAt(line, line.len * (from + (1 - from) * f)), if (on != null) How.Moved else How.Time, li)
        }
        val mainNo = used.indices.maxByOrNull { used[it] } ?: 0
        val main = lines[mainNo]
        val liveDeps = out.map { it.bus.dep }.toSet()
        for (day in days) for (t in trips) {
            val start = day0 + day * DAY
            val dep = start + t.depMin
            val arr = if (t.arrMin != null) start + t.arrMin else if (driveMin > 0) dep + driveMin.roundToInt() else continue
            if (arr <= dep || now < dep || now >= arr) continue
            if ((snap != null && dep <= snap) || dep in liveDeps) continue
            put(Bus(dep, arr, "", t.grade, ""), pointAt(main, main.len * (now - dep) / (arr - dep)), How.Plan, mainNo)
        }
        return out.sortedWith(compareBy<Pos> { it.bus.dep }.thenBy { it.bus.arr })
    }

    fun clock(m: Long): String { val v = Math.floorMod(m, DAY); return "%02d:%02d".format(java.util.Locale.ROOT, v / 60, v % 60) }

    /** 버스 한 대가 어디쯤인지 한 줄 (웹 coachmap.js whereText) */
    fun where(p: Pos, snap: Long?): String = when (p.how) {
        How.Place -> "${p.bus.place} 근처"
        How.Moved -> "${clock(snap ?: p.bus.dep)}에 ${p.bus.place} · 지금 자리는 어림"
        How.Time -> (if (p.bus.place.isNotEmpty() && snap != null) "${clock(snap)}에 ${p.bus.place} · " else "") + "시각으로 어림한 자리"
        How.Plan -> "시간표로 어림한 자리"
    }
}
