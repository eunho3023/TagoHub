package com.eunho.tagohub.ui.bus

import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.naturalOrder
import com.eunho.tagohub.core.toLoad
import com.eunho.tagohub.data.PassedByPosition
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.core.valueOrNull
import com.eunho.tagohub.data.RouteSpeed
import com.eunho.tagohub.data.ArrivalLog
import com.eunho.tagohub.data.BusSeen
import com.eunho.tagohub.data.TripPlanner
import com.eunho.tagohub.data.RouteGeom
import com.eunho.tagohub.data.StaleGuard
import com.eunho.tagohub.data.StopMerge
import com.eunho.tagohub.data.StaticCache
import com.eunho.tagohub.data.SeoulBus
import com.eunho.tagohub.data.GpsTracker
import com.eunho.tagohub.data.Gyeonggi
import com.eunho.tagohub.data.GyeonggiRouteBook
import com.eunho.tagohub.data.Jeju
import com.eunho.tagohub.data.Jeonju
import com.eunho.tagohub.data.JeonjuMappers
import com.eunho.tagohub.data.StopDb
import com.eunho.tagohub.data.TagoRepository
import com.eunho.tagohub.core.Row
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.time.LocalTime

/** 정류소에서 본 노선 한 줄: 경유 노선 + 그 노선의 도착 예정(최대 2대) */
data class StopRouteRow(
    val routeId: String,
    val routeNo: String,
    val routeType: String?,
    val startName: String?,
    val endName: String?,
    val arrivals: List<BusArrival>,
    /** 다른 시군 노선이면 그 시군 이름 (예: 김제시) */
    val region: String? = null,
    /** 노선을 열 때 쓸 도시코드 */
    val cityCode: String? = null,
    /** 도착 정보가 없고 지금이 첫차~막차 시간 밖이면 운행종료 */
    val ended: Boolean = false,
    /** 첫차·막차 (기점 출발 시각). 같은 번호의 변형 노선이 버스 위치를 공유할 때 지금 달리는 노선인지 가리는 데 씀 */
    val firstTime: String? = null,
    val lastTime: String? = null,
    /** 오늘 배차 간격(분, 모르면 null) — 도착이 없을 때 다음 출발 어림 ([com.eunho.tagohub.data.NoLiveText]) */
    val interval: Int? = null,
)

/**
 * 같은 번호의 변형 노선이 여러 줄로 나올 때, 실시간 도착이 있는 줄이 하나라도 있으면
 * 시간표/위치로 어림한 값뿐인 줄은 숨겨 같은 버스가 두 줄로 보이지 않게 한다.
 * 도착 정보가 아예 없는 줄(정보없음·운행종료)은 남긴다: 처음엔 모든 노선이 보이다가 도착이 오면 몇 줄이 사라져 보였음.
 */
internal fun hideDuplicateNumbers(rows: List<StopRouteRow>): List<StopRouteRow> {
    val liveNumbers = rows.filter { r -> r.arrivals.any { !it.estimated } }.map { it.routeNo }.toSet()
    return rows.filter { r -> r.routeNo !in liveNumbers || r.arrivals.isEmpty() || r.arrivals.any { !it.estimated } }
}

/** 지금(분)이 첫차~막차 시간 밖인지. 막차가 자정을 넘기면(첫차보다 이르면) 다음 날로 본다 */
internal fun outsideService(first: String?, last: String?, nowMin: Int): Boolean {
    fun m(t: String?) = t?.let { Regex("(\\d{1,2}):(\\d{2})").find(it) }?.let { it.groupValues[1].toInt() * 60 + it.groupValues[2].toInt() }
    val f = m(first) ?: return false
    var l = m(last) ?: return false
    var n = nowMin
    if (l < f) { l += 1440; if (n < f) n += 1440 }
    return n < f - 30 || n > l + 90 // 첫차 30분 전부터, 막차 출발 뒤 90분까지는 운행 중으로 봄
}

/** 화면 스택. 각 목적지가 자기 상태를 들고 있어 뒤로 가도 다시 그릴 수 있다. */
sealed class BusDest {
    /** preset: 지도에서 이미 합쳐진 같은 자리의 다른 시군 정류장 */
    class Stop(val stop: BusStop, private val preset: List<BusStop>? = null) : BusDest() {
        /** 같은 자리의 다른 시군 정류장 (패널 머리에 번호를 함께 표시) */
        val others = MutableStateFlow(preset.orEmpty())
        /** 같은 자리 다른 시군 정류장을 한 번 찾았는지 (찾은 뒤에는 15초 새로고침마다 다시 묻지 않음) */
        internal var companionsSearched = false
        /** 다음 정류장 이름 = "○○ 방면" */
        val direction = MutableStateFlow<String?>(null)
        val rows = MutableStateFlow<Load<List<StopRouteRow>>>(Load.Loading)
        /** 도착정보를 마지막으로 받은 시각 (매초 카운트다운 기준) */
        val updated = MutableStateFlow<LocalTime?>(null)
        /** 서버에 마지막으로 물어 답을 받은 시각 (정보가 직전과 같아도 바뀜 → 새로고침이 됐는지 화면에서 보임) */
        val checked = MutableStateFlow<LocalTime?>(null)

        internal var lastArrivals: List<BusArrival>? = null

        /** 같은 자리의 다른 시군 정류장과 그 도착정보·경유노선 */
        internal var companions: List<BusStop>? = preset
        internal val compArrivals = HashMap<String, List<BusArrival>>()
        internal val compRoutes = HashMap<String, List<BusRoute>>()
        /** 정류장마다 실제로 조회할 대상 (TSB 정류장은 버스가 서는 시군마다 하나씩) */
        internal var entries: List<BusStop>? = null
        /** 경유노선은 바뀌지 않으니 한 번만 받는다 (새로고침이 빨라짐) */
        internal var lastRoutes: List<BusRoute>? = null
        internal var emptyStreak = 0
        /** 실시간 도착을 한 번이라도 보여 줬는지 (새로고침해도 안 비움) — 그 뒤로는 지역 도착을 끝까지 기다림 */
        internal var shownLive = false

        /** 서버가 마지막으로 준 도착 목록 (새로고침해도 안 비움: 직전과 같은 정보인지 알아보는 데 씀) */
        internal var lastServer: List<BusArrival>? = null

        /**
         * 도착정보 위에 띄울 안내: 새로고침이 실패해 이전 정보를 보여주는 중이거나, 서버가 준 정보가 직전과 똑같을 때.
         * (정상이면 null) — "초만 움직이고 위치가 안 바뀐다" 같은 경우에 왜 그런지 화면에서 알 수 있게
         */
        val note = MutableStateFlow<String?>(null)

        /** 새로고침을 누르면 처음 열 때와 같게 다시 받도록 실시간 정보 기억을 비움 (경유노선은 안 바뀌어서 그대로) */
        fun resetLive() {
            lastArrivals = null
            emptyStreak = 0
            compArrivals.clear()
            entries = null
            companions = preset
        }
    }

    class Route(
        val cityCode: String,
        val routeId: String,
        val routeNo: String,
        val routeType: String?,
        val focusNodeId: String?,
        /** 노선 검색에서 열었으면 노선 전체가 보이게 맞춤. 정류장에서 열었으면 지도 그대로 */
        val fitOnOpen: Boolean = false,
    ) : BusDest() {
        val info = MutableStateFlow<Load<BusRoute?>>(Load.Loading)
        val stops = MutableStateFlow<Load<List<RouteStop>>>(Load.Loading)
        /** 정류장 목록이 확정된 시점. 노선 정보보다 버스 위치를 먼저 받는 데 쓴다. */
        val stopsReady = CompletableDeferred<Unit>()
        val buses = MutableStateFlow<List<BusLocation>>(emptyList())
        val updated = MutableStateFlow<LocalTime?>(null)

        /** 번호로 찾은 TAGO 노선 ID (세종·원주·포항처럼 앱 안 노선에 ID 가 없을 때) */
        internal var tagoId: String? = null

        /** 패널에서 보고 있는 방향 (0 = 기점→회차점, 1 = 회차점→끝). 지도에서는 이 방향 선이 진하게 */
        val dir = MutableStateFlow(0)
        /** 처음 열 때 방향을 정했는지 (정류장에서 열었으면 그 정류장 방향) */
        internal var dirChosen = false

        /** 도로 선형 (OSRM). 없으면 정류소 직선 */
        val shape = MutableStateFlow<List<LatLng>?>(null)


        /**
         * 차량별 실시간 GPS 이동: 직전 위치(from) → 새 위치(to), 새 위치를 받은 시각(at).
         * 위치가 8m 안에서 그대로면 갱신하지 않음 → 지도에서도 그 자리에 멈춰 있음 (신호·정체·정차)
         */
        val gps = HashMap<String, GpsTracker.State>()

        /** 노선 모양·정류장으로 GPS 진행 거리 계산 (모양이 늦게 오면 다시 만듦) */
        internal var geom: RouteGeom? = null



        /** 노선 정류장 순번 → (첫차, 막차) 예상 도착 시각(분). 전주 노선만 */
        val stopTimes = MutableStateFlow<Map<Int, Pair<Int, Int>>>(emptyMap())

        /** 차량별로 정류장 순번이 줄어든(옛 데이터) 응답이 연속으로 온 횟수 */
        internal val backOrd = HashMap<String, Int>()

        /** 응답에서 빠진 횟수. 2번까지는 직전 위치를 유지해 깜빡임 방지 */
        internal val misses = HashMap<String, Int>()
    }
}

