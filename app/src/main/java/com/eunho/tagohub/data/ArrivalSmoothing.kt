package com.eunho.tagohub.data

import java.time.Duration
import java.time.LocalDateTime
import java.util.concurrent.ConcurrentHashMap

/** 새로고침했을 때 지하철 도착까지 남은 시간 맞추기: 같은 열차가 조금 늘어난 값으로 오면 줄어든 값을 유지 ([subway]). 버스는 [RepeatClock] */
object ArrivalSmoothing {
    /** 화면 값보다 이만큼(초) 넘게 늘면 같은 버스가 아니라고 보고 서버 값을 따름 */
    const val MAX_RISE_SEC = 180

    /** 같은 버스로 보고 줄어든 값을 쓸지 */
    internal fun keepShown(shown: Int, server: Int, oldStops: Int?, newStops: Int?): Boolean =
        shown > 0 && server > shown && server - shown <= MAX_RISE_SEC && (oldStops == null || newStops == null || newStops <= oldStops)

    /** 지하철 도착 목록. 화면은 `seconds - (지금 - received)` 로 남은 시간을 그리므로, 바꾼 줄은 received 를 [now] 로 맞춘다 */
    fun subway(prev: List<SubwayArrival>?, next: List<SubwayArrival>, now: LocalDateTime): List<SubwayArrival> {
        if (prev.isNullOrEmpty()) return next
        fun key(a: SubwayArrival) = a.trainNo?.takeIf { it.isNotBlank() }?.let { "t$it" } ?: "${a.lineId}|${a.upDown}|${a.order}"
        val old = prev.associateBy { key(it) }
        return next.map { n ->
            val p = old[key(n)] ?: return@map n
            val ps = p.seconds?.takeIf { it > 0 } ?: return@map n
            val ns = n.seconds?.takeIf { it > 0 } ?: return@map n
            val shown = ps - (p.received?.let { Duration.between(it, now).seconds.toInt().coerceIn(0, 600) } ?: 0)
            // 지하철은 정거장 수 대신 현재 위치 문구가 달라지므로 같은 열차번호일 때만 짝지음
            if (p.trainNo.isNullOrBlank() && n.trainNo.isNullOrBlank() && p.current != n.current && ns > shown) return@map n
            if (keepShown(shown, ns, null, null)) n.copy(seconds = shown, received = now) else n
        }
    }
}

/**
 * 자료 시각이 없는 곳(TAGO·서울·경기·부산·광주·울산·대전·제주·여수): 버스가 다음 자리에 닿을 때까지 똑같은 남은 시간을 되풀이해 줌.
 * 새로고침 단추를 누를 때마다 줄어든 시간이 그 값으로 되돌아가 늘어났음 (사용자 신고 2026-12-30)
 * → 같은 줄(노선·남은 정류장·남은 초)이 다시 오면 처음 본 때부터 지난 초를 뺌. [KEEP_MS] 넘게 안 물었으면 새로 셈.
 * 하한([BusArrival.floorSec])은 화면에서도 지킴: 두 정류장 넘게 남으면 정류장마다 20초, 바로 앞이면 0 ("곧 도착"인 채로 두고 시간만 보고 빼지 않음.
 * [LATE_SEC] 넘게 그대로면 옛 자료로 보고 뺌). 서울 "곧 도착"은 늘 30초로 바꾼 말이라 이어 세지 않음. 웹 busdata.js holdRepeats 와 같음
 */
object RepeatClock {
    private const val KEEP_MS = 90_000L
    private const val LATE_SEC = 120
    private class Seen(val at: Long, val last: Long)
    private val seen = ConcurrentHashMap<List<Any?>, Seen>()

    fun hold(list: List<BusArrival>, stopId: String, now: Long = System.currentTimeMillis()): List<BusArrival> {
        if (seen.size > 2000) seen.values.removeIf { now - it.last > KEEP_MS }
        return list.map { a ->
            val raw = a.arrSeconds ?: return@map a
            if (raw == 30 && a.routeId.startsWith("SEB")) return@map a
            val v = seen.compute(listOf(stopId, a.routeId, a.prevStops, a.atStop, raw)) { _, o -> if (o == null || now - o.last > KEEP_MS) Seen(now, now) else Seen(o.at, now) }!!
            val stops = a.prevStops ?: 0
            val floor = if (stops >= 2) minOf(raw, stops * 20) else if (a.atStop.isNullOrBlank()) 0 else null
            val left = raw - ((now - v.at) / 1000).toInt()
            if (floor == null || (floor == 0 && left < -LATE_SEC)) a.copy(arrSeconds = left, rideSec = a.rideSec ?: raw)
            else a.copy(arrSeconds = maxOf(floor, left), floorSec = floor, rideSec = a.rideSec ?: raw)
        }
    }

    fun clear() = seen.clear()
}

/**
 * TAGO 가 같은 버스를 똑같은 두 줄로 줄 때(전주 61 "4정류장 전 · 1203초" 두 번) 한 줄만. 노선·남은 정류장·남은 초가 모두 같으면 같은 버스로 봄
 * (사용자 신고 2026-12-23: "4정류장 전 · 19분 / 다음 4정류장 전 · 19분"). 웹 busdata.js dropRepeated 와 같음
 */
internal fun dropRepeated(list: List<BusArrival>): List<BusArrival> =
    list.distinctBy { if (it.arrSeconds == null || it.prevStops == null) it else Triple(it.routeId, it.prevStops, it.arrSeconds) }
