package com.eunho.tagohub.data

import java.time.Duration
import java.time.LocalDateTime

/**
 * 새로고침했을 때 도착까지 남은 시간 맞추기. 버스는 서버가 같은 값을 다시 줄 때만 줄어든 값을 이어 셈 ([bus]),
 * 지하철은 같은 열차가 조금 늘어난 값으로 오면 줄어든 값을 유지 ([subway]).
 */
object ArrivalSmoothing {
    /** 화면 값보다 이만큼(초) 넘게 늘면 같은 버스가 아니라고 보고 서버 값을 따름 */
    const val MAX_RISE_SEC = 180

    /** 같은 버스로 보고 줄어든 값을 쓸지 */
    internal fun keepShown(shown: Int, server: Int, oldStops: Int?, newStops: Int?): Boolean =
        shown > 0 && server > shown && server - shown <= MAX_RISE_SEC && (oldStops == null || newStops == null || newStops <= oldStops)

    /**
     * 정류장 도착 목록: 서버 값을 그대로 따르되, 서버가 직전과 **똑같은 값**(같은 노선·남은 정류장·현재 정류장·남은 초)을 다시 주면
     * 새 정보가 없는 것이므로 화면에서 줄어든 값을 이어 셈 (0 아래로도 → 떠난 버스는 목록 규칙이 뺌).
     * 전주시처럼 버스가 다음 정류장에 닿을 때까지 같은 값을 주는 곳에서 "곧 도착 (1개 전)"이 몇 분씩 남던 것을 막음 (2026-12-01).
     * 예전엔 서버 값이 3분 안쪽으로 늘어도 줄어든 값을 유지했는데, 신호·정체로 늦어진 버스가 실제보다 빨리 온다고 나와서
     * 늘어난 값도 그대로 따름 (2026-12-07 사용자: 옛 TAGO 교통 앱이 더 정확).
     * [prevServer] 는 직전에 받은 서버 값, [prevShown] 은 그때 화면에 쓴 값, [elapsedSec] 은 그 뒤 지난 초. 노선마다 빠른 순으로 짝지음
     */
    fun bus(prevServer: List<BusArrival>?, prevShown: List<BusArrival>?, elapsedSec: Int, next: List<BusArrival>): List<BusArrival> {
        if (prevServer.isNullOrEmpty() || prevShown.isNullOrEmpty()) return next
        fun byRoute(l: List<BusArrival>) = l.filter { it.arrSeconds != null }.groupBy { it.routeId }.mapValues { e -> e.value.sortedBy { it.arrSeconds } }
        val server = byRoute(prevServer)
        val shown = byRoute(prevShown)
        val used = HashMap<String, Int>()
        val out = next.toMutableList()
        for (i in next.indices.sortedBy { next[it].arrSeconds ?: Int.MAX_VALUE }) {
            val n = next[i]
            if (n.arrSeconds == null) continue
            val k = used.merge(n.routeId, 1, Int::plus)!! - 1
            val ps = server[n.routeId]?.getOrNull(k) ?: continue
            val sh = shown[n.routeId]?.getOrNull(k)?.arrSeconds ?: continue
            if (ps.arrSeconds == n.arrSeconds && ps.prevStops == n.prevStops && ps.atStop == n.atStop) out[i] = n.copy(arrSeconds = sh - elapsedSec)
        }
        return out
    }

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
 * TAGO 가 같은 버스를 똑같은 두 줄로 줄 때(전주 61 "4정류장 전 · 1203초" 두 번) 한 줄만. 노선·남은 정류장·남은 초가 모두 같으면 같은 버스로 봄
 * (사용자 신고 2026-12-23: "4정류장 전 · 19분 / 다음 4정류장 전 · 19분"). 웹 busdata.js dropRepeated 와 같음
 */
internal fun dropRepeated(list: List<BusArrival>): List<BusArrival> =
    list.distinctBy { if (it.arrSeconds == null || it.prevStops == null) it else Triple(it.routeId, it.prevStops, it.arrSeconds) }
