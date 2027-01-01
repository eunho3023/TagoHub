package com.eunho.tagohub.ui.map

import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.Jeonju
import com.eunho.tagohub.data.JeonjuMappers
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.PlaceSearch
import com.eunho.tagohub.data.Shapes
import com.eunho.tagohub.data.StopDb
import com.eunho.tagohub.data.TagoRepository
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.TripPlan
import com.eunho.tagohub.data.TripPlanner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** 길찾기 출발지·도착지 (장소 또는 정류장) */
data class PlanPoint(val name: String, val sub: String?, val lat: Double, val lng: Double, val stopId: String? = null)

enum class PlanField { Origin, Dest, Via }
enum class PlanMode(val label: String) {
    Transit("대중교통"), Car("자동차"), Walk("도보"), Bicycle("자전거")
}

data class RidePlan(
    val mode: PlanMode,
    val distanceMeters: Int,
    val durationSeconds: Int,
    /** 자동차 경로만: 회전 안내, 도로 구간별 소통 상태 */
    val guides: List<com.eunho.tagohub.data.DriveGuide> = emptyList(),
    val roads: List<com.eunho.tagohub.data.DriveRoad> = emptyList(),
    /** 안내 시작에 쓰는 경로 원본과 목적지 */
    val drive: com.eunho.tagohub.data.DriveRoute? = null,
    val destLat: Double = 0.0,
    val destLng: Double = 0.0,
    val destName: String = "",
    /** 이 경로를 찾을 때 쓴 옵션 (안내 중 재탐색도 같은 옵션으로) */
    val option: com.eunho.tagohub.data.DriveOption = com.eunho.tagohub.data.DriveOption.Recommend,
    /** 이 경로가 거치는 경유지 (안내 시작·재탐색에 그대로 넘김) */
    val vias: List<LatLng> = emptyList(),
    /** 도보·자전거 경로 좌표 (고도 그래프용) */
    val path: List<LatLng> = emptyList(),
    /** 도보·자전거: 인도·자전거도로·육교 한 줄 (WalkRouter.kindText) */
    val kinds: String = "",
    /** 도보·자전거: 인도 표시 없는 터널·지하차도로 가는 거리 (지도에 빨강) */
    val tunnelMeters: Int = 0,
    /** 도보·자전거: 지난 통계에서 교통사고가 잦았던 곳 수 ([com.eunho.tagohub.data.AccidentSpots]) */
    val spots: Int = 0,
    /** 고른 출발·도착 시각 (지금 출발이면 null) */
    val trip: com.eunho.tagohub.data.TripWhen? = null,
)

/** 도보·자전거 길 색 (웹 places.js SPAN_COLOR 와 같음) */
internal const val SPAN_GOOD = 0xFF2E9E5B
internal const val SPAN_ROAD = 0xFFE08A00
internal const val SPAN_TUNNEL = 0xFFD7262E

/** 소통 상태 색: 1 정체(빨강) 2 지체(주황) 3 서행(노랑) 4 원활(초록), 사고(6)는 진한 빨강, 모르면 기본 파랑 */
internal fun trafficColor(state: Int): Int = when (state) {
    1 -> 0xFFE53935.toInt()
    2 -> 0xFFF57C00.toInt()
    3 -> 0xFFFBC02D.toInt()
    4 -> 0xFF2E9B57.toInt()
    6 -> 0xFF8E0000.toInt()
    else -> 0xFF3D5BAB.toInt()
}

/**
 * 소통 막대를 색으로만 보지 못하는 사용자(색각 이상·화면 낭독)를 위한 말: "남은 길 소통: 정체 20% · 서행 10% · 나머지 원활".
 * 소통 정보가 없으면 "소통 정보 없음".
 */
internal fun trafficBarText(spans: List<com.eunho.tagohub.data.TrafficSpan>): String {
    fun share(vararg states: Int) = Math.round(spans.filter { it.state in states }.sumOf { (it.to - it.from).toDouble() } * 100).toInt()
    val heavy = share(1, 2, 6)
    val slow = share(3)
    val smooth = share(4)
    if (heavy == 0 && slow == 0 && smooth == 0) return "소통 정보 없음"
    val parts = listOfNotNull(if (heavy > 0) "정체 ${heavy}%" else null, if (slow > 0) "서행 ${slow}%" else null)
    return if (parts.isEmpty()) "남은 길 소통: 원활" else "남은 길 소통: " + parts.joinToString(" · ") + if (smooth > 0) " · 나머지 원활" else ""
}

/** 이어지는 도로 중 소통 색이 같은 것끼리 한 줄로 묶어 지도에 그릴 선을 만든다 */
internal fun trafficSegments(roads: List<com.eunho.tagohub.data.DriveRoad>): List<TripSegment> {
    val out = ArrayList<TripSegment>()
    var color = 0
    var pts = ArrayList<com.eunho.tagohub.data.LatLng>()
    for (r in roads) {
        if (r.points.size < 2) continue
        val c = trafficColor(r.trafficState)
        if (pts.isNotEmpty() && c != color) {
            out += TripSegment(pts, color, false)
            // 색이 바뀌는 곳이 끊겨 보이지 않게 이전 선의 마지막 점에서 이어 그림
            pts = arrayListOf(pts.last())
        }
        color = c
        pts.addAll(r.points)
    }
    if (pts.size >= 2) out += TripSegment(pts, color, false)
    return out
}

private val KNOWN_TRAFFIC = setOf(1, 2, 3, 4, 6)

/** "정체 3.2km · 서행 12.1km" (없으면 null) */
internal fun trafficSummary(roads: List<com.eunho.tagohub.data.DriveRoad>): String? {
    if (roads.isEmpty()) return null
    // 소통 정보가 전혀 없는 경로(전부 파랑)는 "정체 없음"이 아니라 정보 없음이라고 말해 줌
    if (roads.none { it.trafficState in KNOWN_TRAFFIC }) return "실시간 소통 정보 없음 · 파랑은 정보 없는 구간"
    val heavy = roads.filter { it.trafficState == 1 || it.trafficState == 2 || it.trafficState == 6 }.sumOf { it.distance }
    val slow = roads.filter { it.trafficState == 3 }.sumOf { it.distance }
    fun km(m: Int) = "%.1fkm".format(m / 1000.0)
    return when {
        heavy == 0 && slow == 0 -> "정체 없음"
        else -> listOfNotNull(if (heavy > 0) "정체 ${km(heavy)}" else null, if (slow > 0) "서행 ${km(slow)}" else null).joinToString(" · ")
    }
}

/**
 * 버스 길찾기 (전주시 시내버스).
 * 직통: 출발 정류장을 지나는 노선의 정류장 목록에서 도착 정류장이 뒤에 나오면 직통.
 * 환승: 전주시 환승 경로검색 API.
 * 정렬: 걷기 + 정류장 수 + 환승 + 첫 버스 대기(실시간) 로 계산한 예상 시간.
 */
/** 지도에서 고른 이름 없는 자리 (주소를 받으면 [TripController.nameByAddress] 가 바꿈) */
const val UNNAMED = "선택한 위치"

