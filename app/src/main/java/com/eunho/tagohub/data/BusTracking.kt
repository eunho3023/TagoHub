package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import kotlin.math.cos
import kotlin.math.abs

/**
 * 지도에 그릴 GPS 이동 한 구간. 위치는 모두 노선 선 위로 붙인(snap) 점이라 버스가 선을 벗어나지 않는다.
 * from → to 를 at 부터 durMs 동안. fromSeg/toSeg: 선에서 그 점이 놓인 구간 시작 꼭짓점.
 */
data class GpsTrack(
    val from: LatLng?,
    val to: LatLng,
    val at: Long,
    val durMs: Long = 9_000,
    val fromSeg: Int? = null,
    val toSeg: Int? = null,
    val progress: Double? = null,
    val ord: Int? = null,
    /** 서버가 준 원래 좌표 (멈춤 판단용, 지도에는 이 좌표를 도로 위로 붙여 그림) */
    val raw: LatLng = to,
    /** 직전에 받은 원래 좌표 (from 이 있을 때). 지도는 fromRaw → raw 로 움직임 */
    val fromRaw: LatLng? = null,
    /** fromRaw → raw 로 간 속도(m/s). 모르면 0 (앞으로 당겨 그리지 않음, [BusAhead]) */
    val speedMps: Double = 0.0,
    /** 받을 때 자료 나이(ms) */
    val ageMs: Long = BusAhead.UNKNOWN_AGE_MS,
    /** API 가 준 자료 시각 (서울 dataTm). 모르면 null */
    val dataAt: Long? = null,
)

/** 버스 위치 자료가 GPS 인지 정류장 단위인지, 너무 묵었는지 (웹 bus.js isGps · busahead.js dropOld 와 같은 규칙) */
object BusSource {
    /** 위치 자료가 이만큼(ms) 묵었으면 지금 자리로 보지 않음 */
    const val OLD_MS = 10 * 60_000L

    /** 실제 GPS 자리: 알려 준 정류장과 그다음 정류장 모두에서 [GpsTracker.OFF_STOP_M] 넘게 떨어짐 */
    fun gps(b: BusLocation, stops: List<RouteStop>): Boolean {
        val lat = b.lat ?: return false
        val lng = b.lng ?: return false
        val i = stops.indexOfFirst { it.ord == b.ord && (b.nodeId == null || it.nodeId == b.nodeId) }.takeIf { it >= 0 } ?: stops.indexOfFirst { it.nodeId == b.nodeId }
        // 어느 정류장인지 모르면 모든 정류장과 견줌
        return (if (i < 0) stops else listOfNotNull(stops[i], stops.getOrNull(i + 1))).all { s ->
            val la = s.lat
            val ln = s.lng
            la == null || ln == null || Geo.meters(la, ln, lat, lng) > GpsTracker.OFF_STOP_M
        }
    }

    /** 자료 시각이 오래된 버스를 뺌. 휴대폰 시계가 틀려도 다 사라지지 않게 가장 새 시각과 견주고, 모두 묵은 답은 한 시간까지 봐 줌 */
    fun dropOld(buses: List<BusLocation>, now: Long = System.currentTimeMillis()): List<BusLocation> {
        val times = buses.mapNotNull { it.dataAtMs }.ifEmpty { return buses }
        // 앞선 시각(어제 23:50 을 오늘로 읽은 것, 시계가 빠른 단말기)은 기준으로 삼지 않음. 모두 앞서면 휴대폰 시계가 느린 것
        val newest = times.filter { it <= now + 2 * 60_000L }.maxOrNull() ?: times.max()
        return buses.filter { b -> b.dataAtMs?.let { newest - it <= OLD_MS && now - it <= 6 * OLD_MS } ?: true }
    }
}

/** 선 위에 붙인 위치: 구간 시작 꼭짓점, 붙인 점, 노선 시작부터 거리(m) */
data class Snap(val seg: Int, val point: LatLng, val progress: Double)

