package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

/**
 * 카카오맵 REST API — 대중교통 경로 조회 (GET https://dapi.kakao.com/v2/routing/publictraffic).
 * 요청: start_x·start_y·end_x·end_y (WGS84 경도·위도), 헤더 Authorization: KakaoAK {REST API 키}.
 * 응답: status(OK·STARTNODES_NULL·ENDNODES_NULL·EQUAL_POINTS·INVALID_REQUEST·NO_RESULTS),
 *   routes[].properties(type BUS·SUBWAY·BUS_AND_SUBWAY, totalDistance m, totalTime 초, transfers, fare.value 원)
 *   routes[].steps[].properties(type BUS·SUBWAY·WALKING, guidance, distance m, time 초, stops[].name, vehicles[].name·type)
 *   routes[].steps[].path.points = [[x, y], …] (경도, 위도)
 * 정류장은 이름만 오고 ID 가 없어서, 실시간 도착은 앱이 가까운 같은 이름 정류장을 찾아 붙인다.
 */
object KakaoTransit {
    const val URL = "https://dapi.kakao.com/v2/routing/publictraffic"

    data class Vehicle(val name: String, val type: String?)
    data class Step(
        val type: String, val guidance: String?, val distance: Int, val time: Int, val stops: List<String>, val vehicles: List<Vehicle>, val points: List<LatLng>,
        /** 공공 자료 길찾기만: 정류장 TAGO ID 차례, 노선 TAGO ID, 기다림 어림(초) */
        val stopIds: List<String> = emptyList(), val routeId: String? = null, val waitSec: Int? = null,
    )
    data class Route(val type: String, val totalDistance: Int, val totalTime: Int, val transfers: Int, val fare: Int?, val steps: List<Step>)
    data class Result(val status: String, val routes: List<Route>)

    private fun Any?.map(): Map<*, *>? = this as? Map<*, *>
    private fun Any?.list(): List<*> = this as? List<*> ?: emptyList<Any?>()
    private fun Map<*, *>.str(k: String): String? = this[k]?.toString()?.takeIf { it.isNotBlank() && it != "null" }
    private fun Map<*, *>.int(k: String): Int? = str(k)?.toDoubleOrNull()?.toInt()

    fun parse(body: String): Result {
        val root = runCatching { MiniJson.parse(body) }.getOrNull().map() ?: return Result("INVALID_RESPONSE", emptyList())
        val status = root.str("status") ?: "INVALID_RESPONSE"
        val routes = root["routes"].list().mapNotNull { r ->
            val rm = r.map() ?: return@mapNotNull null
            val p = rm["properties"].map() ?: return@mapNotNull null
            val steps = rm["steps"].list().mapNotNull { st ->
                val sm = st.map() ?: return@mapNotNull null
                val sp = sm["properties"].map() ?: return@mapNotNull null
                Step(
                    type = sp.str("type") ?: return@mapNotNull null,
                    guidance = sp.str("guidance"),
                    distance = sp.int("distance") ?: 0,
                    time = sp.int("time") ?: 0,
                    stops = sp["stops"].list().mapNotNull { it.map()?.str("name")?.trim() },
                    vehicles = sp["vehicles"].list().mapNotNull { v -> v.map()?.let { vm -> vm.str("name")?.let { Vehicle(it.trim(), vm.str("type")?.trim()) } } },
                    points = sm["path"].map()?.get("points").list().mapNotNull { pt ->
                        val xy = pt.list()
                        val x = xy.getOrNull(0)?.toString()?.toDoubleOrNull()
                        val y = xy.getOrNull(1)?.toString()?.toDoubleOrNull()
                        if (x != null && y != null) LatLng(y, x) else null
                    },
                )
            }
            Route(p.str("type") ?: "", p.int("totalDistance") ?: 0, p.int("totalTime") ?: 0, p.int("transfers") ?: 0,
                p["fare"].map()?.int("value"), steps)
        }
        return Result(status, routes)
    }

