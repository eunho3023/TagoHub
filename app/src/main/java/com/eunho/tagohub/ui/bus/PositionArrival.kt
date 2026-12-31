package com.eunho.tagohub.ui.bus

import com.eunho.tagohub.core.valueOrNull
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.BusSeen
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.RouteLive
import com.eunho.tagohub.data.RouteSpeed
import com.eunho.tagohub.data.RouteTravel
import com.eunho.tagohub.data.TagoRepository
import com.eunho.tagohub.data.TripPlanner
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.withTimeoutOrNull

/** 위치로 어림한 도착이 의미 있는 최대 거리(정류장 수). 이보다 멀리 있는 버스는 "곧 온다"고 하기 어려움 */
internal const val MAX_ESTIMATE_STOPS = 25

/** 둘째 버스는 조금 더 멀리까지 (첫 버스 뒤에 오는 버스라 멀어도 "다음 차"로 의미가 있음) */
private const val MAX_SECOND_STOPS = 40

/** 같은 정류장·노선의 어림 결과를 다시 쓰는 시간 (새로고침마다 노선 API 를 또 부르지 않게) */
private const val ESTIMATE_TTL_MS = 14_000L
/** 첫 버스 도착 뒤 이만큼(초) 안의 기록은 그 첫 버스로 봄 */
private const val LOG_SAME_BUS_SEC = 180
private const val ESTIMATE_TIMEOUT_MS = 8_000L


private fun clockMinutes(t: String?): Int? =
    t?.let { Regex("(\\d{1,2}):?(\\d{2})").find(it) }?.let { it.groupValues[1].toInt() * 60 + it.groupValues[2].toInt() }

/**
 * 지금 이 노선(기점·종점별 변형)에 버스가 달리고 있을 수 있는 시각인지: 첫차 15분 전부터 막차 출발 + 한 바퀴 도는 시간 + 10분까지.
 * 전주처럼 같은 번호의 변형 노선(예: 06:00 한 번만 다니는 "효자로전북도청 → 전주동물원")이 버스 위치를 공유하는 경우,
 * 운행이 끝난 변형 노선에 다른 변형 노선의 버스가 잡히는 것을 걸러내는 데 쓴다. 시각을 모르면 true.
 */
internal fun runsNow(first: String?, last: String?, nowMin: Int, tripMinutes: Int, graceMin: Int = 10): Boolean {
    val f = clockMinutes(first) ?: return true
    var l = clockMinutes(last) ?: return true
    var n = nowMin
    if (l < f) { l += 1440; if (n < f) n += 1440 }
    return n >= f - 15 && n <= l + tripMinutes + graceMin
}

/**
 * 변형 노선의 운행 시각 판정에 더하는 여유(분). 전주는 변형마다 같은 버스가 오는 게 확인돼서 빠듯하게(10분),
 * 다른 지역은 시각 자료가 부정확해도 실제 버스를 숨기지 않게 넉넉하게(70분).
 */
internal fun variantGraceMin(routeId: String) = if (com.eunho.tagohub.data.Jeonju.isJeonju(routeId)) 10 else 70

/** 이 노선(변형)에 지금 버스가 달릴 수 있는 시각인지. 정류장·시각 정보가 아직 없으면 true */
internal fun variantRunning(d: BusDest.Route): Boolean {
    val stops = d.stops.value.valueOrNull().orEmpty()
    val info = d.info.value.valueOrNull() ?: return true
    if (stops.isEmpty()) return true
    val nowMin = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
    return runsNow(info.firstTime, info.lastTime, nowMin, tripMinutes(TripPlanner.Line(d.routeId, d.routeNo, stops), stops), variantGraceMin(d.routeId))
}

/** 이 노선 한 번 도는 데 걸리는 시간(분): 첫 정류장 → 끝 정류장. 좌표를 모르면 정류장 수 기준 */
internal fun tripMinutes(line: TripPlanner.Line?, stops: List<com.eunho.tagohub.data.RouteStop>): Int =
    if (stops.size < 2) 0 else Math.round(TripPlanner.minutesBetween(line, stops.first().ord, stops.last().ord)).toInt()

/**
 * GPS 없는 버스(정류장 순번만 아는 버스)가 [i] 번째 정류장을 떠나 다음 정류장 쪽으로 간 비율을 머문 시간으로 어림하는 함수.
 * [RouteLive.placement]·[RouteLive.positions] 에 넘긴다.
 */
