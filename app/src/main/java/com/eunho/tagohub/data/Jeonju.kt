package com.eunho.tagohub.data

import com.eunho.tagohub.core.Row
import com.eunho.tagohub.core.TagoTime
import kotlin.math.ceil

/**
 * 전주시 버스정보 API ↔ 앱 모델.
 * 전주 표준 ID(9자리)는 TAGO ID 앞에 "JUB" 를 붙인 것과 같다 (정류장·노선 모두).
 *   정류장 305032403 ↔ JUB305032403 (내장 정류장 DB 와 일치 확인)
 */
object Jeonju {
    const val PREFIX = "JUB"
    fun isJeonju(tagoId: String) = tagoId.startsWith(PREFIX)
    fun std(tagoId: String) = tagoId.removePrefix(PREFIX)
    fun tago(stdId: String) = PREFIX + stdId.trim()
}

object JeonjuMappers {

    /** 정류장 도착 예정 (RTime = 초, RStop = 남은 정류장 수, viaStopname = 버스가 지금 있는 정류장) */
    fun arrival(r: Row) = BusArrival(
        routeId = Jeonju.tago(r.text("brtStdid")),
        routeNo = routeNo(r.text("brtId"), r.str("brtClass")),
        routeType = routeType(r.str("brtClass"), r.text("brtId"), r.str("brtVianame")?.substringBefore("->"), r.str("brtVianame")?.substringAfter("->", "")),
        vehicleType = if (r.str("busLow") == "1") "저상버스" else null,
        prevStops = r.int("RStop"),
        arrSeconds = r.int("RTime"),
        atStop = r.str("viaStopname"),
        towards = r.str("brtVianame")?.substringAfter("->", "")?.ifBlank { null },
    )

    /**
     * 정류장 경유노선 (busstop/general_busstop_common). 같은 번호라도 기점·종점이 다른 노선이 따로 온다
     * (예: 110 비전대→대성동종점 / 110 혁신전기안전공사→대성동종점).
     */
    /**
     * 전주 노선 종류: 간선(4자리 번호, 예: 4000·6001·6002) / 순환(기점과 종점이 같은 노선, 예: 2번 평화동종점→평화동종점) / 일반.
     * 간선을 먼저 봄: 6001·6002 는 비전대학교→비전대학교로 오가는 간선이라 기점·종점이 같아도 순환이 아님.
     * brtClass 는 종류가 아니라 번호 뒤 가지 번호(1 → 3-1, 2 → 3-2, 5 → 5-5, 전주시 누리집 BRT_NO)라 쓰지 않음.
     */
    /** 화면에 보일 번호: brtId 에 가지 번호를 붙임 (3 + brtClass 1 → 3-1, 0·빈 값은 그대로, 전주시 누리집 BRT_NO 와 같음) */
    fun routeNo(brtId: String, brtClass: String?): String {
        val no = brtId.trim()
        val cls = brtClass?.trim().orEmpty()
        return if (no.isEmpty() || cls.isEmpty() || cls == "0" || "-" in no) no else "$no-$cls"
    }

    /** TAGO 도착의 노선 종류를 전주시 기준으로: 4자리 번호는 간선 (TAGO 는 "일반버스"로 줌) */
    fun normalizeType(a: BusArrival): BusArrival =
        if (Regex("^\\d{4}").containsMatchIn(a.routeNo.trim()) && a.routeType != "간선") a.copy(routeType = "간선") else a

    @Suppress("UNUSED_PARAMETER")
    fun routeType(brtClass: String?, routeNo: String, start: String? = null, end: String? = null): String = when {
        Regex("^\\d{4}").containsMatchIn(routeNo.trim()) -> "간선"
        !start.isNullOrBlank() && start.trim() == end?.trim() -> "순환"
        else -> "일반"
    }

