package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import kotlin.math.abs
import kotlin.math.cos

/**
 * "이 버스에 탔어요": 탄 버스를 이 폰의 GPS 로 노선 위에 놓음 (사용자 요청 2026-12-24, 개발자 로그인일 때만 보임).
 * 전주처럼 버스가 선 정류장만 알려 주는 곳은 정류장 사이 위치가 어림이라, 타고 있는 사람의 위치가 더 정확함.
 * 위치는 이 폰 안에서만 계산하고 서버로 보내지 않음.
 */
class RideTrack(private val stops: List<RouteStop>, shape: List<LatLng>?) {
    /** 정류장 i → i+1 사이 길과 그 누적 거리 (좌표를 모르면 null) */
    private class Seg(val pts: List<LatLng>, val cum: DoubleArray)

    private val segs: List<Seg?> = RouteGeom(shape, stops).let { g ->
        (0 until stops.lastIndex).map { i ->
            g.segment(stops[i].ord, stops[i + 1].ord)?.let { p ->
                val c = DoubleArray(p.size)
                for (k in 1 until p.size) c[k] = c[k - 1] + Geo.meters(p[k - 1].lat, p[k - 1].lng, p[k].lat, p[k].lng)
                Seg(p, c)
            }
        }
    }

    /** 노선 위 자리: [pos] 3.0 = 3번째 정류장, 3.5 = 3~4번째 사이. [offM] = 길에서 떨어진 거리 */
    data class Spot(val pos: Float, val point: LatLng, val offM: Double)

    val lastPos: Float get() = stops.lastIndex.toFloat()

    /** 구간마다 가장 가까운 자리. [headingDeg] 를 알면 그 방향으로 가는 길만 (왕복 노선의 반대 방향 제외) */
    private fun spots(p: LatLng, headingDeg: Double?, from: Float, to: Float): List<Spot> {
        val kx = cos(Math.toRadians(p.lat))
        return segs.mapIndexedNotNull { i, s ->
            if (s == null || i + 1 < from || i > to) return@mapIndexedNotNull null
            var best: Spot? = null
            for (k in 1 until s.pts.size) {
                val a = s.pts[k - 1]; val b = s.pts[k]
                val dx = (b.lng - a.lng) * kx; val dy = b.lat - a.lat
                val len2 = dx * dx + dy * dy
                if (headingDeg != null && len2 > 0) {
                    val dir = Math.toDegrees(Math.atan2(dx, dy))
                    if (abs(((dir - headingDeg) % 360 + 540) % 360 - 180) > 75) continue
                }
                val t = if (len2 == 0.0) 0.0 else (((p.lng - a.lng) * kx * dx + (p.lat - a.lat) * dy) / len2).coerceIn(0.0, 1.0)
                val q = LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t)
                val off = Geo.meters(p.lat, p.lng, q.lat, q.lng)
                val total = s.cum.last()
                val along = s.cum[k - 1] + (s.cum[k] - s.cum[k - 1]) * t
                // 정류장 바로 앞뒤는 그 정류장에 선 것
                val pos = when {
                    along <= AT_STOP_M && along <= total / 2 -> i.toFloat()
                    total - along <= AT_STOP_M -> (i + 1).toFloat()
                    else -> i + (along / total).toFloat()
                }
                if (pos in from..to && (best == null || off < best.offM)) best = Spot(pos, q, off)
            }
            best
        }.filter { it.offM <= MAX_OFF_M }
    }

    /**
     * 처음 탔을 때: 내 자리와 가장 잘 맞는 버스. [buses] 는 (차량번호, 알려 온 정류장 번호).
     * 알려 온 위치는 늘 조금 늦으므로 버스가 내 뒤 [BEHIND]정류장 ~ 앞 1정류장 안일 때만. 없으면 null
     */
    fun board(p: LatLng, headingDeg: Double?, buses: List<Pair<String, Int>>): Pair<String, Spot>? {
        val at = spots(p, headingDeg, 0f, lastPos)
        return buses.flatMap { (no, i) -> at.map { Triple(no, it, it.pos - i) } }
            .filter { it.third in -1f..BEHIND }
            // 알려 온 정류장을 막 지난 자리(0~1)가 가장 그럴듯함. 비슷하면 길에 더 가까운 쪽
            .minByOrNull { abs(it.third - 0.5f) + it.second.offM / 100 }
            ?.let { it.first to it.second }
    }

    /** 앞 자리 [prev] 다음의 내 자리. [gapSec] 동안 못 받았으면 그만큼 멀리까지 찾음. 길에서 벗어났으면 null */
    fun follow(p: LatLng, headingDeg: Double?, prev: Float, gapSec: Double): Spot? {
        val to = (prev + 2f + (gapSec / 20).toFloat()).coerceAtMost(lastPos)
        val from = (prev - 1f).coerceAtLeast(0f)
        val near = spots(p, headingDeg, from, to).ifEmpty { spots(p, null, from, to) }
        val min = near.minOfOrNull { it.offM } ?: return null
        // 같은 길을 두 번 지나는 노선: 거리가 비슷하면 앞 자리에서 가까운 쪽
        return near.filter { it.offM <= min + 15 }.minByOrNull { abs(it.pos - prev) }
    }

    companion object {
        const val MAX_OFF_M = 70.0
        const val AT_STOP_M = 25.0
        const val BEHIND = 4f
    }
}

