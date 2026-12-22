package com.eunho.tagohub.data

/**
 * 노선 도로 선형: 서버 자료 조각의 공공 자료 길(표준노드링크 + 도로중심선)이 없는 노선만 여기로 옴.
 * 지역 공식 모양(서울시·경기·전주시)이 정류장과 맞으면 그대로, 어긋나면 맞는 구간만 잘라 쓰고 나머지는 정류장 사이 직선.
 */
object RoadShapeClient {
    private val cache = HashMap<String, List<LatLng>>()

    /** 정류장 곁(이 거리 안)을 지나야 "정류장과 맞는" 선으로 보는 기준 */
    private const val FIT_M = 100.0
    private const val FIT_RATIO = 0.85

    fun shape(routeId: String, stops: List<LatLng>, official: List<LatLng>?): List<LatLng>? {
        if (official == null || stops.size < 2) return official
        if (Shapes.fitsStops(official, stops, FIT_M, FIT_RATIO)) return official
        synchronized(cache) { cache[routeId]?.let { return it } }
        val best = build(stops, official) ?: return official
        synchronized(cache) { cache[routeId] = best }
        return best
    }

    /** 정류장 몇 개씩 공식 모양에서 잘라 이음 (사이 정류장 곁 80m 를 지날 때만). 한 구간도 못 자르면 null */
    private fun build(stops: List<LatLng>, official: List<LatLng>): List<LatLng>? {
        val out = ArrayList<LatLng>()
        var any = false
        for (part in Osrm.chunks(stops)) {
            val piece = Shapes.slice(official, part.first(), part.last())
                ?.takeIf { p -> Shapes.passesStops(p, part.drop(1).dropLast(1), 80.0) }
            if (piece != null) any = true
            val seg = piece ?: part
            out += if (out.isEmpty()) seg else seg.drop(1)
        }
        return if (any) out else null
    }
}