    fun stopRoute(r: Row) = BusRoute(
        routeId = Jeonju.tago(r.text("brtStdId").ifEmpty { r.text("brtStdid") }),
        routeNo = routeNo(r.text("brtId"), r.str("brtClass")),
        routeType = routeType(r.str("brtClass"), r.text("brtId"), r.str("brtSname"), r.str("brtEname")),
        startName = r.str("brtSname"),
        endName = r.str("brtEname"),
        firstTime = TagoTime.clockText(r.str("brtFirstTime", "brtFirsttime")),
        lastTime = TagoTime.clockText(r.str("brtLastTime", "brtLasttime")),
        interval = r.int("brtMininTerVal", "brtMininTerval", "brtMininterval"),
        intervalSat = null,
        intervalSun = r.int("brtMaxinTerVal", "brtMaxinTerval", "brtMaxinterval"),
        cityCode = "35010",
    )

    /** 노선 정보 (nosun/bus_location_busstop_info_common). 기점·종점은 "A->B" 형태라 앞뒤를 나눈다 */
    fun routeInfo(r: Row) = BusRoute(
        routeId = Jeonju.tago(r.text("brtStdid").ifEmpty { r.text("brtStdId") }),
        routeNo = routeNo(r.text("brtId"), r.str("brtClass")),
        routeType = routeType(r.str("brtClass"), r.text("brtId"), r.str("brtSname")?.substringBefore("->"), r.str("brtEname")?.substringAfter("->")),
        startName = r.str("brtSname")?.substringBefore("->")?.trim(),
        endName = r.str("brtEname")?.substringAfter("->")?.trim(),
        firstTime = TagoTime.clockText(r.str("brtFirstTime")),
        lastTime = TagoTime.clockText(r.str("brtLastTime")),
        interval = r.int("brtMininTerval", "brtMininTerVal"),
        intervalSat = null,
        intervalSun = r.int("brtMaxinTerval", "brtMaxinTerVal"),
        cityCode = "35010",
    )

    /** 노선 위치 응답 = 노선 전체 정류장 목록 (순서대로). 좌표는 내장 정류장 DB 에서 */
    fun routeStops(rows: List<Row>, coord: (String) -> LatLng?): List<RouteStop> = rows.mapNotNull { r ->
        val std = r.str("stopStandardid", "bnodeId") ?: return@mapNotNull null
        val id = Jeonju.tago(std)
        val c = coord(id)
        RouteStop(
            nodeId = id,
            name = r.text("stopKname"),
            nodeNo = r.str("stopId"),
            ord = r.int("brsSeqno", "brnSeqno") ?: 0,
            upDown = null,
            lat = c?.lat,
            lng = c?.lng,
        )
    }.sortedBy { it.ord }

    /** busNo 가 채워진 행 = 그 정류장에 있는 버스 */
    fun buses(rows: List<Row>, coord: (String) -> LatLng?): List<BusLocation> = rows.mapNotNull { r ->
        val no = r.str("busNo")?.trim()?.ifBlank { null } ?: return@mapNotNull null
        val id = Jeonju.tago(r.str("stopStandardid", "bnodeId") ?: return@mapNotNull null)
        val c = coord(id)
        BusLocation(
            nodeId = id,
            nodeName = r.str("stopKname"),
            ord = r.int("brsSeqno", "brnSeqno"),
            vehicleNo = no,
            lat = c?.lat,
            lng = c?.lng,
            lowFloor = when (r.str("busLow")) {
                "1" -> true
                "0" -> false
                else -> null
            },
        )
    }

    /** 노선 모양 (vtxx = 경도, vtxy = 위도, 응답 순서대로) */
    fun drawing(rows: List<Row>): List<LatLng> = rows.mapNotNull { r ->
        val lat = r.double("vtxy") ?: return@mapNotNull null
        val lng = r.double("vtxx") ?: return@mapNotNull null
        LatLng(lat, lng)
    }

}

// ───────────────────────── 길찾기 ─────────────────────────