internal fun timedAlong(routeId: String, stops: List<com.eunho.tagohub.data.RouteStop>, line: TripPlanner.Line?, nowMs: Long = System.currentTimeMillis()): (com.eunho.tagohub.data.BusLocation, Int) -> Double? = { b, i ->
    val next = stops.getOrNull(i + 1)
    // 정류장 사이 실제 걸리는 시간: 앱이 모은 구간 실측이 있으면 그것, 없으면 거리 × 지금 도로 상황
    val travel = next?.let { RouteTravel.travelSec(routeId, stops[i].ord, it.ord) { a, c -> TripPlanner.minutesBetween(line, a, c) } }
    RouteLive.timedAlong(BusSeen.since(routeId, b.vehicleNo, b.ord), nowMs, travel)
}

/**
 * 이 정류장에 오는 노선의 버스 위치를 보고 "몇 정류장 전"인지 센다: [BusArrival.prevStops] 가 곧 정류장 수(0 = 이미 와 있음).
 * 시간은 평소 소요 시간에 그 노선의 지금 도로 상황 보정([RouteSpeed])을 곱한 어림값이라 [BusArrival.estimated] 가 true.
 * 가까운 버스부터 두 대까지 돌려준다 (도착정보가 한 대만 줄 때 둘째 버스를 채우는 데 씀).
 * 버스 위치를 못 받거나 이 정류장 앞쪽에 오는 버스가 없으면 빈 목록.
 */
internal suspend fun positionArrivals(repo: TagoRepository, stop: BusStop, row: StopRouteRow): List<BusArrival> {
    val d = BusDest.Route(row.cityCode ?: stop.cityCode, row.routeId, row.routeNo, row.routeType, stop.nodeId)
    loadRouteData(repo, d)
    val stops = d.stops.value.valueOrNull().orEmpty()
    if (stops.isEmpty()) return emptyList()
    val line = TripPlanner.Line(d.routeId, d.routeNo, stops)
    // 같은 번호의 다른 기점·종점 노선과 버스 위치를 공유하는 도시가 있어서, 운행 시각 밖의 변형 노선은 버스가 있어도 여기 버스가 아님
    val nowMin = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
    if (!runsNow(row.firstTime, row.lastTime, nowMin, tripMinutes(line, stops), variantGraceMin(row.routeId))) return emptyList()
    refreshBusData(repo, d)
    return arrivalsAt(d, stop.nodeId, row)
}

/** 이미 받은 노선 [d] 의 버스 위치로 낸 이 정류장 도착 (서버에 묻지 않음). [maxStops] 보다 먼 버스는 뺌 */
internal fun arrivalsAt(d: BusDest.Route, nodeId: String, row: StopRouteRow, maxStops: Int = MAX_ESTIMATE_STOPS): List<BusArrival> {
    val stops = d.stops.value.valueOrNull().orEmpty()
    if (stops.isEmpty()) return emptyList()
    val line = TripPlanner.Line(d.routeId, d.routeNo, stops)
    val buses = d.buses.value
    if (buses.isEmpty()) return emptyList()
    val pos = RouteLive.positions(buses, stops, timedAlong(d.routeId, stops, line))
    // 노선이 같은 정류장을 두 번 지나면(회차) 더 가까이 오는 쪽
    val best = stops.indices.filter { com.eunho.tagohub.data.TagoIds.current(stops[it].nodeId) == com.eunho.tagohub.data.TagoIds.current(nodeId) }
        .mapNotNull { t -> RouteLive.stopsAway(t, pos.at, pos.left)?.takeIf { it <= maxStops }?.let { t to it } }
        .minByOrNull { it.second } ?: return emptyList()
    val target = best.first
    // 기점(첫 정류장)에 서 있는 버스는 출발을 기다리는 중이라 "도착"으로 보이지 않게 뺌. 뒤 정류장에서도: 언제 떠날지 몰라 남은 시간을 낼 수 없음
    val behind = RouteLive.allAway(target, pos.at, pos.left).filterNot { (target == 0 && it == 0) || (it == target && 0 in pos.at) }
    return behind.filterIndexed { i, away -> away <= if (i == 0) maxStops else maxOf(maxStops, MAX_SECOND_STOPS) }.take(2).map { away ->
        val seconds = if (away == 0) 0 else {
            val sec = RouteTravel.travelSec(d.routeId, stops[target - away].ord, stops[target].ord) { a, b ->
                TripPlanner.minutesBetween(line, a, b)
            }
            Math.round(sec).toInt()
        }
        BusArrival(
            routeId = row.routeId, routeNo = row.routeNo, routeType = row.routeType,
            vehicleType = null, prevStops = away, arrSeconds = seconds, estimated = true,
            behind = behind,
        )
    }
}