/**
 * 노선 선 = 노선 모양(있으면) 아니면 정류장을 순서대로 이은 선.
 * GPS 점을 이 선 위 가장 가까운 점으로 붙인다. 버스가 알려준 정류장 순번 앞뒤 구간에서만 찾아서
 * 같은 도로를 반대 방향으로도 지나는 노선에서 엉뚱한 쪽에 붙지 않는다.
 */
class RouteGeom(val shape: List<LatLng>?, stops: List<RouteStop>) {
    private val pts = stops.filter { it.lat != null && it.lng != null }
    val stopCount = pts.size
    /** 실제로 쓰는 선 */
    val line: List<LatLng> = shape?.takeIf { it.size >= 2 } ?: pts.map { LatLng(it.lat!!, it.lng!!) }
    private val stopIdx: IntArray? = if (line.size >= 2 && pts.size >= 2) Shapes.stopIndices(line, pts.map { LatLng(it.lat!!, it.lng!!) }) else null
    private val cum = DoubleArray(line.size).also { c ->
        for (i in 1 until line.size) c[i] = c[i - 1] + Geo.meters(line[i - 1].lat, line[i - 1].lng, line[i].lat, line[i].lng)
    }

    /** 정류장 순번 → 그 정류장 좌표 */
    fun stopPoint(ord: Int?): LatLng? =
        ord?.let { o -> pts.firstOrNull { it.ord == o } }?.let { LatLng(it.lat!!, it.lng!!) }

    /**
     * [fromOrd] 정류장 → [toOrd] 정류장 사이의 선 위 구간 (정류장 좌표로 시작·끝).
     * 선형이 없거나 두 정류장을 앞뒤로 잇지 못하면 두 정류장을 잇는 직선.
     * GPS 없는 버스가 정류장 사이를 움직이는 모습을 그릴 때 쓴다.
     */
    fun segment(fromOrd: Int, toOrd: Int): List<LatLng>? {
        val a = stopPoint(fromOrd) ?: return null
        val b = stopPoint(toOrd) ?: return null
        if (shape == null) return listOf(a, b)
        val ia = pts.indexOfFirst { it.ord == fromOrd }
        val ib = pts.indexOfFirst { it.ord == toOrd }
        val idx = stopIdx
        if (idx == null || ia < 0 || ib < 0 || ib <= ia) return listOf(a, b)
        val lo = idx[ia]
        val hi = idx[ib]
        if (hi <= lo || hi >= line.size) return listOf(a, b)
        return listOf(a) + line.subList(lo, hi + 1) + b
    }