/** 버스 한 구간: boardStop 에서 타서 alightStop 에서 내림 (fromSeq/toSeq = 노선 정류장 순번) */
data class TripLeg(
    val routeId: String,
    val routeNo: String,
    val boardStopId: String,
    val boardName: String,
    val alightStopId: String,
    val alightName: String,
    val fromSeq: Int,
    val toSeq: Int,
    val stops: Int,
    /** 노선을 따라 실제로 가는 거리(m). 0 이면 모름 → 정류장 수로 시간 계산 */
    val meters: Double = 0.0,
    /** 지하철 구간 (서울시 경로검색) */
    val subway: Boolean = false,
    /** 타는 곳·내리는 곳 좌표 (서울시 경로검색은 정류장 순번 대신 좌표를 줌) */
    val boardLat: Double? = null,
    val boardLng: Double? = null,
    val alightLat: Double? = null,
    val alightLng: Double? = null,
    /** 이 구간의 실제 경로 좌표 (길찾기 결과) — 있으면 지도에 그대로 그림 */
    val path: List<LatLng>? = null,
    /** [path] 의 정류장 이름 차례 (공공 자료 길찾기) */
    val pathNames: List<String> = emptyList(),
    /** 노선 종류 (간선·지선·광역·마을·시외·농어촌 …) */
    val vehicleType: String? = null,
    /** 같은 구간을 가는 다른 노선 ("76" 외 "76-1" 등) */
    val alternatives: List<String> = emptyList(),
    /** 공공 자료 길찾기(TransitRouter): 타는 정류장·노선의 TAGO ID (실시간 도착을 바로 찾음) */
    val liveStopId: String? = null,
    val liveRouteId: String? = null,
    /** 경로검색이 준 타고 가는 시간(초). 모르면 0 → 거리로 어림 */
    val rideSec: Int = 0,
    /** 공공 자료 길찾기: 내리는 곳 ID, 타러 걷는 초, 기다리는 초(어림 또는 시간표), 배차(초, 모르면 0), 시간표로 맞춘 출발 시각(하루 중 초) */
    val liveAlightId: String? = null,
    val walkBeforeSec: Int = 0,
    val waitSec: Int? = null,
    val headSec: Int = 0,
    val schedSec: Int? = null,
    /** 기차 구간 (KTX·ITX·무궁화 …, [RailRouter]): 탈 수 있는 열차들과 행선지 */
    val train: Boolean = false,
    val trainOptions: List<RailRouter.Option> = emptyList(),
    /** 기차 지연 (평소 또는 오늘 직접 고친 것). 없으면 null */
    val trainLate: RailRouter.Late? = null,
    val trainDest: String? = null,
    /** 어느 방면인지: 지나는 정류장·역 ID 차례, 노선 종점 이름, 지하철 종착역 ID, 정류장 번호. [ends] 는 [path] 를 선로 모양으로 바꾸기 전 (타는 역, 다음 역, 내릴 역) */
    val stopIds: List<String> = emptyList(),
    val lineEnd: String? = null,
    val destId: String? = null,
    val stopNo: String? = null,
    val ends: List<LatLng>? = null,
    /** 타러 들어갈 출구, 내려서 나갈 출구 번호 */
    val exitIn: String? = null,
    val exitOut: String? = null,
    /** 실시간: 타는 곳에 오는 차들, 그 가운데 탈 차, 그 차가 이미 떠났는지, 처음 어림한 기다림(초), 지금 오는 버스가 모두 먼저 지나가면 그다음 버스 어림(밀리초) */
    val lives: LegLives? = null,
    val live: LegLive? = null,
    val gone: Boolean = false,
    val estSec: Int? = null,
    /** 타는 정류장의 첫차·막차 (하루 중 초, 공공 자료 길찾기) */
    val hours: Pair<Int, Int>? = null,
    val afterAt: Long? = null,
) {
    /** 역에서 타는 것 (지하철·기차) */
    val station: Boolean get() = subway || train
    /** 시외·고속버스 구간 (노선 종류에 '시외'·'고속'). 아니면 시내버스 */
    val intercity: Boolean get() = !station && vehicleType?.let { "시외" in it || "고속" in it } == true
}