/**
 * 도착정보(API)와 버스 위치를 맞춰 본다. 해당하는 모든 노선을 동시에 (예전엔 한도를 아끼려고 14개까지만).
 *  1) 도착정보가 비었는데(운행종료도 아님) 달리고 있는 노선: 위치로 "N정류장 전 · 약 M분"을 어림해 채운다.
 *     같은 번호의 다른 변형 노선에 이미 실제 도착정보가 있으면 그 노선의 버스일 가능성이 커서 어림하지 않는다.
 *  2) 도착정보와 위치가 어긋나면 위치를 따른다: 이미 정류장에 와 있으면 "정류장 도착", 도착정보의 첫 버스보다 [RouteLive.NEARER_GAP] 정류장 이상 가까운 버스가 위치에 있으면(API 가 빠뜨림) 그 버스를 앞에 끼운다
 *     (도착 예측 API 가 버스 위치보다 느리게 갱신됨).
 * [cache] 는 정류장 화면이 들고 있는 (노선 → 시각, 결과) 표.
 */
internal suspend fun fillFromPositions(
    repo: TagoRepository,
    stop: BusStop,
    rows: List<StopRouteRow>,
    cache: MutableMap<String, Pair<Long, List<BusArrival>>>,
    now: Long = System.currentTimeMillis(),
): List<StopRouteRow> {
    val liveNumbers = rows.filter { r -> r.arrivals.any { !it.estimated } }.map { it.routeNo }.toSet()
    fun needsEstimate(r: StopRouteRow) = r.arrivals.isEmpty() && !r.ended && r.routeNo !in liveNumbers
    fun needsCheck(r: StopRouteRow) = r.arrivals.firstOrNull()?.let { a -> !a.estimated && (a.prevStops ?: 0) >= 1 } == true
    // 도착정보가 한 대만 있으면 둘째 버스를 위치로 채움
    fun needsSecond(r: StopRouteRow) = r.arrivals.size == 1 && !r.arrivals[0].estimated
    val targets = rows.filter { needsEstimate(it) || needsCheck(it) || needsSecond(it) }
    if (targets.isEmpty()) return rows
    val found: Map<String, List<BusArrival>> = coroutineScope {
        targets.map { r ->
            async {
                val hit = cache[r.routeId]?.takeIf { now - it.first < ESTIMATE_TTL_MS }
                r.routeId to if (hit != null) hit.second else {
                    val a = runCatching { withTimeoutOrNull(ESTIMATE_TIMEOUT_MS) { positionArrivals(repo, stop, r) } }.getOrNull().orEmpty()
                    cache[r.routeId] = now to a
                    a
                }
            }
        }.awaitAll().toMap()
    }
    return rows.map { r ->
        val all = found[r.routeId]?.takeIf { it.isNotEmpty() } ?: return@map r
        val pos = all.first()
        val fixed = when {
            r.arrivals.isEmpty() -> r.copy(arrivals = all)
            // 도착정보의 첫 버스가 바로 앞(1정류장 이내)인데 위치상 이미 와 있으면 같은 버스: 도착으로 고침 (더 먼 버스면 다른 버스라 아래에서 끼움)
            pos.prevStops == 0 && (r.arrivals.first().prevStops ?: 0) <= 1 -> r.copy(arrivals = listOf(r.arrivals.first().copy(prevStops = 0, arrSeconds = 0, hold = null)) + r.arrivals.drop(1))
            // 위치에는 훨씬 가까운 버스가 보이는데 도착정보에는 없음(도착 예측 API 가 일부 버스만 줌): 그 버스를 맨 앞에 끼움
            RouteLive.preferPosition(r.arrivals.first().prevStops, pos.behind) -> r.copy(arrivals = (listOf(pos) + r.arrivals).take(2))
            else -> r
        }
        // 아직 한 대뿐이면 위치로 본 그다음 버스(첫 버스와 같은 버스로 보이는 가장 가까운 버스 다음)를 둘째로
        if (fixed.arrivals.size == 1) {
            val first = fixed.arrivals[0].prevStops ?: return@map fixed
            all.firstOrNull { (it.prevStops ?: -1) > first + 1 }?.let { fixed.copy(arrivals = fixed.arrivals + it) } ?: fixed
        } else fixed
    }.let { out -> withHeadwaySecond(repo, stop, out) }
}

