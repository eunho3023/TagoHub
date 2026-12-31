package com.eunho.tagohub.ui.bus

import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.naturalOrder
import com.eunho.tagohub.core.toLoad
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.PassedByPosition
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
import com.eunho.tagohub.data.Tsbis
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

/**
 * 버스 위치를 새로 못 받아 전에 받은 위치를 보여 주는 중이면 안내 한 줄 (웹 bus.js 의 「n분 전에 받은 위치」와 같음, 2026-12-20).
 * 노선 화면은 10~15초마다 다시 받으므로 1분이 넘으면 연결이 끊긴 것으로 봄. 버스가 없거나 아직 한 번도 못 받았으면 null.
 */
internal fun staleBusNote(at: LocalTime?, now: LocalTime, hasBuses: Boolean): String? {
    if (at == null || !hasBuses) return null
    val sec = Math.floorMod(java.time.Duration.between(at, now).seconds, 86_400L)
    // 화면 시계는 10초마다 바뀌어 방금 받은 시각이 시계보다 몇 초 앞설 수 있음 → 하루 전 자료로 잘못 셌음 (2026-12-22)
    if (sec < STALE_BUS_SEC || sec > 86_400L - STALE_BUS_SEC) return null
    val min = sec / 60
    return if (min >= 10) "연결이 불안정해요 · 10분 넘게 새 위치를 못 받았어요" else "연결이 불안정해요 · ${min}분 전에 받은 위치예요 (다시 받는 중)"
}

/** 기관이 위치 자료를 만든 지 1분이 넘었으면 "3분 전 위치예요" (가장 새 버스 기준). 자료 시각을 모르거나 새 자료면 null. [clock] 은 화면 시계(10초마다): 다시 세게 */
internal fun oldDataNote(buses: List<BusLocation>, clock: LocalTime, now: Long = System.currentTimeMillis()): String? =
    com.eunho.tagohub.data.LiveBadge.vehicleNote(false, buses.mapNotNull { it.dataAtMs }.maxOrNull(), now)?.let { "${it}예요" }

/** 새 위치를 이만큼(초) 못 받으면 있던 버스를 지움 */
internal const val DROP_BUS_SEC = 600L

/** 노선 화면의 버스 수 자리: 받는 중 · 받지 못함 · 운행 종료(첫차 전)를 "0대"와 구별 (웹 bus.js status 와 같은 뜻) */
internal fun busCountText(count: Int, got: Boolean, failed: Boolean, first: String?, last: String?, nowMin: Int): String = when {
    count > 0 -> "운행 중 ${count}대"
    !got -> if (failed) "버스 위치를 받지 못했어요" else "버스 위치를 받는 중"
    else -> com.eunho.tagohub.data.NoLiveText.describe(first, last, null, nowMin)?.takeIf { it.main == "운행 종료" }?.let { "운행 종료 · ${it.sub}" } ?: "지금 운행 중인 버스가 없어요"
}

