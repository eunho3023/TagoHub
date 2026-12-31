package com.eunho.tagohub.data

/**
 * 대중교통 길찾기 결과의 꼴 ([TransitRouter] 가 공공 자료로 만든 경로 → 화면의 [TripPlan]).
 * 단계 종류는 BUS · SUBWAY · TRAIN · WALKING, 거리 m, 시간 초.
 */
object TransitPlan {
    data class Vehicle(val name: String, val type: String?)
    data class Step(
        val type: String, val guidance: String?, val distance: Int, val time: Int, val stops: List<String>, val vehicles: List<Vehicle>, val points: List<LatLng>,
        /** 정류장 TAGO ID 차례, 노선 TAGO ID, 기다림 어림(초) */
        val stopIds: List<String> = emptyList(), val routeId: String? = null, val waitSec: Int? = null,
        /** 배차(초, 모르면 0), 시간표로 맞춘 출발 시각(하루 중 초) */
        val headSec: Int = 0, val sched: Int? = null,
        /** 기차: 같은 두 역을 바로 가는 그날 열차들 (앞이 늦으면 다음 열차로, [RailRouter.take]) */
        val options: List<RailRouter.Option> = emptyList(), val late: RailRouter.Late? = null,
        /** 그 노선이 끝나는 정류장 이름, 시간표로 고른 지하철의 종착역 ID (어느 방면인지, [SubRide.wayOf]) */
        val lineEnd: String? = null, val destId: String? = null,
        /** 배차로 어림한 기다림(초)과 타는 정류장의 첫차·막차(초) ([TransitRouter.hoursWait]) */
        val estSec: Int? = null, val hours: Pair<Int, Int>? = null,
    )
    data class Route(val type: String, val totalDistance: Int, val totalTime: Int, val transfers: Int, val fare: Int?, val steps: List<Step>,
        /** 표를 사는 기차·고속·시외버스 말고 버스·지하철 요금 (표 요금은 [TrainFare]) */
        val groundFare: Int? = fare,
        /** 막차가 지났거나 3시간 안에 탈 차가 없는 경로 (모두 그럴 때만 남김, 웹 missed 와 같음) */
        val missed: Boolean = false)