/** 출발지 → (걷기) → 버스 1~2개 (환승 시 걸어서 갈아탈 수 있음) → (걷기) → 도착지 */
data class TripPlan(
    val origin: BusStop,
    val dest: BusStop,
    val walkStartM: Double,
    val walkEndM: Double,
    val legs: List<TripLeg>,
    val transferRemark: String? = null,
    /** 환승할 때 내린 정류장에서 탈 정류장까지 걷는 거리 (같은 정류장이면 0) */
    val transferWalkM: Double = 0.0,
    /** 경로검색 API 가 준 소요시간(분). 있으면 이걸 쓴다 (서울시 경로검색) */
    val fixedMinutes: Int? = null,
    /** 경로를 찾아준 곳 (예: "서울시 경로검색"). 앱이 계산했으면 null */
    val source: String? = null,
    /** 요금(원). 기차·고속·시외버스가 있으면 null 이고 [TrainFare.cost] 로 셈, [groundFare] 는 그것 말고 버스·지하철 요금 */
    val fare: Int? = null,
    val groundFare: Int? = fare,
    /** 걷는 구간의 실제 경로 (길찾기 결과). 있으면 직선 대신 이걸 그림 */
    val walkPaths: List<List<LatLng>>? = null,
    /** 걷는 길에서 지나는, 인도 표시 없는 터널·지하차도 수 */
    val walkTunnels: Int = 0,
    /** [fixedMinutes] 의 초 (기다림을 여러 번 고쳐도 올림이 쌓이지 않게) */
    val totalSec: Int? = null,
    /** 지금 출발 경로를 떠난 것으로 보는 때(밀리초)와 그때의 하루 중 초 ([TransitLive.begin]) */
    val t0: Long? = null,
    val now0: Int? = null,
    /** 고른 시각으로 찾은 경로([TripWhen])면 떠날 때(밀리초). 지금 출발이면 null */
    val leaveAt: Long? = null,
) {
    val arriveAt: Long? get() = leaveAt?.let { it + minutes * 60_000L }
    val stops: Int get() = legs.sumOf { it.stops }
    val rideMeters: Double get() = legs.sumOf { it.meters }
    val walkMinutes: Int get() = ceil((walkStartM + walkEndM + transferWalkM) / TripPlanner.WALK_M_PER_MIN).toInt()

    /** 예상 총 시간(분) = 걷기 + 기다림 + 버스(거리 기준, 모르면 정류장 수 기준) + 환승 */
    val minutes: Int
        get() = fixedMinutes ?: (walkMinutes +
            ceil(legs.sumOf { TripPlanner.rideMinutes(it) }).toInt() +
            (if (legs.size > 1) TripPlanner.TRANSFER_MIN else 0))
}

object TripPlanner {
    const val WALK_M_PER_MIN = 4000.0 / 60   // 시속 4km (길찾기·웹과 같음)
    const val BUS_M_PER_MIN = 300.0       // 시내버스 평균 18km/h
    const val DWELL_MIN_PER_STOP = 0.3    // 정차 시간
    const val MIN_PER_STOP = 1.6          // 거리를 모를 때 정류장당
    const val TRANSFER_MIN = 4
    const val MAX_LEG_STOPS = 70

    fun rideMinutes(l: TripLeg): Double =
        if (l.rideSec > 0) l.rideSec / 60.0 else if (l.meters > 0) l.meters / BUS_M_PER_MIN + l.stops * DWELL_MIN_PER_STOP else l.stops * MIN_PER_STOP