/** 버스 위치가 이만큼 오래되면 "연결이 불안정해요" (초) */
internal const val STALE_BUS_SEC = 60L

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
        /** 서버에 마지막으로 물어 답을 받은 때 ms (정보가 직전과 같아도 바뀜 → 화면의 "실시간 · 20초 전") */
        val checked = MutableStateFlow<Long?>(null)
        /** 실시간 버스가 없는 노선의 이 정류장 시각: 노선 id → (분 목록, 공식 출발 시각으로 낸 것인지). 없으면 아직 받는 중, 빈 목록이면 모름. [plansDay] 가 바뀌면 다시 */
        val plans = MutableStateFlow<Map<String, Pair<List<Int>, Boolean>>>(emptyMap())
        internal val plansAsked = HashSet<String>()
        internal var plansDay: com.eunho.tagohub.data.DayKind? = null

        internal var lastArrivals: List<BusArrival>? = null

        /** 같은 자리의 다른 시군 정류장과 그 도착정보·경유노선 */
        internal var companions: List<BusStop>? = preset
        internal val compArrivals = HashMap<String, List<BusArrival>>()
        /** 이 정류장 버스를 물을 때 쓰는 시군 (임시 코드 TS… 정류장은 실제 시군: 진안 버스에 "전주"로 적히고 위치를 못 받았음) */
        internal var city: String = stop.cityCode
        internal val compRoutes = HashMap<String, List<BusRoute>>()
        internal val compEmpty = HashSet<String>()
        /** 도착 정보가 없는 노선을 버스 위치로 낸 도착: 노선 id → (받은 때 ms, 도착). 지도에 그리려고 받는 위치를 같이 씀 */
        internal val posArrivals = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, List<BusArrival>>>()
        /** 다른 시군 도착을 받은 시각: 화면은 [updated] 부터 세므로 그 차이만큼 맞춰 보임 ([shiftArrivals]) */
        internal val compAt = HashMap<String, LocalTime>()
        /** 버스가 서는 것으로 확인된 다른 시군 조회 대상. 새로고침해도 안 비움 → 다시 받는 동안에도 그 줄이 남음 */
        internal val compStops = LinkedHashMap<String, BusStop>()
        /** 정류장마다 실제로 조회할 대상 (TSB 정류장은 버스가 서는 시군마다 하나씩) */
        internal var entries: List<BusStop>? = null
        /** 경유노선은 바뀌지 않으니 한 번만 받는다 (새로고침이 빨라짐) */
        internal var lastRoutes: List<BusRoute>? = null
        internal var emptyStreak = 0
        /** 실시간 도착을 한 번이라도 보여 줬는지 (새로고침해도 안 비움) — 그 뒤로는 지역 도착을 끝까지 기다림 */
        internal var shownLive = false

        /** 도착 정보를 한 번이라도 받았는지 (새로고침해도 안 비움) */
        internal var gotOnce = false

        /**
         * 도착정보 위에 띄울 안내: 새로고침이 실패해 이전 정보를 보여주는 중일 때. (정상이면 null)
         */
        val note = MutableStateFlow<String?>(null)

        /** 새로고침을 누르면 처음 열 때와 같게 다시 받도록 실시간 정보 기억을 비움 (경유노선은 안 바뀌어서 그대로) */
        fun resetLive() {
            lastArrivals = null
            emptyStreak = 0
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
        /** 마지막에 위치를 받지 못했는지 */
        val failed = MutableStateFlow(false)

        /** 이 노선엔 버스가 없는데 다니고 있는 같은 번호의 다른 갈래 (노선, 버스 수). 구례 7-4 는 갈래가 셋 (사용자 신고 2026-12-30) */
        val siblings = MutableStateFlow<List<Pair<BusRoute, Int>>>(emptyList())
        internal var siblingsAt = 0L

        /** 화면에 연 노선이 아니라 정류장 지도에 버스를 그리려고 받는 것 (급하지 않은 추가 조회는 하지 않음) */
        internal var background = false

        /** 번호로 찾은 TAGO 노선 ID (세종·원주·포항처럼 앱 안 노선에 ID 가 없을 때) */
        internal var tagoId: String? = null

        /** 패널에서 보고 있는 방향 (0 = 기점→회차점, 1 = 회차점→끝). 지도에서는 이 방향 선이 진하게 */
        val dir = MutableStateFlow(0)
        /** 처음 열 때 방향을 정했는지 (정류장에서 열었으면 그 정류장 방향) */
        internal var dirChosen = false
        /** 도로 선을 받기 시작한 때의 정류장 자리 (같은 정류장으로 두 번 받지 않게) */
        internal var shapeFor: List<LatLng>? = null

        /** 도로 선형 (OSRM). 없으면 정류소 직선 */
        val shape = MutableStateFlow<List<LatLng>?>(null)


        /**
         * 차량별 실시간 GPS 이동: 직전 위치(from) → 새 위치(to), 새 위치를 받은 시각(at).
         * 위치가 8m 안에서 그대로면 갱신하지 않음 → 지도에서도 그 자리에 멈춰 있음 (신호·정체·정차)
         */
        val gps = HashMap<String, GpsTracker.State>()

        /** 위치가 GPS 가 아니라 버스가 지난 정류장뿐인 노선 (웹 배지 「정류장 기준」) */
        val byStop = MutableStateFlow(false)
        /** GPS 자리를 한 번이라도 봤는지: 한 대가 마침 정류장에 서 있다고 [byStop] 이 되지 않게 */
        internal var gpsSeen = false

        /** 노선 모양·정류장으로 GPS 진행 거리 계산 (모양이 늦게 오면 다시 만듦) */
        internal var geom: RouteGeom? = null



        /** 노선 정류장 순번 → (첫차, 막차) 예상 도착 시각(분). 전주 노선만 */
        val stopTimes = MutableStateFlow<Map<Int, Pair<Int, Int>>>(emptyMap())

        /** 오늘 기점 출발 시각(분)과, 첫차 시각만 아는지 (기점에 서 있는 버스의 출발 대기 시간: RouteLive.originWaitSec) */
        val originDeps = MutableStateFlow<Pair<List<Int>, Boolean>?>(null)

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
 * 버스 도착정보: 지역(시·도) API 가 있으면 그것을 먼저, 못 받거나 비었을 때만 TAGO (2026-12-07 사용자: "각 지역 api 있으면 그걸로").
 * - 서울: 서울시 API (TAGO 에 없음, 정류장 번호로)
 * - 경기 GBIS·전주시·제주 BIS·부산 BIMS·울산·광주·대전 BIS·여수: 지역 API 먼저 ([ArrivalMerge.preferLocal]).
 *   같은 정류장·같은 순간에 비교하면 지역 자료가 TAGO 보다 1~2분 새롭고 버스도 더 많았음 (2026-11-16·17 실측).
 *   부산·광주·여수는 예전엔 TAGO 시간에 지역 API 의 방면만 붙였는데(지역 자료가 분 단위라서) 이제 지역 자료를 그대로 씀
 * - 그 밖(인천·대구·창원 등 지역 API 를 쓸 수 없는 곳): TAGO
 * - [quickMs] 를 주면(화면을 처음 열 때) 지역 도착이 그 안에 안 오면 TAGO 를 먼저 씀
 *   (전주시 서버가 가끔 6~7초 걸려 첫 화면이 비어 있었음). 다음 새로고침부터는 지역 도착을 끝까지 기다림
 */
/** 대전 노선 ID 접두사 (TAGO 와 같은 번호): 버스 위치를 대전 BIS 에서 먼저 받음 */
private const val DAEJEON_ROUTE = "DJB"

/** 이 정류장의 지역 API 도착 (지역 API 가 없는 곳이면 null) */
private fun localArrivals(s: BusStop): (suspend () -> TagoResult<List<BusArrival>>)? {
    // 부산·울산·광주·여수·대전 (울산은 TAGO ID 가 경기와 같은 GGB 접두사였던 적이 있어 경기보다 먼저 확인)
    val regional = com.eunho.tagohub.data.RegionalBus.of(s)
    return when {
        regional != null -> { { Graph.regionalBus.arrivals(regional) } }
        Jeonju.isJeonju(s.nodeId) -> { { Graph.jeonju.arrivals(s.nodeId) } }
        Jeju.isJeju(s.nodeId) -> { { Graph.jeju.arrivals(s.nodeId) } }
        Gyeonggi.isGyeonggi(s.nodeId) -> { { Graph.gyeonggi.arrivals(s.nodeId) } }
        else -> null
    }
}

internal suspend fun arrivalsFor(repo: TagoRepository, s: BusStop, quickMs: Long? = null, claimMax: Int = PassedByPosition.CLAIM_MAX, farMs: Long = 0): TagoResult<List<BusArrival>> {
    val r = arrivalsRaw(repo, s, quickMs, farMs).let { if (it is TagoResult.Success) TagoResult.Success(fixByPosition(repo, s, it.data, claimMax, 1_300)) else it }
    // 전주: TAGO 가 먼저 오면 간선(4000·6001 등 4자리)도 "일반버스"라 홈 카드 색이 정류장 화면(전주시 API, 간선 파랑)과 달랐음
    return if (Jeonju.isJeonju(s.nodeId) && r is TagoResult.Success) TagoResult.Success(r.data.map(JeonjuMappers::normalizeType)) else r
}

/** 방금 받은 버스 순번 (노선 → 받은 때, 순번들): 같은 노선이 여러 정류장·카드에 있어도 한 번만 물음 */
private val busOrdsMemo = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, List<Int>>>()
private val busOrdsAsking = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.Deferred<List<Int>>>()
private const val BUS_ORDS_MS = 12_000L
/** 공공데이터포털이 3~9초 걸릴 때가 있어(2026-12-27 청주) 늦으면 이만큼 안의 지난 위치로 고치고, 늦게 온 것은 다음 새로고침에 씀 */
private const val BUS_ORDS_KEEP_MS = 45_000L
/** 화면이 기다리지 않아도 묻던 위치는 끝까지 받음 */
private val busOrdsScope = CoroutineScope(kotlinx.coroutines.SupervisorJob() + Dispatchers.IO)

/**
 * 도착 예측이 버스 위치보다 늦는 지역([PassedByPosition.lagging])만: 이미 지나간 버스를 빼고 더 가까이 온 버스는 줄임 (웹 fixByPosition 과 같음).
 * [waitMs] 안에 위치를 못 받으면 받은 그대로
 */
private suspend fun fixByPosition(repo: TagoRepository, s: BusStop, list: List<BusArrival>, claimMax: Int, waitMs: Long): List<BusArrival> {
    val firsts = PassedByPosition.firsts(list, claimMax)
    if (firsts.isEmpty()) return list
    val ords = java.util.concurrent.ConcurrentHashMap<String, Pair<List<Int>, List<Int>>>()
    // 다 못 받아도 받은 노선까지는 고침 (노선 정류장을 처음 받는 때까지 넉넉히)
    kotlinx.coroutines.withTimeoutOrNull(waitMs + 500) {
        val city = tagoCity(repo, s)
        firsts.map { a -> async {
            try {
                val stops = routeStopsFor(repo, a.routeId, city)
                val mine = stops.filter { com.eunho.tagohub.data.TagoIds.current(it.nodeId) == com.eunho.tagohub.data.TagoIds.current(s.nodeId) }.map { it.ord }
                if (mine.size == 1) ords[a.routeId] = mine to busOrds(repo, a.routeId, city, stops, waitMs)
            } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { /* 모르면 그대로 */ }
        } }.awaitAll()
    }
    return if (ords.isEmpty()) list else PassedByPosition.fix(list, claimMax, ords)
}

private suspend fun busOrds(repo: TagoRepository, routeId: String, city: String, stops: List<RouteStop>, waitMs: Long): List<Int> {
    val had = busOrdsMemo[routeId]
    val age = had?.let { System.currentTimeMillis() - it.first } ?: Long.MAX_VALUE
    if (had != null && age < BUS_ORDS_MS) return had.second
    val job = busOrdsAsking.computeIfAbsent(routeId) {
        busOrdsScope.async { try { askBusOrds(repo, routeId, city, stops) } catch (e: Exception) { emptyList() } finally { busOrdsAsking.remove(routeId) } }
    }
    return kotlinx.coroutines.withTimeoutOrNull(waitMs) { job.await() }?.takeIf { it.isNotEmpty() } ?: had?.second?.takeIf { age < BUS_ORDS_KEEP_MS }.orEmpty()
}

/** 노선 버스 위치: 교통안전공단 노선은 공단 자료, 그 밖이거나 못 받으면 TAGO */
internal suspend fun routeBuses(repo: TagoRepository, city: String, routeId: String, stops: List<RouteStop>): TagoResult<List<BusLocation>> {
    if (Tsbis.isTsbis(routeId)) Graph.tsbis.buses(routeId, stops).let { if (it is TagoResult.Success) return it }
    return repo.busLocations(realCity(city, routeId), routeId)
}

/** 뒤에서 받아 둔 TAGO 답 ([got] = 받은 때, 못 받았으면 0. [at] = 마지막으로 물은 것이 끝난 때) */
private class Held<T>(val list: List<T>, val got: Long, val at: Long)
private val tsbFar = java.util.concurrent.ConcurrentHashMap<String, Held<BusArrival>>()
private val tsbTago = java.util.concurrent.ConcurrentHashMap<String, Held<BusLocation>>()
private val heldAsking = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.Job>()
private const val HELD_ASK_MS = 25_000L
private const val FAR_KEEP_MS = 120_000L
private const val TSB_TAGO_KEEP_MS = 40_000L

/** [HELD_ASK_MS] 가 지났으면 [ask] 를 화면과 따로 시작 (같은 것을 겹쳐 묻지 않음). 묻는 중이면 그 일 */
private fun <T> refreshHeld(kind: String, map: java.util.concurrent.ConcurrentHashMap<String, Held<T>>, key: String, ask: suspend () -> TagoResult<List<T>>): kotlinx.coroutines.Job? {
    val had = map[key]
    val job = heldAsking[kind + key]
    if (job != null) return job
    if (had != null && System.currentTimeMillis() - had.at < HELD_ASK_MS) return null
    return heldAsking.computeIfAbsent(kind + key) {
        busOrdsScope.launch {
            try {
                val r = runCatching { ask() }.getOrNull()
                val now = System.currentTimeMillis()
                map[key] = if (r is TagoResult.Success) Held(r.data, now, now) else Held(had?.list.orEmpty(), had?.got ?: 0, now)
                if (map.size > 100) map.values.removeIf { now - it.at > FAR_KEEP_MS }
            } finally { heldAsking.remove(kind + key) }
        }
    }
}

/**
 * 교통안전공단 정류장 도착: 공단 자료를 바로, TAGO 에만 있는 먼 버스는 뒤에서 받아 다음 새로고침부터 더함 (웹 arrivals 와 같음).
 * 공단에 오는 버스가 하나도 없으면 처음 한 번 TAGO 를 3초까지, 한 번만 묻는 길찾기는 [farMs] 까지 기다림. 공단 자료를 못 받으면 null
 */
private suspend fun tsbArrivals(repo: TagoRepository, s: BusStop, farMs: Long): TagoResult<List<BusArrival>>? {
    if (!Tsbis.isTsbis(s.nodeId)) return null
    val db = StopDb.peek() ?: return null
    if (!withContext(Dispatchers.IO) { db.tsbOnly(s.nodeId) }) return null
    val near = (Graph.tsbis.arrivals(s.nodeId) as? TagoResult.Success)?.data ?: return null
    val city = tagoCity(repo, s)
    val key = "$city|${s.nodeId}"
    val job = refreshHeld("far:", tsbFar, key) { held(s, repo.stopArrivals(city, s.nodeId)) }
    val wait = maxOf(farMs, if (near.isEmpty()) QUICK_LOCAL_MS else 0L)
    if (wait > 0 && System.currentTimeMillis() - (tsbFar[key]?.got ?: 0L) > FAR_KEEP_MS) kotlinx.coroutines.withTimeoutOrNull(wait) { job?.join() }
    val age = System.currentTimeMillis() - (tsbFar[key]?.got ?: 0L)
    val far = if (age <= FAR_KEEP_MS) Tsbis.farOnly(near, tsbFar[key]?.list.orEmpty(), (age / 1000).toInt()) else emptyList()
    return TagoResult.Success((near + far).sortedBy { it.arrSeconds ?: Int.MAX_VALUE })
}

private suspend fun askBusOrds(repo: TagoRepository, routeId: String, city: String, stops: List<RouteStop>): List<Int> {
    val buses = if (Jeonju.isJeonju(routeId)) (Graph.jeonju.positions(routeId) as? TagoResult.Success)?.data?.let { rows -> JeonjuMappers.buses(rows) { null } }
        else (routeBuses(repo, city, routeId, stops) as? TagoResult.Success)?.data
    // 순번은 정류장 ID 로 (자료마다 순번을 세는 법이 다를 수 있음)
    val ordOf = stops.associate { it.nodeId to it.ord }
    val out = buses?.mapNotNull { b -> b.nodeId?.let { ordOf[it] } ?: b.ord } ?: return emptyList()
    val now = System.currentTimeMillis()
    if (busOrdsMemo.size > 200) busOrdsMemo.values.removeIf { now - it.first > BUS_ORDS_KEEP_MS }
    busOrdsMemo[routeId] = now to out
    return out
}

/** 새 정보 없이 같은 값이 다시 온 줄은 이어 셈 ([com.eunho.tagohub.data.RepeatClock]). 전주·교통안전공단은 받을 때 이미 셈 */
private fun held(s: BusStop, r: TagoResult<List<BusArrival>>): TagoResult<List<BusArrival>> =
    if (r is TagoResult.Success) TagoResult.Success(com.eunho.tagohub.data.RepeatClock.hold(r.data, s.nodeId)) else r

private suspend fun arrivalsRaw(repo: TagoRepository, s: BusStop, quickMs: Long?, farMs: Long): TagoResult<List<BusArrival>> {
    if (SeoulBus.isSeoul(s.nodeId)) return s.nodeNo?.let { held(s, Graph.seoulBus.arrivals(it)) } ?: TagoResult.Success(emptyList())
    tsbArrivals(repo, s, farMs)?.let { return it }
    val fetchLocal = localArrivals(s) ?: return held(s, repo.stopArrivals(tagoCity(repo, s), s.nodeId))
    if (com.eunho.tagohub.data.ArrivalMerge.localOnly(s.nodeId)) return fetchLocal()
    return kotlinx.coroutines.coroutineScope {
        val localJob = async { runCatching { held(s, fetchLocal()) }.getOrNull() }
        if (quickMs != null) kotlinx.coroutines.withTimeoutOrNull(quickMs) { localJob.join() }
        if (!localJob.isCompleted) {
            val tago = held(s, repo.stopArrivals(tagoCity(repo, s), s.nodeId))
            if ((tago as? TagoResult.Success)?.data?.isNotEmpty() == true) {
                localJob.cancel()
                return@coroutineScope tago
            }
        }
        val local = localJob.await()
        if ((local as? TagoResult.Success)?.data?.isNotEmpty() == true) com.eunho.tagohub.data.ArrivalMerge.preferLocal(local, TagoResult.Success(emptyList()))
        else com.eunho.tagohub.data.ArrivalMerge.preferLocal(local, held(s, repo.stopArrivals(tagoCity(repo, s), s.nodeId)))
    }
}

/**
 * TAGO 요청용 도시코드. 교통안전공단 정류장 중 별도 코드(TS…)로 넣은 것(전주시 안 등)은
 * TAGO 주변 정류장에서 같은 정류장을 찾아 실제 도시코드를 쓰고, 없으면 이름으로 맞춘 대응표.
 */
private val cityResolved = java.util.concurrent.ConcurrentHashMap<String, String>()

internal suspend fun tagoCity(repo: TagoRepository, s: BusStop): String {
    if (!s.cityCode.startsWith("TS") && !s.nodeId.startsWith("TSB")) return s.cityCode
    val key = s.nodeId + "|" + s.cityCode
    cityResolved[key]?.let { return it }
    // 앱 안 데이터만: 이 정류장에 서는 노선의 시군 → 이름으로 맞춘 대응표 → 가장 가까운 TSB 시군
    val db = StopDb.peek()
    val real = db?.let { withContext(Dispatchers.IO) { runCatching { it.citiesAt(s.nodeId) }.getOrNull() } }.orEmpty()
    if (real.isNotEmpty()) return (s.cityCode.takeIf { it in real } ?: real.first()).also { cityResolved[key] = it }
    if (!s.cityCode.startsWith("TS")) return s.cityCode
    val lat = s.lat
    val lng = s.lng
    val byName = db?.let { withContext(Dispatchers.IO) { it.tagoCity(s.cityCode) } }
    val nearest = if (byName == null && db != null && lat != null && lng != null) {
        withContext(Dispatchers.IO) { db.nearbyTsbCities(lat, lng, 1) }.firstOrNull()
    } else null
    val code: String = byName ?: nearest ?: s.cityCode
    if (db != null) cityResolved[key] = code   // 자료를 아직 못 연 때의 답은 기억하지 않음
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

/** 이동 직접 넣기의 정류장: 노선 화면([loadRouteData])처럼 개편된 경기 노선은 지금 것으로, 서울 노선은 회차 정류장에서 방면을 나눔 */
internal suspend fun rideStopsFor(repo: TagoRepository, routeId: String, cityCode: String): List<RouteStop> {
    val stops = routeStopsFor(repo, routeId, cityCode)
    if (Gyeonggi.isGyeonggi(routeId) && stops.isNotEmpty()) {
        val info = cachedInfo(routeId) { (Graph.gyeonggi.routeInfo(routeId) as? TagoResult.Success)?.data }
        if (!GyeonggiRouteBook.sameStop(stops.first().name, info?.startName))
            return cachedStops(routeId) { (Graph.gyeonggi.routeStops(routeId) as? TagoResult.Success)?.data }?.takeIf { it.isNotEmpty() } ?: stops
    }
    return if (SeoulBus.isSeoul(routeId) && stops.isNotEmpty() && stops.all { it.upDown.isNullOrBlank() }) com.eunho.tagohub.data.RouteDirections.markTurn(stops, Graph.seoulBus.turnStation(routeId)) else stops
}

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

/** TSB 정류장 → 버스가 서는 시군 코드 (앱이 켜져 있는 동안 기억. 버스가 안 서는 시군은 저장되지 않아 정류장을 열 때마다 다 다시 물었음) */
private val tsbCityMemo = java.util.concurrent.ConcurrentHashMap<String, List<String>>()

/**
 * TSB(교통안전공단) 정류장은 노선을 운영하는 시군의 도시코드로 조회해야 그 시군 버스가 나온다.
 * 한 정류장에 여러 시군 버스가 서면(예: 기린대로 병무청에 임실 농어촌버스 752·203) 시군마다 따로 조회해야 해서
 * 후보 도시코드(TAGO 주변 정류장의 코드, 이름 대응표, 근처 TSB 시군)를 경유노선으로 확인하고, 노선이 나오는 시군을 모두 쓴다.
 * 확인되는 시군마다 바로 [onFound] (가장 늦은 시군을 기다리지 않음). 돌려주는 것은 (조회 대상, 모든 후보를 확인했는지)
 */
private suspend fun tsbTargets(repo: TagoRepository, s: BusStop, db: StopDb?, onFound: (BusStop) -> Unit): Pair<List<BusStop>, Boolean> {
    tsbCityMemo[s.nodeId]?.let { codes -> return codes.map { s.copy(cityCode = it) }.onEach(onFound) to true }
    // 앱 안 노선 자료에 이 정류장 노선이 있으면 그 시군들로 바로 (서버에 후보마다 물어보지 않음 → 다른 시군 줄이 늦게 뜨지 않음)
    val real = db?.let { withContext(Dispatchers.IO) { runCatching { it.citiesAt(s.nodeId) }.getOrNull() } }.orEmpty()
    if (real.isNotEmpty()) {
        tsbCityMemo[s.nodeId] = real
        return real.map { s.copy(cityCode = it) }.onEach(onFound) to true
    }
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
            async {
                val r = cachedRoutes("${s.nodeId}_$code") { repo.stopRoutes(code, s.nodeId) }
                val has = (r as? TagoResult.Success)?.data.orEmpty().isNotEmpty()
                if (has) onFound(s.copy(cityCode = code))
                Triple(code, has, r is TagoResult.Success)
            }
        }.awaitAll()
    }
    val all = probed.all { it.third }
    val ok = probed.filter { it.second }.map { it.first }
    if (ok.isNotEmpty()) {
        if (all) tsbCityMemo[s.nodeId] = ok
        return ok.map { s.copy(cityCode = it) } to all
    }
    return listOf(s.copy(cityCode = cands.firstOrNull() ?: s.cityCode)).onEach(onFound) to all
}