    /** 앱 길찾기 결과로. 버스·지하철 단계 = 구간, 걷기 단계 = 출발·환승·도착 걷기 (실제 경로 포함) */
    fun toPlan(r: Route, source: String): TripPlan? {
        val rides = r.steps.filter { it.type == "BUS" || it.type == "SUBWAY" || it.type == "TRAIN" }
        if (rides.isEmpty()) return null
        // 탈것마다 바로 앞에 걷는 초
        var walked = 0
        val before = r.steps.mapNotNull { s -> if (s.type == "WALKING") { walked += s.time; null } else walked.also { walked = 0 } }
        val legs = rides.mapIndexed { n, s ->
            val sub = s.type == "SUBWAY"
            val train = s.type == "TRAIN"
            val no = s.vehicles.firstOrNull()?.name ?: s.guidance ?: if (sub) "지하철" else "버스"
            val board = s.stops.firstOrNull() ?: ""
            val alight = s.stops.lastOrNull() ?: ""
            TripLeg(
                routeId = "$ID_PREFIX${if (sub) "SUB" else if (train) "RAIL" else "BUS"}:$no",
                routeNo = no,
                boardStopId = "$ID_PREFIX$board",
                boardName = board,
                alightStopId = "$ID_PREFIX$alight",
                alightName = alight,
                fromSeq = 0, toSeq = 0,
                stops = (s.stops.size - 1).coerceAtLeast(0),
                meters = s.distance.toDouble(),
                rideSec = s.time,
                subway = sub, train = train, trainOptions = s.options, trainLate = s.late, trainDest = s.options.firstOrNull { it.label == no }?.dest,
                boardLat = s.points.firstOrNull()?.lat, boardLng = s.points.firstOrNull()?.lng,
                alightLat = s.points.lastOrNull()?.lat, alightLng = s.points.lastOrNull()?.lng,
                path = s.points.takeIf { it.size >= 2 },
                pathNames = s.stops,
                vehicleType = s.vehicles.firstOrNull()?.type,
                alternatives = s.vehicles.drop(1).map { it.name },
                liveStopId = s.stopIds.firstOrNull(),
                liveRouteId = s.routeId?.takeIf { it.isNotEmpty() },
                liveAlightId = s.stopIds.lastOrNull(), walkBeforeSec = before.getOrElse(n) { 0 }, waitSec = s.waitSec, headSec = s.headSec, schedSec = s.sched,
                stopIds = s.stopIds, lineEnd = s.lineEnd, destId = s.destId, estSec = s.estSec, hours = s.hours,
            )
        }
        val firstRide = r.steps.indexOfFirst { it.type != "WALKING" }
        val lastRide = r.steps.indexOfLast { it.type != "WALKING" }
        val walk = r.steps.withIndex().filter { it.value.type == "WALKING" }
        val first = legs.first()
        val last = legs.last()
        return TripPlan(
            origin = BusStop("", first.boardStopId, first.boardName, null, first.boardLat, first.boardLng),
            dest = BusStop("", last.alightStopId, last.alightName, null, last.alightLat, last.alightLng),
            walkStartM = walk.filter { it.index < firstRide }.sumOf { it.value.distance }.toDouble(),
            walkEndM = walk.filter { it.index > lastRide }.sumOf { it.value.distance }.toDouble(),
            legs = legs,
            transferWalkM = walk.filter { it.index in (firstRide + 1) until lastRide }.sumOf { it.value.distance }.toDouble(),
            fixedMinutes = (r.totalTime + 59) / 60, totalSec = r.totalTime,
            source = source,
            fare = r.fare, groundFare = r.groundFare,
            walkPaths = walk.map { it.value.points }.filter { it.size >= 2 },
        )
    }

    /**
     * 같은 노선(버스 번호·지하철 노선)을 같은 순서로 타는 경로가 여러 개면 하나만 남긴다.
     * 지도에 경로가 그려지는(모든 구간에 좌표가 있는) 것을 먼저, 그다음 빠른 것. 순서는 처음 나온 자리를 유지.
     */
    fun dedupe(plans: List<TripPlan>): List<TripPlan> {
        fun key(p: TripPlan) = p.legs.joinToString(">") { (if (it.subway) "S:" else if (it.train) "T:" + it.boardName else "B:") + it.routeNo }
        val best = plans.groupBy(::key).mapValues { (_, same) ->
            same.sortedWith(compareBy({ p -> if (p.legs.all { it.path != null }) 0 else 1 }, { it.minutes })).first()
        }
        return plans.map(::key).distinct().mapNotNull { best[it] }
    }

    /** 결과 코드를 사용자 문구로 (경로가 없을 때) */
    fun message(status: String): String? = when (status) {
        "EQUAL_POINTS" -> "출발지와 도착지가 같아요."
        "STARTNODES_NULL" -> "출발지 근처에 대중교통이 없어요."
        "ENDNODES_NULL" -> "도착지 근처에 대중교통이 없어요."
        "NO_RESULTS" -> "대중교통 경로를 찾지 못했어요."
        "FAR" -> "너무 멀어서 대중교통 경로를 찾지 못했어요."
        "NO_DATA", "ERROR" -> "길찾기 자료를 받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."
        else -> null
    }

    /** 길찾기 구간의 임시 ID 앞말 (TAGO 노선·정류장 ID 와 구분) */
    const val ID_PREFIX = "PLAN:"
    fun isPlanned(id: String?) = id?.startsWith(ID_PREFIX) == true

    /** 노선 번호 비교용: 공백·"번" 제거 */
    fun sameRouteNo(a: String?, b: String?): Boolean {
        fun n(s: String?) = s.orEmpty().replace(" ", "").removeSuffix("번")
        return n(a).isNotEmpty() && n(a) == n(b)
    }
}
