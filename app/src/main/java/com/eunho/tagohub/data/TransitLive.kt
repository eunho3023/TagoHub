package com.eunho.tagohub.data

import kotlin.math.ceil
import kotlin.math.max

/**
 * 공공 자료 대중교통 길찾기의 첫 버스 기다림을 실시간 도착으로 (2026-12-18, 웹 site/js/transitlive.js 와 같은 규칙).
 * 경로의 정류장·노선 ID 가 TAGO 와 같아서 타는 정류장 도착에서 그 노선을 바로 찾음.
 * 걸어서 정류장에 닿은 뒤(30초 여유) 오는 첫 버스를 타는 것으로 보고, 배차로 어림한 기다림을 실제 기다림으로 바꿈.
 */
object TransitLive {
    private const val WALK_MPS = TransitRouter.WALK_MPS
    private const val SLACK_S = 30

    /** 인천은 바뀐 ID(ICB3·ICB4)를 옛 ID(ICB1·ICB2)로 */
    private fun bare(id: String): String =
        if (id.length >= 5 && id.startsWith("ICB")) when (id[3]) { '3' -> "ICB1" + id.substring(4); '4' -> "ICB2" + id.substring(4); else -> id } else id

    /** 도착 한 줄이 이 구간 노선인지: 노선 ID 가 같거나 번호가 같음 */
    fun matches(a: BusArrival, leg: TripLeg): Boolean =
        (leg.liveRouteId != null && a.routeId.isNotEmpty() && bare(a.routeId) == bare(leg.liveRouteId)) ||
            KakaoTransit.sameRouteNo(a.routeNo, leg.routeNo)

    /** 실시간으로 고칠 수 있는 경로인지 (공공 자료, 첫 구간이 버스, 아직 안 고침) */
    fun eligible(p: TripPlan): Boolean {
        val leg = p.legs.firstOrNull() ?: return false
        return !leg.subway && leg.liveStopId != null && p.estWaitSec != null && p.fixedMinutes != null && p.firstWaitSec == null
    }

    /**
     * 도착 목록으로 고친 경로. 못 고치면 null.
     * 고친 뒤: firstWaitSec = 첫 버스가 정류장에 오기까지(지금부터), fixedMinutes = 어림 기다림과 정류장까지 걷기를 뺀 나머지
     * → minutes(= fixedMinutes + firstWaitSec) 는 걷기 + 실제 기다림 + 타는 시간
     */
    fun apply(p: TripPlan, arrivals: List<BusArrival>, nowMs: Long = System.currentTimeMillis()): TripPlan? {
        if (!eligible(p)) return null
        val leg = p.legs.first()
        val reach = (p.walkStartM / WALK_MPS).toInt()
        val next = arrivals.filter { it.arrSeconds != null && matches(it, leg) }
            .sortedBy { it.arrSeconds }
            .firstOrNull { it.arrSeconds!! >= reach - SLACK_S } ?: return null
        val arr = max(next.arrSeconds!!, reach)
        val rest = p.fixedMinutes!! * 60 - p.estWaitSec!! - reach
        return p.copy(fixedMinutes = max(1, ceil(rest / 60.0).toInt()), firstWaitSec = arr, firstWaitAt = nowMs, estWaitSec = null)
    }

    /** 받은 뒤 이만큼(초) 지나면 "n분 전 자료"를 붙임 (웹 transitlive.js STALE_SEC 과 같음) */
    const val STALE_S = 120

    /**
     * 경로 카드의 첫 버스 문구 (2026-12-21 "몇 분 전 자료" 점검: 예전엔 받은 값 그대로 멈춰 있었음).
     * 받은 뒤 지난 만큼 줄이고, 2분 넘게 지났으면 "(n분 전 자료)"
     */
    fun firstWaitText(sec: Int, at: Long?, nowMs: Long = System.currentTimeMillis()): String {
        val gone = if (at == null) 0L else max(0L, (nowMs - at) / 1000)
        val left = max(0L, sec - gone).toInt()
        return "첫 버스 " + com.eunho.tagohub.core.Fmt.arrival(left) + if (gone > STALE_S) " (${gone / 60}분 전 자료)" else ""
    }
}