/** [sec] 초 먼저(음수면 나중에) 받은 도착을 지금 기준으로. 0 아래로도 → 떠난 버스는 목록 규칙이 뺌 */
internal fun shiftArrivals(list: List<BusArrival>, sec: Int): List<BusArrival> =
    if (sec == 0) list else list.map { a -> a.copy(arrSeconds = a.leftSec(sec), departInSec = a.departInSec?.minus(sec)) }

/**
 * 정류장 줄: 이 정류장 노선 [main] + 같은 자리 다른 시군 정류장 노선 [others] (같은 번호가 이미 있으면 뺌), 빨리 오는 순
 */
internal fun boardRows(main: List<StopRouteRow>, others: List<StopRouteRow>): List<StopRouteRow> {
    val live = others.filter { it.arrivals.isNotEmpty() }
    // 이 정류장 줄은 비었는데 다른 시군 답에 도착이 있으면 그 줄로 (예전엔 도착이 있는 줄을 빼고 빈 줄을 남겨 "운행 종료"로 보였음)
    val own = main.map { m -> if (m.arrivals.isNotEmpty()) live.firstOrNull { it.routeId == m.routeId && it.arrivals.size > m.arrivals.size } ?: m else live.firstOrNull { it.routeId == m.routeId } ?: live.firstOrNull { it.routeNo == m.routeNo } ?: m }.distinctBy { it.routeId }
    val nos = own.map { it.routeNo }.toSet()
    // 같은 노선이 여러 시군 답에 있으면 도착이 있는 쪽 한 줄만
    return (own + (live + others).filter { it.routeNo !in nos }.distinctBy { it.routeId }).sortedWith(stopRowOrder)
}