class TripController(
    private val scope: CoroutineScope,
    private val repo: TagoRepository,
    private val canvas: () -> MapCanvas?,
    /** 내 위치 (없으면 null) */
    private val me: () -> LatLng?,
    /** 내 위치를 아직 모를 때 휴대폰에서 한 번 받음 (권한이 없거나 못 받으면 null) */
    private val locate: suspend () -> LatLng?,
    /** 지금 지도 중심 */
    private val center: () -> LatLng?,
    private val busy: MutableStateFlow<Int>,
    /** 집·회사 (휴대폰에 저장) */
    val homeWork: com.eunho.tagohub.data.HomeWorkStore,
    /** 초성 검색: 앱 안의 역·정류장 (검색어, 가까운 순의 기준) */
    private val byInitials: suspend (String, LatLng?) -> List<com.eunho.tagohub.data.Place2> = { _, _ -> emptyList() },
    /** 한두 글자 틀린 말과 비슷한 역·정류장 이름 (휴대폰 안에서) */
    private val similar: suspend (String) -> List<String> = { emptyList() },
) {
    /** 가까운 순으로 세울 자리 (휴대폰 안에서만 씀) */
    fun spot(): LatLng? = me() ?: center()
    val origin = MutableStateFlow<PlanPoint?>(null)
    val dest = MutableStateFlow<PlanPoint?>(null)
    val editing = MutableStateFlow<PlanField?>(PlanField.Dest)
    val results = MutableStateFlow<Load<List<PlanPoint>>>(Load.Idle)
    /** 영어 자판으로 친 말이나 틀린 이름에 권할 말 */
    val hints = MutableStateFlow<List<String>>(emptyList())
    /** [results] 를 가까운 순으로 세운 자리 (줄마다 거리를 적음) */
    val resultsBase = MutableStateFlow<com.eunho.tagohub.data.RoughSpot.Base?>(null)
    /** 길찾기 결과 정렬 (최단시간·최소도보·최소환승) */
    val sort = MutableStateFlow(PlanSort.Fast)
    /** 경유지 (출발→경유, 경유→도착을 따로 찾아 이어 붙임) */
    val via = MutableStateFlow<PlanPoint?>(null)

    /**
     * 경유지 (최대 5개, 순서대로 거침). 이름은 예전 자동차 전용 목록 그대로지만 지금은 모든 수단이 같이 씀:
     * 자동차는 공공 자료로 한 번에, 대중교통·도보·자전거는 구간마다 받아 이어 붙임
     */
    val carVias = MutableStateFlow<List<PlanPoint>>(emptyList())

    /** 거칠 경유지 (예전 대중교통 한 곳 [via] 도 앞에 넣음) */
    /** 도착·경유지가 휴게소·졸음쉼터면 고속도로로 들어가게 길찾기에 알림 */
    private suspend fun noteRestAreas(o: LatLng, d: PlanPoint) {
        // 출발이 비었으면 내 위치 (휴게소에서 쉬다가 찾을 때)
        (allVias() + d + (origin.value ?: PlanPoint("내 위치", null, o.lat, o.lng))).forEach {
            val p = LatLng(it.lat, it.lng)
            com.eunho.tagohub.data.CarRouter.noteName(it.name, p)
            if (com.eunho.tagohub.data.Roadside.at(it.lat, it.lng, it.name, it.sub) != null) com.eunho.tagohub.data.CarRouter.noteRest(p)
        }
    }

    private fun allVias(): List<PlanPoint> = (listOfNotNull(via.value) + carVias.value).distinctBy { it.lat to it.lng }

    fun addCarVia(p: PlanPoint) {
        if (allVias().size >= com.eunho.tagohub.data.DriveRoute.MAX_WAYPOINTS) {
            note.value = "경유지는 ${com.eunho.tagohub.data.DriveRoute.MAX_WAYPOINTS}개까지 넣을 수 있어요."
            return
        }
        carVias.value = carVias.value + p
        if (dest.value != null) selectMode(mode.value)
    }

    fun removeCarVia(index: Int) {
        carVias.value = carVias.value.filterIndexed { i, _ -> i != index }
        if (dest.value != null) selectMode(mode.value)
    }
    val plans = MutableStateFlow<Load<List<TripPlan>>>(Load.Idle)
    /** 지금 탈 차가 없을 때 다음에 떠나면 되는 때 (찾는 중이면 0, 모르면 null) */
    val nextStart = MutableStateFlow<Long?>(null)
    val selected = MutableStateFlow<TripPlan?>(null)
    /** 보고 있는 경로로는 지금 탈 차가 없음 (실시간으로 다시 맞춰 보니 막차가 지남) */
    val missedNow = MutableStateFlow(false)
    /** 보고 있는 경로가 타는 열차의 지연이 찾은 뒤에 바뀜 */
    val lateChanged = MutableStateFlow(false)
    /** 목록을 찾을 때의 오늘 직접 고친 열차 지연, 그때 출발·경유·도착 */
    private var lates: Map<String, Map<String, Int>> = emptyMap()
    private var lastPts: List<PlanPoint> = emptyList()
    /** 다시 찾지 못한 지연: 또 바뀔 때까지 다시 찾지 않음 */
    private var lateTried: Map<String, Map<String, Int>>? = null
    private var lateJob: Job? = null
    /** 새로 찾은 횟수 (뒤에서 다시 찾던 것이 새로 찾은 것을 건드리지 않게) */
    private var runs = 0
    val mode = MutableStateFlow(PlanMode.Transit)
    val ridePlan = MutableStateFlow<Load<RidePlan>>(Load.Idle)

    /** 자동차 길찾기 옵션 (추천·최단거리·무료도로·고속도로 제외) */
    val driveOption = MutableStateFlow(com.eunho.tagohub.data.DriveOption.Recommend)

    fun selectDriveOption(option: com.eunho.tagohub.data.DriveOption) {
        if (driveOption.value == option) return
        driveOption.value = option
        if (mode.value == PlanMode.Car) drive()
    }
    val note = MutableStateFlow<String?>(null)
    /** 내 위치를 몰라 지도 가운데에서 떠나는 경로인지. 출발 칸에 "내 위치"라고 적지 않게 (2026-12-31) */
    val fromCenter = MutableStateFlow(false)

    /** 고른 출발·도착 시각 (null 이면 지금 출발) */
    val tripWhen = MutableStateFlow<com.eunho.tagohub.data.TripWhen?>(null)

    /** 「육교 적게」 켜고 끄기: 걷는 길이 달라지므로 다시 찾음 */
    fun setEasyWalk(on: Boolean) {
        if (com.eunho.tagohub.data.EasyWalk.on.value == on) return
        com.eunho.tagohub.data.EasyWalk.set(on)
        // 앞 설정으로 찾던 시간이 뒤늦게 덮어쓰지 않게 멈추고, 달라지는 도보·대중교통 시간만 비움
        timesJob?.cancel(); refill = true
        modeMinutes.value = modeMinutes.value - PlanMode.Walk - PlanMode.Transit
        if (dest.value != null) selectMode(mode.value)
    }

    fun setTripWhen(w: com.eunho.tagohub.data.TripWhen?) {
        if (tripWhen.value == w) return
        tripWhen.value = w
        // 자동차는 떠날 때가 가까울 때만 지금 도로 속도를 쓰므로 다시 받음
        driveAlts.value = emptyMap(); driveAltsKey = ""; modeKey = ""
        if (dest.value != null) selectMode(mode.value)
    }

    /** 지금 쓸 시각. 고른 시각이 지났으면 지금 출발로 되돌림 */
    private fun activeWhen(): com.eunho.tagohub.data.TripWhen? {
        if (tripWhen.value?.past() == true) tripWhen.value = null
        return tripWhen.value
    }
    /** 자동차 경로를 구별하는 글. 고른 시각도 넣어, 시각을 바꾸면 예전 시각으로 받던 결과를 쓰지 않음 */
    private fun driveKey(o: LatLng, d: PlanPoint, vias: List<LatLng>, w: com.eunho.tagohub.data.TripWhen?) =
        "${o.lat},${o.lng}>${d.lat},${d.lng}|" + vias.joinToString { "${it.lat},${it.lng}" } + "|$w ${com.eunho.tagohub.data.TripWhen.nearNow(w)}"

    /** 같은 출발·도착·경유에서 옵션별로 미리 받아 둔 자동차 경로 (경로 카드에 쓰고, 카드를 누르면 다시 받지 않고 바로 씀) */
    val driveAlts = MutableStateFlow<Map<com.eunho.tagohub.data.DriveOption, com.eunho.tagohub.data.DriveRoute>>(emptyMap())
    private var driveAltsKey = ""

    /** 수단 탭에 붙일 소요 시간(분): 이미 받아 본 수단만 */
    val modeMinutes = MutableStateFlow<Map<PlanMode, Int>>(emptyMap())
    private var modeKey = ""

    private fun timesKey(o: LatLng, d: PlanPoint) = "${o.lat},${o.lng}>" + allVias().joinToString("") { "${it.lat},${it.lng}>" } + "${d.lat},${d.lng}|${tripWhen.value}"

    private fun resetTimesIfRouteChanged(o: LatLng, d: PlanPoint) {
        val key = timesKey(o, d)
        if (key != modeKey) { modeKey = key; modeMinutes.value = emptyMap() }
    }

    private var timesJob: Job? = null
    /** 「육교 적게」를 바꾸며 멈춘 다른 수단 시간을 도보를 찾은 뒤 마저 받음 */
    private var refill = false

    /**
     * 수단 탭마다 걸리는 시간을 한 번에 (앱·웹 같게): 아직 안 받은 자동차·도보·자전거를 뒤에서 받아 [modeMinutes] 에만 넣음.
     * 지도·결과 화면은 바꾸지 않음. 자동차는 받은 경로를 [driveAlts] 에 넣어 자동차 탭을 누르면 다시 받지 않게
     */
    private fun prefetchTimes(o: LatLng, d: PlanPoint) {
        val key = timesKey(o, d); val trip = tripWhen.value
        val vias = allVias().map { LatLng(it.lat, it.lng) }
        val dl = LatLng(d.lat, d.lng)
        timesJob?.cancel()
        timesJob = scope.launch {
            listOf(PlanMode.Car, PlanMode.Walk, PlanMode.Bicycle).filter { it !in modeMinutes.value }.forEach { m ->
                launch {
                    val min = when (m) {
                        PlanMode.Car -> run {
                            noteRestAreas(o, d)
                            val opt = com.eunho.tagohub.data.DriveOption.Recommend
                            val r = runCatching { com.eunho.tagohub.data.Drive.route(o, dl, opt, vias, live = { com.eunho.tagohub.data.TripWhen.nearNow(trip, it) }).second }.getOrNull()
                            val altsKey = driveKey(o, d, vias, trip)
                            if (r != null && modeKey == key) {
                                if (altsKey != driveAltsKey) { driveAltsKey = altsKey; driveAlts.value = emptyMap() }
                                driveAlts.value = driveAlts.value + (opt to r)
                            }
                            r?.let { (it.durationSeconds + 59) / 60 }
                        }
                        else -> rideChain(o, dl, vias, m == PlanMode.Bicycle)?.let { (it.third + 59) / 60 }
                    }
                    if (min != null && modeKey == key) modeMinutes.value = modeMinutes.value + (m to min)
                }
            }
        }
    }

    /**
     * 도보·자전거: 경유지가 있으면 구간마다 찾아 이어 붙임 (경로, 거리 m, 시간 초).
     * 공공 도로중심선(WalkRouter, 2026-12-18)으로 찾고, 한 구간이라도 못 찾으면 null
     */
    private class RideChain(val first: List<LatLng>, val second: Int, val third: Int, val gaps: List<List<LatLng>> = emptyList(), val kinds: String = "",
        val spans: List<com.eunho.tagohub.data.WalkRouter.Span> = emptyList())

    /** 도보·자전거 길 색: 자전거도로 초록, 차도 주황, 인도 표시 없는 터널·지하차도 빨강 (웹 SPAN_COLOR 와 같음). 도보는 터널만 */
    private fun spanSegments(spans: List<com.eunho.tagohub.data.WalkRouter.Span>, bicycle: Boolean) = spans.mapNotNull {
        when (it.kind) {
            com.eunho.tagohub.data.WalkRouter.SpanKind.Tunnel -> if (it.meters >= 5) TripSegment(it.points, SPAN_TUNNEL.toInt(), false, over = true) else null
            com.eunho.tagohub.data.WalkRouter.SpanKind.Road -> if (bicycle) TripSegment(it.points, SPAN_ROAD.toInt(), false, over = true) else null
            com.eunho.tagohub.data.WalkRouter.SpanKind.Good -> if (bicycle) TripSegment(it.points, SPAN_GOOD.toInt(), false, over = true) else null
        }
    }

    private suspend fun rideChain(o: LatLng, d: LatLng, vias: List<LatLng>, bicycle: Boolean): RideChain? {
        val pts = listOf(o) + vias + d
        val gaps = ArrayList<List<LatLng>>()
        val spans = ArrayList<com.eunho.tagohub.data.WalkRouter.Span>()
        var side = 0; var bike = 0; var over = 0; var tunnel = 0
        val legs = pts.zipWithNext().map { (a, b) ->
            com.eunho.tagohub.data.WalkRouter.find(a, b, if (bicycle) com.eunho.tagohub.data.WalkRouter.Mode.Bicycle else com.eunho.tagohub.data.WalkRouter.Mode.Walk)?.let { gaps += it.gaps; spans += it.spans; side += it.side; bike += it.bike; over += it.over; tunnel += it.tunnel; Triple(it.points, it.meters, it.seconds) }
                ?: return null
        }
        return RideChain(legs.flatMap { it.first }, legs.sumOf { it.second }, legs.sumOf { it.third }, gaps,
            com.eunho.tagohub.data.WalkRouter.kindText(legs.sumOf { it.second }, side, bike, over, bicycle, tunnel), spans)
    }

    /** 경로 전체가 보이게 지도를 맞춤 (아래 「전체경로」 버튼) */
    fun fitDriveRoute() {
        (ridePlan.value as? Load.Ok)?.value?.drive?.points?.let { canvas()?.fitTo(it) }
    }

    /** 값이 있으면 지금 검색해서 고르는 장소를 길찾기 대신 집/회사로 저장한다 ("집 설정" 칩) */
    val saving = MutableStateFlow<com.eunho.tagohub.data.SavedKind?>(null)

    /** 집/회사로 한 번에: 출발은 지금 위치(또는 정해 둔 출발지), 도착은 저장한 곳으로 대중교통 길찾기 */
    fun goTo(place: com.eunho.tagohub.data.SavedPlace) {
        saving.value = null
        editing.value = null
        clearSearch()
        dest.value = PlanPoint(place.name, null, place.lat, place.lng)
        plan()
    }

    /** 집/회사 장소 검색 시작 (고른 곳은 길찾기 대신 저장됨) */
    fun startSaving(kind: com.eunho.tagohub.data.SavedKind) {
        editing.value = PlanField.Dest
        clearSearch()
        saving.value = kind
    }

    private var searchJob: Job? = null
    private var planJob: Job? = null
    private var liveJob: Job? = null
    private var rideJob: Job? = null

    private suspend fun <T> tracked(block: suspend () -> T): T {
        busy.value++
        try {
            return block()
        } finally {
            busy.value--
        }
    }

    fun reset() {
        saving.value = null
        searchJob?.cancel(); planJob?.cancel(); liveJob?.cancel(); rideJob?.cancel(); lateJob?.cancel()
        runs++; missedNow.value = false; lateChanged.value = false
        origin.value = null
        dest.value = null
        editing.value = PlanField.Dest
        clearSearch()
        plans.value = Load.Idle
        via.value = null
        carVias.value = emptyList()
        timesJob?.cancel()
        selected.value = null
        mode.value = PlanMode.Transit
        ridePlan.value = Load.Idle
        driveAlts.value = emptyMap(); driveAltsKey = ""
        modeMinutes.value = emptyMap(); modeKey = ""
        tripWhen.value = null
        note.value = null
        canvas()?.setTrip(emptyList(), emptyList())
    }

    fun selectMode(value: PlanMode) {
        mode.value = value
        when (value) {
            PlanMode.Transit -> plan()
            PlanMode.Car -> drive()
            PlanMode.Walk -> ride(bicycle = false)
            PlanMode.Bicycle -> ride(bicycle = true)
        }
    }

    /** 자동차 경로를 소통 색으로 지도에 그림. 안내 중 재탐색으로 경로가 바뀔 때도 씀([fit]=false 면 화면을 옮기지 않음) */
    fun showDriveRoute(origin: LatLng, dest: LatLng, route: com.eunho.tagohub.data.DriveRoute, fit: Boolean, vias: List<LatLng> = emptyList()) {
        canvas()?.setTrip(
            trafficSegments(route.roads).ifEmpty { listOf(TripSegment(route.points, 0xFF3D5BAB.toInt(), false)) },
            listOf(TripMark(origin.lat, origin.lng, "출", MARK_START)) + vias.map { TripMark(it.lat, it.lng, "경", MARK_TRANSFER) } + TripMark(dest.lat, dest.lng, "도", MARK_END),
        )
        if (fit) canvas()?.fitTo(route.points)
    }

    /** 안내 중: 지나온 경로는 지우고 [progress] 미터 지점부터 남은 경로만 소통 색으로 그림 (화면은 옮기지 않음) */
    fun showDriveRemaining(nav: com.eunho.tagohub.data.NavRoute, progress: Double, dest: LatLng, vias: List<LatLng> = emptyList()) {
        val roads = nav.remainingRoads(progress)
        val segments = trafficSegments(roads).ifEmpty { listOf(TripSegment(nav.remainingPoints(progress), 0xFF3D5BAB.toInt(), false)) }
        canvas()?.setTrip(segments, vias.map { TripMark(it.lat, it.lng, "경", MARK_TRANSFER) } + TripMark(dest.lat, dest.lng, "도", MARK_END))
    }

    /** 출발 자리: 고른 출발지, 비었으면 내 위치(모르면 한 번 받음), 그래도 없으면 지도 중심 (2026-12-26 사용자 "자동으로 내 위치로") */
    private suspend fun startPoint(): LatLng? {
        val known = origin.value?.let { LatLng(it.lat, it.lng) } ?: me() ?: locate()
        fromCenter.value = known == null
        return known ?: center()
    }

    private fun drive() {
        val d = dest.value ?: return
        rideJob?.cancel()
        note.value = "자동차 길찾기"
        val trip = activeWhen()
        rideJob = scope.launch {
            ridePlan.value = Load.Loading
            val o = startPoint()
            if (o == null) {
                ridePlan.value = Load.Fail("출발 위치를 확인할 수 없어요. 출발지를 선택해주세요.")
                return@launch
            }
            val viaLatLngs = allVias().map { LatLng(it.lat, it.lng) }
            noteRestAreas(o, d)
            resetTimesIfRouteChanged(o, d)
            val altsKey = driveKey(o, d, viaLatLngs, trip)
            val live: (Int) -> Boolean = { com.eunho.tagohub.data.TripWhen.nearNow(trip, it) }
            if (altsKey != driveAltsKey) { driveAltsKey = altsKey; driveAlts.value = emptyMap() }
            val option = driveOption.value
            val cached = driveAlts.value[option]
            val route = if (cached != null) cached else tracked { com.eunho.tagohub.data.Drive.route(o, LatLng(d.lat, d.lng), option, viaLatLngs, live = live) }.second
            if (route == null) {
                ridePlan.value = Load.Fail(
                    "자동차 경로를 찾지 못했어요. 인터넷 연결을 확인하거나 출발·도착을 도로 가까이로 바꿔 주세요.",
                )
                return@launch
            }
            driveAlts.value = driveAlts.value + (option to route)
            modeMinutes.value = modeMinutes.value + (PlanMode.Car to (route.durationSeconds + 59) / 60)
            // 다른 옵션의 경로도 뒤에서 받아 카드에 보여 줌
            // (차례로 찾고, 그 사이 목적지가 바뀌면 그만둠)
            scope.launch {
                for (opt in com.eunho.tagohub.data.DriveOption.entries.filter { it !in driveAlts.value }) {
                    if (driveAltsKey != altsKey) break
                    val r = com.eunho.tagohub.data.Drive.route(o, LatLng(d.lat, d.lng), opt, viaLatLngs, live = live).second
                    if (r != null && driveAltsKey == altsKey) driveAlts.value = driveAlts.value + (opt to r)
                }
            }
            showDriveRoute(o, LatLng(d.lat, d.lng), route, fit = true, vias = viaLatLngs)
            ridePlan.value = Load.Ok(
                RidePlan(PlanMode.Car, route.distanceMeters, route.durationSeconds, route.guides, route.roads, route, d.lat, d.lng, d.name, driveOption.value, viaLatLngs, trip = trip),
            )
        }
    }

    /** 자전거(bicycle)·도보 경로: 공공 도로중심선 */
    private fun ride(bicycle: Boolean) {
        val d = dest.value ?: return
        rideJob?.cancel()
        note.value = if (bicycle) "자전거 경로" else "도보 경로"
        val trip = activeWhen()
        rideJob = scope.launch {
            ridePlan.value = Load.Loading
            val o = startPoint()
            if (o == null) {
                ridePlan.value = Load.Fail("출발 위치를 확인할 수 없어요. 출발지를 선택해주세요.")
                return@launch
            }
            val viaLatLngs = allVias().map { LatLng(it.lat, it.lng) }
            val r = tracked { rideChain(o, LatLng(d.lat, d.lng), viaLatLngs, bicycle) }
            if (r == null) {
                val name = if (bicycle) "자전거" else "도보"
                val max = if (bicycle) com.eunho.tagohub.data.WalkRouter.MAX_BIKE_M else com.eunho.tagohub.data.WalkRouter.MAX_WALK_M
                val far = (listOf(o) + viaLatLngs + LatLng(d.lat, d.lng)).zipWithNext().any { (a, b) -> com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, b.lat, b.lng) > max }
                ridePlan.value = Load.Fail(if (far) "너무 멀어서 $name 경로는 찾지 않아요 (직선거리 ${(max / 1000).toInt()}km 까지)." else "$name 경로를 찾지 못했어요. 인터넷이 끊겼거나, 자동차만 다닐 수 있는 다리나 도로로만 이어진 곳일 수 있어요.")
                return@launch
            }
            val path = r.first; val m = r.second; val sec = r.third
            resetTimesIfRouteChanged(o, d)
            modeMinutes.value = modeMinutes.value + ((if (bicycle) PlanMode.Bicycle else PlanMode.Walk) to (sec + 59) / 60)
            if (refill) { refill = false; prefetchTimes(o, d) }
            // 출발·도착 점과 가장 가까운 길 사이(운동장·건물 안 등 길이 없는 곳)는 옅은 회색 점선으로 따로
            canvas()?.setTrip(listOf(TripSegment(path, if (bicycle) SPAN_GOOD.toInt() else WALK, !bicycle)) + spanSegments(r.spans, bicycle) + r.gaps.map { TripSegment(it, GAP_GRAY, true) },
                listOf(TripMark(o.lat, o.lng, "출", MARK_START)) + viaLatLngs.map { TripMark(it.lat, it.lng, "경", MARK_TRANSFER) } + TripMark(d.lat, d.lng, "도", MARK_END))
            canvas()?.fitTo(path)
            val spots = withContext(Dispatchers.IO) { com.eunho.tagohub.data.AccidentSpots.near(path, com.eunho.tagohub.data.AccidentSpots.load(), bicycle) }
            ridePlan.value = Load.Ok(RidePlan(if (bicycle) PlanMode.Bicycle else PlanMode.Walk, m, sec, path = path, kinds = r.kinds, trip = trip, spots = spots,
                tunnelMeters = r.spans.filter { it.kind == com.eunho.tagohub.data.WalkRouter.SpanKind.Tunnel && it.meters >= 5 }.sumOf { it.meters }.toInt()))
        }
    }

    // ── 나의 이동 지도에 직접 넣기 (TripEdit.kt, 웹 places.js findTrips·shapeTrip 과 같음). 길찾기 화면의 상태는 건드리지 않음 ──

    /** [pts] = 출발, 경유…, 도착. 그날 그 시각의 시간표로 갈 수 있는 경로 → (못 찾은 까닭, 경로들) */
    suspend fun findTrips(pts: List<PlanPoint>, at: Long): Pair<String?, List<TripPlan>> {
        val (statuses, list) = if (pts.size > 2) chain(pts, at).let { it.first to it.second } else tracked {
            val (st, found) = com.eunho.tagohub.data.TransitSearch.find(pts[0].lat, pts[0].lng, pts[1].lat, pts[1].lng, at)
            val tt = com.eunho.tagohub.data.TransitRouter.lastTrains
            listOf(st) to realWalks(found.sortedBy { it.minutes }.take(8)).mapNotNull { com.eunho.tagohub.data.TransitLive.retime(it, com.eunho.tagohub.data.TransitRouter.kstDaySec(at), { null }, tt) }
        }
        val why = if (list.isNotEmpty()) null else if (statuses.all { it == "OK" }) "그 시각에 탈 수 있는 경로가 없어요. 시각을 바꾸거나 노선을 직접 골라 주세요." else routeFailure(*statuses.toTypedArray())
        return why to list.sortedBy { it.minutes + 5 * (it.legs.size - 1) }.map { it.copy(leaveAt = at) }
    }

    /** 고른 경로의 선을 도로·선로 모양으로 */
    suspend fun linesOf(p: TripPlan): com.eunho.tagohub.data.MyTrips.Drawn {
        val db = StopDb.peek()
        return com.eunho.tagohub.data.MyTrips.Drawn(com.eunho.tagohub.data.MyTrips.lineKey(p), p.walkPaths.orEmpty(), p.legs.map { busRoad(it) ?: coachRoad(it) ?: legPath(it, db) })
    }

    /** 장소 찾기: 고른 곳([near])에서 가까운 순. 서버에는 뭉뚱그린 자리만 보냄 */
    suspend fun findPlaces(q: String, near: PlanPoint?): Result<List<PlanPoint>> {
        val k = q.trim(); val view = center()
        val base = com.eunho.tagohub.data.RoughSpot.base(me(), view, com.eunho.tagohub.data.SearchBase.map.value)
        val here = near?.let { LatLng(it.lat, it.lng) } ?: base?.let { LatLng(it.lat, it.lng) }
        fun List<com.eunho.tagohub.data.Place2>.points() = map { PlanPoint(it.name, it.address, it.lat, it.lng) }
        if (com.eunho.tagohub.core.Chosung.hasInitials(k)) return Result.success(byInitials(k, here).points())
        val addr = if (com.eunho.tagohub.data.GeoLookup.addressLike(k)) com.eunho.tagohub.data.GeoLookup.address(k) else emptyList()
        val found = PlaceSearch.searchResult(k, com.eunho.tagohub.data.SearchBase.ask(base, view)).map { com.eunho.tagohub.data.RoughSpot.sortPlaces(it, k, here) }
        val all = addr + (found.getOrNull() ?: byInitials(k, here))
        return if (all.isEmpty() && found.isFailure) Result.failure(found.exceptionOrNull()!!) else Result.success(all.points())
    }

    /** 경유: 앞 경로 + 뒤 경로 (경유지에서 내려 다시 타는 걷기와 3분 여유 포함) */
    private fun joinVia(a: TripPlan, b: TripPlan): TripPlan = a.copy(
        dest = b.dest,
        walkEndM = b.walkEndM,
        // 뒤 경로 첫 탈것까지: 앞 경로에서 내려 걷기 + 여유 3분 (갈아타는 시간 1분은 retime 이 더함)
        legs = a.legs + b.legs.mapIndexed { i, l -> if (i > 0) l else l.copy(walkBeforeSec = l.walkBeforeSec + (a.walkEndM / com.eunho.tagohub.data.TransitRouter.WALK_MPS).toInt() + 120) },
        transferWalkM = a.transferWalkM + b.transferWalkM + a.walkEndM + b.walkStartM,
        fixedMinutes = (a.fixedMinutes ?: a.minutes) + (b.fixedMinutes ?: b.minutes) + 3, totalSec = null,
        fare = a.fare?.let { x -> b.fare?.let { x + it } },   // 한쪽 요금을 모르면 모름
        groundFare = a.groundFare?.let { x -> b.groundFare?.let { x + it } },
        walkPaths = a.walkPaths.orEmpty() + b.walkPaths.orEmpty(),
        // 뒤 구간만 평일 시간표뿐인 역을 타도 경고가 남게
        source = "${a.source ?: "길찾기"} · 경유 ${allVias().joinToString(", ") { it.name }}" + com.eunho.tagohub.data.TransitRouter.WEEKDAY_NOTE.let { n -> if (b.source?.contains(n) == true && a.source?.contains(n) != true) n else "" },
    )

    fun edit(field: PlanField?) {
        if (field == null || saving.value != null) saving.value = null
        editing.value = field
        clearSearch()
    }

    /** 찾던 것을 그만둠: 늦게 온 결과·추천이 다음 검색칸에 남지 않게 */
    fun clearSearch() {
        searchJob?.cancel()
        results.value = Load.Idle
        hints.value = emptyList()
    }

    /** 출발지·도착지 검색: 브이월드(국토교통부) 장소 검색 */
    fun search(q: String) {
        searchJob?.cancel()
        hints.value = emptyList()
        val k = q.trim()
        if (k.isEmpty()) {
            results.value = Load.Idle
            return
        }
        searchJob = scope.launch {
            delay(250)
            results.value = Load.Loading
            val initials = com.eunho.tagohub.core.Chosung.hasInitials(k)
            if (!initials && !PlaceSearch.available) {
                results.value = Load.Fail("장소 검색 서버 주소가 설정되지 않았어요.")
                return@launch
            }
            // 서버에는 약 1km 로 뭉뚱그린 자리만, 정확한 자리는 받은 뒤 줄 세우기에만 씀. 기준은 「내 위치 중심」/「지도 중심」에서 고른 쪽
            val view = center()
            val base = com.eunho.tagohub.data.RoughSpot.base(me(), view, com.eunho.tagohub.data.SearchBase.map.value)
            // 도착·경유는 정해 둔 출발에서 가까운 순 (집·회사를 정하는 중이면 내 위치 그대로)
            fun spot(p: PlanPoint?) = p?.let { it.name to LatLng(it.lat, it.lng) }
            val near = if (saving.value != null) base else com.eunho.tagohub.data.RoughSpot.trip(
                base, com.eunho.tagohub.data.SearchBase.map.value, editing.value == PlanField.Origin, spot(origin.value), spot(dest.value))
            val here = near?.let { LatLng(it.lat, it.lng) }
            val ask = com.eunho.tagohub.data.SearchBase.ask(base, view)
            // 주소를 쳤으면 그 주소를 맨 앞에, 초성이면 서버에 묻지 않고 앱 안의 역·정류장에서
            val response = if (initials) Result.success(byInitials(k, here)) else tracked {
                coroutineScope {
                    val addr = async { if (com.eunho.tagohub.data.GeoLookup.addressLike(k)) com.eunho.tagohub.data.GeoLookup.address(k) else emptyList() }
                    val found = PlaceSearch.searchResult(k, ask).map { com.eunho.tagohub.data.RoughSpot.sortPlaces(it, k, here) }
                    val a = addr.await()
                    if (a.isEmpty()) found else Result.success(a + found.getOrDefault(emptyList()))
                }
            }
            // 서버가 답하지 못하면 앱 안의 역·정류장에서라도 (웹 places.js fallbackPlaces 와 같음)
            val own = if (response.isFailure) byInitials(k, here) else emptyList()
            resultsBase.value = near
            results.value = if (own.isNotEmpty()) Load.Ok(own.map { PlanPoint(it.name, it.address, it.lat, it.lng) }) else response.fold(
                onSuccess = { places -> Load.Ok(places.map { PlanPoint(it.name, it.address, it.lat, it.lng) }) },
                onFailure = { Load.Fail("장소 검색 실패: ${it.message ?: "네트워크 오류"}") },
            )
            if (initials) return@launch
            val korean = com.eunho.tagohub.data.Suggest.toKorean(k)
            val names = (own.ifEmpty { response.getOrDefault(emptyList()) }).map { it.name }
            hints.value = if (korean != null) listOf(korean) else if (com.eunho.tagohub.data.Suggest.weak(k, names)) similar(k) else emptyList()
        }
    }

    /**
     * 지도에서 고른 이름 없는 자리("선택한 위치")를 주소로: 공공기관 좌표→주소를 받아 출발·도착·경유 이름과
     * 이미 받은 자동차 경로의 목적지 이름을 바꿈 (경로는 다시 찾지 않음)
     */
    fun nameByAddress(p: PlanPoint) {
        // 주소뿐이면 휴게소·졸음쉼터 자리인지만 보고 그 이름으로
        if (!com.eunho.tagohub.data.ExRestParser.addressOnly(p.name)) return
        scope.launch {
            val found = if (p.name != UNNAMED) null else runCatching { com.eunho.tagohub.data.GeoLookup.placeName(p.lat, p.lng) }.getOrNull()?.takeIf { it.isNotBlank() }
            val rest = (found ?: p.name).takeIf(com.eunho.tagohub.data.ExRestParser::addressOnly)?.let { com.eunho.tagohub.data.Roadside.at(p.lat, p.lng, it, p.sub)?.title }
            val name = rest ?: found ?: return@launch
            fun same(q: PlanPoint?) = q != null && q.name == p.name && q.lat == p.lat && q.lng == p.lng
            if (same(origin.value)) origin.value = origin.value!!.copy(name = name)
            if (same(dest.value)) dest.value = dest.value!!.copy(name = name)
            if (carVias.value.any(::same)) carVias.value = carVias.value.map { if (same(it)) it.copy(name = name) else it }
            val r = ridePlan.value
            if (r is Load.Ok && r.value.destName == p.name && r.value.destLat == p.lat && r.value.destLng == p.lng) {
                ridePlan.value = Load.Ok(r.value.copy(destName = name))
            }
        }
    }

    /** 검색 결과의 「출발」「도착」 버튼: 지금 고치는 칸과 상관없이 고른 쪽에 넣음 */
    fun pickAs(p: PlanPoint, field: PlanField) {
        if (saving.value == null && editing.value != PlanField.Via) editing.value = field
        pick(p)
    }

    fun pick(p: PlanPoint?) {
        val kind = saving.value
        if (kind != null && p != null) {
            // 집/회사 저장 중: 길찾기는 하지 않고 저장만
            homeWork.set(kind, com.eunho.tagohub.data.SavedPlace(p.name, p.lat, p.lng))
            saving.value = null
            editing.value = null
            clearSearch()
            return
        }
        if (editing.value == PlanField.Via && p != null) {
            editing.value = null
            clearSearch()
            addCarVia(p)
            return
        }
        rideJob?.cancel()
        mode.value = PlanMode.Transit
        ridePlan.value = Load.Idle
        when (editing.value) {
            PlanField.Origin -> origin.value = p
            PlanField.Dest -> dest.value = p
            PlanField.Via, null -> Unit
        }
        editing.value = null
        clearSearch()
        if (dest.value != null) plan()
    }

    fun swap() {
        rideJob?.cancel()
        mode.value = PlanMode.Transit
        ridePlan.value = Load.Idle
        val o = origin.value
        origin.value = dest.value
        dest.value = o
        if (dest.value != null) plan()
    }

    fun plan() {
        val d = dest.value ?: return
        com.eunho.tagohub.data.RecentDestinations.add(d.name, d.sub, d.lat, d.lng)
        val from = origin.value
        com.eunho.tagohub.data.RouteHistory.add(
            com.eunho.tagohub.data.RouteRecord(from?.name ?: "내 위치", d.name, d.lat, d.lng, from?.lat, from?.lng, PlanMode.Transit.label),
        )
        planJob?.cancel(); liveJob?.cancel(); lateJob?.cancel()
        runs++; missedNow.value = false; lateChanged.value = false
        selected.value = null
        rideJob?.cancel()
        mode.value = PlanMode.Transit
        ridePlan.value = Load.Idle
        canvas()?.setTrip(emptyList(), emptyList())
        nextStart.value = null
        planJob = scope.launch {
            plans.value = Load.Loading
            val o = origin.value ?: (me() ?: locate())?.let { PlanPoint("내 위치", null, it.lat, it.lng) }
                ?: center()?.let { PlanPoint("지도 중심", null, it.lat, it.lng) }
            fromCenter.value = o?.name == "지도 중심" && origin.value == null
            if (o == null) {
                plans.value = Load.Fail("출발지를 정해주세요.")
                return@launch
            }
            note.value = if (fromCenter.value) "현재 위치를 몰라 지도 중심에서 출발해요. · 공공 자료" else "공공 자료(국가교통DB) 대중교통 길찾기 · 기다림은 실시간·배차시간표, 없으면 배차 어림"

            val vias = allVias()
            lates = com.eunho.tagohub.data.TrainLate.edits(); lateTried = null; lastPts = listOf(o) + vias + d
            activeWhen()?.let { planWhen(o, d, vias, it); return@launch }
            if (vias.isNotEmpty()) {
                // 구간마다 받아 빠른 3개씩 이어 붙임 (조합은 빠른 9개까지만 남김), 경유마다 3분 여유 (joinVia)
                val pts = listOf(o) + vias + d
                val (statuses, joined, trains) = chain(pts, System.currentTimeMillis())
                if (joined.isNotEmpty()) {
                    val first = Load.Ok(joined)
                    plans.value = first
                    askFares(joined)
                    resetTimesIfRouteChanged(LatLng(o.lat, o.lng), d)
                    modeMinutes.value = modeMinutes.value + (PlanMode.Transit to joined.minOf { it.minutes })
                    prefetchTimes(LatLng(o.lat, o.lng), d)
                    canvas()?.fitTo(pts.map { LatLng(it.lat, it.lng) })
                    showLive(first, liveWaits(joined, trains), pts)
                    return@launch
                }
                modeMinutes.value = modeMinutes.value - PlanMode.Transit
                // 구간마다 길은 있는데 이어 붙이니 탈 차가 없으면 막차가 지난 것
                plans.value = Load.Fail(if (statuses.all { it == "OK" }) NO_RIDE_NOW else "경유 경로를 찾지 못했어요. ${routeFailure(*statuses.toTypedArray())}")
                prefetchTimes(LatLng(o.lat, o.lng), d)
                if (statuses.all { it == "OK" || it == "NO_RESULTS" }) offerNext(pts, System.currentTimeMillis())
                return@launch
            }
            val (status, found) = tracked {
                com.eunho.tagohub.data.TransitSearch.find(o.lat, o.lng, d.lat, d.lng)
            }
            if (found.isEmpty()) {
                plans.value = Load.Fail(routeFailure(status))
                resetTimesIfRouteChanged(LatLng(o.lat, o.lng), d)
                prefetchTimes(LatLng(o.lat, o.lng), d)
                if (status == "NO_RESULTS") offerNext(listOf(o, d), System.currentTimeMillis())
                return@launch
            }
            // 막차가 지난 경로는 갈 수 있는 길처럼 보이지 않게 뺌
            val tt = com.eunho.tagohub.data.TransitRouter.lastTrains
            val (ok, gone) = found.sortedBy { it.minutes }.partition { com.eunho.tagohub.data.TransitLive.retime(it, com.eunho.tagohub.data.TransitRouter.kstDaySec(), { null }, tt) != null }
            if (ok.isEmpty()) {
                plans.value = Load.Fail(NO_RIDE_NOW)
                nextStart.value = 0
                resetTimesIfRouteChanged(LatLng(o.lat, o.lng), d)
                modeMinutes.value = modeMinutes.value - PlanMode.Transit   // 앞서 찾은 시간이 탭에 남지 않게
                prefetchTimes(LatLng(o.lat, o.lng), d)
                // 늦게 오는 막차를 아직 탈 수 있는지 실시간으로 한 번 더 봄
                val late = liveWaits(realWalks(gone.take(10)), tt)
                if (late.isEmpty()) { offerNext(listOf(o, d), System.currentTimeMillis()); return@launch }
                nextStart.value = null
                plans.value = Load.Ok(late)
                askFares(late)
                modeMinutes.value = modeMinutes.value + (PlanMode.Transit to late.minOf { it.minutes })
                canvas()?.fitTo(listOf(LatLng(o.lat, o.lng), LatLng(d.lat, d.lng)))
                return@launch
            }
            val shown = Load.Ok(ok.take(10))
            plans.value = shown
            askFares(shown.value)
            resetTimesIfRouteChanged(LatLng(o.lat, o.lng), d)
            modeMinutes.value = modeMinutes.value + (PlanMode.Transit to ok.minOf { it.minutes })
            prefetchTimes(LatLng(o.lat, o.lng), d)
            canvas()?.fitTo(listOf(LatLng(o.lat, o.lng), LatLng(d.lat, d.lng)))
            // 공공 자료 경로: 걷는 시간을 실제 길로 먼저 고치고(그래야 어느 차를 탈 수 있는지 맞음), 기다림을 실시간 도착으로 고쳐 다시 늘어놓음 (TransitLive)
            showLive(shown, liveWaits(realWalks(shown.value), tt), listOf(o, d))
        }
    }

    /** 기차·고속·시외버스를 타는 경로가 있으면 표 요금을 받음 (화면은 [com.eunho.tagohub.data.TrainFare.known] 을 봄) */
    private fun askFares(l: List<TripPlan>, day: java.time.LocalDate = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"))) {
        if (l.any { p -> p.legs.any { it.train || it.intercity } }) scope.launch { com.eunho.tagohub.data.TrainFare.load(repo, l, day) }
    }

    /** 실시간으로 다시 맞춘 목록으로 바꿈. 그사이 하나를 열어 보고 있으면 목록만 (연 경로는 스스로 새로 맞춤). 모두 막차가 지났으면 그렇게 알리고 다음 차를 찾음 */
    private suspend fun showLive(before: Load.Ok<List<TripPlan>>, list: List<TripPlan>, pts: List<PlanPoint>) {
        if (plans.value !== before && selected.value == null) return
        if (list.isEmpty()) {
            if (selected.value != null) return
            plans.value = Load.Fail(NO_RIDE_NOW)
            modeMinutes.value = modeMinutes.value - PlanMode.Transit
            // 지연이 또 바뀌어 [lateJob] 이 멈춰도 다음 차는 끝까지 찾게 따로
            planJob = scope.launch { offerNext(pts, System.currentTimeMillis()) }
            return
        }
        plans.value = Load.Ok(list)
        modeMinutes.value = modeMinutes.value + (PlanMode.Transit to list.minOf { it.minutes })
    }

    // ── 오늘 직접 고친 열차 지연이 바뀌면: 보고 있는 목록은 뒤에서 다시 찾아 바꾸고, 연 경로는 저절로 바꾸지 않고 알리기만 (웹 places.js checkLates 와 같음) ──
    init { scope.launch { com.eunho.tagohub.data.TrainLate.version.collect { lateSoon() } } }

    /** − / + 를 잇달아 누르는 동안은 기다렸다가. 찾는 사이 또 바뀌면 처음부터 다시 */
    private fun lateSoon() {
        lateJob?.cancel()
        lateJob = scope.launch { delay(LATE_WAIT_MS); checkLates() }
    }

    private suspend fun checkLates() {
        planJob?.join()
        val before = (plans.value as? Load.Ok) ?: return
        if (mode.value != PlanMode.Transit || before.value.none { com.eunho.tagohub.data.TransitPick.trainToday(it) }) return
        val edits = com.eunho.tagohub.data.TrainLate.edits()
        // 평균 지연을 받은 것만으로는 달라지지 않음
        val nos = com.eunho.tagohub.data.TransitPick.changedLates(lates, edits)
        val open = selected.value
        if (open != null) {
            lateChanged.value = com.eunho.tagohub.data.TransitPick.trainToday(open) && com.eunho.tagohub.data.TransitPick.trainNos(open).any { it in nos }
            return
        }
        if (nos.isEmpty()) { lateTried = null; return }
        if (edits == lateTried) return
        lateTried = if (planAgain(before, edits)) null else edits
    }

    /** 보던 목록([before])을 그대로 둔 채 다시 찾아, 다 맞춘 뒤 한 번에 바꿈. 자료를 못 받았으면 false (보던 것 그대로) */
    private suspend fun planAgain(before: Load.Ok<List<TripPlan>>, edits: Map<String, Map<String, Int>>): Boolean {
        val pts = lastPts
        if (pts.size < 2) return false
        val w = tripWhen.value
        if (w != null) {
            if (w.past() || !planWhen(pts.first(), pts.last(), pts.subList(1, pts.lastIndex), w, before)) return false
            lates = edits
            return true
        }
        val was = look; val run = runs; var taken = false
        try {
            val list = if (pts.size > 2) {
                val (codes, l, tt) = chain(pts, System.currentTimeMillis())
                if (l.isEmpty() && codes.any { it != "OK" && it != "NO_RESULTS" }) return false
                if (l.isEmpty()) l else liveWaits(l, tt)
            } else {
                val (code, l) = com.eunho.tagohub.data.TransitSearch.find(pts[0].lat, pts[0].lng, pts[1].lat, pts[1].lng)
                if (l.isEmpty() && code != "NO_RESULTS") return false
                if (l.isEmpty()) l else liveWaits(realWalks(l.sortedBy { it.minutes }.take(10)), com.eunho.tagohub.data.TransitRouter.lastTrains)
            }
            if (plans.value !== before || selected.value != null) return true
            taken = true
            lates = edits
            askFares(list)
            showLive(before, list, pts)
            return true
        } finally {
            if (!taken && run == runs) look = was
        }
    }

    /** 탈 차가 없을 때 다음에 언제 떠나면 되는지 (웹 places.js nextStart 와 같음): 3시간씩 하루 뒤까지, 첫 차가 오기 2분 앞에 정류장에 닿게 */
    private suspend fun offerNext(pts: List<PlanPoint>, from: Long) {
        nextStart.value = 0
        try {
            var next: Long? = null
            for (k in 1..8) {
                val at = from + k * 3 * 3_600_000L
                val found = if (pts.size > 2) {
                    val (codes, l) = chain(pts, at)
                    if (l.isEmpty() && codes.any { it != "OK" && it != "NO_RESULTS" }) break
                    l
                } else {
                    val (code, l) = tracked { com.eunho.tagohub.data.TransitSearch.find(pts[0].lat, pts[0].lng, pts[1].lat, pts[1].lng, at) }
                    if (l.isEmpty() && code != "NO_RESULTS") break
                    // 시간표로 맞춰 정말 탈 수 있는 것만 (모두 막차가 지났으면 시간표를 안 본 어림이 옴)
                    val tt = com.eunho.tagohub.data.TransitRouter.lastTrains
                    l.mapNotNull { com.eunho.tagohub.data.TransitLive.retime(it, com.eunho.tagohub.data.TransitRouter.kstDaySec(at), { null }, tt) }
                }
                // 기차는 늦더라도 계획 출발 5분 앞에 (RailRouter.BOARD_S)
                next = found.minOfOrNull { p -> p.legs.first().let { maxOf(0, (it.waitSec ?: 0) - if (it.train) 300 + (it.trainLate?.dep ?: 0) * 60 else 120) } }?.let { (at + it * 1000L) / 60_000 * 60_000 }
                if (next != null) break
            }
            nextStart.value = next?.takeIf { com.eunho.tagohub.data.TripWhen.error(it) == null }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { nextStart.value = null }
    }

    /** 경유지를 거치는 경로: 구간마다 받아 이어 붙임. (구간 결과 코드들, 빠른 순 경로, 탄 지하철 시간표) */
    private suspend fun chain(pts: List<PlanPoint>, start: Long): Triple<List<String>, List<TripPlan>, com.eunho.tagohub.data.TransitRouter.Timetable> {
        // 뒤 구간은 앞 구간이 끝날 무렵의 시각으로 찾음 (기차·지하철은 시각이 정해져 있음)
        var at = start
        val subs = HashMap<String, List<Pair<Int, List<String>>>>()
        val legs = pts.zipWithNext().map { (a, b) ->
            tracked {
                val (st, found) = com.eunho.tagohub.data.TransitSearch.find(a.lat, a.lng, b.lat, b.lng, at)
                com.eunho.tagohub.data.TransitRouter.lastTrains?.let { subs.putAll(it.deps) }
                // 걷는 시간을 실제 길로 먼저 고쳐야 어느 차를 탈 수 있는지 맞음
                st to realWalks(found.sortedBy { it.minutes }.take(3))
            }.also { r -> at += ((r.second.minOfOrNull { it.minutes } ?: 0) + 3) * 60_000L }
        }
        val trains = com.eunho.tagohub.data.TransitRouter.Timetable(subs)
        val statuses = legs.map { it.first }
        if (legs.any { it.second.isEmpty() }) return Triple(statuses, emptyList(), trains)
        var joined: List<TripPlan> = legs.first().second
        for ((_, next) in legs.drop(1)) joined = joined.flatMap { x -> next.map { y -> joinVia(x, y) } }.sortedBy { it.minutes }.take(9)
        // 이어 붙인 차례대로 탈 열차를 다시 맞추고, 탈 차가 없어진 것은 뺌
        joined = com.eunho.tagohub.data.RailRouter.dropSame(joined.mapNotNull { p ->
            com.eunho.tagohub.data.TransitLive.retime(p, com.eunho.tagohub.data.TransitRouter.kstDaySec(start), { null }, trains)
        }.sortedBy { it.minutes }, com.eunho.tagohub.data.RailRouter::rideKey)
        return Triple(statuses, joined, trains)
    }

    /**
     * 고른 출발·도착 시각으로 대중교통 (웹 places.js loadWhen·transitWhen 과 같음): 그날 시간표로만 맞추고 실시간 도착은 쓰지 않음.
     * 도착 시각이면 걸리는 시간을 어림해 한 번, 실제로 걸리는 시간을 안 뒤 한 번 더 찾아 가장 늦은 출발을 고름.
     * [before] 가 있으면 그 목록을 보는 동안 뒤에서 다시 찾는 것: 다 맞춘 뒤 한 번에 바꾸고, 자료를 못 받았으면 그대로 두고 false
     */
    private suspend fun planWhen(o: PlanPoint, d: PlanPoint, vias: List<PlanPoint>, w: com.eunho.tagohub.data.TripWhen, before: Load.Ok<List<TripPlan>>? = null): Boolean {
        val W = com.eunho.tagohub.data.TripWhen
        val arrive = w.kind == com.eunho.tagohub.data.TripWhen.Kind.Arrive
        val pts = listOf(o) + vias + d
        val ol = LatLng(o.lat, o.lng)
        note.value = "공공 자료(국가교통DB) 대중교통 길찾기 · ${W.text(w)} · 고른 날의 시간표, 없으면 배차 간격"
        suspend fun take(at: Long): Pair<String, List<com.eunho.tagohub.data.TripWhen.Found>> {
            val day = W.dayStart(at)
            if (vias.isNotEmpty()) chain(pts, at).let { (st, l, tt) -> return (st.firstOrNull { it != "OK" } ?: "OK") to l.map { com.eunho.tagohub.data.TripWhen.Found(it, day, tt) } }
            val (st, l) = tracked { com.eunho.tagohub.data.TransitSearch.find(o.lat, o.lng, d.lat, d.lng, at) }
            val tt = com.eunho.tagohub.data.TransitRouter.lastTrains
            return st to l.sortedBy { it.minutes }.take(8).map { com.eunho.tagohub.data.TripWhen.Found(it, day, tt) }
        }
        suspend fun fit(l: List<com.eunho.tagohub.data.TripWhen.Found>, times: Map<Triple<Long, String?, String?>, List<Int>?> = emptyMap()) =
            withContext(Dispatchers.Default) { w.fit(l, { f, leg -> times[Triple(f.day, leg.liveStopId, leg.liveRouteId)] }) }.take(8)
        fun show(l: List<TripPlan>): Load.Ok<List<TripPlan>> {
            modeMinutes.value = modeMinutes.value + (PlanMode.Transit to l.minOf { it.minutes })
            askFares(l, W.date(w.at))
            return Load.Ok(l).also { plans.value = it }
        }
        resetTimesIfRouteChanged(ol, d)
        var shown: Load.Ok<List<TripPlan>>? = null
        val all: List<com.eunho.tagohub.data.TripWhen.Found>
        val status: String
        if (!arrive) take(w.at).let { (st, l) -> status = st; all = l }
        else {
            fun soon(sec: Int) = maxOf(System.currentTimeMillis(), w.at - sec * 1000L)
            val guess = W.guessSec(pts.zipWithNext().sumOf { (a, b) -> com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, b.lat, b.lng) } / 1000)
            val (st, first) = take(soon(guess))
            if (first.isEmpty() && st != "NO_RESULTS") { status = st; all = first } else {
                // 먼 길은 오래 걸리니 첫 결과부터 보여 줌
                if (before == null) fit(first).takeIf { it.isNotEmpty() }?.let { shown = show(it) }
                val (st2, second) = take(soon((first.minOfOrNull { it.plan.minutes * 60 } ?: (guess * 6 / 10)) + 300))
                status = st2
                // 둘 다 막차 뒤라 없을 수 있음: 더 일찍 떠나 봄 (새벽 2시까지면 전날 밤 막차로)
                var more = first + second
                for (h in listOf(2, 3, 5)) {
                    if (soon(guess) <= System.currentTimeMillis() || fit(more).isNotEmpty()) break
                    if (h * 3600 <= guess) continue
                    more = more + take(soon(h * 3600)).second
                    if (soon(h * 3600) <= System.currentTimeMillis()) break
                }
                all = more
            }
        }
        // 걷는 길과 그날 버스 시간표까지 받아 다시 맞춤
        val walked = realWalks(all.map { it.plan }).mapIndexed { i, p -> com.eunho.tagohub.data.TripWhen.Found(p, all[i].day, all[i].trains) }
        // 버스 시간표는 떠나는 날 것으로 (밤 12시 넘어 도착하면 떠나는 날은 전날)
        val db = StopDb.peek()
        val times = if (db == null) emptyMap() else coroutineScope {
            walked.flatMap { f -> f.plan.legs.map { f.day to it } }.filter { (_, l) -> !l.station && l.liveStopId != null && l.liveRouteId != null }.distinctBy { (d, l) -> Triple(d, l.liveStopId, l.liveRouteId) }
                .map { (at, leg) -> async { Triple(at, leg.liveStopId, leg.liveRouteId) to runCatching { officialTimes(db, leg, com.eunho.tagohub.data.DayKind.of(W.date(at))) }.getOrNull() } }.awaitAll().toMap()
        }
        val out = fit(walked, times)
        if (before != null && (plans.value !== before || selected.value != null || (all.isEmpty() && status != "NO_RESULTS"))) return false
        // 첫 결과에서 벌써 하나를 열어 보고 있으면 목록은 그대로 둠
        if (shown == null || (plans.value === shown && selected.value == null)) {
            if (out.isNotEmpty()) show(out)
            else plans.value = Load.Fail(
                if (all.isEmpty()) (if (vias.isEmpty()) "" else "경유 경로를 찾지 못했어요. ") + routeFailure(status)
                else if (arrive) "그 시각까지 닿는 대중교통 경로를 찾지 못했어요. 도착 시각을 늦춰 보세요."
                else "그 시각에는 탈 수 있는 대중교통이 없어요. 시각을 바꿔 보세요.")
        }
        if (before == null) prefetchTimes(ol, d)
        if (before == null && selected.value == null) canvas()?.fitTo(pts.map { LatLng(it.lat, it.lng) })
        if (!arrive && plans.value is Load.Fail && (all.isNotEmpty() || status == "NO_RESULTS")) { if (before == null) offerNext(pts, w.at) else planJob = scope.launch { offerNext(pts, w.at) } }
        return true
    }

    /** 경로들의 걷는 구간(두 점만 이은 선)을 실제 길로. 같은 구간은 한 번만 찾고, 못 찾으면 어림 그대로 (웹 walkSteps 와 같음) */
    private suspend fun realWalks(list: List<TripPlan>): List<TripPlan> {
        val live = com.eunho.tagohub.data.TransitLive
        val memo = HashMap<Pair<LatLng, LatLng>, com.eunho.tagohub.data.WalkRouter.Ride?>()
        suspend fun way(a: LatLng, b: LatLng): com.eunho.tagohub.data.WalkRouter.Ride? {
            val key = a to b
            if (key !in memo) memo[key] = findWalk(a, b)
            return memo[key]
        }
        val sub = if (list.any { p -> p.legs.any { it.subway } }) withContext(Dispatchers.IO) { com.eunho.tagohub.data.SubRide.data() } else null
        return list.map { p ->
            val slots = live.walkSlots(p) ?: return@map p
            live.withWalks(p, p.walkPaths.orEmpty().mapIndexed { k, w ->
                if (w.size != 2 || live.inStation(p, slots[k])) return@mapIndexed null
                // 지하철역은 출구까지 (몇 번 출구인지도)
                com.eunho.tagohub.data.SubRide.byExit(sub, p.legs.getOrNull(slots[k] - 1), p.legs.getOrNull(slots[k]), w[0], w[1], ::way)?.let { return@mapIndexed it }
                val far = com.eunho.tagohub.core.Geo.meters(w[0].lat, w[0].lng, w[1].lat, w[1].lng)
                way(w[0], w[1])?.takeIf { !live.isBrokenWay(p, slots[k], it.meters, far) && !live.isPassage(p, slots[k], it.meters, far) }
                    ?.let { com.eunho.tagohub.data.TransitLive.Walked(it.full, it.meters, it.seconds, tunnel = it.tunnel) }
            })
        }
    }

    private suspend fun findWalk(a: LatLng, b: LatLng): com.eunho.tagohub.data.WalkRouter.Ride? = try {
        com.eunho.tagohub.data.WalkRouter.find(a, b, com.eunho.tagohub.data.WalkRouter.Mode.Walk)
    } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { null }

    /** 시각을 맞출 때 쓴 공식 시간표와 지하철 시간표 (보고 있는 경로를 새 실시간으로 다시 맞출 때도 씀) */
    private class Look(val times: Map<Pair<String?, String?>, List<Int>?> = emptyMap(), val trains: com.eunho.tagohub.data.TransitRouter.Timetable? = null) {
        fun fit(p: TripPlan): TripPlan? = com.eunho.tagohub.data.TransitLive.retime(p, p.now0 ?: com.eunho.tagohub.data.TransitRouter.kstDaySec(), { times[it.liveStopId to it.liveRouteId] }, trains)
    }
    private var look = Look()

    /** 경로들의 기다림을 실시간 도착(버스·수도권 지하철, 갈아타는 것까지)으로, 없으면 공식 시간표로 (웹 refineWaits 와 같음) */
    private suspend fun liveWaits(list: List<TripPlan>, trains: com.eunho.tagohub.data.TransitRouter.Timetable?): List<TripPlan> = coroutineScope {
        val begun = list.map { com.eunho.tagohub.data.TransitLive.begin(it) }
        look = Look(trains = trains)
        val live = async { askLives(begun, trains, wide = false) }
        val db = StopDb.peek()
        val times = if (db == null) emptyMap() else
            begun.flatMap { it.legs }.filter { !it.station && it.liveStopId != null && it.liveRouteId != null }.distinctBy { it.liveStopId to it.liveRouteId }
                .map { leg -> async { (leg.liveStopId to leg.liveRouteId) to try { officialTimes(db, leg) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { null } } }.awaitAll().toMap()
        val now = Look(times, trains).also { look = it }
        val asked = live.await()
        // 막차가 지난 경로는 뺌 (모두 그러면 빈 목록). 버스가 늦어 같은 기차를 타게 된 경로는 하나만
        com.eunho.tagohub.data.RailRouter.dropSame(asked.mapNotNull(now::fit).sortedBy { it.minutes })
    }

    /** 타는 곳 하나에서 받은 것 */
    private class Got(val at: Long, val stopNo: String?, val buses: List<BusArrival>?, val trains: List<com.eunho.tagohub.data.SubwayArrival>?)

    /** 곧 탈 구간마다 타는 곳 실시간 도착을 받아 붙임. 같은 정류장·역은 한 번만 물음. [wide]: 그 노선이 없으면 둘레의 같은 이름 정류장도 (보고 있는 경로만) */
    private suspend fun askLives(list: List<TripPlan>, trains: com.eunho.tagohub.data.TransitRouter.Timetable?, wide: Boolean): List<TripPlan> {
        val live = com.eunho.tagohub.data.TransitLive; val sub = com.eunho.tagohub.data.SubRide
        val want = list.map { p -> live.askable(p).filter { !p.legs[it].subway || sub.liveLine(p.legs[it]) != null } }
        fun key(l: TripLeg) = if (wide) "${l.liveStopId}|${l.liveRouteId ?: l.routeNo}" else l.liveStopId
        val got = coroutineScope {
            list.flatMapIndexed { i, p -> want[i].map { p.legs[it] } }.distinctBy(::key).map { l -> async { key(l) to if (l.subway) askTrains(l) else askBuses(l, wide) } }.awaitAll().toMap()
        }
        return withContext(Dispatchers.IO) {
            sub.data()   // 역 이름 (급행이 서는 역을 가릴 때)
            list.mapIndexed { i, p ->
                p.copy(legs = p.legs.mapIndexed legs@{ k, l ->
                    val g = (if (k in want[i]) got[key(l)] else null) ?: return@legs l
                    val rows = if (l.subway) sub.trainsFor(l, g.trains ?: return@legs l, sub.lineOf(sub.liveLine(l)!!), trains?.deps?.get(l.liveStopId),
                        p.now0!! + ((g.at - p.t0!!) / 1000).toInt(), java.time.Instant.ofEpochMilli(g.at).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDateTime())
                    else live.busLives(g.buses ?: return@legs if (g.stopNo == null) l else l.copy(stopNo = g.stopNo), l)
                    live.withLives(l, com.eunho.tagohub.data.LegLives(g.at, rows), g.stopNo)
                })
            }
        }
    }

    private suspend fun askTrains(l: TripLeg): Got? {
        val line = com.eunho.tagohub.data.SubRide.liveLine(l) ?: return null
        val rows = (kotlinx.coroutines.withTimeoutOrNull(8_000) { Graph.seoul.arrivalsOn(com.eunho.tagohub.data.SubRide.plain(l.pathNames.firstOrNull() ?: l.boardName), line) } as? TagoResult.Success)?.data ?: return null
        return Got(System.currentTimeMillis(), null, null, rows)
    }

    /**
     * 타는 정류장 실시간 도착. [wide] 면 그 정류장에 이 노선이 없을 때 타는 곳 근처의 같은 이름 정류장을 시군마다 물음: 시군 경계 정류장은 같은 자리에
     * 시군마다 정류장이 따로 있어서(예: 완주 우석대학교 = 익산 정류장에만 익산 버스 도착정보) 한 곳만 물으면 다른 지역 버스가 안 나왔음.
     */
    private suspend fun askBuses(l: TripLeg, wide: Boolean): Got? {
        val db = StopDb.peek() ?: return null
        suspend fun ask(s: BusStop) = (com.eunho.tagohub.ui.bus.cardArrivalsFor(repo, s, timesMs = 8_000, farMs = 6_000) as? TagoResult.Success)?.data
        val stop = l.liveStopId?.let { id -> withContext(Dispatchers.IO) { db.byId(id) } }
        val own = stop?.let { ask(it) }
        if (!wide || own?.any { com.eunho.tagohub.data.TransitLive.matches(it, l) } == true) return if (stop == null) null else Got(System.currentTimeMillis(), stop.nodeNo, own, null)
        val near = boardStops.getOrPut("${l.boardName}|${l.boardLat}|${l.boardLng}") { boardStopsNear(db, l) }.filter { it.nodeId != stop?.nodeId }
        val more = coroutineScope { near.map { s -> async { ask(s) } }.awaitAll() }.filterNotNull().flatten()
        if (own == null && more.isEmpty()) return stop?.let { Got(System.currentTimeMillis(), it.nodeNo, null, null) }
        return Got(System.currentTimeMillis(), stop?.nodeNo, (own.orEmpty() + more).distinctBy { Triple(it.routeNo, it.prevStops, it.arrSeconds) }, null)
    }

    /** 버스 구간의 타는 정류장 오늘 시각(하루 중 분): 지자체 공식 배차시간표가 있는 노선만, 없으면 null */
    private suspend fun officialTimes(db: StopDb, leg: TripLeg, day: com.eunho.tagohub.data.DayKind = com.eunho.tagohub.data.DayKind.today()): List<Int>? {
        val route = leg.liveRouteId ?: return null
        if (com.eunho.tagohub.data.CityTimetable.areaOf(route) == null) return null
        val deps = com.eunho.tagohub.data.CityTimetable.fetch(route, leg.routeNo) ?: return null
        val stop = withContext(Dispatchers.IO) { db.byId(leg.liveStopId!!) } ?: return null
        val stops = com.eunho.tagohub.ui.bus.routeStopsFor(repo, route, stop.cityCode)
        val seqs = stops.filter { it.nodeId == stop.nodeId }.map { it.ord }
        // 노선 맨 끝에만 있는 정류장은 내리는 곳
        if (seqs.isEmpty() || seqs.all { it == stops.last().ord }) return null
        val end = com.eunho.tagohub.ui.bus.routeInfoFor(repo, route, stop.cityCode)?.endName
        val mins = com.eunho.tagohub.data.RouteTravel.timetableFn(stops, com.eunho.tagohub.data.SharedSegTimes.fetch(route), route)
        return com.eunho.tagohub.data.CityTimetable.stopTimes(deps, day, stops, seqs, end, mins)
    }

    private fun routeFailure(vararg statuses: String): String {
        val status = statuses.firstOrNull { it != "OK" && it != "NO_RESULTS" }
            ?: statuses.firstOrNull { it != "OK" }
            ?: "NO_RESULTS"
        return com.eunho.tagohub.data.TransitPlan.message(status) ?: "대중교통 경로를 찾지 못했어요."
    }

    /** 노선 ID → 도시코드 (TAGO 노선의 정류장 목록·도착을 받을 때) */
    private val routeCity = HashMap<String, String>()

    /** 목록에서 경로를 미리 봄: 지도에 그리기만 하고 상세·실시간 도착은 열지 않음 */
    fun preview(p: TripPlan) {
        drawJob?.cancel()
        drawJob = scope.launch { draw(p) }
    }

    fun select(p: TripPlan?) {
        // 막차가 지난 경로를 닫으면 목록에서도 뺌. 남은 것이 없으면 처음부터 다시 찾음
        if (p == null && missedNow.value) {
            val left = (plans.value as? Load.Ok)?.value.orEmpty().filter { it != selected.value }
            if (left.isEmpty()) { drawJob?.cancel(); plan(); return }
            plans.value = Load.Ok(left)
        }
        // 지도가 다시 붙어 같은 경로를 또 고른 것이면 알리던 것은 그대로
        if (p != selected.value) { missedNow.value = false; lateChanged.value = false }
        selected.value = p
        lateSoon()
        liveJob?.cancel()
        boardStops.clear()
        if (p == null) {
            drawJob?.cancel()
            canvas()?.setTrip(emptyList(), emptyList())
            return
        }
        drawJob?.cancel()
        drawJob = scope.launch { draw(p) }
        // 고른 시각의 경로는 지금 오는 차와 상관없음
        if (p.leaveAt != null) return
        // 보는 동안 20초마다 실시간을 새로 받아 기다림·갈아탈 차·걸리는 시간·도착 시각까지 다시 맞춤 (웹 renewLive 와 같음)
        liveJob = scope.launch {
            var cur = com.eunho.tagohub.data.TransitLive.begin(p).also { swap(p, it) }
            // 막 받은 것이면 한 주기 뒤부터
            val age = cur.legs.mapNotNull { it.lives?.at }.minOrNull()?.let { System.currentTimeMillis() - it } ?: Long.MAX_VALUE
            if (age < LIVE_MS) delay(LIVE_MS - age)
            while (true) {
                com.eunho.tagohub.core.AppState.awaitTripVisible()
                val asked = askLives(listOf(cur), look.trains, wide = true)[0]
                val fit = look.fit(asked)
                missedNow.value = fit == null
                val next = fit ?: asked
                swap(cur, next)
                cur = next
                com.eunho.tagohub.core.AppState.pause(LIVE_MS)
            }
        }
    }

    /** 보고 있는 경로를 새로 맞춘 것으로 (목록의 차례는 그대로) */
    private fun swap(old: TripPlan, new: TripPlan) {
        if (old == new) return
        if (selected.value == old) selected.value = new
        (plans.value as? Load.Ok)?.let { l -> if (l.value.any { it == old }) plans.value = Load.Ok(l.value.map { if (it == old) new else it }) }
    }

    /** 경로마다 타는 곳 정류장 목록은 한 번만 찾음 (20초마다 다시 찾지 않게) */
    private val boardStops = java.util.concurrent.ConcurrentHashMap<String, List<BusStop>>()

    /**
     * 길찾기 구간의 타는 곳: 경로 시작점 80m 안에서 이름이 같은 정류장을 시군마다 하나씩(가까운 것), 최대 4곳.
     * 앱 안 정류장 파일에 없는 정류장(예: 익산 ISB…)도 있어서 TAGO 주변 정류장도 봄. 같은 이름이 없으면 가장 가까운 정류장 하나.
     */
    private suspend fun boardStopsNear(db: StopDb, leg: TripLeg): List<BusStop> {
        val lat = leg.boardLat ?: return emptyList()
        val lng = leg.boardLng ?: return emptyList()
        fun n(s: String) = s.replace(Regex("[\\s.·()]"), "")
        val fromFile = withContext(Dispatchers.IO) { db.near(lat, lng, 80.0, 20) }
        val fromTago = (repo.busStopsNear(lat, lng) as? TagoResult.Success)?.data?.stops.orEmpty()
            .mapNotNull { s -> if (s.lat != null && s.lng != null) s to com.eunho.tagohub.core.Geo.meters(lat, lng, s.lat!!, s.lng!!) else null }
            .filter { it.second <= 80.0 }
        val all = (fromFile + fromTago).distinctBy { it.first.nodeId }.sortedBy { it.second }
        val same = all.filter { n(it.first.name) == n(leg.boardName) }
            .groupBy { it.first.cityCode }.map { (_, l) -> l.first() }.sortedBy { it.second }.take(4).map { it.first }
        return same.ifEmpty { listOfNotNull(all.firstOrNull()?.first) }
    }

    private var drawJob: kotlinx.coroutines.Job? = null

    /** 그린 경로에서 길을 못 찾아 직선으로 둔 곳이 있으면 안내 글 (경로 상세에 보임, 2026-12-22) */
    val straightNote = MutableStateFlow<String?>(null)
    /** 지금 그린 대중교통 경로의 선. 나의 이동 지도에 남길 때 정류장 사이를 곧게 잇지 않게 (data/MyTrips.kt) */
    val drawnLines = MutableStateFlow<com.eunho.tagohub.data.MyTrips.Drawn?>(null)

    private suspend fun draw(p: TripPlan) {
        val c = canvas() ?: return
        val db = StopDb.peek()
        val o = origin.value ?: me()?.let { PlanPoint("내 위치", null, it.lat, it.lng) } ?: center()?.let { PlanPoint("", null, it.lat, it.lng) }
        val d = dest.value
        val segs = ArrayList<TripSegment>()
        val marks = ArrayList<TripMark>()
        val all = ArrayList<LatLng>()
        straightNote.value = null
        var walkMissed = false; var roadMissed = false; var passage = false; var detour = false; var tunnels = p.walkTunnels
        val os = LatLng(p.origin.lat ?: 0.0, p.origin.lng ?: 0.0)
        val ds = LatLng(p.dest.lat ?: 0.0, p.dest.lng ?: 0.0)
        p.walkPaths?.let { walks ->
            // 공공 자료 길찾기는 버스는 정류장끼리, 걷기는 두 점만 이은 선 → 먼저 그대로 보여 주고, 도로를 따라가는 선을 받아 바꿈 (웹 busShapes·walkSteps)
            val pub = p.source?.startsWith(com.eunho.tagohub.data.TransitRouter.SOURCE) == true
            if (pub) {
                c.setTrip(walks.map { TripSegment(it, WALK, true) } + p.legs.mapIndexedNotNull { i, l -> l.path?.let { TripSegment(it, lineColor(l, i), false) } }, emptyList())
                c.fitTo(walks.flatten() + p.legs.flatMap { it.path.orEmpty() })
            }
            val slots = com.eunho.tagohub.data.TransitLive.walkSlots(p)
            val walked = ArrayList<List<LatLng>>(); val ridden = ArrayList<List<LatLng>>()
            walks.forEachIndexed { k, w ->
                val slot = slots?.get(k); val a = w.first(); val b = w.last()
                val far = com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, b.lat, b.lng)
                val line = when {
                    !pub || w.size > 2 || far < 30 || (slot != null && com.eunho.tagohub.data.TransitLive.inStation(p, slot)) -> w
                    else -> {
                        val r = findWalk(a, b)
                        when {
                            r == null -> w.also { walkMissed = true }
                            slot != null && com.eunho.tagohub.data.TransitLive.isPassage(p, slot, r.meters, far) -> w.also { passage = true }
                            else -> r.full.also { tunnels += r.tunnel }
                        }
                    }
                }
                if (pub && line.size > 2 && com.eunho.tagohub.data.TransitLive.isDetour(line.zipWithNext { x, y -> com.eunho.tagohub.core.Geo.meters(x.lat, x.lng, y.lat, y.lng) }.sum().toInt(), far)) detour = true
                segs += TripSegment(line, WALK, true); all += line; walked += line
                // 역 승강장과 출구 사이는 옅은 점선으로
                if (pub && slot != null) listOfNotNull(
                    p.legs.getOrNull(slot - 1)?.takeIf { it.subway }?.ends?.last()?.let { it to line.first() },
                    p.legs.getOrNull(slot)?.takeIf { it.subway }?.ends?.first()?.let { line.last() to it },
                ).filter { (x, y) -> com.eunho.tagohub.core.Geo.meters(x.lat, x.lng, y.lat, y.lng) > 10 }.forEach { (x, y) -> segs += TripSegment(listOf(x, y), GAP_GRAY, true) }
            }
            p.legs.forEachIndexed { i, leg ->
                val path = (if (pub) busRoad(leg) ?: coachRoad(leg) { roadMissed = true } else null) ?: legPath(leg, db)
                segs += TripSegment(path, lineColor(leg, i), false)
                all += path; ridden += path
                nameTag(leg, path, i)?.let { marks += it }
                if (i < p.legs.lastIndex) {
                    val a = leg.alightLat
                    val b = leg.alightLng
                    if (a != null && b != null) marks += TripMark(a, b, "환", MARK_TRANSFER)
                }
            }
            o?.let { marks += TripMark(it.lat, it.lng, "출", MARK_START); all += LatLng(it.lat, it.lng) }
            d?.let { marks += TripMark(it.lat, it.lng, "도", MARK_END); all += LatLng(it.lat, it.lng) }
            c.setTrip(segs, marks)
            c.fitTo(all)
            drawnLines.value = com.eunho.tagohub.data.MyTrips.Drawn(com.eunho.tagohub.data.MyTrips.lineKey(p), walked, ridden)
            straightNote.value = listOfNotNull(
                "걷는 길을 찾지 못한 곳은 직선으로 표시했어요. 거리와 시간이 실제와 다를 수 있어요".takeIf { walkMissed },
                "버스 도로를 찾지 못한 구간은 직선으로 표시했어요".takeIf { roadMissed },
                "역 출구·통로 자료가 없는 곳은 걷는 거리를 직선으로 어림했어요".takeIf { passage },
                "역·건물 안 통로는 자료에 없어 바깥 길로 계산했어요. 실제로는 더 가까울 수 있어요".takeIf { detour },
                "걷는 길에 인도 표시 없는 터널·지하차도가 ${tunnels}곳 있어요. 차를 조심하세요".takeIf { tunnels > 0 },
            ).joinToString("\n").ifEmpty { null }
            return
        }
        o?.let { segs += TripSegment(walkLine(LatLng(it.lat, it.lng), os), WALK, true); all += LatLng(it.lat, it.lng) }
        p.legs.forEachIndexed { i, leg ->
            if (i > 0) {
                // 다른 정류장으로 걸어서 갈아타는 구간
                val prev = p.legs[i - 1]
                if (prev.alightStopId != leg.boardStopId) {
                    val a = db?.byId(prev.alightStopId)
                    val b = db?.byId(leg.boardStopId)
                    if (a?.lat != null && b?.lat != null) {
                        segs += TripSegment(walkLine(LatLng(a.lat!!, a.lng ?: 0.0), LatLng(b.lat!!, b.lng ?: 0.0)), WALK, true)
                    }
                }
            }
            val path = legPath(leg, db)
            segs += TripSegment(path, LEG_COLORS[i % LEG_COLORS.size], false)
            all += path
            nameTag(leg, path, i)?.let { marks += it }
        }
        d?.let { segs += TripSegment(walkLine(ds, LatLng(it.lat, it.lng)), WALK, true); all += LatLng(it.lat, it.lng) }
        o?.let { marks += TripMark(it.lat, it.lng, "출", MARK_START) }
        p.legs.getOrNull(1)?.let { _ ->
            db?.byId(p.legs[0].alightStopId)?.let { s -> if (s.lat != null && s.lng != null) marks += TripMark(s.lat!!, s.lng!!, "환", MARK_TRANSFER) }
        }
        d?.let { marks += TripMark(it.lat, it.lng, "도", MARK_END) }
        c.setTrip(segs, marks)
        c.fitTo(all)
    }

    /** 탑승 구간 선 한가운데의 노선 이름표 (버스 번호·호선) */
    private fun nameTag(leg: TripLeg, path: List<LatLng>, i: Int): TripMark? {
        if (path.size < 2 || leg.routeNo.isBlank()) return null
        val mid = com.eunho.tagohub.data.Shapes.along(path, 0.5)
        return TripMark(mid.lat, mid.lng, leg.routeNo, lineColor(leg, i), tag = true)
    }

    /** 걷는 길: 공공 도로중심선(WalkRouter) (30m 안이거나 못 찾으면 직선) */
    private suspend fun walkLine(a: LatLng, b: LatLng, missed: () -> Unit = {}): List<LatLng> {
        if (com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, b.lat, b.lng) < 30) return listOf(a, b)
        return com.eunho.tagohub.data.WalkRouter.find(a, b, com.eunho.tagohub.data.WalkRouter.Mode.Walk)?.full ?: listOf(a, b).also { missed() }
    }

    /** 공공 자료 길찾기의 버스 구간을 노선 도로 모양에서 잘라 (못 받거나 정류장과 안 맞으면 null) */
    private suspend fun busRoad(leg: TripLeg): List<LatLng>? {
        val id = leg.liveRouteId ?: return null
        val stops = leg.path?.takeIf { !leg.station && it.size >= 2 } ?: return null
        val line = kotlinx.coroutines.withTimeoutOrNull(8000) { com.eunho.tagohub.data.AppShapes.ride(id, leg.routeNo) } ?: return null
        return withContext(Dispatchers.Default) { Shapes.rideLine(line, stops) }
    }

    /** 노선 모양이 없는 버스 구간(시외·고속버스 등): 1km 넘는 정류장 사이를 자동차 길찾기로 이음. 못 찾은 사이는 직선 (웹 transitwalk.js coachRoads 와 같음) */
    private suspend fun coachRoad(leg: TripLeg, missed: () -> Unit = {}): List<LatLng>? {
        val stops = leg.path?.takeIf { !leg.station && it.size >= 2 } ?: return null
        val rest = { i: Int -> "휴게소" in leg.pathNames.getOrElse(i) { "" } }
        val out = arrayListOf(stops[0])
        var got = false
        for (i in 0 until stops.lastIndex) {
            val a = stops[i]; val b = stops[i + 1]
            val far = com.eunho.tagohub.core.Geo.meters(a.lat, a.lng, b.lat, b.lng)
            val road = if (far < 1000) null else kotlinx.coroutines.withTimeoutOrNull(20000) { com.eunho.tagohub.data.CarRouter.coach(a, b, rest(i), rest(i + 1)) }
            if (road != null && road.distanceMeters <= far * 2.2) { out += road.points; got = true } else if (far >= 1000) missed()
            out += b
        }
        return out.takeIf { got }
    }

    /** 버스 구간 선: 전주시 노선 모양을 탄 정류장~내린 정류장 사이만 잘라서. 실패하면 정류장끼리 직선 */
    private suspend fun legPath(leg: TripLeg, db: StopDb?): List<LatLng> {
        val straight = listOfNotNull(
            leg.boardLat?.let { la -> leg.boardLng?.let { LatLng(la, it) } },
            leg.alightLat?.let { la -> leg.alightLng?.let { LatLng(la, it) } },
        )
        // 지도에서 손으로 고친 노선 모양이 있으면 타는 곳~내리는 곳만 잘라 씀 (지하철은 노선 이름, 버스는 노선 id)
        if (straight.size == 2) {
            val fixed = if (leg.subway) com.eunho.tagohub.data.MapEdits.railShape(com.eunho.tagohub.data.SubwayRegion.of(straight[0].lat, straight[0].lng), leg.routeNo) else com.eunho.tagohub.data.MapEdits.busShape(leg.routeId)
            if (fixed != null) (Shapes.slice(fixed, straight[0], straight[1], 300.0) ?: Shapes.slice(fixed.reversed(), straight[0], straight[1], 300.0))?.let { return it }
        }
        leg.path?.takeIf { it.size >= 2 }?.let { return it } // 길찾기 결과의 경로
        if (leg.subway) return straight // 지하철 구간 (서울시 경로검색): 타는 역 → 내리는 역
        val city = routeCity[leg.routeId] ?: if (com.eunho.tagohub.data.SeoulBus.isSeoul(leg.routeId)) "11" else "35010"
        val stops = com.eunho.tagohub.ui.bus.routeStopsFor(repo, leg.routeId, city).filter { it.lat != null && it.lng != null }
        val i = stops.indexOfFirst { it.ord == leg.fromSeq }.takeIf { it >= 0 } ?: stops.indexOfFirst { it.nodeId == leg.boardStopId }
        val j = stops.indexOfFirst { it.ord == leg.toSeq }.takeIf { it > i } ?: stops.indexOfLast { it.nodeId == leg.alightStopId }
        if ((i < 0 || j <= i) && straight.size == 2) return straight
        if (i < 0 || j <= i) {
            val a = db?.byId(leg.boardStopId)
            val b = db?.byId(leg.alightStopId)
            return listOfNotNull(
                a?.let { s -> s.lat?.let { LatLng(it, s.lng ?: 0.0) } },
                b?.let { s -> s.lat?.let { LatLng(it, s.lng ?: 0.0) } },
            )
        }
        val pts = stops.map { LatLng(it.lat!!, it.lng!!) }
        // 노선 모양: 휴대폰에 저장된 것, 없으면 전주 노선은 전주시 노선 모양
        val shape = withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.shape(leg.routeId) }
            ?: if (Jeonju.isJeonju(leg.routeId)) (Graph.jeonju.drawing(leg.routeId) as? TagoResult.Success)?.data else null
        if (shape != null && shape.size >= 2) {
            val idx = Shapes.stopIndices(shape, pts)
            if (idx[j] > idx[i]) return listOf(pts[i]) + shape.subList(idx[i], idx[j] + 1) + pts[j]
        }
        return pts.subList(i, j + 1)
    }

    companion object {
        /** 지금 출발로 찾았는데 모두 막차가 지났을 때 (웹 places.js 와 같은 글) */
        private const val NO_RIDE_NOW = "지금은 탈 수 있는 대중교통이 없어요. 시각을 바꿔 보세요."
        /** 열차 지연을 고친 뒤 이만큼 기다렸다가 다시 찾음 (웹과 같음) */
        private const val LATE_WAIT_MS = 2_000L
        /** 보고 있는 경로의 실시간을 새로 받는 주기 */
        private const val LIVE_MS = 20_000L
        val LEG_COLORS = listOf(0xFF2E8B57.toInt(), 0xFF3D5BAB.toInt())
        /** 기차 구간 색 (웹 길찾기와 같음) */
        const val RAIL_COLOR = 0xFF6D4FC2.toInt()
        fun lineColor(leg: TripLeg, i: Int): Int = if (leg.train) RAIL_COLOR else LEG_COLORS[i % LEG_COLORS.size]
        val WALK = 0xFF7A8494.toInt()
        /** 길이 없는 곳(출발·도착 점 ↔ 가장 가까운 길) 연결선: 걷기선보다 옅게 */
        val GAP_GRAY = 0xFFC4C9D1.toInt()
        val MARK_START = 0xFF1A73E8.toInt()
        val MARK_TRANSFER = 0xFFE08A00.toInt()
        val MARK_END = 0xFFD7262E.toInt()
    }
}

/** 길찾기 결과 정렬 (최단시간·최소도보·최소환승·최저요금) */
typealias PlanSort = com.eunho.tagohub.data.TransitPick.Sort
