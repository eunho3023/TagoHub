package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo

/**
 * 초정밀 버스(한국지역정보개발원)를 노선 선 따라 앞으로 움직여 그림 (사용자 요청 2026-12-08: "되는 곳은 되게 해줘야지", 웹 klidlive.js 와 같은 방법).
 * 자료는 1분마다 한꺼번에 새 위치가 오고(울산 2026-12-08 확인) 속도·진행 방향이 같이 옴 →
 * 받은 자리를 노선 선에 붙이고, 그 자리부터 [LEAD_MAX_S]초 동안 갈 만큼의 선을 지도 버스 길([com.eunho.tagohub.ui.map.VehiclePin])로 줌.
 * 지도(VWorldCanvas)는 그 길을 따라 움직이고, 새 길을 받으면 지금 보이는 자리에서 이어 감 (뒤로 순간이동 없음).
 * 예측 속도는 같은 선에서 앞 위치와 이번 위치 사이를 실제로 간 평균 (정류장·신호 정차 포함), 처음엔 받은 순간 속도
 */
object KlidLive {
    const val LEAD_MAX_S = 75.0
    const val LEAD_MAX_M = 700.0
    const val MOVING_MPS = 1.0
    const val SNAP_M = 60.0
    /** 평균 속도 위한 앞 위치는 이 사이 시간(초)일 때만 / 버스는 이보다 빠르지 않음(m/s) */
    private const val AVG_MIN_S = 20.0
    private const val AVG_MAX_S = 180.0
    private const val MAX_MPS = 25.0

    /** 지역 코드 → 우리 노선 id 앞자리 (웹 busdata.js KLID_REGIONS 와 같음). 구미·양산은 노선 id 가 달라 없음 */
    private val PREFIX = mapOf(
        "3100000000" to "USB", "4128000000" to "GGB", "4137000000" to "GGB", "4313000000" to "CHB", "4315000000" to "JCB",
        "4611000000" to "MPB", "4613000000" to "YEB", "4623000000" to "KYB", "4684000000" to "MPB", "4686000000" to "HPB",
        "4812000000" to "CWB", "4887000000" to "TSB", "5111000000" to "CCB",
    )

    /** 최근에 위치를 보낸 차가 이보다 적으면 자료가 끊긴 지역으로 보고 노선마다 따로 물음 (양산·제천·함평, 웹 busdata.js KLID_QUIET_CARS 와 같음) */
    const val QUIET_CARS = 10

    fun quiet(list: List<KlidBusPosition>, now: Long, freshMs: Long): Boolean =
        list.asSequence().filter { p -> p.atMs?.let { now - it <= freshMs } == true }.map { it.vehicleNo.ifBlank { it.id } }.distinct().count() < QUIET_CARS

    fun routeId(stdgCode: String, rteId: String): String? =
        if (rteId.isBlank() || !rteId.all { it.isDigit() }) null else PREFIX[stdgCode]?.let { it + rteId }

    /** 노선 선과 누적 거리 */
    class Line(val pts: List<LatLng>) {
        val cum: DoubleArray = DoubleArray(pts.size).also { c -> for (i in 1 until pts.size) c[i] = c[i - 1] + Geo.meters(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng) }
        val len get() = cum.last()
    }

    private fun bearing(a: LatLng, b: LatLng): Double =
        (Math.toDegrees(Math.atan2((b.lng - a.lng) * Math.cos(Math.toRadians(a.lat)), b.lat - a.lat)) + 360.0) % 360.0
    private fun angDiff(a: Double, b: Double): Double { val d = Math.abs(a - b) % 360.0; return if (d > 180) 360 - d else d }