/**
 * 정류소 도착 안내.
 * - 경유노선은 처음 한 번만 받는다.
 * - 도착정보 요청이 실패하면 직전 정보를 그대로 둔다 (카운트다운 계속).
 * - 빈 응답이 한 번 오면 무시하고, 두 번 연속일 때만 "도착 정보 없음"으로 바꾼다
 *   (TAGO 가 가끔 빈 응답을 줘서 새로고침마다 떴다 안 떴다 하던 문제).
 */
/**
 * 정류장 도착정보: 지역별 자체 API (전주시·제주 BIS·경기 GBIS), 그 외 지역만 TAGO.
 * 자체 API 가 있는 지역은 TAGO 로 대체하지 않는다 (정보가 섞이지 않게).
 */
/** 처음 열 때 지역 도착(전주시 등)을 이만큼 기다리고, 안 오면 TAGO 를 먼저 */
internal const val QUICK_LOCAL_MS = 3_000L

/**
 * 버스 도착정보.
 * - 서울: 서울시 API (TAGO 에 없음, 정류장 번호로)
 * - 경기·전주·제주·울산: 지역 API 먼저 (TAGO 보다 새롭고 버스가 더 많음, [ArrivalMerge.preferLocal]). 못 받거나 비면 TAGO
 * - 그 밖(부산·광주 등): TAGO 시간에 지역 API 의 방면·현재 정류장을 덧붙임 (지역 자료가 분 단위라 더 낫다고 보기 어려움)
 * - [quickMs] 를 주면(화면을 처음 열 때) 지역 도착이 그 안에 안 오면 TAGO 를 먼저 씀
 *   (전주시 서버가 가끔 6~7초 걸려 첫 화면이 비어 있었음). 다음 새로고침부터는 지역 도착을 끝까지 기다림
 */
/** TAGO 보다 지자체 도착 자료가 새로워서 지자체를 먼저 쓰는 지역 (못 받거나 비면 TAGO) */
private val LOCAL_FIRST_KINDS = setOf(com.eunho.tagohub.data.RegionalKind.ULSAN, com.eunho.tagohub.data.RegionalKind.DAEJEON)

/** 대전 노선 ID 접두사 (TAGO 와 같은 번호): 버스 위치를 대전 BIS 에서 먼저 받음 */
private const val DAEJEON_ROUTE = "DJB"

internal suspend fun arrivalsFor(repo: TagoRepository, s: BusStop, quickMs: Long? = null): TagoResult<List<BusArrival>> = when {
    SeoulBus.isSeoul(s.nodeId) -> s.nodeNo?.let { Graph.seoulBus.arrivals(it) } ?: TagoResult.Success(emptyList())
    Gyeonggi.isGyeonggi(s.nodeId) && com.eunho.tagohub.data.RegionalBus.of(s) == null ||
        Jeonju.isJeonju(s.nodeId) || Jeju.isJeju(s.nodeId) ||
        com.eunho.tagohub.data.RegionalBus.of(s)?.kind in LOCAL_FIRST_KINDS -> kotlinx.coroutines.coroutineScope {
        val localJob = async {
            runCatching {
                val regional = com.eunho.tagohub.data.RegionalBus.of(s)
                when {
                    Jeonju.isJeonju(s.nodeId) -> Graph.jeonju.arrivals(s.nodeId)
                    Jeju.isJeju(s.nodeId) -> Graph.jeju.arrivals(s.nodeId)
                    // 울산 BIS: 같은 정류장·같은 순간 TAGO 보다 0~1분 새롭고 버스가 같거나 더 많음 (2026-11-16 실측)
                    // 대전 BIS: 같은 버스가 40~130초 새롭고 버스가 더 많음, 방면도 줌 (2026-11-17 실측)
                    regional != null && regional.kind in LOCAL_FIRST_KINDS -> Graph.regionalBus.arrivals(regional)
                    else -> Graph.gyeonggi.arrivals(s.nodeId)
                }
            }.getOrNull()
        }
        if (quickMs != null) kotlinx.coroutines.withTimeoutOrNull(quickMs) { localJob.join() }
        if (!localJob.isCompleted) {
            val tago = repo.stopArrivals(tagoCity(repo, s), s.nodeId)
            if ((tago as? TagoResult.Success)?.data?.isNotEmpty() == true) {
                localJob.cancel()
                return@coroutineScope tago
            }
        }
        val local = localJob.await()
        if ((local as? TagoResult.Success)?.data?.isNotEmpty() == true) com.eunho.tagohub.data.ArrivalMerge.preferLocal(local, TagoResult.Success(emptyList()))
        else com.eunho.tagohub.data.ArrivalMerge.preferLocal(local, repo.stopArrivals(tagoCity(repo, s), s.nodeId))
    }
    else -> kotlinx.coroutines.coroutineScope {
        // TAGO(시간·남은 정류장·저상) + 지역 API(방면·현재 정류장)를 동시에 받아 합침
        val tago = async { repo.stopArrivals(tagoCity(repo, s), s.nodeId) }
        val local = async {
            runCatching {
                val regional = com.eunho.tagohub.data.RegionalBus.of(s)
                when {
                    // 부산·울산·광주·여수 (울산은 TAGO ID 가 경기와 같은 GGB 접두사라 경기보다 먼저 확인)
                    regional != null -> Graph.regionalBus.arrivals(regional)
                    Gyeonggi.isGyeonggi(s.nodeId) -> Graph.gyeonggi.arrivals(s.nodeId)
                    Jeju.isJeju(s.nodeId) -> Graph.jeju.arrivals(s.nodeId)
                    Jeonju.isJeonju(s.nodeId) -> Graph.jeonju.arrivals(s.nodeId)
                    else -> null
                }
            }.getOrNull()
        }
        com.eunho.tagohub.data.ArrivalMerge.merge(tago.await(), local.await())
    }
}

/**
 * TAGO 요청용 도시코드. 교통안전공단 정류장 중 별도 코드(TS…)로 넣은 것(전주시 안 등)은
 * TAGO 주변 정류장에서 같은 정류장을 찾아 실제 도시코드를 쓰고, 없으면 이름으로 맞춘 대응표.
 */
private val cityResolved = java.util.concurrent.ConcurrentHashMap<String, String>()

internal suspend fun tagoCity(repo: TagoRepository, s: BusStop): String {
    if (!s.cityCode.startsWith("TS")) return s.cityCode
    cityResolved[s.nodeId]?.let { return it }
    // 앱 안 데이터만: 이름으로 맞춘 대응표 → 없으면 가장 가까운 TSB 시군
    val db = StopDb.peek()
    val lat = s.lat
    val lng = s.lng
    val byName = db?.let { withContext(Dispatchers.IO) { it.tagoCity(s.cityCode) } }
    val nearest = if (byName == null && db != null && lat != null && lng != null) {
        withContext(Dispatchers.IO) { db.nearbyTsbCities(lat, lng, 1) }.firstOrNull()
    } else null
    val code: String = byName ?: nearest ?: s.cityCode
    cityResolved[s.nodeId] = code
    return code
}

/** 정류장 경유노선: 지역별 자체 API, 그 외 지역만 TAGO */
internal suspend fun stopRoutesFor(repo: TagoRepository, s: BusStop): TagoResult<List<BusRoute>> = when {
    // 제주·전주: 앱 안 노선 자료(데이터 저장소가 그 지역 API 로 모아 넣음)가 있으면 그것, 없으면(옛 자료) 그 지역 API
    Jeju.isJeju(s.nodeId) -> (StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.stopRoutes(s.nodeId) } }?.takeIf { it.isNotEmpty() }
        ?.let { TagoResult.Success(it) })
        ?: cachedRoutes(s.nodeId) { Graph.jeju.stopRoutes(s.nodeId) }
    Gyeonggi.isGyeonggi(s.nodeId) -> gyeonggiStopRoutes(s)
    Jeonju.isJeonju(s.nodeId) -> (StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.stopRoutes(s.nodeId) } }?.takeIf { it.isNotEmpty() }
        ?.let { TagoResult.Success(it) })
        ?: cachedRoutes(s.nodeId) { Graph.jeonju.stopRoutes(s.nodeId) }
    SeoulBus.isSeoul(s.nodeId) -> TagoResult.Success( // 서울: 앱 안 노선 데이터 (서울 노선 파일)
        StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.stopRoutes(s.nodeId) } }.orEmpty())
    else -> (StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.stopRoutes(s.nodeId) } }?.takeIf { it.isNotEmpty() }
        ?.let { TagoResult.Success(it) }) // 서울·인천: 앱 안 노선 데이터 (서버 호출 없음)
        ?: cachedRoutes(s.nodeId + "_" + tagoCity(repo, s)) { repo.stopRoutes(tagoCity(repo, s), s.nodeId) }.let { r ->
        // 교통안전공단 노선(TSB…)은 기점·종점 이름을 교통안전공단 데이터로
        val db = StopDb.peek()
        if (r is TagoResult.Success && db != null) {
            TagoResult.Success(withContext(Dispatchers.IO) {
                // 첫차·막차·배차도 앱 안 자료로 채움 (TAGO 정류장 경유노선 응답엔 없음 → 도착이 없을 때 운행종료·다음 출발)
                r.data.map { route -> db.routeById(route.routeId)?.let { k -> route.copy(startName = k.startName ?: route.startName, endName = k.endName ?: route.endName,
                    firstTime = route.firstTime ?: k.firstTime, lastTime = route.lastTime ?: k.lastTime, interval = route.interval ?: k.interval,
                    intervalSat = route.intervalSat ?: k.intervalSat, intervalSun = route.intervalSun ?: k.intervalSun) } ?: route }
            })
        } else r
    }
}

