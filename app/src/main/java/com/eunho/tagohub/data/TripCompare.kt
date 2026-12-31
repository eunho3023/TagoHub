package com.eunho.tagohub.data

import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.core.Geo
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot

/**
 * 나의 이동 지도: 고른 경로와 하차 알림을 켠 동안 실제로 지나간 길을 견줌 (사용자 요청 2027-01-01).
 * 휴대폰 안에서만 셈하고 결과는 저장하지도 보내지도 않음.
 */
object TripCompare {
    /** 고른 경로에서 벗어난 곳 */
    data class Off(val fromMs: Long, val toMs: Long, val meters: Double, val points: List<LatLng>)
    data class Result(
        /** 마지막에 내리는 곳에 닿은 때. 거기까지 기록되지 않았으면 null */
        val arriveMs: Long?,
        /** 예상보다 늦은 초 (이르면 음수). 견줄 수 없으면 null */
        val lateSec: Int?,
        /** 같은 구간의 고른 경로와 실제 거리(m). 신호가 끊긴 곳이 길면 null */
        val planM: Double?, val wentM: Double?,
        /** 고른 경로의 길 모양을 모르면 null */
        val off: List<Off>?,
        /** 마지막에 지하철에서 내림: 위치가 늦게 잡힐 수 있음 */
        val under: Boolean,
    )

    /** 선에서 이만큼 안이면 그 길로 간 것. 정류장만 곧게 이은 선·철길(지하 위치 오차)은 넉넉하게 */
    private const val ROAD_M = 120.0
    private const val ROUGH_M = 300.0
    /** 이보다 짧게 벗어난 것은 위치 오차로 봄 */
    private const val OFF_MIN_M = 300.0
    private const val OFF_MIN_FIXES = 3
    /** 이보다 긴 곧은 토막이 있는 버스 선은 도로 모양을 받지 못해 정류장끼리 이은 것일 수 있어 견주지 않음 */
    private const val STRAIGHT_M = 2000.0
    /** 마지막 자리에서 이만큼 안이면 아직 가는 중 */
    private const val GOING_MS = 10 * 60_000L
    private const val AT_STOP_M = 100.0
    private const val AT_STATION_M = 300.0

    private class Path(pts: List<LatLng>, val slack: Double) {
        private val lat0 = pts[0].lat
        private val lng0 = pts[0].lng
        private val kx = 111_320 * cos(Math.toRadians(lat0))
        private val x = DoubleArray(pts.size) { (pts[it].lng - lng0) * kx }
        private val y = DoubleArray(pts.size) { (pts[it].lat - lat0) * 110_540 }
        private val at = DoubleArray(pts.size).also { for (i in 1 until pts.size) it[i] = it[i - 1] + hypot(x[i] - x[i - 1], y[i] - y[i - 1]) }

        /** 선분마다 (떨어진 거리, 선을 따라간 거리) */
        fun each(p: LatLng, f: (Double, Double) -> Unit) {
            val px = (p.lng - lng0) * kx; val py = (p.lat - lat0) * 110_540
            for (i in 0 until x.size - 1) {
                val dx = x[i + 1] - x[i]; val dy = y[i + 1] - y[i]
                val len2 = dx * dx + dy * dy
                val t = if (len2 > 0) (((px - x[i]) * dx + (py - y[i]) * dy) / len2).coerceIn(0.0, 1.0) else 0.0
                f(hypot(px - x[i] - t * dx, py - y[i] - t * dy), at[i] + t * (at[i + 1] - at[i]))
            }
        }
        fun near(p: LatLng): Boolean { var d = Double.MAX_VALUE; each(p) { m, _ -> if (m < d) d = m }; return d <= slack }
        /** 가장 가까운 곳들: 갔던 길을 되돌아오는 노선은 여러 곳 */
        fun spots(p: LatLng): List<Double> {
            val all = ArrayList<Pair<Double, Double>>()
            each(p) { m, s -> all += m to s }
            val best = all.minOf { it.first }
            return all.filter { it.first <= best + 15 }.map { it.second }.distinct()
        }
    }

    private fun MyTrips.Fix.at() = LatLng(lat, lng)
    private fun gap(a: MyTrips.Fix, b: MyTrips.Fix) = Geo.meters(a.lat, a.lng, b.lat, b.lng)

    /** 지나간 길이 없거나 직접 넣은 기록이면 null */
    fun of(t: MyTrips.Trip): Result? {
        val fixes = t.tracks.flatten()
        if (t.hand || t.rides.isEmpty() || fixes.size < 2) return null
        val rides = t.rides.indices.map { i -> t.lines.firstOrNull { it.ride == i && it.points.size >= 2 } }
        val known = rides.all { it != null && (it.kind != MyTrips.Kind.Bus || longest(it) <= STRAIGHT_M) }

        val under = t.rides.last().kind == MyTrips.Kind.Subway
        val end = rides.last()?.points?.last()
        val radius = if (t.rides.last().kind == MyTrips.Kind.Bus) AT_STOP_M else AT_STATION_M
        // 내린 뒤 걸어간 것까지 남으므로, 내리는 곳 가까이 있던 마지막 토막의 첫 점이 닿은 때
        val arrive = end?.let { e ->
            fun by(i: Int) = Geo.meters(fixes[i].lat, fixes[i].lng, e.lat, e.lng) <= radius
            var i = fixes.indices.lastOrNull(::by) ?: return@let null
            while (i > 0 && by(i - 1)) i--
            // 처음부터 거기 있었으면 닿은 것이 아님
            fixes[i].atMs.takeIf { i > 0 }
        }
        val late = if (arrive != null && t.dueMs != null && !t.edited && !t.real) ((arrive - t.dueMs) / 1000).toInt() else null

        val paths = t.lines.filter { it.points.size >= 2 }.map { Path(it.points, slackOf(t, it)) }
        val off = if (known) offs(t.tracks, paths) else null
        val dist = if (known) lengths(t, rides.filterNotNull()) else null
        return Result(arrive, late, dist?.first, dist?.second, off, under)
    }