    /** 점을 선에 붙인 자리(처음부터 m). 왕복 노선은 같은 길을 두 번 지나므로 진행 방향과 75° 안인 구간 먼저. [SNAP_M] 안에 없으면 null */
    fun project(line: Line, p: LatLng, dir: Double?, from: Double = 0.0, to: Double = Double.MAX_VALUE, strict: Boolean = false): Double? {
        var best: Double? = null; var bestD = SNAP_M
        var any: Double? = null; var anyD = SNAP_M
        val pts = line.pts
        for (i in 1 until pts.size) {
            if (line.cum[i] < from || line.cum[i - 1] > to) continue
            val a = pts[i - 1]; val b = pts[i]
            val kx = Math.cos(Math.toRadians(a.lat))
            val bx = (b.lng - a.lng) * kx; val by = b.lat - a.lat
            val px = (p.lng - a.lng) * kx; val py = p.lat - a.lat
            val l2 = bx * bx + by * by
            val t = if (l2 > 0) ((px * bx + py * by) / l2).coerceIn(0.0, 1.0) else 0.0
            val q = LatLng(a.lat + by * t, a.lng + bx * t / kx)
            val d = Geo.meters(p.lat, p.lng, q.lat, q.lng)
            val s = line.cum[i - 1] + (line.cum[i] - line.cum[i - 1]) * t
            if (d < anyD) { anyD = d; any = s }
            if (dir != null && angDiff(bearing(a, b), dir) <= 75.0 && d < bestD) { bestD = d; best = s }
        }
        return best ?: if (strict && dir != null) null else any
    }

    /**
     * 지난 자리 [was](m)에서 이어 갈 새 자리. 방향이 맞는 곳을 앞뒤에서 먼저 찾아 지난 자리에 가까운 쪽으로 (웹 klidlive.js follow 와 같음).
     * 전엔 앞 4km 안에 방향이 맞는 곳이 없으면 가까운 반대편 차로를 골라, 조금 뒤로 고쳐진 버스가 종점을 돌아오듯 달렸음
     */
    fun follow(line: Line, p: LatLng, dir: Double?, was: Double): Double? {
        val a = project(line, p, dir, was - 60, was + 4000, strict = true)
        val b = project(line, p, dir, was - 1500, was - 60, strict = true)
        if (a != null && b != null) return if (Math.abs(a - was) <= Math.abs(b - was)) a else b
        return a ?: b ?: project(line, p, dir, strict = true) ?: project(line, p, dir, was - 60, was + 4000) ?: project(line, p, dir)
    }

    /** 선 위 [s] 자리의 진행 방향 */
    fun dirAt(line: Line, s: Double): Double? {
        val a = pointAt(line, (s - 8).coerceAtLeast(0.0))
        val b = pointAt(line, s + 8)
        return if (Geo.meters(a.lat, a.lng, b.lat, b.lng) < 1) null else Geo.bearing(a.lat, a.lng, b.lat, b.lng)
    }