    /** 노선에서 순번 fromOrd → toOrd 사이 예상 소요(분). 좌표가 없으면 정류장당 평균 */
    fun minutesBetween(line: Line?, fromOrd: Int, toOrd: Int): Double {
        if (line != null) {
            val i = line.stops.indexOfFirst { it.ord == fromOrd }
            val j = line.stops.indexOfFirst { it.ord == toOrd }
            if (i >= 0 && j >= i) {
                var min = 0.0
                for (k in i until j) min +=
                    if (RouteTravel.rural(line.stops[k].nodeId)) RouteTravel.gapMinutes(line.dist(k, k + 1), RouteTravel.RURAL_FACTOR)
                    else segmentDriveMinutes(line.dist(k, k + 1)) + DWELL_MIN_PER_STOP
                return min
            }
        }
        return (toOrd - fromOrd).coerceAtLeast(0) * MIN_PER_STOP
    }

    /** 정류장 사이가 이만큼(m) 이하면 시내 속도([BUS_M_PER_MIN]) */
    const val CITY_GAP_M = 500.0
    /** 정류장 사이가 이만큼(m) 이상이면 외곽 속도([OPEN_ROAD_M_PER_MIN]) */
    const val OPEN_GAP_M = 2000.0
    /** 정류장 사이가 먼 외곽 구간의 직선거리 기준 속도 (33km/h. 도로는 직선보다 길어 실제로는 그보다 빠름) */
    const val OPEN_ROAD_M_PER_MIN = 550.0

    /**
     * 이웃 정류장 사이 직선거리 [m] 를 달리는 데 걸리는 분. 시내처럼 정류장이 촘촘하면 18km/h,
     * 정류장 사이가 먼 외곽 구간일수록 빠르게 본다 (사용자 신고 2026-12-04: 전주 530 고산 쪽에서 실제보다 길게 나옴).
     */
    fun segmentDriveMinutes(m: Double): Double {
        val t = ((m - CITY_GAP_M) / (OPEN_GAP_M - CITY_GAP_M)).coerceIn(0.0, 1.0)
        return m / (BUS_M_PER_MIN + (OPEN_ROAD_M_PER_MIN - BUS_M_PER_MIN) * t)
    }

    fun meters(a: BusStop, b: BusStop): Double {
        val la = a.lat ?: return 0.0
        val lb = b.lat ?: return 0.0
        return com.eunho.tagohub.core.Geo.meters(la, a.lng ?: return 0.0, lb, b.lng ?: return 0.0)
    }

    /** 좌표가 있는 노선: 정류장 사이 누적 거리로 구간 거리를 바로 계산 */
    class Line(val routeId: String, val routeNo: String, stops: List<RouteStop>) {
        val stops: List<RouteStop> = stops.filter { it.lat != null && it.lng != null }
        private val cum = DoubleArray(this.stops.size).also { c ->
            for (i in 1 until this.stops.size) {
                val a = this.stops[i - 1]
                val b = this.stops[i]
                c[i] = c[i - 1] + com.eunho.tagohub.core.Geo.meters(a.lat!!, a.lng!!, b.lat!!, b.lng!!)
            }
        }
        fun dist(i: Int, j: Int) = cum[j] - cum[i]
        fun firstIndex(stopId: String) = stops.indexOfFirst { it.nodeId == stopId }
        fun leg(i: Int, j: Int) = TripLeg(
            routeId, routeNo,
            stops[i].nodeId, stops[i].name, stops[j].nodeId, stops[j].name,
            stops[i].ord, stops[j].ord, j - i, dist(i, j),
        )
    }

    /** 직통: 출발 정류장 뒤에 도착 정류장이 나오는 노선. 노선마다 가장 빠른 조합 하나 */
    fun directs(origins: List<Pair<BusStop, Double>>, dests: List<Pair<BusStop, Double>>, lines: List<Line>): List<TripPlan> =
        lines.mapNotNull { line ->
            var best: TripPlan? = null
            for ((o, ow) in origins) {
                val i = line.firstIndex(o.nodeId)
                if (i < 0) continue
                for ((d, dw) in dests) {
                    val j = (i + 1 until minOf(line.stops.size, i + MAX_LEG_STOPS)).firstOrNull { line.stops[it].nodeId == d.nodeId } ?: continue
                    val plan = TripPlan(o, d, ow, dw, listOf(line.leg(i, j)))
                    if (best == null || plan.minutes < best.minutes) best = plan
                }
            }
            best
        }