/** 탄 버스 한 번의 상태. [fix] 를 GPS 가 올 때마다 부름 */
class Ride(val routeId: String, val startedMs: Long) {
    var vehicleNo: String? = null; private set
    var spot: RideTrack.Spot? = null; private set
    var prevPoint: LatLng? = null; private set
    var atMs = 0L; private set
    /** 끝난 까닭 (null = 타는 중) */
    var ended: String? = null; private set
    private var offSince = 0L
    private var back = 0
    private var ahead = 0

    fun live(nowMs: Long) = vehicleNo != null && ended == null && nowMs - atMs <= FRESH_MS

    /**
     * [busAt] 은 지금 버스들의 (차량번호, 알려 온 정류장 번호). [speedMps] 가 느리면 방향을 믿지 않음
     */
    fun fix(track: RideTrack, p: LatLng, accM: Double, headingDeg: Double?, speedMps: Double, nowMs: Long, busAt: List<Pair<String, Int>>) {
        if (ended != null || accM > MAX_ACC_M) return
        val dir = headingDeg?.takeIf { speedMps >= 3 }
        val old = spot
        if (vehicleNo == null || old == null) {
            track.board(p, dir, busAt)?.let { (no, s) -> vehicleNo = no; spot = s; atMs = nowMs }
                ?: run { if (nowMs - startedMs > FIND_MS) ended = "이 노선 버스를 가까이에서 찾지 못했어요. 버스에 탄 뒤 다시 눌러 주세요." }
            return
        }
        // 탄 버스는 저만치 앞서 갔는데 나는 뒤에 있음 → 내린 것
        val bus = busAt.firstOrNull { it.first == vehicleNo }?.second
        val s = track.follow(p, dir, old.pos, (nowMs - atMs) / 1000.0)
        ahead = if (bus != null && bus - (s?.pos ?: old.pos) >= LEFT_STOPS) ahead + 1 else 0
        if (ahead >= 3) { ended = "내린 것으로 보여 탄 버스 표시를 껐어요."; return }
        if (s == null) {
            if (offSince == 0L) offSince = nowMs
            if (nowMs - offSince > OFF_MS) ended = "노선에서 벗어나 탄 버스 표시를 껐어요."
            return
        }
        offSince = 0L
        // GPS 가 튀어 뒤로 간 것은 세 번 이어질 때만 따름
        if (s.pos < old.pos && ++back < 3) { atMs = nowMs; prevPoint = old.point; return }
        back = 0
        prevPoint = old.point; spot = s; atMs = nowMs
        if (s.pos >= track.lastPos) ended = "종점에 닿아 탄 버스 표시를 껐어요."
    }

    /** 화면에 그릴 버스 목록: 탄 버스는 내 자리의 정류장으로 바꿔 놓음 */
    fun apply(buses: List<BusLocation>, stops: List<RouteStop>): List<BusLocation> {
        val s = spot ?: return buses
        val here = stops.getOrNull(s.pos.toInt()) ?: return buses
        return buses.map { if (it.vehicleNo == vehicleNo) it.copy(ord = here.ord, nodeId = here.nodeId, nodeName = here.name, lat = null, lng = null, state = null) else it }
    }

    /** 탄 버스가 그 정류장을 떠나 간 비율 (0 = 정류장에 있음), 다른 버스는 null */
    fun along(b: BusLocation): Double? = spot?.takeIf { b.vehicleNo != null && b.vehicleNo == vehicleNo }?.let { (it.pos - it.pos.toInt()).toDouble() }

    companion object {
        const val MAX_ACC_M = 50.0
        /** 이보다 오래 GPS 가 없으면(지하·건물) 버스 위치 자료로 되돌아감 */
        const val FRESH_MS = 20_000L
        const val FIND_MS = 25_000L
        const val OFF_MS = 120_000L
        const val LEFT_STOPS = 3f
    }
}