    fun pointAt(line: Line, s: Double): LatLng {
        val v = s.coerceIn(0.0, line.len)
        var i = 1
        while (i < line.pts.size - 1 && line.cum[i] < v) i++
        val a = line.pts[i - 1]; val b = line.pts[i]
        val seg = line.cum[i] - line.cum[i - 1]
        val t = if (seg > 0) (v - line.cum[i - 1]) / seg else 0.0
        return LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t)
    }

    /** 선의 [s0, s1] 구간 점들 */
    fun slice(line: Line, s0: Double, s1: Double): List<LatLng> {
        val out = ArrayList<LatLng>()
        out.add(pointAt(line, s0))
        for (i in line.pts.indices) if (line.cum[i] > s0 && line.cum[i] < s1) out.add(line.pts[i])
        out.add(pointAt(line, s1))
        return out
    }

    /** 지도에 줄 길: 지금 지나는 자리부터 앞으로 갈 길과 그 비율·시간 */
    data class Move(val path: List<LatLng>, val startFrac: Double, val durationMs: Long)

    /**
     * [s0] 에서 [atMs] 에 속도 [v](m/s)로 가던 버스가 [now] 에 지나는 길. 서 있거나 길이 짧으면 그 자리 한 점
     */
    fun move(line: Line, s0: Double, v: Double, atMs: Long, now: Long): Move {
        val lead = if (v >= MOVING_MPS) minOf(LEAD_MAX_M, v * LEAD_MAX_S, line.len - s0) else 0.0
        if (lead < 5.0) return Move(listOf(pointAt(line, s0)), 1.0, 0L)
        val sec = ((now - atMs) / 1000.0).coerceIn(0.0, LEAD_MAX_S)
        val done = minOf(lead, v * sec)
        return Move(slice(line, s0, s0 + lead), done / lead, ((lead - done) / v * 1000).toLong())
    }

    /**
     * 노선마다 물어 받는 버스(정류장·화면 버스)를 노선 선 위에 놓고, 받을 때마다 앞 자리에서 새 자리까지 선을 따라 이어 감 (웹 app.js place 와 같음).
     * 전에는 정류장 자리(길가)에 놓여 정류장끼리 이은 방향을 봐서 길을 가로로 막고 서 있었음 (2026-12-31)
     */
    class Runner {
        private class St(val line: Line, val raw: LatLng, val from: Double, val to: Double, val at: Long, val ms: Long, val flip: Boolean) { var seen = at }
        private val st = HashMap<String, St>()

        /** 지나는 길과 끝에서 볼 쪽. 선에서 멀면 null */
        class Run(val path: List<LatLng>, val startFrac: Double, val leftMs: Long, val dir: Double?)

        /** [dir]: 노선 차례로 본 쪽 (오가는 길이 같은 노선에서 줄을 고름). [ms]: 새 자리까지 가는 시간 (다음 자료가 올 때까지) */
        fun run(key: String, line: Line, raw: LatLng, dir: Double?, ms: Long, now: Long): Run? {
            // 한동안 안 그린 차(화면 밖, 닫은 정류장)는 옛 자리에서 잇지 않음: 몇 km 를 몇 초에 날아왔음
            val o = st[key]?.takeIf { it.line === line && now - it.seen <= STALE_MS }
            val cur = if (o != null && o.raw == raw) o else {
                val was = o?.let { it.from + (it.to - it.from) * ((now - it.at).toDouble() / it.ms).coerceIn(0.0, 1.0) }
                val s = if (was != null) follow(line, raw, dir, was) else project(line, raw, dir)
                if (s == null) { st.remove(key); return null }
                val d = dirAt(line, s)
                val flip = dir != null && d != null && angDiff(dir, d) > 120
                // 뒤로 간 것(위치 흔들림)이나 너무 먼 것은 그 자리로
                val ahead = was != null && (if (flip) s < was else s > was) && Math.abs(s - was) < 4000
                St(line, raw, if (ahead) was!! else s, s, now, ms, flip).also { st[key] = it }
            }
            cur.seen = now
            val end = dirAt(line, cur.to)?.let { if (cur.flip) (it + 180) % 360 else it } ?: dir
            if (Math.abs(cur.to - cur.from) < 3) return Run(listOf(pointAt(line, cur.to)), 1.0, 0L, end)
            val path = if (cur.from < cur.to) slice(line, cur.from, cur.to) else slice(line, cur.to, cur.from).reversed()
            val f = ((now - cur.at).toDouble() / cur.ms).coerceIn(0.0, 1.0)
            return Run(path, f, ((1 - f) * cur.ms).toLong(), end)
        }

        private val STALE_MS = 45_000L
        fun trim() { if (st.size > 2000) st.clear() }
    }

    /** 차마다 앞 위치(평균 속도용)와 이번 위치를 선에 붙인 것 */
    class Tracker {
        private class St(val at: Long, val line: Line, val s: Double?, val v: Double, val prev: Pair<Long, Double>?)
        private val st = HashMap<String, St>()

        /** 이 차의 지금 위치를 선에 붙인 자리와 예측 속도. 선에 못 붙이면 null */
        fun place(key: String, line: Line, lat: Double, lng: Double, atMs: Long, speedKmh: Double?, headingDeg: Double?): Pair<Double, Double>? {
            val o = st[key]
            if (o != null && o.at == atMs && o.line === line) return o.s?.let { it to o.v }
            val inst = (speedKmh ?: 0.0) / 3.6
            val s = project(line, LatLng(lat, lng), if (inst >= MOVING_MPS) headingDeg else null)
            // 앞 위치: 같은 선에서 받은 다른 시각 것 (같은 시각을 다시 붙이는 경우는 그 앞 것)
            val prev = when {
                o == null || o.line !== line -> null
                o.at != atMs -> o.s?.let { o.at to it }
                else -> o.prev
            }
            val dt = prev?.let { (atMs - it.first) / 1000.0 }
            val v = if (s != null && prev != null && dt != null && dt in AVG_MIN_S..AVG_MAX_S && s >= prev.second) minOf(MAX_MPS, (s - prev.second) / dt) else inst
            st[key] = St(atMs, line, s, v, prev)
            return s?.let { it to v }
        }

        fun keep(keys: Set<String>) { st.keys.retainAll(keys) }
    }
}