/** 버스 위치로 낸 도착을 이만큼 새로 못 받으면 안 씀 */
private const val POS_KEEP_MS = 60_000L

/**
 * 도착 정보가 없는 줄을 버스 위치로 낸 도착([pos] 노선 id →)으로 채움. 도착이 온 줄은 받은 그대로.
 * 하루 한 번 13:40 에 떠난 진안67 이 달려오고 있는데 정류장에는 "운행 종료 · 내일 13:40"으로 나왔음 (2026-12-24).
 * 같은 번호의 다른 갈래에 실제 도착이 있으면 그 버스일 수 있어 채우지 않음
 */
internal fun withPositions(rows: List<StopRouteRow>, pos: Map<String, List<BusArrival>>): List<StopRouteRow> {
    if (pos.isEmpty()) return rows
    val live = rows.filter { it.arrivals.isNotEmpty() }.map { it.routeNo }.toSet()
    return rows.map { r ->
        val a = if (r.arrivals.isEmpty() && r.routeNo !in live) pos[r.routeId].orEmpty() else emptyList()
        if (a.isEmpty()) r else r.copy(arrivals = a, ended = false)
    }.sortedWith(stopRowOrder)
}

/**
 * 지금까지 받은 것으로 정류장 줄을 그림. 언제 불러도 다른 시군 줄이 함께 들어감
 * (예전엔 새로고침마다 이 정류장 노선만 먼저 그려 진안 버스가 지워졌다가 몇 초 뒤 다시 떴음, 사용자 신고 2026-12-24 전주역)
 */
