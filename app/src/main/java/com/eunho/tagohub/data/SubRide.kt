package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson
import java.time.Duration
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** 타는 곳에 오는 차 하나 (실시간). [sec] 는 받은 때부터 초, [at] 받은 때, [dep] 타는 곳에 오는 때(밀리초), [depart]·[due] 는 기점에 서 있을 때 */
data class LegLive(
    val sec: Int, val prev: Int? = null, val depart: Int? = null, val due: Int? = null, val towards: String? = null,
    val dest: String? = null, val express: Boolean = false, val guess: Boolean = false, val last: Boolean = false,
    val at: Long = 0, val dep: Long = 0, val later: Boolean = false,
)
/** 받은 때와 오는 차들 (이른 순) */
data class LegLives(val at: Long, val list: List<LegLive>)

/**
 * 길찾기 경로의 지하철 구간·걷기 안내 (2026-12-30 사용자 "시간표하고 어림은 뭐든지 실시간 반영, 어느 방면인지·어디로·얼마나 가야 하는지, 직선이 아니라 노선을 따라").
 * 역 사이 선로 모양·출구 자리·역 이름은 transit_sub.json (pipeline/build_transit_sub.py). 웹 site/js/subride.js 와 같은 규칙
 */
object SubRide {
    class Exit(val no: String, val at: LatLng, val inside: Double = 0.0)
    class Data(val names: Map<String, String>, val tracks: Map<String, String>, val exits: Map<String, List<Exit>>)
    class Station(val name: String, val lat: Double, val lng: Double) { val at get() = LatLng(lat, lng) }
    class Line(val stations: List<Station>, val adj: List<List<Int>>)

    private fun Any?.l(): List<*> = this as? List<*> ?: emptyList<Any?>()
    private fun Any?.d(): Double = this?.toString()?.toDoubleOrNull() ?: 0.0
    private fun dist(a: LatLng, b: LatLng) = TransitRouter.meters(a.lat, a.lng, b.lat, b.lng)

    fun parse(text: String?): Data? {
        val root = runCatching { MiniJson.parse(text ?: return null) }.getOrNull() as? Map<*, *> ?: return null
        fun strs(k: String) = (root[k] as? Map<*, *>).orEmpty().entries.associate { it.key.toString() to it.value.toString() }
        return Data(strs("names"), strs("tracks"), (root["exits"] as? Map<*, *>).orEmpty().entries.associate { (k, v) ->
            k.toString() to v.l().mapNotNull { r -> r.l().takeIf { it.size >= 3 }?.let { Exit(it[0].toString(), LatLng(it[1].d(), it[2].d())) } }
        })
    }
    fun parseLines(text: String?): Map<String, Line> {
        val root = runCatching { MiniJson.parse(text ?: return emptyMap()) }.getOrNull() as? Map<*, *> ?: return emptyMap()
        return root.entries.mapNotNull { (k, v) ->
            val m = v as? Map<*, *> ?: return@mapNotNull null
            val st = m["stations"].l().map { r -> r.l().let { Station(it[0].toString(), it[1].d(), it[2].d()) } }
            val adj = List(st.size) { ArrayList<Int>() }
            m["edges"].l().forEach { e -> val (i, j) = e.l().map { it.d().toInt() }; adj[i] += j; adj[j] += i }
            k.toString() to Line(st, adj)
        }.toMap()
    }
    private var stamp: String? = null
    private var dataV: Data? = null
    private val linesV by lazy { parseLines(AssetText.read("subway_lines.json")) }
    /** 앱 안 자료 (파일을 읽으므로 화면 스레드에서 부르지 않음) */
    @Synchronized fun data(): Data? {
        val s = AssetText.stamp(FILE)
        if (s != stamp || dataV == null) { dataV = parse(AssetText.read(FILE)); stamp = s }
        return dataV
    }
    private const val FILE = "transit_sub.json"