    /** 앱 길찾기 결과로. 버스·지하철 단계 = 구간, 걷기 단계 = 출발·환승·도착 걷기 (실제 경로 포함) */
    fun toPlan(r: Route, source: String = "카카오 길찾기"): TripPlan? {
        val rides = r.steps.filter { it.type == "BUS" || it.type == "SUBWAY" }
        if (rides.isEmpty()) return null
        val legs = rides.map { s ->
            val sub = s.type == "SUBWAY"
            val no = s.vehicles.firstOrNull()?.name ?: s.guidance ?: if (sub) "지하철" else "버스"
            val board = s.stops.firstOrNull() ?: ""
            val alight = s.stops.lastOrNull() ?: ""
            TripLeg(
                routeId = "$ID_PREFIX${if (sub) "SUB" else "BUS"}:$no",
                routeNo = no,
                boardStopId = "$ID_PREFIX$board",
                boardName = board,
                alightStopId = "$ID_PREFIX$alight",
                alightName = alight,
                fromSeq = 0, toSeq = 0,
                stops = (s.stops.size - 1).coerceAtLeast(0),
                meters = s.distance.toDouble(),
                rideSec = s.time,
                subway = sub,
                boardLat = s.points.firstOrNull()?.lat, boardLng = s.points.firstOrNull()?.lng,
                alightLat = s.points.lastOrNull()?.lat, alightLng = s.points.lastOrNull()?.lng,
                path = s.points.takeIf { it.size >= 2 },
                vehicleType = s.vehicles.firstOrNull()?.type,
                alternatives = s.vehicles.drop(1).map { it.name },
                liveStopId = s.stopIds.firstOrNull(),
                liveRouteId = s.routeId?.takeIf { it.isNotEmpty() },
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
            fixedMinutes = (r.totalTime + 59) / 60,
            source = source,
            fare = r.fare,
            walkPaths = walk.map { it.value.points }.filter { it.size >= 2 },
            estWaitSec = rides.first().waitSec,
        )
    }

    /**
     * 같은 노선(버스 번호·지하철 노선)을 같은 순서로 타는 경로가 여러 개면 하나만 남긴다.
     * 지도에 경로가 그려지는(모든 구간에 좌표가 있는) 것을 먼저, 그다음 빠른 것. 순서는 처음 나온 자리를 유지.
     */
    fun dedupe(plans: List<TripPlan>): List<TripPlan> {
        fun key(p: TripPlan) = p.legs.joinToString(">") { (if (it.subway) "S:" else "B:") + it.routeNo }
        val best = plans.groupBy(::key).mapValues { (_, same) ->
            same.sortedWith(compareBy({ p -> if (p.legs.all { it.path != null }) 0 else 1 }, { it.minutes })).first()
        }
        return plans.map(::key).distinct().mapNotNull { best[it] }
    }

    /** 카카오 하루 사용 한도를 넘었을 때의 결과 코드 (응답 HTTP 400 {"errorType":"BadRequest","message":"API limit has been exceeded.","code":-10}) */
    const val LIMIT = "LIMIT"

    /** 오류 응답이 하루 한도 초과인지 */
    fun limited(body: String): Boolean =
        body.contains("API limit has been exceeded", ignoreCase = true) || Regex(""""code"\s*:\s*-10\b""").containsMatchIn(body)

    /** 결과 코드를 사용자 문구로 (경로가 없을 때) */
    fun message(status: String): String? = when (status) {
        LIMIT -> "오늘 카카오 대중교통 길찾기 사용량이 다 찼어요. 밤 12시가 지나면 다시 찾을 수 있어요."
        "EQUAL_POINTS" -> "출발지와 도착지가 같습니다."
        "STARTNODES_NULL" -> "출발지 근처에 대중교통이 없습니다."
        "ENDNODES_NULL" -> "도착지 근처에 대중교통이 없습니다."
        "NO_RESULTS" -> "대중교통 경로를 찾지 못했습니다."
        "FAR" -> "너무 멀어서 대중교통 경로를 찾지 못했습니다."
        else -> null
    }

    /**
     * 노선 모양용: 카카오 대중교통 결과에서 이 노선 번호를 타는 버스 구간 경로.
     * 구간 시작·끝이 요청한 두 정류장(a, b) 200m 안이어야 함 (다른 데서 타는 경로 제외).
     */
    fun ridePath(r: Result, routeNo: String, a: LatLng, b: LatLng): List<LatLng>? {
        fun near(p: LatLng?, q: LatLng) = p != null && com.eunho.tagohub.core.Geo.meters(p.lat, p.lng, q.lat, q.lng) <= 200.0
        return r.routes.asSequence().flatMap { it.steps.asSequence() }
            .filter { it.type == "BUS" && it.points.size >= 2 && it.vehicles.any { v -> sameRouteNo(v.name, routeNo) } }
            .firstOrNull { near(it.points.first(), a) && near(it.points.last(), b) }
            ?.points
    }

    const val ID_PREFIX = "KAKAO:"
    fun isKakao(id: String?) = id?.startsWith(ID_PREFIX) == true

    /** 노선 번호 비교용: 공백·"번" 제거 */
    fun sameRouteNo(a: String?, b: String?): Boolean {
        fun n(s: String?) = s.orEmpty().replace(" ", "").removeSuffix("번")
        return n(a).isNotEmpty() && n(a) == n(b)
    }
}

/** 카카오맵 REST API — 도보·자전거 경로 조회 (routing/walk, routing/bicycle 같은 형식). route.legs[].steps[].path.points = [[x, y], …] */
object KakaoWalk {
    const val URL = "https://dapi.kakao.com/v2/routing/walk"
    const val BICYCLE_URL = "https://dapi.kakao.com/v2/routing/bicycle"