    /**
     * GPS 점을 노선 선 위로 붙인다.
     *
     * [after] 는 직전에 붙였던 선 위 거리(m). 버스는 뒤로 가지 않으므로 그보다 [BACK_M] 넘게 뒤인 구간은 건너뛴다
     * (같은 도로를 반대 방향으로도 지나는 노선에서 반대 차로에 붙던 문제).
     * [bearing] 은 이동 방위(도). 구간 방향과 100도 넘게 다르면 건너뛴다.
     * 둘 다로 후보가 없으면(정류장 순번이 갑자기 바뀐 경우 등) 제약 없이 가장 가까운 점으로 붙인다.
     */
    fun snap(ord: Int?, p: LatLng, after: Double? = null, bearing: Double? = null): Snap? {
        if (line.size < 2) return null
        val k = ord?.let { o -> pts.indexOfFirst { it.ord == o } }?.takeIf { it >= 0 }
        val idx = stopIdx
        val lo = if (k != null && idx != null) idx[maxOf(0, k - 1)] else 0
        val hi = if (k != null && idx != null) idx[minOf(pts.lastIndex, k + 1)] else line.lastIndex
        val kx = cos(Math.toRadians(p.lat)) // 경도 1도의 실제 길이 보정 (좁은 범위라 평면 근사)
        fun nearest(allow: (Int, Double) -> Boolean): Snap? {
            var best: Snap? = null
            var bestD = Double.MAX_VALUE
            for (i in lo until maxOf(lo + 1, hi)) {
                if (i + 1 >= line.size) break
                val a = line[i]
                val b = line[i + 1]
                val dx = (b.lng - a.lng) * kx
                val dy = b.lat - a.lat
                val len2 = dx * dx + dy * dy
                val t = if (len2 == 0.0) 0.0 else (((p.lng - a.lng) * kx * dx + (p.lat - a.lat) * dy) / len2).coerceIn(0.0, 1.0)
                val q = LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t)
                val d = Geo.meters(p.lat, p.lng, q.lat, q.lng)
                val prog = cum[i] + (cum[i + 1] - cum[i]) * t
                if (!allow(i, prog)) continue
                if (d < bestD) {
                    bestD = d
                    best = Snap(i, q, prog)
                }
            }
            return best
        }
        val guided = nearest { i, prog ->
            val forward = after == null || prog >= after - BACK_M
            val heading = bearing == null || abs(angleDiff(bearingOf(i), bearing)) <= 100.0
            forward && heading
        }
        return guided ?: nearest { _, _ -> true }
    }

    /** i번째 구간이 향하는 방위(도, 북=0) */
    private fun bearingOf(i: Int): Double {
        val a = line[i]
        val b = line[i + 1]
        val kx = cos(Math.toRadians(a.lat))
        return Math.toDegrees(Math.atan2((b.lng - a.lng) * kx, b.lat - a.lat))
    }

    private fun angleDiff(a: Double, b: Double): Double {
        val d = (a - b) % 360.0
        return if (d > 180) d - 360 else if (d < -180) d + 360 else d
    }

    companion object {
        /** 버스가 이보다 뒤로 붙으면 늦게 온 옛 좌표로 본다 */
        const val BACK_M = 40.0
    }
}

/**
 * 실시간 GPS → 지도 움직임.
 * - 좌표를 노선 선 위로 붙여서 그림 (선을 벗어나지 않음)
 * - 8m 안에서 그대로면 멈춤 (신호·정체·정차)
 * - 이미 간 곳보다 뒤(15m 넘게)로 오는 위치는 늦게 온 옛 데이터로 보고 무시, 3번 연속이면 바로 옮김
 * - 정류장 순번이 노선 절반 넘게 줄면 새 운행 → 바로 옮김
 * - live: 같은 정류장 순번에서 좌표가 실제로 바뀌는 걸 한 번이라도 봤는지.
 *   지역에 따라 TAGO 가 GPS 대신 정류장 좌표를 주는데(정류장에 닿을 때만 바뀜), 그런 버스는 live 가 안 되고
 *   정류장 순번으로 시간에 따라 움직이는 추정 방식으로 그린다 (안 그러면 정류장 사이에서 멈춰 보임).
 *   처음 받은 좌표가 정류장 점과 2m 넘게 어긋나면 실제 GPS 로 본다(정류장 좌표를 그대로 주는 API 는 정확히 같다).
 */
object GpsTracker {
    const val MOVE_MIN_M = 8.0
    const val BACK_TOLERANCE_M = 15.0
    const val BACK_CONFIRM = 3

    /**
     * [still]: 자료 시각이 새로운데 위치가 그대로 = 멈춰 있음 (앞으로 당겨 그리지 않음).
     * 자료 시각을 모르는 API(TAGO)는 멈춤을 알 수 없음: 위치가 보통 23~27초, 길면 40~90초마다 바뀌어서
     * (2026-11-16 전주·대전 실측) "몇 번 그대로"로는 달리는 버스도 멈춘 것으로 보게 됨. 대신 [BusAhead.MAX_LEAD_MS] 까지만 당김
     */
    data class State(val track: GpsTrack, val backStreak: Int = 0, val live: Boolean = false, val still: Boolean = false)