    /** 국가교통DB 노선 이름 → 서울 실시간 노선 ID (없는 노선은 실시간이 없음) */
    private val LINE_ID = mapOf("서울1호선" to "1001", "서울2호선" to "1002", "서울3호선" to "1003", "서울4호선" to "1004", "서울5호선" to "1005", "서울6호선" to "1006",
        "서울7호선" to "1007", "서울8호선" to "1008", "서울9호선" to "1009", "GTX-A" to "1032", "경의중앙선" to "1063", "공항철도" to "1065", "경춘선" to "1067", "수인분당선" to "1075",
        "신분당선" to "1077", "경강선" to "1081", "우이신설경전철" to "1092", "서해선" to "1093", "신림선" to "1094")
    fun liveLine(leg: TripLeg): String? = if (leg.subway) LINE_ID[leg.routeNo] else null
    private val PAREN = Regex("\\(.*?\\)")
    fun plain(n: String?): String = n.orEmpty().replace(PAREN, "").replace("·", ".").trim()

    // ── 선로 모양 ──
    /** 지하철 구간의 선을 선로 모양으로 (모르는 역 사이는 직선) */
    fun track(leg: TripLeg, d: Data?): TripLeg {
        val pts = leg.path
        if (d == null || !leg.subway || leg.ends != null || pts == null || leg.stopIds.size < 2 || pts.size != leg.stopIds.size) return leg
        val out = ArrayList<LatLng>()
        for (i in 0 until pts.lastIndex) {
            val a = leg.stopIds[i]; val b = leg.stopIds[i + 1]
            val t = d.tracks[if (a < b) "$a|$b" else "$b|$a"]?.let { Polyline.decode(it, 5) }
            out += if (t == null) listOf(pts[i], pts[i + 1]) else if (a < b) t else t.reversed()
        }
        return leg.copy(path = out, ends = listOf(pts[0], pts[1], pts.last()))
    }

    /** 역 밖 자리 [p] 에서 그 역으로 드나들 출구 가까운 순 n개 ([Exit.inside] 는 출구~역 m) */
    fun exitsNear(d: Data?, id: String?, station: LatLng, p: LatLng, n: Int = 2): List<Exit> =
        d?.exits?.get(id).orEmpty().map { Exit(it.no, it.at, dist(it.at, station)) }.sortedBy { dist(p, it.at) + it.inside }.take(n)

    // ── 방면 ──
    /** 2호선 순환선이 아닌 지선 역 */
    private val BRANCH2 = setOf("용답", "신답", "용두", "신설동", "도림천", "양천구청", "신정네거리", "까치산")
    /** 2호선 순환 구간이면 "내선순환"(시계 방향: 시청 → 성수 → 강남) · "외선순환" */
    fun loopOf(leg: TripLeg): String? {
        if (liveLine(leg) != "1002" || leg.pathNames.size < 2 || leg.pathNames.any { plain(it) in BRANCH2 }) return null
        val e = leg.ends ?: leg.path?.takeIf { it.size >= 2 } ?: return null
        val a = e[0]; val b = e[1]
        return if ((a.lng - 126.99) * (b.lat - 37.525) - (a.lat - 37.525) * (b.lng - 126.99) < 0) "내선순환" else "외선순환"
    }
    /** 어느 쪽으로 가는 것을 타야 하는지: (행선지 "성수행"·"내선순환", "시청 방면") */
    fun wayOf(leg: TripLeg, names: Map<String, String> = dataV?.names.orEmpty()): Pair<String, String> {
        if (leg.subway) {
            val end = plain(leg.live?.dest ?: leg.destId?.let { names[it] }); val loop = loopOf(leg)
            val dest = if (loop != null && (end.isEmpty() || end == "성수" || (leg.live == null && end == "신도림"))) loop else if (end.isEmpty()) "" else end.removeSuffix("행") + "행"
            return dest to leg.pathNames.getOrNull(1)?.let { plain(it) + " 방면" }.orEmpty()
        }
        val to = (leg.live?.towards ?: leg.lineEnd).orEmpty().trim().replace(Regex("\\s*(방면|방향|행)$"), "")
        return "" to if (leg.train || to.isEmpty()) "" else "$to 방면"
    }
    /** 한 줄: "시청 방면 열차를 타세요 (내선순환)" · "○○ 방면 버스를 타세요 · 다음 정류장 △△ · 정류장 번호 12-345" */
    fun wayText(leg: TripLeg): String {
        val (dest, toward) = wayOf(leg)
        if (leg.train) return ""
        if (leg.subway) return if (toward.isEmpty()) "" else "$toward 열차를 타세요" + if (dest.isEmpty()) "" else " ($dest)"
        return listOfNotNull(toward.takeIf { it.isNotEmpty() }?.let { "$it 버스를 타세요" }, leg.pathNames.getOrNull(1)?.takeIf { leg.pathNames.size > 2 && it.isNotEmpty() }?.let { "다음 정류장 $it" },
            leg.stopNo?.let { "정류장 번호 $it" }).joinToString(" · ")
    }