// ───────── 휴대폰 저장 (잘 안 바뀌는 정보는 한 번 받으면 7일 동안 서버에 다시 묻지 않음) ─────────

internal suspend fun cachedRoutes(key: String, fetch: suspend () -> TagoResult<List<BusRoute>>): TagoResult<List<BusRoute>> {
    withContext(Dispatchers.IO) { StaticCache.routes(key) }?.let { return TagoResult.Success(it) }
    val r = fetch()
    if (r is TagoResult.Success && r.data.isNotEmpty()) withContext(Dispatchers.IO) { StaticCache.putRoutes(key, r.data) }
    return r
}

internal suspend fun cachedStops(routeId: String, fetch: suspend () -> List<RouteStop>?): List<RouteStop>? {
    withContext(Dispatchers.IO) { StaticCache.routeStops(routeId) }?.let { return it }
    val r = fetch()
    if (!r.isNullOrEmpty()) withContext(Dispatchers.IO) { StaticCache.putRouteStops(routeId, r) }
    return r
}

internal suspend fun cachedInfo(routeId: String, fetch: suspend () -> BusRoute?): BusRoute? {
    withContext(Dispatchers.IO) { StaticCache.route(routeId) }?.let { return it }
    val r = fetch()
    if (r != null) withContext(Dispatchers.IO) { StaticCache.putRoute(routeId, r) }
    return r
}

/** 노선 정보(첫차·막차·배차간격): 지역별 자체 API, 그 외 TAGO. 교통안전공단 노선은 시간 정보가 TAGO 에만 있어 TAGO */
internal suspend fun routeInfoFor(repo: TagoRepository, routeId: String, cityCode: String): BusRoute? =
    // 앱 안 노선 자료(route_info)에 첫차·막차·배차가 있으면 서버에 묻지 않음 (데이터 저장소가 매주 같은 API 로 채움)
    StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { runCatching { db.routeById(routeId) }.getOrNull() } }
        ?.takeIf { it.firstTime != null || it.interval != null }
        ?: cachedInfo(routeId) { routeInfoFetch(repo, routeId, cityCode) }

private suspend fun routeInfoFetch(repo: TagoRepository, routeId: String, cityCode: String): BusRoute? = when {
    Jeju.isJeju(routeId) -> Graph.jeju.routeInfo(routeId)
    Gyeonggi.isGyeonggi(routeId) -> (Graph.gyeonggi.routeInfo(routeId) as? TagoResult.Success)?.data
    Jeonju.isJeonju(routeId) -> (Graph.jeonju.routeInfo(routeId) as? TagoResult.Success)?.data
    SeoulBus.isSeoul(routeId) -> (Graph.seoulBus.routeInfo(routeId) as? TagoResult.Success)?.data
    else -> (repo.routeInfo(cityCode, routeId) as? TagoResult.Success)?.data
}

/** 노선 정류장 목록 (좌표 포함): 지역별 자체 API, 그 외 TAGO */
internal suspend fun routeStopsFor(repo: TagoRepository, routeId: String, cityCode: String): List<RouteStop> =
    StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.routeStops(routeId) } }?.takeIf { it.isNotEmpty() }
        ?: cachedStops(routeId) { routeStopsFetch(repo, routeId, cityCode) }.orEmpty()
            // 지도에서 손으로 고친 정류장 위치 ([com.eunho.tagohub.data.MapEdits]; 앱 안 DB 것은 StopDb 가 이미 반영)
            .map { s -> com.eunho.tagohub.data.MapEdits.stop(s.nodeId)?.let { f -> s.copy(lat = f.lat, lng = f.lng) } ?: s }

private suspend fun routeStopsFetch(repo: TagoRepository, routeId: String, cityCode: String): List<RouteStop>? = when {
    Jeju.isJeju(routeId) -> (Graph.jeju.routeStops(routeId) as? TagoResult.Success)?.data
    Gyeonggi.isGyeonggi(routeId) -> (Graph.gyeonggi.routeStops(routeId) as? TagoResult.Success)?.data
    Jeonju.isJeonju(routeId) -> (Graph.jeonju.routeStopRows(routeId) as? TagoResult.Success)?.data?.let { rows ->
        val coords = jeonjuCoords(rows)
        JeonjuMappers.routeStops(rows) { coords[it] }
    }
    SeoulBus.isSeoul(routeId) -> StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.routeStops(routeId) } }
    else -> (repo.routeStops(cityCode, routeId) as? TagoResult.Success)?.data
}

/**
 * 경기 정류장의 노선 목록: 앱 안 노선 정류장(경기 노선경유정류소) + 경기 노선 번호부 → 서버 호출 없음.
 * 번호부에 없는 노선(폐지)은 뺀다. 둘 중 하나라도 없으면 경기 API (한 번 받으면 저장).
 */
private suspend fun gyeonggiStopRoutes(s: BusStop): TagoResult<List<BusRoute>> {
    val ids = StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.routeIdsAtStop(s.nodeId, Gyeonggi.PREFIX) } }.orEmpty()
    if (ids.isNotEmpty()) {
        GyeonggiRouteBook.get(Graph.gyeonggi)?.let { book ->
            val list = ids.mapNotNull { book[it] }
            if (list.isNotEmpty()) return TagoResult.Success(list)
        }
    }
    return cachedRoutes(s.nodeId) { Graph.gyeonggi.stopRoutes(s.nodeId) }
}

/** 목록에 붙일 지역 이름: "전라북도 전주시" → "전주" */
private fun regionLabel(db: StopDb?, cityCode: String): String? =
    db?.shortCityName(cityCode)?.let(::shortRegion)

/** "전주시완산구" → "전주", "김제시" → "김제", "임실군" → "임실", "중구" → "중구" */
internal fun shortRegion(n: String): String {
    // "서울특별시"가 "서울특별"로 잘리지 않게: 특별시·광역시·특별자치시·특별자치도는 앞 이름만
    Regex("^(.{2,}?)(특별자치시|특별자치도|특별시|광역시)").find(n)?.let { return it.groupValues[1] }
    val head = Regex("^(.{2,}?[시군])").find(n)?.groupValues?.get(1) ?: n
    return if (head.length > 2 && (head.endsWith("시") || head.endsWith("군"))) head.dropLast(1) else head
}

/**
 * 같은 자리의 다른 시군 정류장: 전국 정류장 파일 + TAGO 주변 정류장(파일에 없는 정류장까지).
 * 예: 전주 기린대로 병무청(30703) ↔ 전북 통합 정류장(3050070) 은 파일에 없어서 주변 정류장으로 찾는다.
 * 제주·경기처럼 섬이거나 자체 API 지역 안쪽은 파일로 충분해서 TAGO 를 부르지 않는다.
 */
private suspend fun findCompanions(repo: TagoRepository, s: BusStop, db: StopDb?): List<BusStop> {
    // 앱 안 정류장 데이터만 (교통안전공단 파일로 전주시 안 정류장(예: 3050070)까지 들어 있어 서버 검색이 필요 없음)
    val fromFile = if (db != null) withContext(Dispatchers.IO) { db.sameSpot(s) } else emptyList()
    return fromFile.groupBy { if (it.cityCode.startsWith("TS")) it.nodeId else it.cityCode }.map { (_, l) -> l.first() }
}

private fun isApiRegion(s: BusStop) = Jeju.isJeju(s.nodeId) || Gyeonggi.isGyeonggi(s.nodeId) || Jeonju.isJeonju(s.nodeId) || SeoulBus.isSeoul(s.nodeId)

/** 한 정류장(같은 ID)을 시군별로 조회할 때 구분하는 키 */
private fun entryKey(s: BusStop) = s.nodeId + "|" + s.cityCode

/**
 * TSB(교통안전공단) 정류장은 노선을 운영하는 시군의 도시코드로 조회해야 그 시군 버스가 나온다.
 * 한 정류장에 여러 시군 버스가 서면(예: 기린대로 병무청에 임실 농어촌버스 752·203) 시군마다 따로 조회해야 해서
 * 후보 도시코드(TAGO 주변 정류장의 코드, 이름 대응표, 근처 TSB 시군)를 경유노선으로 확인하고, 노선이 나오는 시군을 모두 쓴다.
 */