    /** 받은 좌표가 알려준 정류장에서 이만큼 넘게 떨어져 있으면 정류장 좌표가 아니라 실제 GPS */
    const val OFF_STOP_M = 25.0

    fun next(prev: State?, p: LatLng, ord: Int?, geom: RouteGeom?, now: Long, dataAt: Long? = null): State {
        // 처음부터 정류장과 떨어진 좌표면 실시간 GPS 로 바로 판단 (추정 → GPS 전환 때 뒤로 튀는 것 방지)
        val offStop = geom?.stopPoint(ord)?.let { Geo.meters(it.lat, it.lng, p.lat, p.lng) > OFF_STOP_M } ?: false
        if (prev == null) {
            val s0 = geom?.snap(ord, p)
            // 정류장에 막 도착해 멈춘 GPS 버스도 지도에 보이도록, 정류장 점과 몇 m 어긋나면 실시간으로 본다.
            val offPoint = geom?.stopPoint(ord)?.let { Geo.meters(it.lat, it.lng, p.lat, p.lng) } ?: 0.0
            return State(
                GpsTrack(null, s0?.point ?: p, now, 0, null, s0?.seg, s0?.progress, ord, p, ageMs = BusAhead.ageAt(now, dataAt), dataAt = dataAt),
                live = offStop || offPoint > 2.0,
            )
        }
        val g = prev.track
        val moved = Geo.meters(g.raw.lat, g.raw.lng, p.lat, p.lng)
        // 그대로(또는 조금 뒤) 온 자료: 자료 시각이 같으면 아직 안 바뀐 것, 새 시각인데 그대로면 멈춘 것
        fun unchanged(live: Boolean = prev.live): State {
            val newer = dataAt != null && (g.dataAt == null || dataAt > g.dataAt)
            return prev.copy(backStreak = 0, live = live, still = prev.still || newer)
        }
        if (moved < MOVE_MIN_M) return unchanged()
        // 움직인 방향을 알면 그 방향과 맞는 구간에만 붙인다 (반대 차로·이미 지나온 구간 방지)
        val bearing = if (moved >= 15.0) bearingDeg(g.raw, p) else null
        val s = geom?.snap(ord, p, after = g.progress, bearing = bearing)
        val shown = s?.point ?: p
        fun track(from: LatLng?, fromSeg: Int?, dur: Long): GpsTrack {
            // 속도: 자료 시각을 알면 두 자료 시각 차, 모르면 받은 시각 차
            val dt = if (dataAt != null && g.dataAt != null && dataAt > g.dataAt) dataAt - g.dataAt else dur
            val v = if (from != null) BusAhead.speed(g.raw, p, dt) else 0.0
            return GpsTrack(from, shown, now, dur, fromSeg, s?.seg, s?.progress, ord, p, if (from != null) g.raw else null, v, BusAhead.ageAt(now, dataAt), dataAt)
        }
        // 같은 정류장 순번인데 좌표가 움직임, 또는 정류장과 떨어진 좌표 = 진짜 실시간 GPS
        val live = prev.live || offStop || (ord != null && ord == g.ord)

        val newTrip = ord != null && g.ord != null && geom != null && g.ord - ord > geom.stopCount / 2
        val delta = if (!newTrip && s != null && g.progress != null) s.progress - g.progress else 0.0
        if (delta < -BACK_TOLERANCE_M) {
            // 크게 뒤 = 늦게 온 옛 데이터. 3번 연속이면 실제로 보고 바로 옮김 (뒤로 미끄러지지 않게)
            val streak = prev.backStreak + 1
            return if (streak < BACK_CONFIRM) prev.copy(backStreak = streak, live = live) else State(track(null, null, 0), 0, live)
        }
        if (delta < 0) {
            // 조금 뒤 (GPS 오차·시차) = 그 자리에 그대로. 버스는 뒤로 가지 않는다
            return unchanged(live)
        }
        if (newTrip) return State(track(null, null, 0), 0, live)
        return State(track(g.to, g.toSeg, (now - g.at).coerceIn(5_000, 30_000)), 0, live)
    }