    private fun longest(l: MyTrips.Line) = l.points.zipWithNext { a, b -> Geo.meters(a.lat, a.lng, b.lat, b.lng) }.max()

    private fun slackOf(t: MyTrips.Trip, l: MyTrips.Line): Double = when (l.kind) {
        MyTrips.Kind.Walk -> ROAD_M
        MyTrips.Kind.Bus -> if (l.points.size <= maxOf(2, t.rides.getOrNull(l.ride)?.stops?.size ?: 0) || longest(l) > 1000) ROUGH_M else ROAD_M
        else -> ROUGH_M
    }

    private fun offs(tracks: List<List<MyTrips.Fix>>, paths: List<Path>): List<Off> {
        val on = tracks.map { s -> s.map { f -> paths.any { it.near(f.at()) } } }
        // 알림을 켜고 경로로 가기 전까지는 세지 않음. 한 번도 경로에 없었으면 모두 벗어난 것
        var started = on.none { true in it }
        val out = ArrayList<Off>()
        tracks.forEachIndexed { i, s ->
            val run = ArrayList<MyTrips.Fix>()
            fun close() {
                val m = run.zipWithNext(::gap).sum()
                if (run.size >= OFF_MIN_FIXES && m >= OFF_MIN_M) out += Off(run.first().atMs, run.last().atMs, m, run.map { it.at() })
                run.clear()
            }
            s.forEachIndexed { j, f -> if (on[i][j]) { started = true; close() } else if (started) run += f }
            close()
        }
        return out
    }

    /** 탈것 길 위에 있던 첫 점과 마지막 점 사이: (고른 경로, 실제) */
    private fun lengths(t: MyTrips.Trip, rides: List<MyTrips.Line>): Pair<Double, Double>? {
        val path = Path(rides.flatMap { it.points }, rides.maxOf { slackOf(t, it) })
        val all = t.tracks.flatten()
        val a = all.indexOfFirst { path.near(it.at()) }
        val b = all.indexOfLast { path.near(it.at()) }
        if (a < 0 || b <= a) return null
        val went = (a until b).sumOf { gap(all[it], all[it + 1]) }
        // 신호가 끊긴 사이는 곧게 이은 거리라 실제보다 짧음
        var n = 0
        val holes = t.tracks.dropLast(1).sumOf { s -> n += s.size; if (n - 1 in a until b) gap(all[n - 1], all[n]) else 0.0 }
        if (went < 500 || holes > went * 0.1) return null
        val to = path.spots(all[b].at())
        val plan = path.spots(all[a].at()).flatMap { x -> to.map { it - x } }.filter { it > 0 }.minByOrNull { abs(it - went) } ?: return null
        return plan to went
    }

    private fun clock(ms: Long) = java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.of("Asia/Seoul")).let { "%02d:%02d".format(it.hour, it.minute) }

    /** 화면에 보일 글 (한 줄에 하나) */
    fun texts(t: MyTrips.Trip, r: Result, now: Long = Long.MAX_VALUE): List<String> = buildList {
        val going = r.arriveMs == null && now - t.tracks.last().last().atMs in 0..GOING_MS
        if (going) add("아직 가는 중이에요. 내리면 도착 시각을 견줘 드려요")
        else if (r.arriveMs == null) add("내리는 곳에 닿은 때가 기록되지 않아 도착 시각은 견주지 못했어요")
        else if (r.lateSec != null && t.dueMs != null) {
            val min = Math.round(abs(r.lateSec) / 60.0).toInt()
            add("내리는 곳 도착 ${clock(r.arriveMs)} · " + (if (min == 0) "예상과 같음" else "예상보다 ${Fmt.minutes(min)} ${if (r.lateSec > 0) "늦음" else "빠름"}") + " (예상 ${clock(t.dueMs)})")
            if (r.under) add("지하에서는 위치가 늦게 잡혀 실제보다 늦게 나올 수 있어요")
        } else add("내리는 곳 도착 ${clock(r.arriveMs)}")
        if (r.planM != null && r.wentM != null) {
            val d = r.wentM - r.planM
            add("같은 구간 거리: 고른 경로 ${NavText.short(r.planM)}, 실제 ${NavText.short(r.wentM)} · " +
                if (abs(d) < maxOf(300.0, r.planM * 0.1)) "비슷함" else "${NavText.short(abs(d))} ${if (d > 0) "더 감" else "덜 감"}")
        }
        when {
            r.off == null -> add("고른 경로의 길 모양이 없어 벗어난 곳은 견주지 못했어요")
            r.off.isEmpty() -> add("기록된 구간에서는 고른 경로를 벗어나지 않았어요")
            else -> {
                add("고른 경로에서 벗어난 곳 ${r.off.size}군데 (지도의 자주색 선)")
                r.off.take(5).forEach { add("· ${clock(it.fromMs)}~${clock(it.toMs)}, ${NavText.short(it.meters)}") }
                if (r.off.size > 5) add("· 그 밖에 ${r.off.size - 5}군데")
            }
        }
    }
}