/**
 * 그래도 한 대뿐인 노선: 버스 위치에 다음 버스가 안 보이면(노선에 한 대만 다니는 중이거나 아직 기점을 안 떠남)
 * 배차 간격으로 다음 차를 어림한다 ("약 N분 · 배차 기준"). 막차가 이미 떠났으면 채우지 않음.
 * 노선 정보·운행 시각은 캐시돼 있어 호출이 거의 늘지 않는다.
 */
private suspend fun withHeadwaySecond(repo: TagoRepository, stop: BusStop, rows: List<StopRouteRow>): List<StopRouteRow> = coroutineScope {
    rows.map { r ->
        // 지난 운행 기록은 해당하는 모든 노선에 물음 (예전엔 한도를 아끼려고 6개 노선까지만)
        val useLog = r.arrivals.size == 1 && !r.arrivals[0].scheduled || r.arrivals.isEmpty() && !r.ended
        async {
            // 도착 정보도 버스 위치도 없는 노선: 지난 운행 기록에 여러 날 이 무렵 온 버스가 있으면 "약 N분 · 지난 기록 기준"
            if (r.arrivals.isEmpty()) {
                if (!useLog) return@async r
                val sec = runCatching { withTimeoutOrNull(ESTIMATE_TIMEOUT_MS) { com.eunho.tagohub.data.ObservedSchedule.nextSec(r.routeId, stop.nodeId, 0) } }.getOrNull()
                    ?: return@async r
                return@async r.copy(arrivals = listOf(com.eunho.tagohub.data.BusArrival(
                    r.routeId, r.routeNo, r.routeType, null, null, sec, estimated = true, scheduled = true, fromLog = true,
                )))
            }
            val first = r.arrivals.singleOrNull()?.takeIf { !it.scheduled } ?: return@async r
            val firstSec = first.arrSeconds ?: return@async r
            // 다음 차: 지난 운행 기록이 있으면 그것으로, 없으면 배차 간격으로
            val logged = if (useLog) runCatching {
                withTimeoutOrNull(ESTIMATE_TIMEOUT_MS) { com.eunho.tagohub.data.ObservedSchedule.nextSec(r.routeId, stop.nodeId, firstSec + LOG_SAME_BUS_SEC) }
            }.getOrNull() else null
            if (logged != null) {
                return@async r.copy(arrivals = r.arrivals + first.copy(
                    prevStops = null, arrSeconds = logged, vehicleType = null, atStop = null, crowd = null,
                    estimated = true, scheduled = true, fromLog = true, behind = emptyList(),
                ))
            }
            val gap = runCatching { withTimeoutOrNull(ESTIMATE_TIMEOUT_MS) { headwayMinutes(repo, stop, r) } }.getOrNull() ?: return@async r
            val sec = firstSec
            r.copy(arrivals = r.arrivals + first.copy(
                prevStops = null, arrSeconds = sec + gap * 60, vehicleType = null, atStop = null, crowd = null,
                estimated = true, scheduled = true, behind = emptyList(),
            ))
        }
    }.awaitAll()
}

/** 지금 시각의 배차 간격(분). 전주는 실제 운행 출발 시각 사이 간격, 그 밖은 노선 정보의 요일별 배차간격. 모르거나 막차가 떠났으면 null */
private suspend fun headwayMinutes(repo: TagoRepository, stop: BusStop, r: StopRouteRow): Int? {
    val nowMin = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
    val day = com.eunho.tagohub.data.DayKind.today()
    if (com.eunho.tagohub.data.Jeonju.isJeonju(r.routeId)) {
        val courses = (Graph.jeonju.courses(r.routeId) as? com.eunho.tagohub.core.TagoResult.Success)?.data.orEmpty()
        val schedule = if (day != com.eunho.tagohub.data.DayKind.Weekday) (Graph.jeonju.schedule(r.routeId) as? com.eunho.tagohub.core.TagoResult.Success)?.data else null
        val starts = com.eunho.tagohub.data.JeonjuTimetable.startsFor(day, courses, schedule).map { it.minute }
        return com.eunho.tagohub.data.Headway.gapNear(starts, nowMin)
    }
    val info = routeInfoFor(repo, r.routeId, r.cityCode ?: stop.cityCode) ?: return null
    // 제주 노선 정보의 intervalSun 칸은 최대 배차간격이라 요일 구분에 쓰지 않음
    val sun = if (com.eunho.tagohub.data.Jeju.isJeju(r.routeId)) null else info.intervalSun
    val iv = com.eunho.tagohub.data.JeonjuTimetable.intervalFor(day, info.interval, info.intervalSat, sun) ?: return null
    return com.eunho.tagohub.data.Headway.fromInterval(iv, info.firstTime, info.lastTime, nowMin)
}