    /** a → b 로 움직인 방위(도, 북=0). 두 점이 가까워도 방향은 쓸 만하다 */
    fun bearingDeg(a: LatLng, b: LatLng): Double {
        val kx = cos(Math.toRadians(a.lat))
        return Math.toDegrees(Math.atan2((b.lng - a.lng) * kx, b.lat - a.lat))
    }
}

/**
 * 늦게 온 옛 데이터 막기 (정류장 순번 기준, 모든 버스).
 * 서버가 나중 응답에 더 옛날 위치(한 정류장 전)를 주기도 해서, 순번이 줄면 직전 위치를 유지한다.
 * 3번 연속 줄어든 순번이 오면 실제로 보고 받아들이고, 노선 절반 넘게 줄면(새 운행 시작) 바로 받아들인다.
 */
object StopFit {
    /** 좌표로 맞출 때 정류장에서 이만큼 안 */
    const val NEAR_M = 500.0

    /**
     * 버스가 알려 온 순번·정류장 id 를 이 노선 정류장 목록에 맞춤. 자료마다 순번을 세는 법이 달라(0부터·1부터·도로 지점까지)
     * 순번만 믿으면 엉뚱한 자리에 놓이거나, 목록에 없는 순번이라 "운행 중 1대 · 오는 버스 없음"이 됨 (진안67, 사용자 신고 2026-12-24).
     * 순번 자리의 정류장 id 가 맞으면 그대로, 아니면 같은 id 의 정류장(순번이 가까운 것), 그것도 없으면 좌표가 가장 가까운 정류장
     */
    fun fit(buses: List<BusLocation>, stops: List<RouteStop>): List<BusLocation> {
        if (stops.isEmpty()) return buses
        val byOrd = stops.associateBy { it.ord }
        val byNode = stops.groupBy { TagoIds.current(it.nodeId) }
        return buses.map { b ->
            val node = b.nodeId?.takeIf { it.isNotBlank() }?.let(TagoIds::current)
            val o = b.ord
            val here = o?.let { byOrd[it] }
            if (here != null && (node == null || TagoIds.current(here.nodeId) == node)) return@map b
            byNode[node]?.let { same ->
                val s = if (o == null) same.first() else same.minBy { kotlin.math.abs(it.ord - o) }
                // 순번을 모르는 자료는 그대로 (정류장 id 로 찾음)
                return@map if (o == null) b else b.copy(ord = s.ord)
            }
            val lat = b.lat ?: return@map b
            val lng = b.lng ?: return@map b
            fun far(s: RouteStop) = if (s.lat == null || s.lng == null) Double.MAX_VALUE else Geo.meters(lat, lng, s.lat!!, s.lng!!)
            if (here != null && far(here) <= NEAR_M) return@map b
            val near = stops.minBy { far(it) }
            if (far(near) <= NEAR_M) b.copy(ord = near.ord, nodeId = near.nodeId, nodeName = near.name) else b
        }
    }
}

object StaleGuard {
    const val CONFIRM = 3

    fun filter(previous: List<BusLocation>, fresh: List<BusLocation>, streaks: MutableMap<String, Int>, stopCount: Int): List<BusLocation> {
        val before = previous.filter { it.vehicleNo != null }.associateBy { it.vehicleNo!! }
        return fresh.map { b ->
            val id = b.vehicleNo ?: return@map b
            val old = before[id]
            val o = old?.ord
            val n = b.ord
            if (old == null || o == null || n == null || n >= o) {
                streaks.remove(id)
                return@map b
            }
            if (stopCount > 0 && o - n > stopCount / 2) { // 새 운행
                streaks.remove(id)
                return@map b
            }
            val k = (streaks[id] ?: 0) + 1
            if (k >= CONFIRM) {
                streaks.remove(id)
                b
            } else {
                streaks[id] = k
                old
            }
        }
    }
}