    /** route.properties 의 총 거리(m)·총 시간(초) */
    fun totals(body: String): Pair<Int, Int>? {
        val root = runCatching { com.eunho.tagohub.core.MiniJson.parse(body) }.getOrNull() as? Map<*, *> ?: return null
        val p = (root["route"] as? Map<*, *>)?.get("properties") as? Map<*, *> ?: return null
        val d = p["totalDistance"]?.toString()?.toDoubleOrNull()?.toInt() ?: return null
        val t = p["totalTime"]?.toString()?.toDoubleOrNull()?.toInt() ?: return null
        return d to t
    }

    /** status 와 전체 경로 좌표 (OK 가 아니면 빈 목록) */
    fun parse(body: String): Pair<String, List<LatLng>> {
        val root = runCatching { com.eunho.tagohub.core.MiniJson.parse(body) }.getOrNull() as? Map<*, *> ?: return "INVALID_RESPONSE" to emptyList()
        val status = root["status"]?.toString() ?: "INVALID_RESPONSE"
        val out = ArrayList<LatLng>()
        val legs = ((root["route"] as? Map<*, *>)?.get("legs") as? List<*>).orEmpty()
        for (leg in legs) for (step in ((leg as? Map<*, *>)?.get("steps") as? List<*>).orEmpty()) {
            val pts = ((step as? Map<*, *>)?.get("path") as? Map<*, *>)?.get("points") as? List<*> ?: continue
            for (pt in pts) {
                val xy = pt as? List<*> ?: continue
                val x = xy.getOrNull(0)?.toString()?.toDoubleOrNull() ?: continue
                val y = xy.getOrNull(1)?.toString()?.toDoubleOrNull() ?: continue
                val p = LatLng(y, x)
                if (out.lastOrNull() != p) out += p
            }
        }

        return status to out
    }
}

/** 회전 안내 한 곳: [distanceFromPrev] 는 직전 안내 지점부터의 거리(m). 모두 더하면 경로 전체 거리와 같음 */
data class DriveGuide(
    val name: String,
    val guidance: String,
    val distanceFromPrev: Int,
    /** 1 좌회전, 2 우회전, 12 고속도로 입구 …, 100 출발지, 101 목적지 */
    val type: Int,
    val lat: Double,
    val lng: Double,
) {
    val isStart: Boolean get() = type == TYPE_START
    val isDestination: Boolean get() = type == TYPE_DESTINATION
    val isWaypoint: Boolean get() = type == TYPE_WAYPOINT

    companion object {
        const val TYPE_START = 100
        const val TYPE_DESTINATION = 101
        /** 경유지 도착 안내 (경유지를 넣어 길찾기를 했을 때 각 구간의 끝) */
        const val TYPE_WAYPOINT = 1000
    }
}

/**
 * 자동차 길찾기 옵션 (카카오 모빌리티 priority·avoid). 응답 확인: 강남→대전 기준
 * 추천 153.2km 9,269초 8,500원 / 최단거리 150.7km 10,003초 6,800원 / 무료도로 178.6km 12,593초 0원 / 고속도로 제외 164.4km 13,949초 0원
 */
enum class DriveOption(val label: String, val priority: String, val avoid: String?) {
    Recommend("추천", "RECOMMEND", null),
    Shortest("최단거리", "DISTANCE", null),
    NoToll("무료도로", "RECOMMEND", "toll"),
    NoMotorway("고속도로 제외", "RECOMMEND", "motorway");

    /** 요청에 붙일 priority·avoid 값 (avoid 는 없으면 생략) */
    fun query(): List<Pair<String, String>> = buildList {
        add("priority" to priority)
        avoid?.let { add("avoid" to it) }
    }
}

/** 도로 한 구간: [trafficState] 0 알 수 없음, 1 정체, 2 지체, 3 서행, 4 원활, 6 사고 */
data class DriveRoad(
    val name: String,
    val distance: Int,
    val duration: Int,
    val trafficState: Int,
    val points: List<LatLng>,
)

data class KakaoDriveRoute(
    val distanceMeters: Int,
    val durationSeconds: Int,
    val points: List<LatLng>,
    /** 통행요금(원). 하이패스 할인은 반영하지 않음(요청에서 car_hipass=false) */
    val tollWon: Int? = null,
    val taxiWon: Int? = null,
    val guides: List<DriveGuide> = emptyList(),
    val roads: List<DriveRoad> = emptyList(),
    /** 공공 표준노드링크(CarRouter)로 찾은 길이면 true: 통행료·택시 요금 없음, 시간은 제한속도로 어림 */
    val publicData: Boolean = false,
    /** 공공 자료 길이 통행료 내는 구간을 지나는지 (모르면 null) */
    val tollRoad: Boolean? = null,
)

object KakaoDrive {
    /** 카카오 길찾기 경유지는 최대 5개 */
    const val MAX_WAYPOINTS = 5