private suspend fun tsbTargets(repo: TagoRepository, s: BusStop, db: StopDb?): List<BusStop> {
    val cands = LinkedHashSet<String>()
    if (!s.cityCode.startsWith("TS")) cands += s.cityCode
    val lat = s.lat
    val lng = s.lng
    if (db != null) {
        if (s.cityCode.startsWith("TS")) withContext(Dispatchers.IO) { db.tagoCity(s.cityCode) }?.let { cands += it }
        if (lat != null && lng != null) cands += withContext(Dispatchers.IO) { db.nearbyTsbCities(lat, lng, 7) }
    }
    val probed = coroutineScope {
        cands.take(8).map { code ->
            async { code to ((cachedRoutes("${s.nodeId}_$code") { repo.stopRoutes(code, s.nodeId) } as? TagoResult.Success)?.data.orEmpty().isNotEmpty()) }
        }.awaitAll()
    }
    val ok = probed.filter { it.second }.map { it.first }
    return (ok.ifEmpty { listOfNotNull(cands.firstOrNull()) }).map { s.copy(cityCode = it) }.ifEmpty { listOf(s) }
}

internal suspend fun loadStopBoard(repo: TagoRepository, d: BusDest.Stop) {
    // 같은 자리의 타 시·군 정류장을 내장 좌표 DB(30m)에서 **먼저** 확정한다.
    // 예전에는 첫 화면을 누른 정류장의 시·군 노선만으로 그리고, 타 시·군은 findCompanions(네트워크) 뒤에야
    // 붙였기 때문에 진안을 누르면 전주가, 전주를 누르면 진안이 뒤늦게 나타났다.
    if (d.companions == null) {
        // 1) 미리 만들어 둔 표(assets/stop_companions.tsv)에서 바로 — 조회·네트워크 없음
        val pre = com.eunho.tagohub.data.StopCompanions.of(d.stop.nodeId)
        if (pre.isNotEmpty()) {
            d.companions = pre
            d.others.value = pre
        } else {
            // 2) 표에 없는 정류장(새로 생긴 곳)은 내장 좌표 DB 로 계산
            val dbEarly = StopDb.peek()
            val la = d.stop.lat
            val ln = d.stop.lng
            if (dbEarly != null && la != null && ln != null) {
                val near = withContext(Dispatchers.IO) { dbEarly.near(la, ln, 60.0, 30) }.map { it.first }
                val quickComps = com.eunho.tagohub.data.StopMerge.companions(d.stop, near)
                if (quickComps.isNotEmpty()) {
                    d.companions = quickComps
                    d.others.value = quickComps
                }
            }
        }
    }
    // 처음 열 때: 노선 목록(대부분 앱 안 데이터)을 먼저 보여주고, 실시간 도착은 받아지는 대로 채움 (전에는 다 받을 때까지 빈 화면 2초)
    if (d.rows.value is Load.Loading && d.lastRoutes == null) {
        (stopRoutesFor(repo, d.stop) as? TagoResult.Success)?.data?.takeIf { it.isNotEmpty() }?.let { quick ->
            d.lastRoutes = quick
            if (d.rows.value is Load.Loading) d.rows.value = Load.Ok(mergeStopRows(emptyList(), quick, stopName = d.stop.name).map { it.copy(cityCode = d.stop.cityCode) })
        }
    }
    val (arr, routes) = coroutineScope {
        // 처음 열 때만 지역 도착이 3초 넘게 걸리면 TAGO 를 먼저 (지도 화면이 곧 다시 받아 지역 도착으로 바꿈).
        // 새로고침(이미 도착을 보여 줌)은 끝까지 기다림: 전엔 새로고침마다 전주시 서버가 늦으면 TAGO 로 바뀌어 버스·방면이 달라 보였음
        val a = async { arrivalsFor(repo, d.stop, quickMs = if (!d.shownLive) QUICK_LOCAL_MS else null) }
        val r = if (d.lastRoutes == null) async { stopRoutesFor(repo, d.stop) } else null
        a.await() to r?.await()
    }
    (routes as? TagoResult.Success)?.let { d.lastRoutes = it.data }
    val db = StopDb.peek()

    // 지나간 버스 확인(노선마다 버스 위치 조회)·같은 자리 다른 정류장 조회는 몇 초 걸려서,
    // 처음 열 때는 받은 도착 정보를 먼저 보여주고 다 끝나면 고친 목록으로 바꿈
    // 갱신할 때마다 API 도착 정보를 먼저 그린다. 버스 위치 확인(dropPassedByPosition)은 몇 초 걸려서
    // 그것을 기다리면 화면이 늦게 바뀐다 (웹과 같이 받은 값을 바로 보여 주고, 아래에서 한 번 더 고침).
    if (arr is TagoResult.Success) {
        if (arr.data.isNotEmpty()) d.shownLive = true
        d.rows.value = Load.Ok(
            mergeStopRows(arr.data, d.lastRoutes.orEmpty(), stopName = d.stop.name)
                .map { it.copy(cityCode = d.stop.cityCode, region = regionLabel(db, d.stop.cityCode)) }
                .sortedWith(stopRowOrder)
        )
    }
    // 위치 확인은 아래 다른 정류장 조회와 함께 돌림
    val fixedJob = (arr as? TagoResult.Success)?.let { s -> CoroutineScope(currentCoroutineContext()).async {
        val fixed = runCatching { dropPassedByPosition(repo, d, s.data) }.getOrDefault(s.data)
        runCatching { jeonjuDepartures(d, fixed) }.getOrDefault(fixed)
    } }

    var applyFixed: (suspend () -> Unit)? = null
    when (arr) {
        is TagoResult.Success -> {
            // 서버가 직전과 똑같은 정보를 주면(버스 위치는 30~60초마다 바뀜) 그렇다고 알림
            val unchanged = d.lastServer != null && arr.data == d.lastServer
            d.lastServer = arr.data
            d.checked.value = LocalTime.now()
            d.note.value = if (unchanged && arr.data.isNotEmpty()) "정보가 직전과 같아요 · 버스 위치는 30~60초마다 바뀌어요" else null
            if (arr.data.isNotEmpty() || d.emptyStreak >= 1 || d.lastArrivals.isNullOrEmpty()) {
                // 새로고침해도 남은 시간이 거꾸로 늘지 않게 (화면에서 이미 줄어든 값을 유지)
                applyFixed = {
                    val elapsed = d.updated.value?.let { java.time.Duration.between(it, LocalTime.now()).seconds.toInt().coerceIn(0, 600) } ?: 0
                    // 기점 출발까지 남은 초는 지금 기준으로 셌으므로, "받은 시각"을 그대로 두는 경우(서버 정보가 그대로)엔 그만큼 더해 둠
                    val keepBase = unchanged && d.updated.value != null
                    val got = (fixedJob?.await() ?: arr.data).map { a ->
                        if (keepBase && a.departInSec != null) a.copy(departInSec = a.departInSec!! + elapsed, arrSeconds = a.arrSeconds?.plus(elapsed)) else a
                    }
                    d.lastArrivals = com.eunho.tagohub.data.ArrivalSmoothing.bus(d.lastArrivals, elapsed, got)
                    // 서버 정보가 그대로면 "받은 시각"을 그대로 둠: 새로고침할 때마다 시각을 지금으로 바꾸면 남은 초가 도로 늘어나 보임
                    if (!unchanged || d.updated.value == null) d.updated.value = LocalTime.now()
                }
            }
            d.emptyStreak = if (arr.data.isEmpty()) d.emptyStreak + 1 else 0
        }
        is TagoResult.Error -> {
            if (d.lastArrivals == null && d.lastRoutes == null) {
                d.rows.value = Load.Fail(arr.message)
                return
            }
            // 실패했는데 이전 정보를 계속 보여주면 초만 줄어드는 것처럼 보이므로 이유를 알림
            d.note.value = "새로고침에 실패해서 이전 정보를 보여주고 있어요 (${arr.message.take(60)})"
        }
    }
    // 같은 자리의 다른 시군 정류장 (번호를 함께 보여주고, 그 정류장에 서는 버스도 같은 목록에)
    // 내장 DB 로 못 찾은 것(파일에 없는 TAGO 정류장)만 한 번 더 네트워크로 찾아 합친다
    if (!d.companionsSearched) {
        d.companionsSearched = true
        val found = findCompanions(repo, d.stop, db)
        d.companions = (d.companions.orEmpty() + found).distinctBy { it.nodeId }
    }
    val comps = d.companions.orEmpty()
    if (d.others.value != comps) d.others.value = comps
    // 조회 대상: 자체 API 지역 정류장은 그대로, TSB 정류장은 버스가 서는 시군마다 하나씩
    val entries = d.entries ?: coroutineScope {
        // 누른 정류장이 TSB 면, 그 정류장에 서는 다른 시군 버스도 (첫 시군은 위에서 이미 조회)
        val mainExtra = async {
            if (!isApiRegion(d.stop) && d.stop.nodeId.startsWith("TSB")) {
                val own = tagoCity(repo, d.stop)
                tsbTargets(repo, d.stop, db).filter { it.cityCode != own }
            } else emptyList()
        }
        val fromComps = comps.map { c -> async { if (!isApiRegion(c) && c.nodeId.startsWith("TSB")) tsbTargets(repo, c, db) else listOf(c) } }
        mainExtra.await() + fromComps.awaitAll().flatten()
    }.also { d.entries = it }
    if (entries.isNotEmpty()) {
        coroutineScope {
            entries.map { c ->
                async {
                    val a = arrivalsFor(repo, c)
                    val r = if (d.compRoutes[entryKey(c)] == null) stopRoutesFor(repo, c) else null
                    Triple(c, a, r)
                }
            }.awaitAll()
        }.forEach { (c, a, r) ->
            (r as? TagoResult.Success)?.let { d.compRoutes[entryKey(c)] = it.data }
            (a as? TagoResult.Success)?.let { d.compArrivals[entryKey(c)] = it.data } // 실패하면 직전 정보 유지
        }
    }

    applyFixed?.invoke()

    // 웹과 같게: 도착 정보는 API 가 준 값만 쓴다 (버스 위치로 채우거나 보정하지 않음)
    val main = mergeStopRows(d.lastArrivals.orEmpty(), d.lastRoutes.orEmpty(), stopName = d.stop.name)
        .map { it.copy(cityCode = d.stop.cityCode, region = regionLabel(db, d.stop.cityCode)) }
    val mainNos = main.map { it.routeNo }.toSet()
    // 같은 자리의 다른 시군 정류장 노선도 버스 위치·배차로 둘째 버스를 채움 (전에는 이 정류장 노선만)
    val others = entries.flatMap { c ->
        val rows = mergeStopRows(d.compArrivals[entryKey(c)].orEmpty(), d.compRoutes[entryKey(c)].orEmpty(), stopName = d.stop.name)
            .map { it.copy(region = regionLabel(db, c.cityCode), cityCode = c.cityCode) }
            .filter { it.routeNo !in mainNos } // 이미 이 정류장 정보에 있는 노선은 두 번 안 보이게
        rows
    }.distinctBy { it.routeId + "|" + it.cityCode }
    d.rows.value = Load.Ok((main + others).sortedWith(stopRowOrder))
}