    /** 이전 버전 호환 (정류장 목록만 있을 때) */
    fun directs(
        origins: List<Pair<BusStop, Double>>,
        dests: List<Pair<BusStop, Double>>,
        routes: Map<String, Pair<String, List<RouteStop>>>,
    ): List<TripPlan> {
        val out = ArrayList<TripPlan>()
        for ((routeId, pair) in routes) {
            val (routeNo, stops) = pair
            var best: TripPlan? = null
            for ((o, ow) in origins) {
                val i = stops.indexOfFirst { it.nodeId == o.nodeId }
                if (i < 0) continue
                for ((d, dw) in dests) {
                    val j = (i + 1 until stops.size).firstOrNull { stops[it].nodeId == d.nodeId } ?: continue
                    val plan = TripPlan(
                        o, d, ow, dw,
                        listOf(TripLeg(routeId, routeNo, o.nodeId, o.name, d.nodeId, d.name, stops[i].ord, stops[j].ord, j - i)),
                    )
                    if (best == null || plan.minutes < best.minutes) best = plan
                }
            }
            best?.let { out += it }
        }
        return out
    }

    /**
     * 정리: 같은 버스 조합은 가장 빠른 것만 → 크게 돌아가는 경로 제외(괜찮은 대안이 있을 때) → 예상시간 순.
     * 돌아감 = 버스로 가는 거리 ÷ 출발·도착 정류장 직선거리.
     */
    fun rank(plans: List<TripPlan>, n: Int = 10): List<TripPlan> {
        val unique = plans.groupBy { p -> p.legs.joinToString(">") { it.routeId } }
            .values.map { same -> same.minBy { it.minutes } }
        fun detour(p: TripPlan): Double {
            val straight = maxOf(meters(p.origin, p.dest), 400.0)
            val ride = if (p.rideMeters > 0) p.rideMeters else p.stops * 400.0
            return ride / straight
        }
        val reasonable = unique.filter { detour(it) <= 2.5 }
        val pool = if (reasonable.size >= 3) reasonable else unique.sortedBy { detour(it) }.take(maxOf(reasonable.size, n))
        return pool
            .sortedWith(compareBy({ it.minutes + (it.legs.size - 1) * 2 }, { it.legs.size }, { it.walkStartM + it.walkEndM + it.transferWalkM }))
            .take(n)
    }
}

/**
 * 전주 도착 시간을 이어 셈 (2026-12-18 사용자: 앱에서 이미 도착한 버스가 "1분 28초"). 전주시 RTime 은 버스가 정류장을 옮길 때만 바뀜
 * (62번 "남부시장 · 1정류장 전 · 153초"가 1분 40초 넘게 그대로였다가 목록에서 빠짐). 새로 받을 때마다 서버 값부터 다시 세어 숫자가 줄지 않았음.
 * 같은 버스(bidNo)가 남은 정류장·RTime 이 그대로면 처음 본 때부터 지난 초를 뺌. 0 아래로도 셈 (떠난 버스는 목록 규칙이 뺌).
 * 웹 busdata.js holdClock 과 같음
 */
object JeonjuClock {
    private data class Seen(val stops: Int?, val sec: Int, val at: Long)
    private val seen = HashMap<String, Seen>()

    @Synchronized
    fun hold(key: String?, stops: Int?, sec: Int?, now: Long): Int? {
        if (key == null || sec == null) return sec
        val v = seen[key]
        if (v == null || v.stops != stops || v.sec != sec) {
            if (seen.size > 2000) seen.entries.removeAll { now - it.value.at > 1_800_000 }
            seen[key] = Seen(stops, sec, now)
            return sec
        }
        return sec - ((now - v.at) / 1000).toInt()
    }

    @Synchronized
    fun clear() = seen.clear()
}