    /** waypoints 요청값: "경도,위도|경도,위도" (없으면 null) */
    fun waypointsParam(vias: List<LatLng>): String? =
        vias.take(MAX_WAYPOINTS).takeIf { it.isNotEmpty() }?.joinToString("|") { "${it.lng},${it.lat}" }

    fun parse(body: String): Pair<String, KakaoDriveRoute?> {
        val root = runCatching { com.eunho.tagohub.core.MiniJson.parse(body) }.getOrNull() as? Map<*, *>
            ?: return "INVALID_RESPONSE" to null
        val route = (root["routes"] as? List<*>)?.firstOrNull() as? Map<*, *>
            ?: return "NO_ROUTE" to null
        val resultCode = route["result_code"]?.toString()?.toIntOrNull()
        if (resultCode != 0) {
            return (route["result_msg"]?.toString()?.takeIf { it.isNotBlank() } ?: "ROUTE_ERROR") to null
        }
        val summary = route["summary"] as? Map<*, *> ?: return "INVALID_RESPONSE" to null
        val distance = summary["distance"]?.toString()?.toDoubleOrNull()?.toInt()
            ?: return "INVALID_RESPONSE" to null
        val duration = summary["duration"]?.toString()?.toDoubleOrNull()?.toInt()
            ?: return "INVALID_RESPONSE" to null
        val fare = summary["fare"] as? Map<*, *>

        val points = ArrayList<LatLng>()
        val roads = ArrayList<DriveRoad>()
        val guides = ArrayList<DriveGuide>()
        val sections = route["sections"] as? List<*> ?: emptyList<Any?>()
        sections.forEachIndexed sectionLoop@{ sectionIndex, section ->
            val sec = section as? Map<*, *> ?: return@sectionLoop
            (sec["roads"] as? List<*>)?.forEach roadLoop@{ road ->
                val r = road as? Map<*, *> ?: return@roadLoop
                val vertexes = r["vertexes"] as? List<*> ?: return@roadLoop
                val roadPoints = ArrayList<LatLng>()
                vertexes.chunked(2).forEach pointLoop@{ pair ->
                    val lng = pair.getOrNull(0)?.toString()?.toDoubleOrNull() ?: return@pointLoop
                    val lat = pair.getOrNull(1)?.toString()?.toDoubleOrNull() ?: return@pointLoop
                    if (lat in -90.0..90.0 && lng in -180.0..180.0) {
                        val point = LatLng(lat, lng)
                        if (roadPoints.lastOrNull() != point) roadPoints += point
                        if (points.lastOrNull() != point) points += point
                    }
                }
                roads += DriveRoad(
                    name = r["name"]?.toString().orEmpty(),
                    distance = r["distance"]?.toString()?.toDoubleOrNull()?.toInt() ?: 0,
                    duration = r["duration"]?.toString()?.toDoubleOrNull()?.toInt() ?: 0,
                    trafficState = r["traffic_state"]?.toString()?.toDoubleOrNull()?.toInt() ?: 0,
                    points = roadPoints,
                )
            }
            (sec["guides"] as? List<*>)?.forEach guideLoop@{ guide ->
                val g = guide as? Map<*, *> ?: return@guideLoop
                val x = g["x"]?.toString()?.toDoubleOrNull() ?: return@guideLoop
                val y = g["y"]?.toString()?.toDoubleOrNull() ?: return@guideLoop
                val type = g["type"]?.toString()?.toDoubleOrNull()?.toInt() ?: 0
                // 경유지가 있으면 구간마다 응답이 따로 오는데, 둘째 구간부터 시작점 안내(출발지)가 다시 나옴 → 중간에 출발이 끼지 않게 뺌
                if (sectionIndex > 0 && type == DriveGuide.TYPE_START) return@guideLoop
                guides += DriveGuide(
                    name = g["name"]?.toString().orEmpty(),
                    guidance = g["guidance"]?.toString().orEmpty(),
                    distanceFromPrev = g["distance"]?.toString()?.toDoubleOrNull()?.toInt() ?: 0,
                    type = type,
                    lat = y,
                    lng = x,
                )
            }
        }
        if (points.size < 2) return "INVALID_RESPONSE" to null
        return "OK" to KakaoDriveRoute(
            distance, duration, points,
            tollWon = fare?.get("toll")?.toString()?.toDoubleOrNull()?.toInt(),
            taxiWon = fare?.get("taxi")?.toString()?.toDoubleOrNull()?.toInt(),
            guides = guides,
            roads = roads,
        )
    }
}
