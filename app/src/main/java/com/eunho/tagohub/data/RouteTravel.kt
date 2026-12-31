package com.eunho.tagohub.data

/**
 * 노선의 정류장 사이 소요 시간.
 *
 * 앱이 실제로 본 구간 통행시간([SegmentTimes], 같은 차량이 정류장 순번을 옮겨 간 간격의 중앙값)이 있으면 그것을 먼저 쓰고,
 * 없으면 거리로 어림한 값([TripPlanner.minutesBetween])을 쓴다. 정류장 시간표의 예상 시각, 지도에서 GPS 없는 버스의 움직임,
 * 도착 예정 문구가 모두 이 한 곳을 거쳐 같은 값을 보게 한다.
 */
object RouteTravel {
    /** 실측 구간 시간(초). 모르면 null */
    fun measuredSec(routeId: String, fromOrd: Int, toOrd: Int, nowMs: Long = System.currentTimeMillis()): Double? =
        SegmentTimes.seconds(routeId, fromOrd, toOrd, nowMs)

    /**
     * [fromOrd] → [toOrd] 소요(분). 실측이 있으면 그것, 없으면 [byDistance] (좌표·정류장 수로 어림).
     * 시간표는 하루치 예상 시각을 만들기 때문에 지금 도로 상황 보정([RouteSpeed])은 곱하지 않는다.
     */
    fun minutes(routeId: String, fromOrd: Int, toOrd: Int, byDistance: (Int, Int) -> Double): Double {
        measuredSec(routeId, fromOrd, toOrd)?.let { return it / 60.0 }
        return byDistance(fromOrd, toOrd)
    }

    /**
     * 노선 정류장 순서대로 한 구간씩 더해 가는 소요시간 함수. 구간마다 실측이 있으면 그것을, 없으면 거리 어림을 쓴다.
     * (한 번에 잰 기록이 없어도 일부 구간만 실측이면 그만큼 반영된다. 운행마다 같은 구간을 다시 묻지 않게 결과를 기억한다.)
     */
    fun minutesFn(routeId: String, stops: List<RouteStop>, byDistance: (Int, Int) -> Double): (Int, Int) -> Double {
        val index = HashMap<Int, Int>(stops.size * 2)
        stops.forEachIndexed { i, s -> index.putIfAbsent(s.ord, i) }
        val pairs = HashMap<Long, Double>()
        val steps = HashMap<Int, Double>()
        return { from, to ->
            pairs.getOrPut(from.toLong() * 100_000L + to) {
                val i = index[from]
                val j = index[to]
                if (i == null || j == null || j <= i) {
                    minutes(routeId, from, to, byDistance)
                } else {
                    var sum = 0.0
                    for (k in i until j) {
                        sum += steps.getOrPut(k) {
                            minutes(routeId, stops[k].ord, stops[k + 1].ord, byDistance)
                        }
                    }
                    sum
                }
            }
        }
    }

    /**
     * 정류장 시간표용 소요시간: 웹 버전(site/js/busdata.js offsetMinutes·segMinutes)과 똑같은 계산 —
     * 이웃 정류장 사이마다 서버가 실제 운행 기록으로 잰 평균([segs], [SharedSegTimes])이 있으면 그것,
     * 없으면 거리 어림 [gapMinutes] (좌표가 없으면 정차 시간만).
     * 세종 노선([sejongPlan])만 거리 어림이 다르다 (웹 planMinutes 와 같음).
     * 폰마다 다른 실측([SegmentTimes])은 섞지 않고 모두가 같이 보는 서버 자료만 써서 앱과 웹의 시간표 시각이 같게 나온다.
     */
    fun timetableFn(stops: List<RouteStop>, segs: Map<String, Double> = emptyMap(), routeId: String? = null): (Int, Int) -> Double {
        val index = HashMap<Int, Int>(stops.size * 2)
        stops.forEachIndexed { i, s -> index.putIfAbsent(s.ord, i) }
        val cum = DoubleArray(stops.size)
        val sejong = sejongPlan(routeId)
        for (k in 1 until stops.size) {
            val a = stops[k - 1]
            val b = stops[k]
            val la = a.lat; val lo = a.lng; val lb = b.lat; val gb = b.lng
            val measured = segs["${a.nodeId}|${b.nodeId}"]
            val m = if (la != null && lo != null && lb != null && gb != null) webMeters(la, lo, lb, gb) else 0.0
            cum[k] = cum[k - 1] + (measured?.div(60.0) ?: gapMinutes(m, if (sejong) SEJONG_FACTOR else if (rural(a.nodeId)) RURAL_FACTOR else 1.0))
        }
        return { from, to ->
            val i = index[from]
            val j = index[to]
            if (i == null || j == null || j < i) 0.0 else cum[j] - cum[i]
        }
    }
    /** 기점부터 순번 [toOrd] 정류장까지 구간 중 실제 운행 기록으로 잰 구간이 있는지 (시간표 안내 문구용) */
    fun measuredBefore(stops: List<RouteStop>, segs: Map<String, Double>, toOrd: Int): Boolean {
        if (segs.isEmpty()) return false
        val j = stops.indexOfFirst { it.ord == toOrd }
        return (1..j).any { k -> segs.containsKey("${stops[k - 1].nodeId}|${stops[k].nodeId}") }
    }