/**
 * 정류장 방면 = 이 정류장을 지나는 노선들에서 바로 다음 정류장 이름 (가장 많이 나온 것).
 * 카카오맵의 "삼천흥건2차아파트 방면" 과 같은 방식.
 */
internal suspend fun loadDirection(repo: TagoRepository, d: BusDest.Stop) {
    if (d.direction.value != null) return
    val routes = d.lastRoutes.orEmpty()   // 모든 노선 (예전엔 4개까지만)
    if (routes.isEmpty()) return
    val names = coroutineScope {
        routes.map { r -> async { nextStopName(repo, d.stop, r) } }.awaitAll()
    }.filterNotNull()
    d.direction.value = names.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key
}

private suspend fun nextStopName(repo: TagoRepository, stop: BusStop, r: BusRoute): String? {
    // 앱 안 노선 자료 먼저, 없으면 지역별 API (한 번 받으면 저장) — 노선 화면과 같은 길
    val list: List<RouteStop> = routeStopsFor(repo, r.routeId, r.cityCode ?: stop.cityCode).takeIf { it.isNotEmpty() } ?: return null
    val i = list.indexOfFirst { it.nodeId == stop.nodeId }
    return if (i >= 0) list.getOrNull(i + 1)?.name else null
}

/** 도착 예정이 있는 노선 먼저, 빨리 오는 순, 그다음 노선번호 순 */
internal val stopRowOrder: Comparator<StopRouteRow> = compareBy<StopRouteRow>(
    { it.arrivals.isEmpty() },
    { it.arrivals.firstOrNull()?.arrSeconds ?: Int.MAX_VALUE },
).thenBy(naturalOrder) { it.routeNo }

internal fun mergeStopRows(
    arrivals: List<BusArrival>,
    routes: List<BusRoute>,
    nowMin: Int = LocalTime.now().let { it.hour * 60 + it.minute },
    /** 이 정류장 이름: 노선 기점이면 서 있는 버스를 "출발 대기"로 ([com.eunho.tagohub.data.OriginWait]) */
    stopName: String? = null,
    /** 노선 id → 앱 안 노선 자료의 종류 (도착 자료에 종류가 없을 때) */
    typeOf: (String) -> String? = { id -> StopDb.peek()?.routeType(id) },
): List<StopRouteRow> {
    val byRoute = arrivals.groupBy { it.routeId }
    val known = routes.map { r ->
        val a = com.eunho.tagohub.data.OriginWait.mark(stopName, r.startName, r.endName, byRoute[r.routeId].orEmpty().take(2))
        // 도착 정보에는 항상 지금 노선 번호가 와서 그걸 먼저 (앱 안 노선 자료가 예전 번호일 수 있음: 경기 707-1 → 1200)
        val live = a.firstOrNull()
        StopRouteRow(r.routeId, live?.routeNo?.takeIf { it.isNotBlank() } ?: r.routeNo, r.routeType ?: live?.routeType, r.startName, r.endName, a,
            ended = a.isEmpty() && outsideService(r.firstTime, r.lastTime, nowMin), firstTime = r.firstTime, lastTime = r.lastTime,
            // 제주 노선 정보의 intervalSun 칸은 최대 배차간격이라 요일 구분에 쓰지 않음 (PositionArrival 과 같음)
            interval = com.eunho.tagohub.data.JeonjuTimetable.intervalFor(com.eunho.tagohub.data.DayKind.today(), r.interval, r.intervalSat, if (Jeju.isJeju(r.routeId)) null else r.intervalSun))
    }
    val ids = routes.map { it.routeId }.toSet()
    // 경유노선 목록에 없지만 도착정보에는 있는 노선도 놓치지 않게
    val extra = byRoute.filterKeys { it !in ids }.map { (id, list) ->
        StopRouteRow(id, list.first().routeNo, list.first().routeType, null, null, list.take(2))
    }
    // 도착·경유노선 자료에 노선 종류가 비어 있으면 앱 안 노선 자료의 종류로 (간선·지선·순환·마을 …)
    return (known + extra).map { r -> if (r.routeType.isNullOrBlank()) typeOf(r.routeId)?.let { r.copy(routeType = it) } ?: r else r }.sortedWith(
        compareBy<StopRouteRow>(
            { it.arrivals.isEmpty() },
            { it.arrivals.firstOrNull()?.arrSeconds ?: Int.MAX_VALUE },
        ).thenBy(naturalOrder) { it.routeNo }
    )
}

/** 전주시 노선 위치 응답 → 정류장 좌표 붙이기 (전주시 API 는 좌표를 주지 않아 내장 정류장 DB 에서) */
private suspend fun jeonjuCoords(rows: List<Row>): Map<String, LatLng> {
    val ids = rows.mapNotNull { it.str("stopStandardid", "bnodeId")?.let(Jeonju::tago) }
    val db = StopDb.peek() ?: return emptyMap()
    return withContext(Dispatchers.IO) { db.coords(ids) }
}

/** 정류장 목록을 화면에 알리고, 처음 확정된 순간을 [BusDest.Route.stopsReady] 로 알린다. */
private fun BusDest.Route.publishStops(load: Load<List<RouteStop>>) {
    stops.value = load
    if (load !is Load.Loading) stopsReady.complete(Unit)
}