    // ── 실시간 열차 ──
    private val ALIASES = mapOf("지제" to "평택지제", "뚝섬유원지" to "자양", "세종왕릉" to "세종대왕릉")
    /** API 역·행선지 이름 → 노선 자료 이름: "성수종착"·"신도림지선" → 성수·신도림 (웹 trainpos.js apiName) */
    fun apiName(s: String?, dest: Boolean = false): String {
        val raw = s.orEmpty().trim()
        val n = StationName.norm(if (dest) raw.removeSuffix("행") else raw).replace(Regex("(종착|지선|순환)$"), "")
        return ALIASES[n] ?: n
    }
    /** 역 [name]·노선의 도착을 물어볼 이름들 (앞에서부터, 그 노선 열차가 나올 때까지) */
    fun askNames(name: String, line: String): List<String> {
        val t = name.trim(); val full = if (t.length > 2) t.removeSuffix("역") else t
        return (SeoulStationNames.ask(t, setOf(line)) + full + full.substringBefore("(")).filter { it.isNotEmpty() }.distinct()
    }
    fun lineOf(id: String): Line? = linesV[id]

    /** 노선 자료의 역 번호: 이름, 없으면(이름이 바뀐 역) 600m 안 가장 가까운 역. 없으면 -1 */
    private fun stationIn(line: Line, name: String?, p: LatLng? = null): Int {
        val n = apiName(plain(name)); val i = line.stations.indexOfFirst { it.name == n }
        if (i >= 0 || p == null) return i
        return line.stations.indices.minByOrNull { dist(p, line.stations[it].at) }?.takeIf { dist(p, line.stations[it].at) < 600 } ?: -1
    }
    /** 역 a → b 가장 적은 역으로 [a, …, b]. 못 가면 null. [shut] 역은 지나지 못함 */
    private fun chain(line: Line, a: Int, b: Int, shut: Int = -1): List<Int>? {
        if (a == shut || b == shut) return null
        val d = IntArray(line.adj.size) { Int.MAX_VALUE }; val q = ArrayDeque(listOf(b)); d[b] = 0
        while (q.isNotEmpty()) { val i = q.removeFirst(); for (j in line.adj[i]) if (j != shut && d[j] == Int.MAX_VALUE) { d[j] = d[i] + 1; q += j } }
        if (d[a] == Int.MAX_VALUE) return null
        val out = arrayListOf(a)
        while (out.last() != b) out += line.adj[out.last()].first { it != shut && d[it] == d[out.last()] - 1 }
        return out
    }
    /** 역 사이를 달리는 초 어림 (평균 시속 45km + 역마다 35초) */
    private fun hopSec(line: Line, i: Int, j: Int) = dist(line.stations[i].at, line.stations[j].at) / 12.5 + 35
    private val TOWARD = Regex(" - (.+?)\\s*방면")
    private val KST = ZoneId.of("Asia/Seoul")