    /** 웹 site/js/core.js meters 와 같은 식 (반올림 경계에서 1분씩 갈리지 않게) */
    fun webMeters(la1: Double, lo1: Double, la2: Double, lo2: Double): Double {
        val dy = (la2 - la1) * 111000
        val dx = (lo2 - lo1) * 111000 * Math.cos(la1 * Math.PI / 180)
        return Math.sqrt(dx * dx + dy * dy)
    }

    /** 농어촌(교통안전공단 통합 BIS, 정류장 ID TSB)은 신호와 타고 내리는 사람이 적어 도시 어림의 1.6배쯤 빠름 (웹 RURAL_FACTOR 와 같음, 2026-12-31) */
    const val RURAL_FACTOR = 0.65
    fun rural(stopId: String?): Boolean = stopId != null && stopId.startsWith("TSB")

    /** 정류장 사이 직선거리 [m] → 분: 배수 × (18초 + 800m 까지 시속 18km + 그 뒤 시속 43km). 웹 busdata.js gapMinutes 와 같은 식 */
    fun gapMinutes(m: Double, factor: Double = 1.0): Double = factor * (18 + minOf(m, 800.0) / 5 + maxOf(0.0, m - 800) / 12) / 60

    /**
     * 세종 예상 시간표만 다르게 어림 (웹 busdata.js SEJONG_* 와 같은 값). 정류장 사이가 멀고 전용차로가 많아 전국 어림이 실제의 두 배 가까이 나왔음.
     * 배수는 2026-12-22 저녁·12-24 낮에 잰 버스 자취 97개로 맞춤. 출퇴근 시간은 재지 못함.
     * 세종을 다니지만 ID 앞 글자가 다른 B1(대전)·B7(청주)도 넣고, 재 보니 오히려 나빠진 205·273·M1(대전 구간)은 뺌
     */
    private const val SEJONG_FACTOR = 0.668
    private val SEJONG_ALSO = setOf("DJB30300128", "CJB270029300")
    private val SEJONG_NOT = setOf("SJB293000315", "SJB293000345", "SJB293000347")
    fun sejongPlan(routeId: String?): Boolean = routeId != null && (routeId in SEJONG_ALSO || (routeId.startsWith("SJB") && routeId !in SEJONG_NOT))

    /** [fromOrd] → [toOrd] 사이 구간 중 실측 시간이 쓰인 곳이 있는지 (시간표에 "실측 반영"을 보여 줄 때) */
    fun usesMeasured(routeId: String, stops: List<RouteStop>, fromOrd: Int, toOrd: Int): Boolean {
        val i = stops.indexOfFirst { it.ord == fromOrd }
        val j = stops.indexOfFirst { it.ord == toOrd }
        if (i < 0 || j <= i) return false
        return (i until j).any { k -> measuredSec(routeId, stops[k].ord, stops[k + 1].ord) != null }
    }

    /**
     * 지도에서 GPS 없는 버스가 두 정류장 사이를 움직이는 데 걸리는 시간(초).
     * 실측이 있으면 그것, 없으면 [byDistance] 분에 지금 도로 상황 보정([RouteSpeed])을 곱한다 (막히면 느리게).
     */
    fun travelSec(routeId: String, fromOrd: Int, toOrd: Int, byDistance: (Int, Int) -> Double): Double {
        measuredSec(routeId, fromOrd, toOrd)?.let { return it.coerceAtLeast(1.0) }
        return (byDistance(fromOrd, toOrd) * RouteSpeed.factor(routeId) * 60.0).coerceAtLeast(1.0)
    }
}