internal suspend fun loadRouteData(repo: TagoRepository, d: BusDest.Route) {
    if (Jeju.isJeju(d.routeId)) {
        val st = routeStopsFor(repo, d.routeId, Jeju.CITY).takeIf { it.isNotEmpty() }   // 앱 안 노선 자료 먼저
        d.publishStops(if (st != null) Load.Ok(st) else Load.Fail("제주 노선 정류장을 받지 못했어요."))
        d.info.value = Load.Ok(cachedInfo(d.routeId) { Graph.jeju.routeInfo(d.routeId) })
        return
    }
    // 자체 API 지역: 노선 정류장·정보 모두 그 지역 API (TAGO 로 대체하지 않음)
    if (Gyeonggi.isGyeonggi(d.routeId)) {
        // 앱 안 노선 정류장(경기 노선경유정류소, 2023) — 첫 정류장이 지금 노선 기점과 다르면 개편된 것으로 보고 경기 API
        val local = StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.routeStops(d.routeId) } }.orEmpty()
        // 앱 안 정류장이 있으면 노선 정보 응답을 기다리지 않고 먼저 확정한다 (버스 위치를 그 사이에 조회)
        if (local.isNotEmpty()) d.publishStops(Load.Ok(local))
        val info = cachedInfo(d.routeId) { (Graph.gyeonggi.routeInfo(d.routeId) as? TagoResult.Success)?.data }
        val st = if (local.isNotEmpty() && GyeonggiRouteBook.sameStop(local.first().name, info?.startName)) local
            else cachedStops(d.routeId) { (Graph.gyeonggi.routeStops(d.routeId) as? TagoResult.Success)?.data }
        if (st !== local) d.publishStops(if (st != null) Load.Ok(st) else Load.Fail("경기 노선 정류장을 받지 못했어요."))
        d.info.value = Load.Ok(info)
        return
    }
    if (Jeonju.isJeonju(d.routeId)) {
        val st = cachedStops(d.routeId) {
            (Graph.jeonju.positions(d.routeId) as? TagoResult.Success)?.data?.let { rows ->
                val coords = jeonjuCoords(rows)
                JeonjuMappers.routeStops(rows) { coords[it] }
            }
        }
        d.publishStops(if (st != null) Load.Ok(st) else Load.Fail("전주 노선 정류장을 받지 못했어요."))
        d.info.value = Load.Ok(cachedInfo(d.routeId) { (Graph.jeonju.routeInfo(d.routeId) as? TagoResult.Success)?.data })
        return
    }
    // 앱에 넣어둔 노선(서울·인천·세종·원주·포항): 정류장 순서·노선 정보 모두 앱 안 데이터 (서버 호출 없음)
    StopDb.peek()?.let { db ->
        var local = withContext(Dispatchers.IO) { db.routeStops(d.routeId) }
        if (local.isNotEmpty()) {
            // 서울 노선은 정류장 방향 코드가 없어서 회차 정류장(서울시 API transYn, 처음 한 번만)으로 상·하행 나눔
            if (SeoulBus.isSeoul(d.routeId) && local.all { it.upDown.isNullOrBlank() }) {
                local = com.eunho.tagohub.data.RouteDirections.markTurn(local, Graph.seoulBus.turnStation(d.routeId))
            }
            d.publishStops(Load.Ok(local))
            val seoulInfo = if (SeoulBus.isSeoul(d.routeId)) cachedInfo(d.routeId) { (Graph.seoulBus.routeInfo(d.routeId) as? TagoResult.Success)?.data } else null
            d.info.value = Load.Ok(seoulInfo ?: withContext(Dispatchers.IO) { db.routeById(d.routeId) })
            return
        }
    }
    // 서울 정류장에서 연 노선인데 앱 안 서울 노선 표에 없는 노선(서울을 지나는 경기·인천 노선 등):
    // 서울시 API 가 정류장·노선 정보를 다 줌 (TAGO 는 서울 노선 ID 를 몰라서 "정류장 정보가 없어요"가 됐음)
    if (SeoulBus.isSeoul(d.routeId)) {
        coroutineScope {
            launch { d.info.value = Load.Ok(cachedInfo(d.routeId) { (Graph.seoulBus.routeInfo(d.routeId) as? TagoResult.Success)?.data }) }
            launch {
                if (d.stops.value !is Load.Ok) d.publishStops(Load.Loading)
                val st = cachedStops(d.routeId) { (Graph.seoulBus.routeStops(d.routeId) as? TagoResult.Success)?.data }
                d.publishStops(if (!st.isNullOrEmpty()) Load.Ok(st) else Load.Fail("노선 정류장을 받지 못했어요."))
            }
        }
        return
    }
    coroutineScope {
        launch {
            val k = StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.routeById(d.routeId) } }
            d.info.value = Load.Ok(k ?: cachedInfo(d.routeId) { (repo.routeInfo(d.cityCode, d.routeId) as? TagoResult.Success)?.data })
        }
        launch {
            if (d.stops.value !is Load.Ok) d.publishStops(Load.Loading)
            val st = cachedStops(d.routeId) { (repo.routeStops(d.cityCode, d.routeId) as? TagoResult.Success)?.data }
            d.publishStops(if (st != null) Load.Ok(st) else Load.Fail("노선 정류장을 받지 못했어요."))
        }
    }
}

/**
 * 버스 위치.
 * 1) TAGO 버스위치 = 실시간 GPS (전주 포함). 정류장 순번도 전주시 API 와 같다.
 * 2) TAGO 가 안 되면 전주시 API (정류장 단위, GPS 없음) — [jeonjuWithGps]
 */
/** 마지막으로 성공한 버스 위치. 노선을 다시 열 때 API 응답을 기다리지 않고 먼저 보여 준다. */
internal object RouteBusCache {
    private data class Entry(val at: Long, val buses: List<BusLocation>)
    private val entries = HashMap<String, Entry>()
    private const val TTL_MS = 60_000L

    @Synchronized
    fun get(routeId: String): List<BusLocation> {
        val e = entries[routeId] ?: return emptyList()
        if (System.currentTimeMillis() - e.at > TTL_MS) {
            entries.remove(routeId)
            return emptyList()
        }
        return e.buses
    }

    @Synchronized
    fun put(routeId: String, buses: List<BusLocation>) {
        if (buses.isNotEmpty()) entries[routeId] = Entry(System.currentTimeMillis(), buses)
    }
}

internal suspend fun refreshBusData(repo: TagoRepository, d: BusDest.Route) {
    fetchBusData(repo, d)
    // 같은 번호 노선(기점·종점이 다른 변형)이 버스 위치를 공유하는 지역이 있어서(전주: 변형마다 같은 버스가 옴, 번호로 TAGO 노선을 고르는 세종·원주·포항),
    // 운행 시각이 지난 변형 노선에는 다른 변형의 버스가 잡힘 → 그 노선의 운행 시각 밖이면 버스를 비움
    if (d.buses.value.isNotEmpty() && !variantRunning(d)) d.buses.value = emptyList()
    // 버스가 정류장을 옮겨 간 실제 시간으로 이 노선의 도로 상황(평소 대비 느림/빠름)을 갱신
    val buses = d.buses.value
    if (buses.isNotEmpty()) RouteBusCache.put(d.routeId, buses)
    // 차량이 정류장에 처음 보인 시각(GPS 없는 버스의 출발 어림)과 정류장 도착 기록(요일별 예상 시간표)
    BusSeen.update(d.routeId, buses)
    d.stops.value.valueOrNull()?.let { ArrivalLog.observe(d.routeId, buses, it) }
    if (buses.isEmpty()) return
    val line by lazy { TripPlanner.Line(d.routeId, d.routeNo, d.stops.value.valueOrNull().orEmpty()) }
    RouteSpeed.observe(d.routeId, buses) { a, b -> TripPlanner.minutesBetween(line, a, b) }
}

private suspend fun fetchBusData(repo: TagoRepository, d: BusDest.Route) {
    if (Gyeonggi.isGyeonggi(d.routeId)) {
        val g = Graph.gyeonggi.buses(d.routeId)
        if (g is TagoResult.Success) {
            // 앱 안 노선 정류장은 순번 체계가 API 와 다를 수 있어서, 버스가 있는 정류장 ID 로 순번을 맞춤
            val stops = d.stops.value.valueOrNull().orEmpty()
            val ordOf = stops.groupBy { it.nodeId }.mapValues { e -> e.value.map { it.ord } }
            val buses = g.data.map { b ->
                val cands = b.nodeId?.let { ordOf[it] }
                if (cands.isNullOrEmpty()) b else b.copy(ord = cands.minByOrNull { kotlin.math.abs(it - (b.ord ?: it)) })
            }
            d.buses.value = mergeWithGrace(d, guard(d, buses))
            d.updated.value = LocalTime.now()
        }
        return
    }
    if (Jeju.isJeju(d.routeId)) {
        val stops = d.stops.value.valueOrNull().orEmpty()
        val j = Graph.jeju.buses(d.routeId, stops)
        if (j is TagoResult.Success) {
            d.buses.value = mergeWithGrace(d, guard(d, j.data))
            updateGps(d)
            d.updated.value = LocalTime.now()
        }
        return
    }
    if (Jeonju.isJeonju(d.routeId)) {
        // 전주시 API 는 정류장 순번·저상 여부만 (GPS 없음). TAGO 버스위치는 전주도 GPS 를 줘서 둘 다 받아
        // GPS 가 있으면 TAGO 목록으로 지도에 버스를 그리고(웹과 같음), 저상 여부는 전주시 API 에서 번호판 끝 4자리로 채움
        val (j, t) = coroutineScope {
            val ja = async { Graph.jeonju.positions(d.routeId) }
            val ta = async { repo.busLocations(d.cityCode, d.routeId) }
            ja.await() to ta.await()
        }
        val jb = (j as? TagoResult.Success)?.data?.let { JeonjuMappers.buses(it) { null } }
        val buses = jeonjuWithGps((t as? TagoResult.Success)?.data, jb) ?: return
        d.buses.value = mergeWithGrace(d, guard(d, buses))
        updateGps(d)
        d.updated.value = LocalTime.now()
        return
    }
    if (SeoulBus.isSeoul(d.routeId)) {
        val s = Graph.seoulBus.buses(d.routeId)
        if (s is TagoResult.Success) {
            d.buses.value = mergeWithGrace(d, guard(d, s.data))
            updateGps(d)
            d.updated.value = LocalTime.now()
        }
        return
    }
    if (d.routeId.startsWith(DAEJEON_ROUTE)) {
        // 대전 BIS 버스 위치: TAGO 와 같은 정류장 좌표지만 한 정류장쯤 새로움 (2026-11-17 같은 순간 6대 중 4대). 못 받거나 비면 아래 TAGO
        val dj = Graph.regionalBus.daejeonBuses(d.routeId, d.stops.value.valueOrNull().orEmpty())
        if (dj is TagoResult.Success && dj.data.isNotEmpty()) {
            d.buses.value = mergeWithGrace(d, guard(d, dj.data))
            updateGps(d)
            d.updated.value = LocalTime.now()
            return
        }
    }
    // 앱에 넣어둔 노선: 실시간 연결 방식에 따라
    val db = StopDb.peek()
    when (db?.let { withContext(Dispatchers.IO) { it.routeRealtime(d.routeId) } }) {
        "none" -> return // 서울: 실시간 없음
        "resolve" -> {
            // 세종·원주·포항: 노선 ID 가 없어서 번호로 TAGO 노선을 한 번 찾아 연결. 정류장 순번 체계가 달라 순번은 쓰지 않음(정류장 ID 로 맞춤)
            val id = d.tagoId ?: resolveTagoRoute(repo, d, db)?.also { d.tagoId = it } ?: return
            val r = repo.busLocations(d.cityCode, id)
            if (r is TagoResult.Success) {
                d.buses.value = mergeWithGrace(d, r.data.map { it.copy(ord = null) })
                updateGps(d)
                d.updated.value = LocalTime.now()
            }
            return
        }
    }
    // 자체 API 가 없는 지역은 TAGO
    val tago = repo.busLocations(d.cityCode, d.routeId)
    if (tago is TagoResult.Success) {
        d.buses.value = mergeWithGrace(d, guard(d, tago.data))
        updateGps(d)
        d.updated.value = LocalTime.now()
    }
}