    /**
     * 도착 행들 가운데 이 구간(타는 역 → 내릴 역)을 가는 열차 (이른 순).
     *  - 방향: "○○방면"이 타야 할 쪽, 행선지까지 가는 길에 내릴 역이 있어야 함 (2호선 순환선은 성수행이라도 계속 돎)
     *  - 급행: 역 시간표([deps])에 그 무렵 같은 행선지로 가면서 내릴 역에 서는 급행이 있을 때만. ITX 는 표가 따로라 뺌
     *  - 초를 주지 않는 노선(코레일 등)은 지금 있는 역에서 오는 시간을 어림 ([LegLive.guess])
     */
    fun trainsFor(leg: TripLeg, rows: List<SubwayArrival>, line: Line?, deps: List<Pair<Int, List<String>>>? = null, nowSec: Int? = null,
                  now: LocalDateTime = LocalDateTime.now(KST), names: Map<String, String> = dataV?.names.orEmpty()): List<LegLive> {
        val e = leg.ends ?: leg.path?.takeIf { it.size >= 2 }?.let { listOf(it[0], it[1], it.last()) }
        if (line == null || rows.isEmpty() || e == null || leg.pathNames.size < 2) return emptyList()
        val a = stationIn(line, leg.pathNames[0], e[0]); val z = stationIn(line, leg.pathNames.last(), e[2]); val n1 = stationIn(line, leg.pathNames[1], e[1])
        if (a < 0 || z < 0 || n1 < 0 || a == z) return emptyList()
        val next = chain(line, a, n1)?.getOrNull(1) ?: return emptyList()
        val ride = if (next == z) listOf(z) else chain(line, next, z, shut = a) ?: return emptyList()
        // 급행만 타는 구간인지 (노선 자료에 한두 역 더 있거나 덜 있는 것은 봐줌)
        val skips = leg.pathNames.size - 1 < ride.size - ride.size / 10
        val circle = loopOf(leg) != null
        return rows.mapNotNull { r ->
            val kind = r.kind.orEmpty()
            if ("ITX" in (kind + r.lineText).uppercase()) return@mapNotNull null
            val t = TOWARD.find(r.lineText)?.groupValues?.get(1)?.let { stationIn(line, it) } ?: -1
            if (t < 0 || t == a || chain(line, a, t)?.getOrNull(1) != next) return@mapNotNull null
            val destName = apiName(r.dest, true); val dest = line.stations.indexOfFirst { it.name == destName }
            val round = circle && destName == "성수" && !Regex("종착|지선").containsMatchIn(r.dest.orEmpty())
            if (!round) {
                val way = if (dest < 0 || dest == a) null else if (dest == next) listOf(next) else chain(line, next, dest, shut = a)
                if (way == null || z !in way) return@mapNotNull null
            }
            // 받은 뒤 지난 만큼 뺌 (시계가 앞선 노선도 있어 0 밑으로는 보지 않음)
            val age = r.received?.let { max(0.0, Duration.between(it, now).toMillis() / 1000.0) } ?: 0.0
            if (age > 600 || r.code == 2) return@mapNotNull null
            var sec = (r.seconds ?: 0).toDouble(); var guess = false
            val from = stationIn(line, r.current)
            val back = if (from >= 0 && from != a) chain(line, from, a, shut = next) else null
            when (r.code) {
                1 -> { if (age > 40) return@mapNotNull null; sec = 0.0 }
                0 -> sec = max(0.0, 20 - age)
                else -> {
                    if (sec <= 0) {
                        if (back == null) return@mapNotNull null
                        guess = true
                        sec = back.zipWithNext { i, j -> hopSec(line, i, j) }.sum()
                        if (r.code == 3) sec *= 0.8
                    }
                    sec = max(0.0, sec - min(age, 180.0))
                }
            }
            val express = "급행" in kind || "특급" in kind
            if (skips && !express) return@mapNotNull null
            if (express && !stopsThere(leg, deps, nowSec?.let { it + sec }, destName, names, ride.size)) return@mapNotNull null
            LegLive(sec.roundToInt(), prev = back?.let { it.size - 1 }, dest = if (round) "성수" else line.stations[dest].name, express = express, guess = guess, last = r.last)
        }.sortedBy { it.sec }
    }
    /** 그 무렵(20분 안) 같은 행선지 급행이 내릴 역에 서는지: 역 시간표로 */
    private fun stopsThere(leg: TripLeg, deps: List<Pair<Int, List<String>>>?, at: Double?, dest: String, names: Map<String, String>, local: Int): Boolean {
        if (deps == null || at == null) return false
        return deps.any { (d, seq) ->
            if (listOf(d, d - 86400, d + 86400).none { abs(it - at) <= 1200 } || apiName(plain(names[seq.last()])) != dest) return@any false
            val i = seq.indexOf(leg.liveStopId); val j = if (i < 0) -1 else seq.subList(i + 1, seq.size).indexOf(leg.liveAlightId) + 1
            j > 0 && (j < local || local == 1)
        }
    }