internal fun publishBoard(d: BusDest.Stop, db: StopDb?) {
    // 줄마다 그 노선을 운영하는 시군으로 (한 정류장에 여러 시군 버스가 섬)
    fun List<StopRouteRow>.inCity(city: String, routes: List<BusRoute>?): List<StopRouteRow> {
        val of = routes.orEmpty().filter { it.routeId.startsWith("TSB") && it.cityCode.isNotBlank() && !it.cityCode.startsWith("TS") }.associate { it.routeId to it.cityCode }
        return map { r -> (of[r.routeId] ?: com.eunho.tagohub.data.Tsbis.cityOf(r.routeId) ?: city).let { c -> r.copy(cityCode = c, region = regionLabel(db, c)) } }
    }
    val main = mergeStopRows(d.lastArrivals.orEmpty(), d.lastRoutes.orEmpty(), stopName = d.stop.name)
        .inCity(d.city, d.lastRoutes)
    val base = d.updated.value
    val others = d.compStops.entries.flatMap { (key, c) ->
        val at = d.compAt[key]
        // 자정을 넘긴 차이는 하루를 빼서
        val gap = if (base == null || at == null) 0 else java.time.Duration.between(at, base).seconds.toInt().let { if (it < -43_200) it + 86_400 else if (it > 43_200) it - 86_400 else it }
        mergeStopRows(shiftArrivals(d.compArrivals[key].orEmpty(), gap), d.compRoutes[key].orEmpty(), stopName = d.stop.name)
            .inCity(c.cityCode, d.compRoutes[key])
    }
    val pos = d.posArrivals.filterValues { System.currentTimeMillis() - it.first < POS_KEEP_MS }.mapValues { (_, v) ->
        // 화면은 [updated] 부터 세므로 그 뒤에 받은 만큼 더함
        shiftArrivals(v.second, -(base?.let { java.time.Duration.between(it, LocalTime.now()).seconds.toInt() - ((System.currentTimeMillis() - v.first) / 1000).toInt() } ?: 0).coerceIn(-600, 600))
    }
    d.rows.value = Load.Ok(withPositions(boardRows(main, others), pos))
}