/**
 * 버스 이름표 (노선 띠 알약·지도): 차량번호 전체 + 저상/일반 (위치 자료가 알려 주는 서울·경기·전주·제주만, 모르면 번호만).
 * 번호가 없는 버스(#로 시작하는 임시 이름)는 null
 */
/** 지도 입체 버스 아래 이름표: "저상 · 12가3456" / "일반 · 12가3456" / 모르면 차량번호만, 번호가 없으면 저상 여부만 */
internal fun busCaption(b: BusLocation): String? {
    val no = b.vehicleNo?.trim()?.takeIf { it.isNotEmpty() && !it.startsWith("#") }
    val kind = when (b.lowFloor) { true -> "저상"; false -> "일반"; null -> null }
    return listOfNotNull(kind, no).joinToString(" · ").ifEmpty { null }
}

internal fun busTag(b: BusLocation): String? {
    val no = b.vehicleNo?.trim()?.takeIf { it.isNotEmpty() && !it.startsWith("#") } ?: return null
    return when (b.lowFloor) { true -> "$no · 저상"; false -> "$no · 일반"; null -> no }
}

/**
 * 전주 버스: TAGO 위치(GPS 있음)가 있으면 그것을, 없으면 전주시 API 목록(GPS 없음)을.
 * TAGO 목록에는 저상 여부가 없어서 전주시 API 의 같은 차량(번호판 끝 4자리)에서 가져옴. 둘 다 없으면 null.
 */
internal fun jeonjuWithGps(tago: List<BusLocation>?, jeonju: List<BusLocation>?): List<BusLocation>? {
    fun tail(v: String?) = v?.filter(Char::isDigit)?.takeLast(4)?.takeIf { it.length == 4 }
    val gps = tago?.filter { it.lat != null && it.lng != null }
    if (gps.isNullOrEmpty()) return jeonju ?: tago
    val low = jeonju.orEmpty().mapNotNull { b -> tail(b.vehicleNo)?.let { it to b.lowFloor } }.toMap()
    return gps.map { b -> if (b.lowFloor == null) low[tail(b.vehicleNo)]?.let { b.copy(lowFloor = it) } ?: b else b }
}

/** 좌표 없는 버스의 자리: 정류장 ID 가 같은 정류장(순번이 가장 가까운 것), 없으면 같은 순번 정류장의 좌표 */
internal fun stopPosition(b: BusLocation, stops: List<RouteStop>): LatLng? {
    val byNode = b.nodeId?.let { n -> stops.filter { it.nodeId == n } }.orEmpty()
    val s = byNode.minByOrNull { kotlin.math.abs(it.ord - (b.ord ?: it.ord)) } ?: b.ord?.let { o -> stops.firstOrNull { it.ord == o } } ?: return null
    val lat = s.lat ?: return null
    val lng = s.lng ?: return null
    return LatLng(lat, lng)
}

private fun updateGps(d: BusDest.Route) {
    val now = System.currentTimeMillis()
    val stops = d.stops.value.valueOrNull().orEmpty()
    val shape = d.shape.value
    val geom = d.geom?.takeIf { it.shape === shape } ?: RouteGeom(shape, stops).also { d.geom = it }
    val seen = HashSet<String>()
    d.buses.value.forEach { b ->
        val id = b.vehicleNo ?: return@forEach
        // 좌표가 없는 지역(경기 GBIS·전주시 API 등)은 버스가 있는 정류장 자리로 — 지도는 정류장 순번으로 시간에 따라 움직이는 추정으로 그림
        val p = if (b.lat != null && b.lng != null) LatLng(b.lat!!, b.lng!!) else stopPosition(b, stops) ?: return@forEach
        seen += id
        d.gps[id] = GpsTracker.next(d.gps[id], p, b.ord, geom, now, b.dataAtMs)
    }
    d.gps.keys.retainAll(seen)
}

/** 번호 비교용: 끝의 '번'은 빼고 (원주 앱 안 파일은 '52-1번', TAGO 는 '52-1') */
internal fun plainRouteNo(no: String): String = no.trim().removeSuffix("번").trim()

/** 번호로 TAGO 노선 찾기: 같은 번호 중 기점·종점 이름이 맞는 것, 없으면 첫 번째 */
private suspend fun resolveTagoRoute(repo: TagoRepository, d: BusDest.Route, db: StopDb): String? {
    val local = withContext(Dispatchers.IO) { db.routeById(d.routeId) } ?: return null
    val no = plainRouteNo(local.routeNo)
    val cands = (repo.routesByNo(d.cityCode, no) as? TagoResult.Success)?.data.orEmpty().filter { plainRouteNo(it.routeNo) == no }
    fun same(a: String?, b: String?) = !a.isNullOrBlank() && !b.isNullOrBlank() && (a.contains(b) || b.contains(a))
    return (cands.firstOrNull { same(it.startName, local.startName) && same(it.endName, local.endName) }
        ?: cands.firstOrNull { same(it.startName, local.startName) || same(it.endName, local.endName) }
        ?: cands.firstOrNull())?.routeId
}

/** 늦게 온 옛 데이터(정류장 순번이 줄어든 위치)는 직전 위치 유지 → 버스가 뒤로 가지 않음 */
private fun guard(d: BusDest.Route, fresh: List<BusLocation>): List<BusLocation> =
    StaleGuard.filter(d.buses.value, withIds(fresh), d.backOrd, d.stops.value.valueOrNull()?.size ?: 0)

/**
 * 차량 번호가 비어 있는 응답(TAGO 일부 도시)은 버스를 구분할 수 없어 한 대로 뭉치거나 지도에 안 그려졌음.
 * 정류장·순번으로 임시 번호("#…")를 붙여 여러 대가 따로 보이게 함. 차량 번호는 앞뒤 공백을 지움.
 */
internal fun withIds(list: List<BusLocation>): List<BusLocation> {
    val seen = HashMap<String, Int>()
    return list.map { b ->
        val v = b.vehicleNo?.trim()
        if (!v.isNullOrEmpty()) return@map if (v == b.vehicleNo) b else b.copy(vehicleNo = v)
        val base = "#${b.nodeId.orEmpty()}:${b.ord ?: ""}"
        val n = (seen[base] ?: 0) + 1
        seen[base] = n
        b.copy(vehicleNo = if (n > 1) "$base-$n" else base)
    }
}

/** 이번 응답에 없는 차량도 2회까지는 직전 위치로 유지 (TAGO 응답에서 가끔 빠짐) */
private fun mergeWithGrace(d: BusDest.Route, freshRaw: List<BusLocation>): List<BusLocation> {
    val fresh = withIds(freshRaw)
    fun key(b: BusLocation) = b.vehicleNo ?: "${b.nodeId}:${b.ord}"
    val now = fresh.associateBy(::key)
    now.keys.forEach { d.misses.remove(it) }
    val kept = d.buses.value.filter { old ->
        val k = key(old)
        if (k in now) return@filter false
        val n = (d.misses[k] ?: 0) + 1
        d.misses[k] = n
        n <= 2
    }
    d.misses.keys.retainAll(now.keys + kept.map(::key))
    return fresh + kept
}

private val busPosCache = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, List<Int>>>()
private const val BUS_POS_TTL_MS = 14_000L   // 정류장 화면은 15초마다 새로고침: 매번 새 위치로