    // ── 걷는 길 ──
    /**
     * 지하철역으로 드나드는 걷기는 출구까지의 길로 (가까운 출구 둘 가운데 덜 걷는 쪽, 웹 transitwalk.js byExit 와 같음).
     * [from]→[to] 걷기 앞의 구간 [a]·뒤의 구간 [b]. 출구를 모르는 역이거나 길을 못 찾으면 null (예전처럼 역 한가운데까지)
     */
    suspend fun byExit(d: Data?, a: TripLeg?, b: TripLeg?, from: LatLng, to: LatLng, find: suspend (LatLng, LatLng) -> WalkRouter.Ride?): TransitLive.Walked? {
        val outs = if (a?.subway == true) exitsNear(d, a.stopIds.lastOrNull(), from, to) else emptyList()
        val ins = if (b?.subway == true) exitsNear(d, b.stopIds.firstOrNull(), to, from) else emptyList()
        if (outs.isEmpty() && ins.isEmpty()) return null
        var best: TransitLive.Walked? = null
        for (x in outs.ifEmpty { listOf(null) }) for (y in ins.ifEmpty { listOf(null) }) {
            val p = x?.at ?: from; val q = y?.at ?: to; val far = dist(p, q)
            // 출구 바로 앞이면 길을 찾을 것도 없음
            val way = if (far < 30) null else find(p, q) ?: continue
            val pts = way?.full ?: listOf(p, q); val m = way?.meters ?: far.roundToInt()
            if (TransitLive.isDetour(m, far)) continue
            val all = (m + (x?.inside ?: 0.0) + (y?.inside ?: 0.0)).roundToInt()
            if (best == null || all < best.meters) best = TransitLive.Walked(pts, all, (all / TransitRouter.WALK_MPS).roundToInt(), x?.no, y?.no, way?.tunnel ?: 0)
        }
        return best
    }
    fun exitText(out: String?, into: String?): String = listOfNotNull(out?.let { "${it}번 출구로 나가세요" }, into?.let { "${it}번 출구로 들어가세요" }).joinToString(" · ")
    class Turn(val turn: String?, val dir: String, val m: Int)
    private val DIRS = listOf("북쪽", "북동쪽", "동쪽", "남동쪽", "남쪽", "남서쪽", "서쪽", "북서쪽")
    private fun bearing(a: LatLng, b: LatLng) = Math.toDegrees(atan2((b.lng - a.lng) * cos(Math.toRadians(a.lat)), b.lat - a.lat))
    private fun diff(a: Double, b: Double) = (b - a + 540).mod(360.0) - 180
    /** 이만큼(m) 안의 자잘한 꺾임은 앞 길에 묶음 */
    private const val BIT_M = 15.0
    /** 걷는 선 → 처음 방향과 45도 넘게 꺾는 곳마다 한 줄. 10m 도 안 되면 빈 목록 */
    fun walkGuide(pts: List<LatLng>): List<Turn> = turnPoints(pts).let { t ->
        t.mapIndexed { i, x -> Turn(x.turn, DIRS[((x.to + 360).mod(360.0) / 45).roundToInt() % 8], ((t.getOrNull(i + 1)?.s ?: x.total) - x.s).roundToInt()) }
    }
    /** 꺾는 곳: 처음부터의 거리 [s], 방향([turn] 이 null 이면 출발), 들어오고 나가는 방위 */
    class TurnPoint(val s: Double, val turn: String?, val from: Double, val to: Double, val d: Double, val total: Double)