/** 같은 자리의 다른 시군 정류장: 이 정류장 도착과 함께 받기 시작하고, 시군마다 받는 대로 그림 */
private suspend fun loadCompanions(repo: TagoRepository, d: BusDest.Stop, db: StopDb?) = coroutineScope {
    // 내장 DB 로 못 찾은 것(파일에 없는 정류장)만 한 번 더 찾아 합친다
    if (!d.companionsSearched) {
        d.companionsSearched = true
        val found = findCompanions(repo, d.stop, db)
        d.companions = (d.companions.orEmpty() + found).distinctBy { it.nodeId }
    }
    val comps = d.companions.orEmpty()
    if (d.others.value != comps) d.others.value = comps
    fun load(c: BusStop) {
        launch {
            val key = entryKey(c)
            val a = async { arrivalsFor(repo, c) to LocalTime.now() }
            val r = if (d.compRoutes[key] == null) async { stopRoutesFor(repo, c) } else null
            (r?.await() as? TagoResult.Success)?.let { d.compRoutes[key] = it.data }
            val (got, at) = a.await()
            // 실패하거나 도착이 있다가 한 번 빈 답이 오면 직전 정보 유지 (이 정류장 도착의 emptyStreak 와 같음)
            (got as? TagoResult.Success)?.let {
                if (it.data.isEmpty() && !d.compArrivals[key].isNullOrEmpty() && d.compEmpty.add(key)) return@let
                if (it.data.isNotEmpty()) d.compEmpty.remove(key)
                d.compArrivals[key] = it.data; d.compAt[key] = at
            }
            d.compStops[key] = c
            // 이 정류장 도착을 아직 못 받았는데 화면에 지난 도착이 있으면 그대로 둠 (곧 같이 그려짐)
            if (d.lastArrivals != null || (d.lastRoutes != null && !d.shownLive)) publishBoard(d, db)
        }
    }
    d.entries?.let { list -> list.forEach(::load); return@coroutineScope }
    // 조회 대상: 자체 API 지역 정류장은 그대로, TSB 정류장은 버스가 서는 시군마다 하나씩.
    // 누른 정류장이 TSB 면, 그 정류장에 서는 다른 시군 버스도 (첫 시군은 이 정류장 도착으로 이미 조회)
    val own = if (!isApiRegion(d.stop) && d.stop.nodeId.startsWith("TSB")) tagoCity(repo, d.stop) else null
    val jobs = buildList {
        if (own != null) add(async { tsbTargets(repo, d.stop, db) { if (it.cityCode != own) load(it) }.let { (l, all) -> l.filter { it.cityCode != own } to all } })
        comps.forEach { c ->
            if (!isApiRegion(c) && c.nodeId.startsWith("TSB")) add(async { tsbTargets(repo, c, db, ::load) })
            else { load(c); add(async { listOf(c) to true }) }
        }
    }.awaitAll()
    // 확인 못 한 시군이 있으면 다음 새로고침 때 다시 확인
    if (jobs.all { it.second }) d.entries = jobs.flatMap { it.first }
}

internal suspend fun loadStopBoard(repo: TagoRepository, d: BusDest.Stop) = coroutineScope {
    if (!isApiRegion(d.stop)) d.city = tagoCity(repo, d.stop)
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
            if (d.rows.value is Load.Loading) d.rows.value = Load.Ok(mergeStopRows(emptyList(), quick, stopName = d.stop.name).map { it.copy(cityCode = d.city) })
        }
    }
    val db = StopDb.peek()
    val compJob = launch { loadCompanions(repo, d, db) }
    // 처음 열 때만 지역 도착이 3초 넘게 걸리면 TAGO 를 먼저 (지도 화면이 곧 다시 받아 지역 도착으로 바꿈).
    // 새로고침(이미 도착을 보여 줌)은 끝까지 기다림: 전엔 새로고침마다 전주시 서버가 늦으면 TAGO 로 바뀌어 버스·방면이 달라 보였음
    val arrJob = async { arrivalsFor(repo, d.stop, quickMs = if (!d.shownLive) QUICK_LOCAL_MS else null) }
    val routeJob = if (d.lastRoutes == null) async { stopRoutesFor(repo, d.stop) } else null
    val arr = arrJob.await()
    (routeJob?.await() as? TagoResult.Success)?.let { d.lastRoutes = it.data }

    when (arr) {
        is TagoResult.Success -> {
            if (arr.data.isNotEmpty()) d.shownLive = true
            // 서버가 직전과 똑같은 정보를 줘도 따로 알리지 않음 (예전 "정보가 직전과 같아요" 안내는 사용자 요청으로 뺌, 2026-12-17)
            val firstTime = !d.gotOnce
            d.gotOnce = true
            d.checked.value = System.currentTimeMillis()
            d.note.value = null
            if (arr.data.isNotEmpty() || d.emptyStreak >= 1 || d.lastArrivals.isNullOrEmpty()) {
                // 도착 예측이 위치보다 늦는 것을 잰 지역만 버스 위치로 고침 (arrivalsFor 안, [PassedByPosition.lagging]). 나머지는 받은 그대로. 예전엔 위치로 "지나간 버스"를 빼고
                // 남은 정류장을 줄였는데, 위치·도착 자료의 정류장 순번이 어긋나면 오는 버스가 빠졌음 (2026-12-07 사용자).
                // 받은 남은 시간·정류장 수를 그대로. 예전엔 늘어난 값을 3분까지 무시하고 줄어든 값을 유지했는데,
                // 버스가 신호·정체로 늦어져도 화면은 계속 줄어 실제보다 빨리 온다고 나왔음 (2026-12-07 사용자: 옛 앱이 더 정확).
                // 직전과 똑같은 값을 다시 준 버스는 받을 때 이미 이어 세어 있음 ([held], JeonjuClock)
                fun apply(got: List<BusArrival>) {
                    d.lastArrivals = got
                    d.updated.value = LocalTime.now()
                    publishBoard(d, db)
                }
                // 전주 기점에 서 있는 버스의 다음 출발 시각만 붙임 (2026-12-01 사용자 요청).
                // 처음엔 시간표가 늦으면 받은 도착부터 보이고, 새로고침 때는 기다렸다 한 번에 (출발 시각 글자가 깜빡이지 않게)
                val fixed = async { runCatching { jeonjuDepartures(d.stop.name, d.lastRoutes.orEmpty(), arr.data) }.getOrDefault(arr.data) }
                val soon = kotlinx.coroutines.withTimeoutOrNull(if (d.lastArrivals.isNullOrEmpty()) 300L else 4_000L) { fixed.await() }
                apply(soon ?: arr.data)
                // 출발 시각만 더해 바꿈: 세기 시작한 시각([BusDest.Stop.updated])은 그대로라 지난 초를 빼지 않음
                if (soon == null) {
                    d.lastArrivals = fixed.await()
                    publishBoard(d, db)
                }
                // 처음 열 때 위치가 늦으면 조금 더 기다려 지나간 버스를 뺌 (다음 새로고침까지 남지 않게)
                if (firstTime) d.lastArrivals?.let { l ->
                    val near = fixByPosition(repo, d.stop, l, PassedByPosition.CLAIM_MAX, 8_000)
                    if (near != l) { d.lastArrivals = near; publishBoard(d, db) }
                }
            } else publishBoard(d, db)
            d.emptyStreak = if (arr.data.isEmpty()) d.emptyStreak + 1 else 0
        }
        is TagoResult.Error -> {
            if (d.lastArrivals == null && d.lastRoutes == null) {
                compJob.cancel()
                d.rows.value = Load.Fail(arr.message)
                return@coroutineScope
            }
            // 실패했는데 이전 정보를 계속 보여주면 초만 줄어드는 것처럼 보이므로 이유를 알림
            d.note.value = "새로고침에 실패했어요 · ${arr.message.take(60)}"
            publishBoard(d, db)
        }
    }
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
            d.info.value = Load.Ok(k ?: cachedInfo(d.routeId) { (repo.routeInfo(realCity(d.cityCode, d.routeId), d.routeId) as? TagoResult.Success)?.data })
        }
        launch {
            if (d.stops.value !is Load.Ok) d.publishStops(Load.Loading)
            val st = cachedStops(d.routeId) { (repo.routeStops(realCity(d.cityCode, d.routeId), d.routeId) as? TagoResult.Success)?.data }
            d.publishStops(if (st != null) Load.Ok(st) else Load.Fail("노선 정류장을 받지 못했어요."))
        }
    }
}