/** 승차 알림용: 이 정류장의 도착 정보에서 지나간 버스를 빼고 위치로 바로잡은 목록. 못 받으면 null */
internal suspend fun liveArrivalsFor(repo: TagoRepository, stop: BusStop): List<BusArrival>? {
    val r = arrivalsFor(repo, stop) as? TagoResult.Success ?: return null
    return runCatching { dropPassedByPosition(repo, BusDest.Stop(stop), r.data) }.getOrDefault(r.data)
}
/**
 * 전국: 가까이(6정류장 전 이내) 뜬 노선별 첫 버스를 실시간 위치와 맞춰 본다. 앞쪽에 오는 버스가 없는데
 * 이미 정류장을 지나갔거나(도착 정보는 아직 "N정류장 전"인데) 정류장에 서 있으면 서울처럼 목록에서 뺀다
 * (도착 예측이 늦게 갱신돼 지나간 버스가 "3정류장 전 · 3분" 으로 남는 경우).
 * 위치로는 도착 정보보다 더 가까이 와 있으면 남은 정류장 수와 시간을 위치에 맞춘다 ([PassedByPosition.closer]).
 * 버스 위치는 지역마다 받는 곳이 달라서([busOrdsOnRoute]) 노선 정류장 목록의 정류장 ID 로 순번을 맞춘다.
 * 노선당 위치 조회가 한 번 늘어나므로 14초 동안 결과를 재사용한다. 해당하는 노선은 모두 봄 (예전엔 한도를 아끼려고 5개까지만)
 * (버스 위치는 30~60초마다 바뀜). 위치를 못 받거나 정류장이 노선에 여러 번 나오면 판단하지 않고 그대로 둔다.
 */
/**
 * 전주: 노선 기점에 아직 서 있는 버스([com.eunho.tagohub.data.OriginWait.markDeparting])에 다음 기점 출발까지 남은 초를 붙임
 * (전주시 노선 운행별 출발 시각, 주말은 주말 시각표). 도착 예정은 출발 시각 + 전주시가 준 소요 시간으로 (목록 순서도 그대로 맞음).
 * 2026-12-01 사용자: "기점에서 출발하는 버스는 기점 출발 시간 보고 몇 분 후 출발이라고 띄워"
 */
private suspend fun jeonjuDepartures(d: BusDest.Stop, list: List<BusArrival>): List<BusArrival> {
    if (list.none { com.eunho.tagohub.data.Jeonju.isJeonju(it.routeId) && it.atStop != null }) return list
    val starts = d.lastRoutes.orEmpty().associate { it.routeId to it.startName }
    val nowSec = LocalTime.now().toSecondOfDay()
    val day = com.eunho.tagohub.data.DayKind.today()
    return list.map { a ->
        if (!com.eunho.tagohub.data.Jeonju.isJeonju(a.routeId)) return@map a
        val m = com.eunho.tagohub.data.OriginWait.markDeparting(starts[a.routeId], listOf(a)).first()
        if (!m.departing) return@map a
        val courses = (Graph.jeonju.courses(a.routeId) as? TagoResult.Success)?.data.orEmpty()
        val schedule = if (day != com.eunho.tagohub.data.DayKind.Weekday) (Graph.jeonju.schedule(a.routeId) as? TagoResult.Success)?.data else null
        val mins = com.eunho.tagohub.data.JeonjuTimetable.startsFor(day, courses, schedule).map { it.minute }
        val wait = com.eunho.tagohub.data.OriginWait.nextDeparture(mins, nowSec) ?: return@map m
        m.copy(departInSec = wait, arrSeconds = wait + (a.arrSeconds ?: 0))
    }
}

private suspend fun dropPassedByPosition(repo: TagoRepository, d: BusDest.Stop, list: List<BusArrival>): List<BusArrival> {
    val firsts = list.filter { !it.scheduled && (it.prevStops ?: Int.MAX_VALUE) <= PassedByPosition.APPROACH_STOPS }
        .groupBy { it.routeId }.values.map { g -> g.minBy { it.arrSeconds ?: Int.MAX_VALUE } }
        .sortedBy { it.arrSeconds ?: Int.MAX_VALUE }
    if (firsts.isEmpty()) return list
    val city = runCatching { tagoCity(repo, d.stop) }.getOrDefault(d.stop.cityCode)
    val verdicts = coroutineScope {
        firsts.map { a ->
            async {
                runCatching {
                    val stops = routeStopsFor(repo, a.routeId, city)
                    val stopOrds = stops.filter { it.nodeId == d.stop.nodeId }.map { it.ord }
                    if (stopOrds.size != 1) return@runCatching null
                    val now = System.currentTimeMillis()
                    val busOrds = busPosCache[a.routeId]?.takeIf { now - it.first < BUS_POS_TTL_MS }?.second
                        ?: busOrdsOnRoute(repo, a.routeId, city, stops)?.also { busPosCache[a.routeId] = now to it }
                        ?: return@runCatching null
                    // 서울처럼: 지나간 버스, 도착 정보는 "3정류장 전"인데 이미 정류장에 서 있는 버스는 뺌 (null)
                    if (PassedByPosition.verdict(stopOrds, busOrds, a.prevStops) != PassedByPosition.Verdict.KEEP) return@runCatching a to null
                    // 위치로는 더 가까이 와 있으면 남은 정류장·시간을 위치에 맞춤 (도착 예측이 늦게 갱신될 때)
                    PassedByPosition.closer(stopOrds, busOrds, a.prevStops, a.arrSeconds)
                        ?.let { (k, sec) -> a to a.copy(prevStops = k, arrSeconds = sec ?: a.arrSeconds, atStop = null) }
                }.getOrNull()
            }
        }.awaitAll().filterNotNull()
    }
    if (verdicts.isEmpty()) return list
    return list.mapNotNull { x ->
        val hit = verdicts.firstOrNull { it.first === x } ?: return@mapNotNull x
        hit.second
    }
}

/**
 * 노선에서 운행 중인 버스들이 있는 정류장 순번 ([stops] 기준). 버스의 정류장 ID 가 목록에 있으면 그 순번을 쓰고
 * (지역 API 와 앱 안 노선 데이터의 순번 체계가 다를 수 있어서), 없으면 받은 순번 그대로. 못 받으면 null.
 */
private suspend fun busOrdsOnRoute(repo: TagoRepository, routeId: String, cityCode: String, stops: List<RouteStop>): List<Int>? {
    val buses: List<BusLocation> = when {
        Gyeonggi.isGyeonggi(routeId) -> (Graph.gyeonggi.buses(routeId) as? TagoResult.Success)?.data
        Jeju.isJeju(routeId) -> (Graph.jeju.buses(routeId, stops) as? TagoResult.Success)?.data
        Jeonju.isJeonju(routeId) -> (Graph.jeonju.positions(routeId) as? TagoResult.Success)?.data?.let { JeonjuMappers.buses(it) { null } }
        SeoulBus.isSeoul(routeId) -> (Graph.seoulBus.buses(routeId) as? TagoResult.Success)?.data
        routeId.startsWith(DAEJEON_ROUTE) -> (Graph.regionalBus.daejeonBuses(routeId, stops) as? TagoResult.Success)?.data?.takeIf { it.isNotEmpty() }
            ?: (repo.busLocations(cityCode, routeId) as? TagoResult.Success)?.data
        else -> {
            // 앱에 넣어둔 노선 중 실시간이 없거나 번호로 따로 찾아야 하는 노선(세종·원주·포항)은 판단하지 않음
            val mode = StopDb.peek()?.let { db -> withContext(Dispatchers.IO) { db.routeRealtime(routeId) } }
            if (mode == "none" || mode == "resolve") null else (repo.busLocations(cityCode, routeId) as? TagoResult.Success)?.data
        }
    } ?: return null
    val ordOf = stops.groupBy { it.nodeId }.mapValues { e -> e.value.map { it.ord } }
    return buses.mapNotNull { b ->
        val cands = b.nodeId?.let { ordOf[it] }
        if (cands.isNullOrEmpty()) b.ord else cands.minBy { kotlin.math.abs(it - (b.ord ?: it)) }
    }
}

private val companyCache = java.util.concurrent.ConcurrentHashMap<String, String>()

/**
 * 노선의 운수회사. 서울시·경기 노선 정보 API 에만 있어서 그 지역만 (앱 안 노선 데이터에는 없음).
 * 노선마다 한 번만 묻고 기억한다. 모르면 null.
 */
internal suspend fun routeCompany(routeId: String): String? {
    companyCache[routeId]?.let { return it.ifEmpty { null } }
    val name = runCatching {
        when {
            SeoulBus.isSeoul(routeId) -> (Graph.seoulBus.routeInfo(routeId) as? TagoResult.Success)?.data?.company
            Gyeonggi.isGyeonggi(routeId) -> (Graph.gyeonggi.routeInfo(routeId) as? TagoResult.Success)?.data?.company
            else -> null
        }
    }.getOrNull()
    companyCache[routeId] = name.orEmpty()
    return name
}