    /** 앞뒤 [BIT_M] 를 이은 방향이 45도 넘게 바뀌는 곳. 촘촘한 점으로 된 모퉁이도 그 자리에서 잡음 (웹 subride.js walkGuide 와 같음) */
    fun turnPoints(pts: List<LatLng>): List<TurnPoint> {
        val p = ArrayList<LatLng>(); val cum = ArrayList<Double>()
        for (q in pts) {
            val m = if (p.isEmpty()) 0.0 else dist(p.last(), q)
            if (p.isNotEmpty() && m < 0.5) continue
            p += q; cum += (cum.lastOrNull() ?: 0.0) + m
        }
        val total = cum.lastOrNull() ?: 0.0
        if (total < 10) return emptyList()
        fun at(s: Double): LatLng {
            val x = s.coerceIn(0.0, total)
            var i = 1
            while (i < p.lastIndex && cum[i] < x) i++
            val t = (x - cum[i - 1]) / (cum[i] - cum[i - 1])
            return LatLng(p[i - 1].lat + (p[i].lat - p[i - 1].lat) * t, p[i - 1].lng + (p[i].lng - p[i - 1].lng) * t)
        }
        val turns = ArrayList<TurnPoint>()
        for (i in 1 until p.lastIndex) {
            val s = cum[i]
            if (s < BIT_M || total - s < BIT_M) continue
            val from = bearing(at(s - BIT_M), p[i]); val to = bearing(p[i], at(s + BIT_M)); val d = diff(from, to)
            if (abs(d) < 45) continue
            val t = TurnPoint(s, if (d < 0) "왼쪽" else "오른쪽", from, to, d, total); val last = turns.lastOrNull()
            // 한 모퉁이에 점이 여럿이면 가장 많이 꺾인 점 하나만
            if (last != null && s - last.s < 10 && last.turn == t.turn) { if (abs(d) > abs(last.d)) turns[turns.lastIndex] = t } else turns += t
        }
        // 바로 되꺾어 가던 쪽으로 이어지는 곳(길 건너기 같은 어긋남)은 꺾는 곳이 아님
        var i = 0
        while (i + 1 < turns.size) {
            val a = turns[i]; val b = turns[i + 1]
            if (b.s - a.s < BIT_M && a.turn != b.turn && abs(diff(a.from, b.to)) < 45) { turns.removeAt(i + 1); turns.removeAt(i) } else i++
        }
        val b0 = bearing(p[0], at(BIT_M.toDouble()))
        return listOf(TurnPoint(0.0, null, b0, b0, 0.0, total)) + turns
    }
    fun distText(m: Double): String = if (m >= 1000) "%.1fkm".format(m / 1000).replace(".0km", "km") else "${(m / 10).roundToInt() * 10}m"
    /** 한 줄: "북동쪽으로 120m" · "왼쪽으로 꺾어 80m (북쪽)" */
    fun guideText(t: Turn): String = if (t.turn == null) "${t.dir}으로 ${distText(t.m.toDouble())}" else "${t.turn}으로 꺾어 ${distText(t.m.toDouble())} (${t.dir})"
}