/**
 * 버스 위치.
 * 전주: 전주시 API(정류장 단위, TAGO 보다 10~20초 빠름)가 먼저, 같은 정류장이면 TAGO GPS 를 붙임 — [jeonjuWithGps]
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

/**
 * TAGO 에 물을 도시코드. 교통안전공단 정류장의 임시 코드(전주시덕진구 TS306 등)로 연 노선은 그 노선의 시군으로:
 * TS 코드로는 버스 위치·노선 정보를 하나도 못 받았음 (2026-12-24)
 */
internal suspend fun realCity(cityCode: String, routeId: String): String {
    if (!cityCode.startsWith("TS") && !routeId.startsWith("TSB")) return cityCode
    val db = StopDb.peek() ?: return cityCode
    return withContext(Dispatchers.IO) { runCatching { db.routeById(routeId)?.cityCode?.takeIf { it.isNotBlank() && !it.startsWith("TS") } ?: db.tagoCity(cityCode) }.getOrNull() } ?: cityCode
}

/** 같은 번호의 다른 갈래 중 버스가 다니는 것 (교통안전공단 노선에 버스가 없을 때, 1분마다. 웹 siblingBuses 와 같음) */
private suspend fun findSiblings(d: BusDest.Route) {
    if (d.background || !Tsbis.isTsbis(d.routeId)) return
    if (d.buses.value.isNotEmpty() || d.updated.value == null) { d.siblings.value = emptyList(); d.siblingsAt = 0; return }
    val now = System.currentTimeMillis()
    if (now - d.siblingsAt < 60_000) return
    d.siblingsAt = now
    val db = StopDb.peek() ?: return
    val city = Tsbis.cityOf(d.routeId) ?: return
    val routes = withContext(Dispatchers.IO) { db.tsbSiblings(city, d.routeNo, d.routeId).mapNotNull { db.routeById(it) } }
    val found = coroutineScope {
        routes.map { r -> async { r to ((Graph.tsbis.buses(r.routeId, emptyList()) as? TagoResult.Success)?.data?.size ?: 0) } }.awaitAll()
    }.filter { it.second > 0 }
    // 묻는 사이 이 노선에 버스가 나타났으면 알리지 않음
    d.siblings.value = if (d.buses.value.isEmpty()) found else emptyList()
}

internal suspend fun refreshBusData(repo: TagoRepository, d: BusDest.Route) {
    val before = d.updated.value
    fetchBusData(repo, d)
    d.failed.value = d.updated.value === before
    // 10분 넘게 새 위치를 못 받으면 지움: 이미 지나간 버스를 지금 자리처럼 보이지 않게 (웹 bus.js 와 같음, 2026-12-30)
    if (d.failed.value && before != null && java.time.Duration.between(before, LocalTime.now()).seconds.let { Math.floorMod(it, 86_400L) } > DROP_BUS_SEC) {
        d.buses.value = emptyList(); d.updated.value = null
    }
    // 같은 번호 노선(기점·종점이 다른 변형)이 버스 위치를 공유하는 지역이 있어서(전주: 변형마다 같은 버스가 옴, 번호로 TAGO 노선을 고르는 세종·원주·포항),
    // 운행 시각이 지난 변형 노선에는 다른 변형의 버스가 잡힘 → 그 노선의 운행 시각 밖이면 버스를 비움
    if (d.buses.value.isNotEmpty() && !variantRunning(d)) d.buses.value = emptyList()
    if (!d.background && Tsbis.isTsbis(d.routeId)) busOrdsScope.launch { runCatching { findSiblings(d) } }
    // 버스가 정류장을 옮겨 간 실제 시간으로 이 노선의 도로 상황(평소 대비 느림/빠름)을 갱신
    val buses = d.buses.value
    // 정류장 목록을 못 받았으면 어느 쪽인지 모름 → 적지 않음
    val known = d.stops.value.valueOrNull().orEmpty()
    if (!d.gpsSeen) d.gpsSeen = known.isNotEmpty() && buses.any { com.eunho.tagohub.data.BusSource.gps(it, known) }
    d.byStop.value = known.isNotEmpty() && buses.isNotEmpty() && !d.gpsSeen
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
        // 전주시 API 는 정류장 순번·저상 여부만 (GPS 없음), TAGO 버스위치는 GPS 를 주지만 10~20초 늦음.
        // 둘 다 받아 전주시 API 위치를 쓰고, TAGO 가 같은 정류장이라고 할 때만 GPS 를 붙임 (번호판 끝 4자리로 맞춤)
        val (j, t) = coroutineScope {
            val ja = async { Graph.jeonju.positions(d.routeId) }
            val ta = async { repo.busLocations(d.cityCode, d.routeId) }
            ja.await() to ta.await()
        }
        val jb = (j as? TagoResult.Success)?.data?.let { JeonjuMappers.buses(it) { null } }
        var buses = jeonjuWithGps((t as? TagoResult.Success)?.data, jb) ?: return
        // 운행 시간 밖의 갈래 노선(하루 1번 06:07 다니는 3-2 동부시장→전주대 등)에는 다른 갈래 버스가 붙어 옴 → 다니는 버스 없음 (TagoTime.mayRun)
        val info = d.info.value.valueOrNull()
        val now = LocalTime.now().let { it.hour * 60 + it.minute }
        if (info != null && !com.eunho.tagohub.core.TagoTime.mayRun(info.firstTime, info.lastTime, d.stops.value.valueOrNull()?.size ?: 0, now)) buses = emptyList()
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
    // 교통안전공단 노선: 공단 버스정보시스템 먼저 (0.1초). 버스가 없으면 바로 "없음"으로 보이고, 혹시 TAGO 에만 있는지는 뒤에서 물어 다음 새로고침에 씀
    if (Tsbis.isTsbis(d.routeId)) {
        val stops = d.stops.value.valueOrNull().orEmpty()
        val t = Graph.tsbis.buses(d.routeId, stops)
        if (t is TagoResult.Success) {
            var got = t.data
            if (got.isEmpty() && !d.background) {
                refreshHeld("pos:", tsbTago, d.routeId) { repo.busLocations(realCity(d.cityCode, d.routeId), d.routeId) }
                tsbTago[d.routeId]?.takeIf { System.currentTimeMillis() - it.got <= TSB_TAGO_KEEP_MS }?.let { got = Tsbis.unfinished(it.list, stops) }
            }
            d.buses.value = mergeWithGrace(d, guard(d, got))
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
            val r = repo.busLocations(realCity(d.cityCode, d.routeId), id)
            if (r is TagoResult.Success) {
                d.buses.value = mergeWithGrace(d, r.data.map { it.copy(ord = null) })
                updateGps(d)
                d.updated.value = LocalTime.now()
            }
            return
        }
    }
    // 자체 API 가 없는 지역은 TAGO
    val tago = repo.busLocations(realCity(d.cityCode, d.routeId), d.routeId)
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
    // 전주시 API 가 먼저: TAGO 는 같은 자료를 10~20초 늦게 줘서, 웹은 정류장에 도착했는데 앱은 아직 이전 정류장이었음
    // (사용자 신고 2026-12-17 61번, 웹 jeonjuPositions 와 같게). TAGO GPS 는 같은 정류장에 있다고 할 때만 붙임
    // (뒤처진 GPS 를 붙이면 지도 버스가 이전 정류장에 그려짐). 전주시 API 가 비거나 못 받으면 TAGO 그대로
    if (jeonju.isNullOrEmpty()) return tago?.takeIf { it.isNotEmpty() } ?: jeonju
    val byTail = tago.orEmpty().filter { it.lat != null && it.lng != null }.mapNotNull { b -> tail(b.vehicleNo)?.let { it to b } }.toMap()
    return jeonju.map { b ->
        val t = byTail[tail(b.vehicleNo)] ?: return@map b
        val low = b.lowFloor ?: t.lowFloor
        if (t.nodeId == b.nodeId) b.copy(lat = t.lat, lng = t.lng, lowFloor = low) else b.copy(lowFloor = low)
    }
}

/** 지도 입체 버스 이름표: "정류장 기준 · 저상 · 12가3456" ([note] 는 LiveBadge.vehicleNote) */
internal fun pinCaption(note: String?, b: BusLocation): String? = listOfNotNull(note, busCaption(b)).joinToString(" · ").ifEmpty { null }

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
    StaleGuard.filter(d.buses.value, com.eunho.tagohub.data.StopFit.fit(withIds(fresh), d.stops.value.valueOrNull().orEmpty()), d.backOrd, d.stops.value.valueOrNull()?.size ?: 0)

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

/**
 * 전주: 노선 기점에 아직 서 있는 버스([com.eunho.tagohub.data.OriginWait.markDeparting])에 다음 기점 출발까지 남은 초를 붙임
 * (전주시 노선 운행별 출발 시각, 주말은 주말 시각표). 도착 예정은 출발 시각 + 전주시가 준 소요 시간으로 (목록 순서도 그대로 맞음).
 * 2026-12-01 사용자: "기점에서 출발하는 버스는 기점 출발 시간 보고 몇 분 후 출발이라고 띄워"
 */
/**
 * 홈 카드·즐겨찾기·위젯의 도착: [arrivalsFor] 에 정류장 화면처럼 기점에서 기다리는 시간을 더함
 * (홈은 "6분", 정류장은 "3분 후 출발"로 서로 달랐음, 2026-12-23). 시간표가 늦으면 받은 그대로 먼저 보이고 다음 갱신 때 더함.
 * 웹 busdata.js cardArrivals 와 같음. 길찾기·승차 알림도 이것을 씀 (출발 안 한 버스가 "5분"으로 보였음, 2026-12-24).
 * [timesMs]: 시간표를 기다릴 시간 — 길찾기는 처음 한 번만 기다림을 맞추므로 길게
 */
internal suspend fun cardArrivalsFor(repo: TagoRepository, s: BusStop, quickMs: Long? = null, timesMs: Long = 2_500, farMs: Long = 0): TagoResult<List<BusArrival>> {
    val r = arrivalsFor(repo, s, quickMs, PassedByPosition.CARD_CLAIM_MAX, farMs)
    if (r !is TagoResult.Success || r.data.none { it.atStop != null && com.eunho.tagohub.data.Jeonju.isJeonju(it.routeId) }) return r
    // 시간표를 못 받아도 받은 도착은 그대로 보임
    val fixed = runCatching {
        kotlinx.coroutines.withTimeoutOrNull(timesMs) {
            val routes = (stopRoutesFor(repo, s) as? TagoResult.Success)?.data.orEmpty()
            jeonjuDepartures(s.name, routes, r.data)
        }
    }.getOrNull() ?: return r
    return TagoResult.Success(fixed.sortedBy { it.arrSeconds ?: Int.MAX_VALUE })
}

private suspend fun jeonjuDepartures(stopName: String?, stopRoutes: List<BusRoute>, list: List<BusArrival>): List<BusArrival> {
    if (list.none { com.eunho.tagohub.data.Jeonju.isJeonju(it.routeId) && it.atStop != null }) return list
    val routes = stopRoutes.associateBy { it.routeId }
    val standing = HashMap<String, Int>()   // 노선마다 기점에 서 있는 버스 수: 둘째 버스는 그다음 출발
    val ordsOf = HashMap<String, List<Int>?>()   // 노선 버스들의 지금 정류장 순번 (한 번만 받음)
    val nowSec = LocalTime.now().toSecondOfDay()
    val day = com.eunho.tagohub.data.DayKind.today()
    return list.map { a ->
        if (!com.eunho.tagohub.data.Jeonju.isJeonju(a.routeId)) return@map a
        val m = com.eunho.tagohub.data.OriginWait.mark(stopName, routes[a.routeId]?.startName, routes[a.routeId]?.endName, listOf(a)).first()
        if (!m.departing && !m.waiting) return@map a
        val skip = standing[a.routeId] ?: 0
        standing[a.routeId] = skip + 1
        val courses = (Graph.jeonju.courses(a.routeId) as? TagoResult.Success)?.data.orEmpty()
        val schedule = if (day != com.eunho.tagohub.data.DayKind.Weekday) (Graph.jeonju.schedule(a.routeId) as? TagoResult.Success)?.data else null
        val mins = com.eunho.tagohub.data.JeonjuTimetable.startsFor(day, courses, schedule).map { it.minute }
        // 막 지난 출발 시각이 있으면 그 버스가 떠났는지 지금 위치로 (안 떠났으면 늦는 중, 웹 withDepartures 와 같음 2026-12-24)
        val ords = if (!com.eunho.tagohub.data.OriginWait.needsLeftCheck(mins, nowSec)) null else ordsOf.getOrPut(a.routeId) {
            (Graph.jeonju.positions(a.routeId) as? TagoResult.Success)?.data?.let { rows -> com.eunho.tagohub.data.JeonjuMappers.buses(rows) { null }.mapNotNull { it.ord } }
        }
        val due = com.eunho.tagohub.data.OriginWait.departMinute(mins, nowSec, skip, ords) ?: return@map m
        val wait = (due * 60 - nowSec).coerceAtLeast(0)
        m.copy(departInSec = wait, departMin = due, arrSeconds = if (m.waiting) wait else wait + (a.rideSec ?: a.arrSeconds ?: 0))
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
