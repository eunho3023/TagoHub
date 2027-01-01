package com.eunho.tagohub.ui.map

import android.app.Application
import android.content.Context
import androidx.compose.ui.graphics.toArgb
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.eunho.tagohub.core.Chosung
import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.core.HeadingMath
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.toLoad
import com.eunho.tagohub.core.valueOrNull
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.BusSearch
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.City
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.KlidBusPosition
import com.eunho.tagohub.data.GpsTracker
import com.eunho.tagohub.data.ItsCctv
import com.eunho.tagohub.data.ItsCctvRepository
import com.eunho.tagohub.data.ItsRoadFeature
import com.eunho.tagohub.data.ItsRoadRepository
import com.eunho.tagohub.data.ItsTrafficRow
import com.eunho.tagohub.data.ItsForecastRow
import com.eunho.tagohub.data.ItsMainlineSection
import com.eunho.tagohub.data.ItsFogSection
import com.eunho.tagohub.data.KricStationCodeIndex
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.MetroStation
import com.eunho.tagohub.data.RoadShapeClient
import com.eunho.tagohub.data.Shapes
import com.eunho.tagohub.data.Place
import com.eunho.tagohub.data.SeoulLines
import com.eunho.tagohub.data.SeoulMappers
import com.eunho.tagohub.data.StationGroup
import com.eunho.tagohub.data.StationIndex
import com.eunho.tagohub.data.StopDb
import com.eunho.tagohub.data.RouteDirections
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.data.RouteTravel
import com.eunho.tagohub.data.MergedStop
import com.eunho.tagohub.data.StopMerge
import com.eunho.tagohub.data.DayKind
import com.eunho.tagohub.data.Jeonju
import com.eunho.tagohub.data.JeonjuMappers
import com.eunho.tagohub.data.JeonjuTimetable
import com.eunho.tagohub.data.RouteTimes
import com.eunho.tagohub.data.TripPlanner
import com.eunho.tagohub.data.SubwayArrival
import com.eunho.tagohub.data.SubwayTrain
import com.eunho.tagohub.data.UticIncident
import com.eunho.tagohub.data.UticIncidentRepository
import com.eunho.tagohub.data.UticRoadRisk
import com.eunho.tagohub.data.UticRoadRiskRepository
import com.eunho.tagohub.data.UticSafetyPoint
import com.eunho.tagohub.data.UticSafetyRepository
import com.eunho.tagohub.ui.bus.BusDest
import com.eunho.tagohub.ui.bus.RouteBusCache
import com.eunho.tagohub.ui.bus.StopRouteRow
import com.eunho.tagohub.ui.bus.busTag
import com.eunho.tagohub.ui.bus.busCaption
import com.eunho.tagohub.ui.bus.plainRouteNo
import com.eunho.tagohub.ui.bus.loadRouteData
import com.eunho.tagohub.ui.bus.loadStopBoard
import com.eunho.tagohub.ui.bus.loadDirection
import com.eunho.tagohub.ui.bus.refreshBusData
import com.eunho.tagohub.ui.bus.routeStopsFor
import com.eunho.tagohub.ui.bus.routeInfoFor
import com.eunho.tagohub.ui.bus.stopRoutesFor
import com.eunho.tagohub.ui.subway.StationDetail
import com.eunho.tagohub.ui.subway.StationDetailController
import com.eunho.tagohub.data.StationFacilityIndex
import com.eunho.tagohub.ui.theme.busRouteColor
import com.eunho.tagohub.ui.theme.subwayLineColor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.Duration
import java.time.LocalDateTime
import org.json.JSONArray
import org.json.JSONObject

enum class MapPanel { None, Stop, Route, Station, Train, Plan }

/** 열차 한 대의 행선지까지 경로 (열차를 누르거나, 역 도착정보의 "~행"을 누르면) */
data class TrainView(
    val lineId: String,
    val lineName: String,
    val dest: String?,
    /** 지도에서 강조할 열차 id (실시간 위치와 못 맞추면 null) */
    val trainId: String?,
    val trainNo: String?,
    /** "종각 출발" 같은 현재 상태 */
    val status: String?,
    val path: List<MetroStation>,
    /** 패널·지도에서 강조할 역 (누른 역 또는 열차가 있는 역) */
    val focusNorm: String?,
    /** 열차가 지금 있는 역 */
    val trainAtNorm: String?,
    /** 기점 (path 의 첫 역) */
    val originNorm: String? = null,
    /** 전역 (열차가 방금 떠난 바로 앞 역) */
    val previousNorm: String? = null,
    /** 시간표로 그리는 열차(KTX·ITX·무궁화, 대구·대전·광주·김해)면 정차역 시각표. 있으면 [path] 대신 이것을 보임 */
    val timed: TimedTrain? = null,
    /** 지도에서 누른 수도권 실시간 열차: 위치를 다시 받을 때마다 상태·경로도 새로 */
    val live: Boolean = false,
)

/** 정차역 하나: 운행일 0시부터 초 (자정 넘으면 86400 넘음). 첫 역은 도착 = 출발 */
data class TimedStop(val name: String, val arrSec: Int, val depSec: Int, /** 지연을 더하기 전 계획 시각 */ val planArrSec: Int = arrSec, val planDepSec: Int = depSec, /** 늦은 분 */ val late: Int = 0, /** 지연을 고칠 때 쓰는 역 이름 (못 고치면 null) */ val lateKey: String? = null)

/** 간선 열차 지연: [avg] 최근 2주 평균 기록이 있는지, [user] 사람이 고친 것인지, [from] 누가 고쳤는지, [canReset] 되돌릴 수 있는지, [forAll] 고치면 모든 사용자에게 보이는지 */
data class TimedLate(val no: String, val avg: Boolean, val user: Boolean, val from: com.eunho.tagohub.data.TrainLate.From?, val canReset: Boolean, val forAll: Boolean)

/**
 * 시간표 열차의 출발역 → 종착역과 정차역 (웹 topis.js 열차 카드와 같음).
 * [clock]: 지금이 이 열차 운행일 0시부터 몇 초인지 (창이 떠 있는 동안 다시 셈)
 */
data class TimedTrain(val badge: String, val color: Int, val stops: List<TimedStop>, val late: TimedLate? = null, /** 중련 짝이 따로 달리는 구간 (제목, 정차역) */ val solos: List<Pair<String, List<TimedStop>>> = emptyList(), /** 시간표를 받은 때 */ val made: String? = null, /** 정해진 날에만 다니는 임시열차 번호 */ val extras: List<String> = emptyList(), val clock: () -> Int)

/** 버스 탭 / 지하철 탭 — 같은 지도 화면을 레이어만 다르게 */
/** Transit = 버스·지하철을 한 지도에 (정류장·역·버스·열차 모두) */
enum class MapMode { Bus, Subway, Transit }

/** 노선 패널이 처음 열리는 높이(화면 비율). 정류장 목록이 바로 보이게 (지도 맞춤도 이 높이를 비켜서) */
internal const val ROUTE_SHEET_FRAC = 0.7f

class MapViewModel(app: Application) : AndroidViewModel(app) {
    /** 선형(모양)이 없는 노선의 버스를 도로 위에 붙일 때 쓰는 도로 링크 (처음 필요할 때 한 번 읽음) */
    private var roadLinks: com.eunho.tagohub.data.RoadLinkIndex? = null
    init {
        // 관리자가 예약한 차량 문구: 지도를 보는 동안 5분마다
        viewModelScope.launch {
            while (true) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                com.eunho.tagohub.data.NoticeClient.phrases()?.let { com.eunho.tagohub.data.VehiclePhrases.set(it) }
                delay(5 * 60_000L)
            }
        }
        // 정체 구간을 지도에 찍을 VDS 위치 파일 (assets/ex_vds.json)
        com.eunho.tagohub.data.ExMapLayers.vdsJson = {
            app.assets.open("ex_vds.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
        // 고속도로 소통 선을 검지기 사이 직선 대신 고속도로 위로 (앱 안 도로 조각, 처음 쓸 때 읽음)
        com.eunho.tagohub.data.ExMapLayers.roadRoute = { a, b -> com.eunho.tagohub.data.RoadLinkIndex.load(app)?.highwayPath(a, b) }
        // 설정에서 내 위치 아이콘을 바꾸면 지도에 바로 반영
        viewModelScope.launch { com.eunho.tagohub.data.VehicleSettings.selected.collect { canvas?.setVehicle(it) } }
    }
    private val repo = Graph.repo
    private val seoul = Graph.seoul
    private val uticIncidentsRepo = UticIncidentRepository()
    private val uticRoadRiskRepo = UticRoadRiskRepository()
    private val uticSafetyRepo = UticSafetyRepository(app.cacheDir)
    private val itsCctvRepo = ItsCctvRepository()
    private val itsRoadRepo = ItsRoadRepository()

    /** "map" | null(준비 전·실패) */
    val mode = MutableStateFlow<String?>(null)
    /** 부가 기능(레이어·초정밀 버스 등)의 안내·오류 문구. 화면에는 띄우지 않고 로그에만 남김 */
    val banner = MutableStateFlow<String?>(null)

    /** 지도를 아예 못 띄울 때의 안내. 이것만 화면에 보임 */
    val mapFailure = MutableStateFlow<String?>(null)
    val needZoom = MutableStateFlow(true)
    /** 진행 중인 요청 수 (> 0 이면 상단에 진행 막대) */
    val busy = MutableStateFlow(0)
    val panel = MutableStateFlow(MapPanel.None)
    val selected = MutableStateFlow<BusDest.Stop?>(null)
    val route = MutableStateFlow<BusDest.Route?>(null)
    val wantsLocate = MutableStateFlow(false)

    /** 새로고침 버튼: 값이 바뀌면 화면의 갱신 루프들이 즉시 다시 돈다 */
    val refreshTick = MutableStateFlow(0)

    var mapMode = MapMode.Bus
        private set
    private val busLayer get() = mapMode == MapMode.Bus || mapMode == MapMode.Transit
    private val subwayLayer get() = mapMode == MapMode.Subway || mapMode == MapMode.Transit

    // ── 버스 검색 ──
    private val prefs = app.getSharedPreferences("bus", Context.MODE_PRIVATE)

    /** 마지막으로 보던 지도 자리·도로 정보 저장본. "bus" 는 구글 계정 백업에 들어가므로(res/xml/backup_rules.xml) 위치가 드러나는 것은 따로 둠 */
    private val viewPrefs = app.getSharedPreferences("map_view", Context.MODE_PRIVATE).also { to ->
        // 예전 버전이 "bus" 에 둔 것을 옮김 (한 번)
        val old = prefs.all.filter { (k, v) -> v is String && (k.startsWith("view_") || k.startsWith("its_road_cache_")) }
        if (old.isNotEmpty()) {
            to.edit().apply { old.forEach { (k, v) -> putString(k, v as String) } }.apply()
            prefs.edit().apply { old.keys.forEach { remove(it) } }.apply()
        }
    }

    /** 즐겨찾기 (정류장·노선) — 휴대폰 안에 저장, 로그인 없이 */
    val favorites = MutableStateFlow(com.eunho.tagohub.data.FavoriteCodec.decode(prefs.getString("favorites", null)))

    /**
     * 즐겨찾기 넣기·빼기. 새로 넣을 때 로그인이 안 되어 있으면 먼저 물어봄(로그인하고 추가 / 그냥 추가 / 취소).
     * 빼기는 늘 바로 됨.
     */
    fun toggleFavorite(f: com.eunho.tagohub.data.Favorite) {
        val adding = favorites.value.none { it.kind == f.kind && it.id == f.id }
        if (adding && !com.eunho.tagohub.data.LoginGate.signedIn()) {
            com.eunho.tagohub.data.LoginGate.ask(f)
            return
        }
        applyToggleFavorite(f)
    }

    /** 다른 기기(웹·다른 폰)에서 바꾼 것을 받으면 바로 다시 읽음 ([com.eunho.tagohub.data.CloudSync]) */
    init {
        viewModelScope.launch {
            com.eunho.tagohub.data.CloudSync.applied.collect { n ->
                if (n == 0) return@collect
                favorites.value = com.eunho.tagohub.data.FavoriteCodec.decode(prefs.getString("favorites", null))
                trip.homeWork.reload()
                fixStationFavorites()
            }
        }
    }

    /** 웹에서 더한 역 즐겨찾기를 앱의 역 묶음으로 (역 화면의 ☆ 가 맞게 켜지도록) */
    private fun fixStationFavorites() {
        val ix = index ?: return
        val next = favorites.value.map { f ->
            if (f.kind != com.eunho.tagohub.data.Favorite.Kind.Station) f
            else ix.groupOf(f)?.takeIf { it.id != f.id }?.let { com.eunho.tagohub.data.Favorite.of(it) } ?: f
        }.distinctBy { it.kind to it.id }
        if (next == favorites.value) return
        favorites.value = next
        prefs.edit().putString("favorites", com.eunho.tagohub.data.FavoriteCodec.encode(next)).apply()
    }

    /** 즐겨찾기 하나 지우기 (관리 화면) */
    fun removeFavorite(f: com.eunho.tagohub.data.Favorite) {
        favorites.value = favorites.value.filterNot { it.kind == f.kind && it.id == f.id }
        prefs.edit().putString("favorites", com.eunho.tagohub.data.FavoriteCodec.encode(favorites.value)).apply()
    }

    private fun saveFavorites(list: List<com.eunho.tagohub.data.Favorite>) {
        favorites.value = list
        prefs.edit().putString("favorites", com.eunho.tagohub.data.FavoriteCodec.encode(list)).apply()
    }

    /** 고른 즐겨찾기 여러 개 지우기 (관리 화면) */
    fun removeFavorites(list: Collection<com.eunho.tagohub.data.Favorite>) = saveFavorites(favorites.value - list.toSet())

    /** 즐겨찾기 순서 바꾸기 (관리 화면) */
    fun moveFavorite(f: com.eunho.tagohub.data.Favorite, by: Int, kind: com.eunho.tagohub.data.Favorite.Kind?) =
        saveFavorites(com.eunho.tagohub.data.FavoriteCodec.move(favorites.value, f, by, kind))

    private fun savedHomes() = com.eunho.tagohub.data.FavoriteFile.HOME_KEYS.associateWith { prefs.getString(it, null) }

    /** 즐겨찾기·집·회사·학교를 파일 글로 */
    fun exportFavorites(): String = com.eunho.tagohub.data.FavoriteFile.export(favorites.value, savedHomes())

    /** 파일 글의 즐겨찾기를 더함. 더한 수, 우리 파일이 아니면 null */
    fun importFavorites(text: String): Int? {
        val r = com.eunho.tagohub.data.FavoriteFile.import(text, favorites.value, savedHomes()) ?: return null
        if (r.homes.isNotEmpty()) {
            prefs.edit().apply { r.homes.forEach { (k, v) -> putString(k, v) } }.apply()
            trip.homeWork.reload()
        }
        if (r.favorites != favorites.value) { saveFavorites(r.favorites); fixStationFavorites() }
        return r.added
    }

    /** 즐겨찾기 모두 지우기 (관리 화면) */
    fun clearFavorites() {
        favorites.value = emptyList()
        prefs.edit().putString("favorites", com.eunho.tagohub.data.FavoriteCodec.encode(emptyList())).apply()
    }

    /** 로그인 확인 없이 바로 넣기·빼기 (안내 창에서 고른 뒤) */
    fun applyToggleFavorite(f: com.eunho.tagohub.data.Favorite) {
        favorites.value = com.eunho.tagohub.data.FavoriteCodec.toggle(favorites.value, f)
        prefs.edit().putString("favorites", com.eunho.tagohub.data.FavoriteCodec.encode(favorites.value)).apply()
    }

    // ───────── 지도: 겹쳐 보기, POI 누르기, 꾹 누르기 → 출발·도착 ─────────

    /** 지도 겹쳐 보기 (레이어 버튼에서 켠 것) — 저장해 두고 다음에도 */
    private val savedOverlays = readOverlays()
    private fun readOverlays() = prefs.getString("overlays", null).orEmpty().split(',').filter { it.isNotBlank() }.toSet().let(com.eunho.tagohub.data.CoachAll::layersIn).let { s ->
        // 예전의 「실시간 신호」·「신호 계획」 레이어는 「신호등」 하나로 합쳐짐: 켜 두었으면 신호등을 켬
        if (s.any { it in LEGACY_SIGNAL_OVERLAYS }) s + TRAFFIC_LIGHT_OVERLAY else s
    }.let { s ->
        // 고속도로·일반도로·서울 도로 소통도 「도로 소통」 하나로 (2026-12-30): 하나라도 켜 두었으면 모두
        if (s.any { it in FLOW_LAYERS }) s + FLOW_LAYERS else s
    }
    /**
     * 레이어 버튼에서 없앤 항목(교통안전·위험재난·결빙구간·전광판·VSL)은 이제 지도에 그리지 않고
     * 경로 안내·자유주행 중에 알려 줌. 예전에 켜 둔 저장값이 남아 지도에 계속 뜨지 않게 걸러냄.
     */
    private val removedOverlays = setOf(
        "cctv", "utic_safety", "utic_road_risk", "its_safe_driving", "its_disasters",
        "its_ice_sections", "its_vms", "its_vsl", "ex_vms", "its_dangerous_cars",
        // 서울 교통량 지점 (쓰는 사람이 적어 뺐음)
        com.eunho.tagohub.data.SeoulTopis.REMOVED_VOL,
        // 예전 지도의 겹쳐 보기 (자전거도로·지형도): 브이월드 지도로 바꾼 뒤 그리지 못해 눌러도 아무것도 안 나왔음 (2026-12-17)
        "bicycle_road", "hill_shading",
        // 건물 가게 레이어 (위치를 누르면 나오는 「이 건물 가게」 목록과 겹쳐 뺌, 2026-12-17)
        com.eunho.tagohub.data.BuildingShops.LAYER,
    ) + LEGACY_SIGNAL_OVERLAYS + com.eunho.tagohub.data.Parking.LAYER + com.eunho.tagohub.data.Amenity.CARD_ONLY   // 주소 카드로 옮긴 편의시설
    val overlays = MutableStateFlow(savedOverlays - removedOverlays)

    init {
        if (savedOverlays.any { it in removedOverlays }) saveOverlays()
    }

    private fun saveOverlays() = prefs.edit().putString("overlays", com.eunho.tagohub.data.CoachAll.layersOut(overlays.value).joinToString(",")).apply()

    fun toggleOverlay(id: String) {
        overlays.value = if (id in overlays.value) overlays.value - id else overlays.value + id
        saveOverlays()
        canvas?.setOverlays(overlays.value)
        if (id == com.eunho.tagohub.data.CoachAll.LAYER) updateCoaches()
        if (id == UTIC_INCIDENTS_OVERLAY) {
            if (id in overlays.value) refreshUticIncidents()
            else {
                uticGeneration++
                uticJob?.cancel()
                uticJob = null
                uticLoading.value = false
                canvas?.setUticIncidents(emptyList())
                uticIncidentCount.value = 0
            }
        }
        // 신호등 레이어 하나에 위치·실시간 신호(서울·울산)·신호 계획(인천·대구)이 같이 들어 있음
        if (id == TRAFFIC_LIGHT_OVERLAY) {
            loadLiveSignals()
            loadSignalPlans()
            if (id !in overlays.value) selectedSignal.value = null
        }
        if (id == ITS_CCTV_OVERLAY) {
            if (id in overlays.value) scheduleItsCctvRefresh()
            else {
                itsCctvGeneration++
                itsCctvJob?.cancel()
                itsCctvJob = null
                itsCctvDebounceJob?.cancel()
                itsCctvDebounceJob = null
                itsCctvLoading.value = false
                canvas?.setItsCctvs(emptyList())
                itsCctvCount.value = 0
                selectedItsCctv.value = null
            }
        }
        if (id in ITS_ROAD_OVERLAY_IDS) {
            if (id in overlays.value) {
                pushItsRoadFeatures()
                if (id !in STATIC_ITS_ROAD_LAYERS) refreshItsRoadLayer(id)
            } else {
                itsRoadGenerations[id] = (itsRoadGenerations[id] ?: 0) + 1
                itsRoadJobs.remove(id)?.cancel()
                itsRoadLoading.value = itsRoadLoading.value - id
                if (selectedItsRoadFeature.value?.layer == id) selectedItsRoadFeature.value = null
                pushItsRoadFeatures()
            }
        }
        if (id == UTIC_ROAD_RISK_OVERLAY) {
            if (id in overlays.value) refreshUticRoadRisks()
            else {
                uticRiskGeneration++
                uticRiskJob?.cancel()
                uticRiskJob = null
                uticRiskLoading.value = false
                canvas?.setUticRoadRisks(emptyList())
                uticRoadRiskCount.value = 0
            }
        }
        if (id == UTIC_SAFETY_OVERLAY) {
            if (id in overlays.value) refreshUticSafetyPoints()
            else {
                uticSafetyGeneration++
                uticSafetyJob?.cancel()
                uticSafetyJob = null
                uticSafetyLoading.value = false
                canvas?.setUticSafetyPoints(emptyList())
                uticSafetyPointCount.value = 0
            }
        }
    }

    val uticIncidentCount = MutableStateFlow(0)
    val uticLoading = MutableStateFlow(false)
    private var uticItems: List<UticIncident> = emptyList()
    private var uticJob: Job? = null
    private var uticRequestedAt = 0L
    private var uticGeneration = 0
    val uticRoadRiskCount = MutableStateFlow(0)
    val uticRiskLoading = MutableStateFlow(false)
    private var uticRoadRisks: List<UticRoadRisk> = emptyList()
    private var uticRiskJob: Job? = null
    private var uticRiskRequestedAt = 0L
    private var uticRiskGeneration = 0
    val uticSafetyPointCount = MutableStateFlow(0)
    val uticSafetyLoading = MutableStateFlow(false)
    private var uticSafetyPoints: List<UticSafetyPoint> = emptyList()
    private var uticSafetyJob: Job? = null
    private var uticSafetyRequestedAt = 0L
    private var uticSafetyGeneration = 0
    val itsCctvCount = MutableStateFlow(0)
    val itsCctvLoading = MutableStateFlow(false)
    val selectedItsCctv = MutableStateFlow<ItsCctv?>(null)
    private var itsCctvItems: List<ItsCctv> = emptyList()
    private var itsCctvJob: Job? = null
    private var itsCctvDebounceJob: Job? = null
    private var itsCctvRequestedAt = 0L
    /** 마지막으로 CCTV 를 받은 범위 (이 안에서 옮기면 30초 간격, 밖으로 나가면 바로) */
    private var itsCctvBox: DoubleArray? = null
    private var itsCctvGeneration = 0
    val itsRoadCounts = MutableStateFlow<Map<String, Int>>(emptyMap())
    val itsRoadLoading = MutableStateFlow<Set<String>>(emptySet())
    /** 지금 보는 곳의 도로 소통이 늦어 색을 지웠는지 (지도 위 안내) */
    val flowLate = MutableStateFlow(false)
    val itsRoadCachedLayers = MutableStateFlow<Set<String>>(emptySet())
    /** 실시간 레이어마다 받은 때·새로 못 받았는지 (지도설정 창에 보임, 2026-12-22) */
    val layerGot = MutableStateFlow<Map<String, com.eunho.tagohub.data.LayerGot>>(emptyMap())
    private fun markLayer(id: String, ok: Boolean) {
        if (id !in LIVE_LAYERS) return
        layerGot.value = layerGot.value + (id to if (ok) com.eunho.tagohub.data.LayerGot(System.currentTimeMillis()) else com.eunho.tagohub.data.LayerGot(layerGot.value[id]?.at, true))
    }
    val selectedItsRoadFeature = MutableStateFlow<ItsRoadFeature?>(null)
    private val itsRoadItems = mutableMapOf<String, List<ItsRoadFeature>>()
    private val itsRoadJobs = mutableMapOf<String, Job>()
    private val itsRoadRequestedAt = mutableMapOf<String, Long>()
    private val itsRoadGenerations = mutableMapOf<String, Int>()
    private val itsRoadCoverage = mutableMapOf<String, DoubleArray>()
    /** 받는 중에 지도를 옮겨 끝나면 다시 받을 레이어 */
    private val itsRoadPending = mutableSetOf<String>()
    val itsMainlineSections = MutableStateFlow<List<ItsMainlineSection>>(emptyList())
    val itsFogSections = MutableStateFlow<List<ItsFogSection>>(emptyList())
    val itsTrafficRows = MutableStateFlow<List<ItsTrafficRow>>(emptyList())
    val itsForecastRows = MutableStateFlow<List<ItsForecastRow>>(emptyList())
    val itsQueryLoading = MutableStateFlow(false)
    val itsQueryError = MutableStateFlow<String?>(null)
    private var itsQueryJob: Job? = null
    private var itsQueryGeneration = 0

    private data class CachedItsRoadLayer(
        val features: List<ItsRoadFeature>,
        val bounds: DoubleArray,
        val fetchedAt: Long,
    )

    private fun refreshUticIncidents() {
        if (UTIC_INCIDENTS_OVERLAY !in overlays.value) return
        pushUticIncidents()
        if (uticJob?.isActive == true) return
        if (com.eunho.tagohub.BuildConfig.UTIC_API_KEY.isBlank()) {
            banner.value = com.eunho.tagohub.core.DevMode.msg("UTIC 돌발정보를 사용하려면 local.properties에 UTIC_API_KEY를 설정하세요.")
            return
        }
        val now = android.os.SystemClock.elapsedRealtime()
        if (uticRequestedAt != 0L && now - uticRequestedAt < UTIC_REFRESH_INTERVAL_MS) return
        uticRequestedAt = now
        val generation = ++uticGeneration
        uticLoading.value = true
        uticJob = viewModelScope.launch {
            try {
                uticItems = uticIncidentsRepo.incidents()
                markLayer(UTIC_INCIDENTS_OVERLAY, true)
                pushUticIncidents()
            } catch (e: IOException) {
                uticRequestedAt = 0L
                markLayer(UTIC_INCIDENTS_OVERLAY, false)
                pushUticIncidents()   // 오래됐으면 지움
                banner.value = "UTIC 돌발정보를 불러오지 못했어요: ${e.message}"
            } finally {
                if (generation == uticGeneration) {
                    uticLoading.value = false
                    uticJob = null
                }
            }
        }
    }

    /** 국가교통정보센터 돌발이 지금 지도에 나오는지 (꺼졌거나 오래돼 지웠으면 UTIC 것을 숨기지 않게) */
    private fun itsEventsShown(): Boolean = "its_events" in overlays.value && !isOld("its_events")
    /** 새로 못 받은 채 오래돼 지도에서 빼는 레이어인지 */
    private fun isOld(id: String): Boolean = com.eunho.tagohub.data.LayerGot.old(id, layerGot.value[id])
    /** 지금 지도에 보이는 공사·사고·통제의 시작한 때와 자리 (고속도로·서울 돌발에서 같은 것을 뺄 때) */
    private fun eventSpots(): List<com.eunho.tagohub.data.EventTime.Spot> =
        (if (itsEventsShown()) itsRoadItems["its_events"].orEmpty().map { com.eunho.tagohub.data.EventTime.Spot(it.from, it.lat, it.lng) } else emptyList<com.eunho.tagohub.data.EventTime.Spot>()) +
            (if (UTIC_INCIDENTS_OVERLAY in overlays.value && !isOld(UTIC_INCIDENTS_OVERLAY)) uticItems.map { com.eunho.tagohub.data.EventTime.Spot(it.startDate, it.lat, it.lng) } else emptyList<com.eunho.tagohub.data.EventTime.Spot>())
    private var itsEventsWere = false

    private fun pushUticIncidents() {
        val box = lastBox
        val pins = if (box == null || isOld(UTIC_INCIDENTS_OVERLAY)) emptyList() else {
            val latMargin = (box[2] - box[0]).coerceAtLeast(0.0) * 0.15
            val lngMargin = (box[3] - box[1]).coerceAtLeast(0.0) * 0.15
            // 국가교통정보센터 돌발과 같은 일은 한 번만 (웹 dropCopies 와 같음)
            val its = if (itsEventsShown()) itsRoadItems["its_events"].orEmpty().filter { it.from != null } else emptyList()
            uticItems.asSequence()
                .filter { it.lat in (box[0] - latMargin)..(box[2] + latMargin) && it.lng in (box[1] - lngMargin)..(box[3] + lngMargin) }
                .filter { u -> its.none(u::sameAs) }
                .map { UticIncidentPin(it.id, it.title, it.lat, it.lng) }
                .toList()
        }
        uticIncidentCount.value = pins.size
        canvas?.setUticIncidents(pins)
    }

    val selectedUticIncident = MutableStateFlow<UticIncident?>(null)

    fun onUticIncidentClick(id: String) {
        selectedUticIncident.value = uticItems.firstOrNull { it.id == id } ?: return
    }

    fun dismissUticIncident() {
        selectedUticIncident.value = null
    }

    fun onItsCctvClick(id: String) {
        selectedItsCctv.value = itsCctvItems.firstOrNull { it.id == id }
    }

    fun dismissItsCctv() {
        selectedItsCctv.value = null
    }

    private fun scheduleItsCctvRefresh() {
        if (ITS_CCTV_OVERLAY !in overlays.value) return
        itsCctvDebounceJob?.cancel()
        itsCctvDebounceJob = viewModelScope.launch {
            delay(ITS_CCTV_DEBOUNCE_MS)
            refreshItsCctvs()
        }
    }

    private fun refreshItsCctvs() {
        if (ITS_CCTV_OVERLAY !in overlays.value) return
        pushItsCctvs()
        val box = lastBox ?: return
        if (com.eunho.tagohub.BuildConfig.ITS_API_KEY.isBlank()) {
            banner.value = com.eunho.tagohub.core.DevMode.msg("ITS CCTV를 사용하려면 local.properties에 ITS_API_KEY를 설정하세요.")
            return
        }
        if (box[2] - box[0] > ITS_CCTV_MAX_LAT_SPAN || box[3] - box[1] > ITS_CCTV_MAX_LNG_SPAN) {
            banner.value = "ITS CCTV를 불러오려면 지도에서 도로 주변을 더 확대하세요."
            return
        }
        val now = android.os.SystemClock.elapsedRealtime()
        // 30초 간격은 이미 받은 범위 안에서 새로 받을 때만. 받지 않은 곳으로 옮기면 기다리던 것을 버리고 바로 받음 (예전엔 최대 30초 기다렸음)
        val covered = itsCctvBox?.coversBounds(box) == true
        if (itsCctvJob?.isActive == true) {
            if (covered) return
            itsCctvJob?.cancel()
        }
        val requestBox = box.padded(0.25)
        val waitMs = if (covered) (ITS_CCTV_REFRESH_INTERVAL_MS - (now - itsCctvRequestedAt)).coerceAtLeast(0L) else 0L
        val generation = ++itsCctvGeneration
        itsCctvLoading.value = true
        itsCctvJob = viewModelScope.launch {
            try {
                if (waitMs > 0) delay(waitMs)
                if (ITS_CCTV_OVERLAY !in overlays.value) return@launch
                itsCctvRequestedAt = android.os.SystemClock.elapsedRealtime()
                itsCctvBox = requestBox
                itsCctvItems = itsCctvRepo.cctvs(
                    south = requestBox[0],
                    west = requestBox[1],
                    north = requestBox[2],
                    east = requestBox[3],
                )
                markLayer(ITS_CCTV_OVERLAY, true)
                pushItsCctvs()
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                itsCctvRequestedAt = 0L
                itsCctvBox = null
                markLayer(ITS_CCTV_OVERLAY, false)
                banner.value = "ITS CCTV를 불러오지 못했어요: ${e.message}"
            } finally {
                if (generation == itsCctvGeneration) {
                    itsCctvLoading.value = false
                    itsCctvJob = null
                    // 받는 사이 받은 범위 밖으로 옮겼으면 지금 화면으로 한 번 더
                    if (ITS_CCTV_OVERLAY in overlays.value && lastBox?.let { requestBox.coversBounds(it) } == false) {
                        scheduleItsCctvRefresh()
                    }
                }
            }
        }
    }

    private fun pushItsCctvs() {
        val box = lastBox
        val pins = if (box == null) emptyList() else {
            val latMargin = (box[2] - box[0]).coerceAtLeast(0.0) * 0.1
            val lngMargin = (box[3] - box[1]).coerceAtLeast(0.0) * 0.1
            itsCctvItems.asSequence()
                .filter {
                    it.lat in (box[0] - latMargin)..(box[2] + latMargin) &&
                        it.lng in (box[1] - lngMargin)..(box[3] + lngMargin)
                }
                .take(ITS_CCTV_MAX_MARKERS)
                .map { ItsCctvPin(it.id, it.name, it.lat, it.lng) }
                .toList()
        }
        itsCctvCount.value = pins.size
        canvas?.setItsCctvs(pins)
    }

    fun onItsRoadFeatureClick(id: String) {
        selectedItsRoadFeature.value = itsRoadItems.values.asSequence().flatten().firstOrNull { it.id == id }
    }

    fun dismissItsRoadFeature() {
        selectedItsRoadFeature.value = null
    }

    private fun refreshItsRoadLayer(id: String) {
        if (id !in overlays.value || id in STATIC_ITS_ROAD_LAYERS) return
        val box = lastBox ?: return
        val seoul = id in com.eunho.tagohub.data.SeoulTopis.LAYERS
        // 재난·통제 레이어(댐·수위·특보·여객선)는 전국을 한 번에 받으므로 화면 넓이와 상관없음
        val nation = id in com.eunho.tagohub.data.AlertLayers.LAYERS
        if (!seoul && !nation && com.eunho.tagohub.BuildConfig.ITS_API_KEY.isBlank()) {
            banner.value = com.eunho.tagohub.core.DevMode.msg("ITS 도로정보를 사용하려면 local.properties에 ITS_API_KEY를 설정하세요.")
            return
        }
        if (!nation && (box[2] - box[0] > ITS_ROAD_MAX_LAT_SPAN || box[3] - box[1] > ITS_ROAD_MAX_LNG_SPAN)) return
        // 건물 가게는 많이 확대했을 때만 (넓게 받은 빈 범위를 받은 것으로 여겨 확대해도 안 뜨지 않게, 묻기 전에 거름)
        if (id == com.eunho.tagohub.data.BuildingShops.LAYER &&
            (box[2] - box[0] > com.eunho.tagohub.data.BuildingShops.MAX_SPAN || box[3] - box[1] > com.eunho.tagohub.data.BuildingShops.MAX_SPAN * 1.25)) return
        val now = android.os.SystemClock.elapsedRealtime()
        // 1분에 한 번은 이미 받은 범위 안에서 새 값만 받을 때. 받지 않은 곳으로 옮기면 바로 받음
        // (예전엔 옮겨도 1분을 기다려 휴게소·주차장 등이 늦게 떴음, 사용자 제보 2026-12-08: 웹은 바로 뜨는데 앱은 기다려야 뜸)
        // 국도·지방도 소통: 넓게 받은 범위에는 시내 도로가 없으므로, 시내 도로가 나올 만큼 확대하면 다시 받음 (2026-12-22)
        val town = id == com.eunho.tagohub.data.RoadFlow.LAYER && box.padded(0.25).let { com.eunho.tagohub.data.RoadFlow.wantsTown(it[0], it[1], it[2], it[3]) } &&
            itsRoadCoverage[id]?.let { !com.eunho.tagohub.data.RoadFlow.wantsTown(it[0], it[1], it[2], it[3]) } == true
        val covered = !town && itsRoadCoverage[id]?.coversBounds(box) == true && itsRoadItems.containsKey(id)
        val asked = itsRoadRequestedAt[id]
        if (nation) { if (asked != null && now - asked < (if (layerGot.value[id]?.failed == true) ITS_ROAD_REFRESH_INTERVAL_MS else NATION_REFRESH_MS)) return }
        else if (covered && now - (asked ?: 0L) < ITS_ROAD_REFRESH_INTERVAL_MS) return
        if (itsRoadJobs[id]?.isActive == true) { itsRoadPending += id; return }
        val wide = box.padded(0.25)
        val requestBox = if (nation) com.eunho.tagohub.data.AlertLayers.KOREA else if (wide[2] - wide[0] <= ITS_ROAD_MAX_LAT_SPAN && wide[3] - wide[1] <= ITS_ROAD_MAX_LNG_SPAN) wide else box.copyOf()
        itsRoadRequestedAt[id] = now
        itsRoadLoading.value = itsRoadLoading.value + id
        val generation = (itsRoadGenerations[id] ?: 0) + 1
        itsRoadGenerations[id] = generation
        itsRoadJobs[id] = viewModelScope.launch {
            try {
                val features = if (nation) com.eunho.tagohub.data.AlertLayers.features(id) else if (seoul) com.eunho.tagohub.data.SeoulTopis.features(getApplication(), id, requestBox[0], requestBox[1], requestBox[2], requestBox[3])
                else itsRoadRepo.features(id, requestBox[0], requestBox[1], requestBox[2], requestBox[3])
                itsRoadItems[id] = features
                itsRoadCoverage[id] = requestBox
                markLayer(id, true)
                itsRoadCachedLayers.value = itsRoadCachedLayers.value - id
                persistItsRoadCache(id, features, requestBox)
                pushItsRoadFeatures()
                if (id == "its_events" && UTIC_INCIDENTS_OVERLAY in overlays.value) pushUticIncidents()
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                itsRoadRequestedAt[id] = if (nation) android.os.SystemClock.elapsedRealtime() else 0L
                markLayer(id, false)
                banner.value = "도로 정보를 불러오지 못했어요: ${e.message}"
                if (id in FLOW_LAYERS || com.eunho.tagohub.data.LayerGot.dropMs(id) != null) pushItsRoadFeatures()
            } finally {
                if (itsRoadGenerations[id] == generation) {
                    itsRoadJobs.remove(id)
                    itsRoadLoading.value = itsRoadLoading.value - id
                    // 받는 사이 지도를 옮겼으면 지금 화면으로 한 번 더
                    if (itsRoadPending.remove(id)) refreshItsRoadLayer(id)
                }
            }
        }
    }

    // ───────── 울산 실시간 신호 ─────────

    /** 눌러서 연 교차로 (신호 상태 창) */
    val selectedSignal = MutableStateFlow<com.eunho.tagohub.data.SignalIntersection?>(null)
    private var liveIntersections: List<com.eunho.tagohub.data.SignalIntersection> = emptyList()
    /** 신호 운영계획이 있는 교차로 (인천·대구, 앱에 든 표) */
    private var planIntersections: List<com.eunho.tagohub.data.SignalIntersection> = emptyList()
    /** 실시간 신호 교차로를 받으러 간 적이 있는지 (앱을 다시 켰을 때 레이어가 켜져 있으면 지도를 처음 움직일 때 한 번 받음) */
    private var liveSignalsLoaded = false

    fun onLiveSignalClick(id: String) { selectedSignal.value = (liveIntersections + planIntersections).firstOrNull { it.id == id } }
    fun dismissLiveSignal() { selectedSignal.value = null }

    /** 레이어를 켜면 울산 교차로 목록을 받아 두고 화면 안 것을 지도에 보냄 */
    private fun loadLiveSignals() {
        if (TRAFFIC_LIGHT_OVERLAY !in overlays.value) { pushLiveSignals(); pushTrafficLights(); return }
        liveSignalsLoaded = true
        viewModelScope.launch {
            if (liveIntersections.isEmpty()) {
                // 울산 + (서울 신호 키가 있으면) 서울 교차로
                val seoul = if (com.eunho.tagohub.data.SeoulSignals.enabled()) {
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.eunho.tagohub.data.SeoulSignals.intersections(getApplication()) }
                } else emptyList()
                liveIntersections = com.eunho.tagohub.data.UlsanSignals.intersections() + seoul
            }
            pushLiveSignals()
            pushTrafficLights()
        }
    }

    /** 레이어를 켜면 인천·대구 신호 계획 교차로 표를 읽어 두고 화면 안 것을 지도에 보냄 */
    private fun loadSignalPlans() {
        if (TRAFFIC_LIGHT_OVERLAY !in overlays.value) { pushLiveSignals(); pushTrafficLights(); return }
        viewModelScope.launch {
            if (planIntersections.isEmpty()) {
                planIntersections = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.eunho.tagohub.data.SignalPlans.intersections(getApplication()) }
            }
            pushLiveSignals()
            pushTrafficLights()
        }
    }

    /** 신호등 레이어를 켰을 때 보일 실시간 신호(서울·울산)·신호 계획(인천·대구) 교차로 중 화면 안 것 (계획이면 true) */
    private fun shownSignalIntersections(s: Double, w: Double, n: Double, e: Double): List<Pair<com.eunho.tagohub.data.SignalIntersection, Boolean>> {
        if (TRAFFIC_LIGHT_OVERLAY !in overlays.value) return emptyList()
        return (liveIntersections.map { it to false } + planIntersections.map { it to true }).filter { (it, _) -> it.lat in s..n && it.lng in w..e }
    }

    private fun pushLiveSignals() {
        val box = lastBox
        if (TRAFFIC_LIGHT_OVERLAY !in overlays.value || box == null || lastLevel < 1) {
            canvas?.setLiveSignals(emptyList())
            return
        }
        canvas?.setLiveSignals(
            shownSignalIntersections(box[0], box[1], box[2], box[3]).take(400).map { (it, plan) -> LiveSignalPin(it.id, it.name, it.lat, it.lng, plan) },
        )
    }

    /** 신호등 위치: 켜져 있고 정류소가 보이는 배율 이상으로 확대했을 때만, 화면 안(조금 넓게) 것을 지도에 보냄 */
    private fun pushTrafficLights() {
        val box = lastBox
        if (TRAFFIC_LIGHT_OVERLAY !in overlays.value || box == null || lastLevel < 2) {
            canvas?.setTrafficLights(emptyList())
            return
        }
        val dLat = (box[2] - box[0]) * 0.1
        val dLng = (box[3] - box[1]) * 0.1
        val all = com.eunho.tagohub.data.TrafficLights.load(getApplication())
        // 실시간 신호·신호 계획이 있는 교차로 둘레의 신호등 위치는 뺌 (같은 교차로가 두 개로 겹쳐 보이지 않게)
        val live = shownSignalIntersections(box[0] - dLat, box[1] - dLng, box[2] + dLat, box[3] + dLng).map { (it, _) -> it.lat to it.lng }
        canvas?.setTrafficLights(
            com.eunho.tagohub.data.TrafficLights.inBox(
                all, box[0] - dLat, box[1] - dLng, box[2] + dLat, box[3] + dLng,
                skip = com.eunho.tagohub.data.TrafficLights.nearAny(live, LIVE_SIGNAL_HIDES_LIGHT_M),
            ),
        )
    }

    private fun pushItsRoadFeatures() {
        val box = lastBox
        val counts = mutableMapOf<String, Int>()
        val now = System.currentTimeMillis()
        var hidOld = false
        // 공사·사고·통제에 이미 있는 고속도로·서울 돌발은 한 번만 (웹 topis.js 와 같음)
        val shown = if (COPY_LAYERS.any { it in overlays.value }) eventSpots() else emptyList<com.eunho.tagohub.data.EventTime.Spot>()
        val visible = if (box == null) emptyList() else ITS_ROAD_OVERLAY_IDS
            .filter { it in overlays.value }
            .filter { id ->
                id in STATIC_ITS_ROAD_LAYERS || itsRoadCoverage[id]?.intersectsBounds(box) == true
            }
            // 새로 못 받은 채 오래된 돌발·정체·자전거·충전기·댐·수위·특보·여객선은 뺌 (지난 일을 지금 것처럼 보이지 않게)
            .filter { id -> !isOld(id) }
            // 건물 가게 점은 많이 확대했을 때만 (넓게 보면 점이 너무 많음)
            .filter { id -> id != com.eunho.tagohub.data.BuildingShops.LAYER || box[2] - box[0] <= com.eunho.tagohub.data.BuildingShops.MAX_SPAN * 1.6 }
            .flatMap { id ->
                val latMargin = (box[2] - box[0]).coerceAtLeast(0.0) * 0.1
                val lngMargin = (box[3] - box[1]).coerceAtLeast(0.0) * 0.1
                // 서울 도로 소통을 켰으면 같은 도로(경부·경인고속도로 서울 구간)의 고속도로 소통 선은 빼서 겹치지 않게
                // (서울 선을 실제로 받아 그리는 자리만: 화면 가운데에서 가까운 것만 받으므로, 안 받은 곳까지 빼면 색이 통째로 빠짐, 2026-12-30)
                val seoul = if (id == "ex_flow" && com.eunho.tagohub.data.SeoulTopis.FLOW in overlays.value) itsRoadItems[com.eunho.tagohub.data.SeoulTopis.FLOW].orEmpty()
                    .filter { it.path != null && !(it.at != null && com.eunho.tagohub.data.FlowAge.isOld(it.at, now)) }.map { it.id.substringAfterLast(':') }.toSet()
                    .let { ids -> if (ids.isEmpty()) emptyList() else com.eunho.tagohub.data.SeoulTopis.links(getApplication<android.app.Application>()).filter { l -> l.id in ids } } else emptyList()
                // 하천 수위: 멀리 볼 때는 관심 단계 이상만 (평소 수위 관측소 1,000곳은 확대했을 때, 웹과 같음)
                val calm = id == com.eunho.tagohub.data.AlertLayers.RIVER && box[2] - box[0] > 1.0
                val features = itsRoadItems[id].orEmpty().filter { !calm || !it.id.startsWith("river:0:") }.filter {
                    // 소통 선은 화면에 걸치기만 해도 (선 가운데가 화면 밖이면 긴 선이 통째로 안 보였음, 2026-12-22)
                    (it.path?.let { p -> com.eunho.tagohub.data.PathMath.touches(p, box[0] - latMargin, box[1] - lngMargin, box[2] + latMargin, box[3] + lngMargin) }
                        ?: (it.lat in (box[0] - latMargin)..(box[2] + latMargin) && it.lng in (box[1] - lngMargin)..(box[3] + lngMargin))) &&
                        !(seoul.isNotEmpty() && com.eunho.tagohub.data.SeoulTopis.covers(seoul, it.lat, it.lng))
                }.filter {
                    // 오래된 소통은 그리지 않음 (2026-12-22)
                    val old = it.at != null && com.eunho.tagohub.data.FlowAge.isOld(it.at, now)
                    if (old) hidOld = true
                    !old
                }.filter { id !in COPY_LAYERS || !com.eunho.tagohub.data.EventTime.copyOf(com.eunho.tagohub.data.EventTime.Spot(it.from, it.lat, it.lng), shown) }.take(if (id == "ex_flow" || id == com.eunho.tagohub.data.SeoulTopis.FLOW || id == com.eunho.tagohub.data.RoadFlow.LAYER) ITS_ROAD_MAX_FLOW_LINES else ITS_ROAD_MAX_PER_LAYER)
                counts[id] = features.size
                features
            }.take(ITS_ROAD_MAX_MARKERS)
            .map { ItsRoadFeaturePin(it.id, it.layer, it.title, it.lat, it.lng, it.path, it.sideHave) }
        itsRoadCounts.value = counts
        flowLate.value = hidOld || (com.eunho.tagohub.data.RoadFlow.LAYER in overlays.value && com.eunho.tagohub.data.RoadFlow.late) ||
            ("ex_flow" in overlays.value && com.eunho.tagohub.data.HighwayFlow.late) ||
            com.eunho.tagohub.data.ExMapLayers.tellCongestLate("ex_congest" in overlays.value, "ex_flow" in overlays.value)
        canvas?.setItsRoadFeatures(visible)
        val events = itsEventsShown()
        if (events != itsEventsWere) {
            itsEventsWere = events
            if (UTIC_INCIDENTS_OVERLAY in overlays.value) pushUticIncidents()
        }
    }

    private var evTriedAt = 0L

    /** 1분마다 (지도 화면이 보일 때만): 지도를 움직이지 않아도 소통을 새로 받고, 그사이 오래된 색은 지움 (2026-12-22) */
    fun tickFlow() {
        val on = (FLOW_LAYERS + DROP_LAYERS + com.eunho.tagohub.data.AlertLayers.LAYERS).filter { it in overlays.value }
        // 경찰청·지자체 돌발도 지도를 움직이지 않아도 새로 (받는 간격은 refreshUticIncidents 가 지킴)
        if (layerGot.value[UTIC_INCIDENTS_OVERLAY] != null) refreshUticIncidents()
        if (on.isEmpty() && com.eunho.tagohub.data.EvCharger.LAYER !in overlays.value) return
        pushItsRoadFeatures()
        on.filter { itsRoadJobs[it]?.isActive != true }.forEach(::refreshItsRoadLayer)
        // 전기차 충전기는 하루 요청 수가 정해져 있어 지도를 움직이지 않으면 10분마다만 (못 받았을 때도)
        val ev = com.eunho.tagohub.data.EvCharger.LAYER
        val tick = android.os.SystemClock.elapsedRealtime()
        if (ev in overlays.value && tick - evTriedAt > 10 * 60_000L && itsRoadJobs[ev]?.isActive != true && layerGot.value[ev]?.at?.let { System.currentTimeMillis() - it > 10 * 60_000L } == true) { evTriedAt = tick; refreshItsRoadLayer(ev) }
    }

    private fun persistItsRoadCache(id: String, features: List<ItsRoadFeature>, bounds: DoubleArray) {
        if (id in com.eunho.tagohub.data.AlertLayers.LAYERS) return   // 특보·통제는 지난 것을 다시 보이지 않게 저장 안 함
        if (id == com.eunho.tagohub.data.EvCharger.LAYER || id == com.eunho.tagohub.data.Parking.LAYER) return   // 충전 가능 대수·주차 빈자리도 하루 뒤에 다시 보이지 않게
        // 실시간 소통·돌발·따릉이 대수는 저장해 두면 오래된 것이 보이므로 저장하지 않음
        if (id == "ex_flow" || id == "ex_congest" || id == com.eunho.tagohub.data.RoadFlow.LAYER || id == com.eunho.tagohub.data.SeoulTopis.FLOW || id == com.eunho.tagohub.data.SeoulTopis.ACC || id == com.eunho.tagohub.data.SeoulTopis.BIKE) return
        val saved = features.asSequence().filter {
            it.lat in bounds[0]..bounds[2] && it.lng in bounds[1]..bounds[3]
        }.take(ITS_ROAD_CACHE_MAX_FEATURES).toList()
        val json = JSONObject()
            .put("fetchedAt", System.currentTimeMillis())
            .put("south", bounds[0])
            .put("west", bounds[1])
            .put("north", bounds[2])
            .put("east", bounds[3])
            .put("features", JSONArray().apply {
                saved.forEach { feature ->
                    put(
                        JSONObject()
                            .put("id", feature.id)
                            .put("layer", feature.layer)
                            .put("title", feature.title)
                            .put("details", feature.details)
                            .put("lat", feature.lat)
                            .put("lng", feature.lng),
                    )
                }
            })
        viewPrefs.edit().putString(itsRoadCacheKey(id), json.toString()).apply()
    }

    private fun readItsRoadCache(id: String): CachedItsRoadLayer? {
        val encoded = viewPrefs.getString(itsRoadCacheKey(id), null) ?: return null
        return try {
            val json = JSONObject(encoded)
            val fetchedAt = json.getLong("fetchedAt")
            if (System.currentTimeMillis() - fetchedAt !in 0..ITS_ROAD_CACHE_TTL_MS) return null
            val bounds = doubleArrayOf(
                json.getDouble("south"),
                json.getDouble("west"),
                json.getDouble("north"),
                json.getDouble("east"),
            )
            if (!bounds.isValidItsRoadBounds()) return null
            val features = json.getJSONArray("features")
            val rows = (0 until features.length()).mapNotNull { index ->
                val item = features.getJSONObject(index)
                val lat = item.getDouble("lat")
                val lng = item.getDouble("lng")
                if (lat !in -90.0..90.0 || lng !in -180.0..180.0) return@mapNotNull null
                ItsRoadFeature(
                    id = item.getString("id"),
                    layer = item.getString("layer"),
                    title = item.getString("title"),
                    details = item.getString("details"),
                    lat = lat,
                    lng = lng,
                )
            }
            CachedItsRoadLayer(rows, bounds, fetchedAt)
        } catch (e: org.json.JSONException) {
            android.util.Log.w("TagoITS", "저장된 ITS $id 캐시를 읽지 못했어요.", e)
            viewPrefs.edit().remove(itsRoadCacheKey(id)).apply()
            null
        }
    }

    private fun DoubleArray.isValidItsRoadBounds(): Boolean =
        size == 4 &&
            this[0] in -90.0..90.0 && this[2] in -90.0..90.0 &&
            this[1] in -180.0..180.0 && this[3] in -180.0..180.0 &&
            this[0] <= this[2] && this[1] <= this[3]

    /** 이 범위가 [inner] 를 다 덮는지 */
    private fun DoubleArray.coversBounds(inner: DoubleArray): Boolean =
        isValidItsRoadBounds() && inner.isValidItsRoadBounds() &&
            this[0] <= inner[0] && this[2] >= inner[2] && this[1] <= inner[1] && this[3] >= inner[3]

    /** 화면 범위를 사방으로 [frac] 만큼 넓힘 (조금 옮겨도 다시 받지 않게) */
    private fun DoubleArray.padded(frac: Double): DoubleArray {
        val dLat = (this[2] - this[0]) * frac
        val dLng = (this[3] - this[1]) * frac
        return doubleArrayOf((this[0] - dLat).coerceAtLeast(-90.0), (this[1] - dLng).coerceAtLeast(-180.0),
            (this[2] + dLat).coerceAtMost(90.0), (this[3] + dLng).coerceAtMost(180.0))
    }

    private fun DoubleArray.intersectsBounds(other: DoubleArray): Boolean =
        isValidItsRoadBounds() && other.isValidItsRoadBounds() &&
            this[0] <= other[2] && this[2] >= other[0] &&
            this[1] <= other[3] && this[3] >= other[1]

    private fun itsRoadCacheKey(id: String) = "its_road_cache_$id"

    fun loadItsTraffic() {
        val box = lastBox
        if (box == null) {
            itsQueryError.value = "지도를 먼저 불러온 뒤 현재 지도 범위에서 조회하세요."
            return
        }
        runItsQuery {
            itsTrafficRows.value = itsRoadRepo.traffic(box[0], box[1], box[2], box[3])
            itsQueryError.value = if (itsTrafficRows.value.isEmpty()) "현재 지도 범위에 조회된 교통소통 정보가 없어요." else null
        }
    }

    fun loadItsForecast(sectionId: String, date: String, hour: Int) {
        runItsQuery {
            itsForecastRows.value = itsRoadRepo.forecast(sectionId, date, hour)
            itsQueryError.value = if (itsForecastRows.value.isEmpty()) "선택한 구간의 예측정보가 없어요." else null
        }
    }

    private fun runItsQuery(block: suspend () -> Unit) {
        itsQueryJob?.cancel()
        val generation = ++itsQueryGeneration
        itsQueryError.value = null
        itsQueryLoading.value = true
        itsQueryJob = viewModelScope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                itsQueryError.value = "ITS 정보를 불러오지 못했어요: ${e.message}"
            } finally {
                if (generation == itsQueryGeneration) {
                    itsQueryLoading.value = false
                    itsQueryJob = null
                }
            }
        }
    }

    private fun refreshUticRoadRisks() {
        if (UTIC_ROAD_RISK_OVERLAY !in overlays.value) return
        pushUticRoadRisks()
        if (uticRiskJob?.isActive == true) return
        if (com.eunho.tagohub.BuildConfig.UTIC_API_KEY.isBlank()) {
            banner.value = com.eunho.tagohub.core.DevMode.msg("UTIC 도로위험예보를 사용하려면 local.properties에 UTIC_API_KEY를 설정하세요.")
            return
        }
        val now = android.os.SystemClock.elapsedRealtime()
        if (uticRiskRequestedAt != 0L && now - uticRiskRequestedAt < UTIC_ROAD_RISK_REFRESH_MS) return
        uticRiskRequestedAt = now
        val generation = ++uticRiskGeneration
        uticRiskLoading.value = true
        uticRiskJob = viewModelScope.launch {
            try {
                uticRoadRisks = uticRoadRiskRepo.roadRisks()
                pushUticRoadRisks()
                if (uticRoadRisks.isEmpty()) banner.value = "현재 UTIC 도로위험예보 데이터가 없어요. 기상·예보 조건에 따라 달라집니다."
            } catch (e: IOException) {
                uticRiskRequestedAt = 0L
                banner.value = "UTIC 도로위험예보를 불러오지 못했어요: ${e.message}"
            } finally {
                if (generation == uticRiskGeneration) {
                    uticRiskLoading.value = false
                    uticRiskJob = null
                }
            }
        }
    }

    private fun pushUticRoadRisks() {
        val box = lastBox
        val pins = if (box == null) emptyList() else {
            val latMargin = (box[2] - box[0]).coerceAtLeast(0.0) * 0.15
            val lngMargin = (box[3] - box[1]).coerceAtLeast(0.0) * 0.15
            uticRoadRisks.asSequence()
                .filter { it.lat in (box[0] - latMargin)..(box[2] + latMargin) && it.lng in (box[1] - lngMargin)..(box[3] + lngMargin) }
                .map { UticRoadRiskPin(it.id, it.title, it.lat, it.lng) }
                .toList()
        }
        uticRoadRiskCount.value = pins.size
        canvas?.setUticRoadRisks(pins)
    }

    fun onUticRoadRiskClick(id: String) {
        val risk = uticRoadRisks.firstOrNull { it.id == id } ?: return
        banner.value = listOfNotNull(
            risk.title,
            risk.address,
            risk.grade?.let { "위험 등급: $it" },
            risk.precipitation?.let { "1시간 강수량: $it" },
            risk.temperature?.let { "기온: $it°C" },
        ).joinToString("\n")
    }

    private fun refreshUticSafetyPoints() {
        if (UTIC_SAFETY_OVERLAY !in overlays.value) return
        pushUticSafetyPoints()
        if (uticSafetyJob?.isActive == true) return
        if (com.eunho.tagohub.BuildConfig.UTIC_API_KEY.isBlank()) {
            banner.value = com.eunho.tagohub.core.DevMode.msg("UTIC 교통안전정보를 사용하려면 local.properties에 UTIC_API_KEY를 설정하세요.")
            return
        }
        val now = android.os.SystemClock.elapsedRealtime()
        if (uticSafetyRequestedAt != 0L && now - uticSafetyRequestedAt < UTIC_SAFETY_REFRESH_MS) return
        uticSafetyRequestedAt = now
        val generation = ++uticSafetyGeneration
        uticSafetyLoading.value = true
        uticSafetyJob = viewModelScope.launch {
            try {
                uticSafetyPoints = uticSafetyRepo.safetyPoints()
                pushUticSafetyPoints()
            } catch (e: IOException) {
                uticSafetyRequestedAt = 0L
                banner.value = "UTIC 교통안전정보를 불러오지 못했어요: ${e.message}"
            } finally {
                if (generation == uticSafetyGeneration) {
                    uticSafetyLoading.value = false
                    uticSafetyJob = null
                }
            }
        }
    }

    private fun pushUticSafetyPoints() {
        val box = lastBox
        val visible = if (box == null) emptyList() else {
            val latMargin = (box[2] - box[0]).coerceAtLeast(0.0) * 0.15
            val lngMargin = (box[3] - box[1]).coerceAtLeast(0.0) * 0.15
            uticSafetyPoints.filter {
                it.lat in (box[0] - latMargin)..(box[2] + latMargin) &&
                    it.lng in (box[1] - lngMargin)..(box[3] + lngMargin)
            }
        }
        uticSafetyPointCount.value = visible.size
        val centerLat = box?.let { (it[0] + it[2]) / 2.0 } ?: 0.0
        val centerLng = box?.let { (it[1] + it[3]) / 2.0 } ?: 0.0
        val pins = visible.asSequence()
            .sortedBy { Geo.meters(centerLat, centerLng, it.lat, it.lng) }
            .take(UTIC_SAFETY_MAX_MARKERS)
            .map {
            UticSafetyPin(it.id, it.description, it.category, it.lat, it.lng)
        }.toList()
        canvas?.setUticSafetyPoints(pins)
    }

    fun onUticSafetyPointClick(id: String) {
        val point = uticSafetyPoints.firstOrNull { it.id == id } ?: return
        banner.value = listOfNotNull(
            point.description,
            point.address,
            "분류: ${point.category}",
        ).joinToString("\n")
    }

    /** 지도에서 고른 곳 (꾹 누른 곳, 정류장·역이 아닌 POI) — 출발·도착으로 쓰기 */
    data class PickedPlace(val name: String, val sub: String?, val lat: Double, val lng: Double, val kind: com.eunho.tagohub.ui.ModeJump.Kind? = null,
                           val category: String? = null, val phone: String? = null, val url: String? = null,
                           val linkLabel: String? = null, val detail: String? = null,
                           /** 지번이 여러 개인 주소의 지번 모두와 우편번호, 그 자리 건물 이름 (2026-12-23) */
                           val lots: List<String> = emptyList(), val zip: String? = null, val building: String? = null)

    /** 장소 카드의 '주변 찾기' 결과 (GeoLookup.category) */
    val nearby = MutableStateFlow<Pair<String, List<com.eunho.tagohub.data.Place2>>?>(null)
    /** 주변 찾기를 받지 못했으면 다시 시도할 (코드, 이름) */
    val nearbyFailed = MutableStateFlow<Pair<String, String>?>(null)

    /**
     * 장소 카드에 함께 보여 줄 "가까운 정류장·역".
     * 정류장·역이 아닌 곳(주소만 있는 장소)을 눌렀을 때, 여기서 바로 정류장·역으로 넘어갈 수 있게 한다.
     */
    data class NearbyTransit(
        // 같은 자리에 타 시·군 정류장이 함께 서면 한 줄로 묶는다 (StopMerge)
        val stops: List<Pair<com.eunho.tagohub.data.MergedStop, Double>> = emptyList(),
        val stations: List<Pair<com.eunho.tagohub.data.StationGroup, Double>> = emptyList(),
    )
    val nearbyTransit = MutableStateFlow<NearbyTransit?>(null)
    private var nearbyTransitJob: Job? = null

    /** 고른 자리 주변의 정류장(400m, 5곳)·역(800m, 3곳)을 채운다 */
    private fun loadNearbyTransit(lat: Double, lng: Double) {
        nearbyTransitJob?.cancel()
        nearbyTransit.value = null
        nearbyTransitJob = viewModelScope.launch {
            // 후보를 넉넉히 받아 시·군이 겹치는 정류장을 하나로 합친 뒤 가까운 5곳만
            val raw = stopDb?.let { db -> withContext(Dispatchers.IO) { db.near(lat, lng, 400.0, 16) } }.orEmpty()
            val stops = withContext(Dispatchers.Default) {
                com.eunho.tagohub.data.StopMerge.merge(raw.map { it.first })
                    .map { m -> m to com.eunho.tagohub.core.Geo.meters(lat, lng, m.main.lat ?: lat, m.main.lng ?: lng) }
                    .sortedBy { it.second }
                    .take(5)
            }
            val stations = index?.nearbyGroups(lat, lng, 800.0, 3).orEmpty()
            nearbyTransit.value = NearbyTransit(stops, stations)
        }
    }

    /** 장소 카드의 "가까운 정류장"을 누름 → 그 정류장 패널 */
    fun openNearbyStop(nodeId: String) {
        val s = nearbyTransit.value?.stops?.firstOrNull { it.first.main.nodeId == nodeId }?.first?.main ?: return
        closePick()
        pickStop(s)
    }

    /** 장소 카드의 "가까운 역"을 누름 → 그 역 상세 */
    fun openNearbyStation(g: com.eunho.tagohub.data.StationGroup) {
        closePick()
        focusStation(g)
    }
    fun findNearby(code: String, label: String) {
        val p = picked.value ?: return
        if (nearbyFailed.value != null) nearby.value = null   // 다시 받는 동안 "없음"으로 보이지 않게
        nearbyFailed.value = null
        viewModelScope.launch {
            val list = try {
                nearbyPlaces(code, p.lat, p.lng, rough = false)
            } catch (e: IOException) {
                if (picked.value == p) nearbyFailed.value = code to label
                emptyList<com.eunho.tagohub.data.Place2>()
            }
            nearby.value = label to list
        }
    }

    /** 주변 지하철역(SW8)은 앱에 든 역 자료로, 나머지는 [com.eunho.tagohub.data.GeoLookup.category] */
    private suspend fun nearbyPlaces(code: String, lat: Double, lng: Double, rough: Boolean): List<com.eunho.tagohub.data.Place2> {
        if (code != "SW8") return com.eunho.tagohub.data.GeoLookup.category(code, lat, lng, rough)
        return withContext(Dispatchers.Default) {
            index?.nearbyGroups(lat, lng, 1500.0, 15).orEmpty().map { (g, m) ->
                com.eunho.tagohub.data.Place2(g.name, g.displayLines.joinToString(" · "), g.lat, g.lng, category = "지하철역", distance = m.toInt())
            }
        }
    }

    /** 지도를 만지거나 움직이면 검색창 키보드를 내림 */
    val hideKeyboard = kotlinx.coroutines.flow.MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    fun onMapTouched() { hideKeyboard.tryEmit(Unit) }

    /** 검색창의 장소 검색 (공공기관 브이월드, 타볼까 서버를 거침) */
    /** 서버에 보내는 자리: 지도 가운데만 (GPS 는 보내지 않음). [com.eunho.tagohub.data.PublicGeo] 가 약 1km 로 뭉뚱그려 보냄 */
    private fun viewSpot(): LatLng? = lastView?.let { LatLng(it.first, it.second) }
    /** 기기 안에서 가까운 순으로 줄 세우는 자리: 내 위치나 지도 가운데 가운데 고른 쪽 */
    fun searchBase(): com.eunho.tagohub.data.RoughSpot.Base? = com.eunho.tagohub.data.RoughSpot.base(me?.let { LatLng(it.first, it.second) }, viewSpot(), com.eunho.tagohub.data.SearchBase.map.value)
    private fun askSpot(): LatLng? = com.eunho.tagohub.data.SearchBase.ask(searchBase(), viewSpot())
    private fun sortSpot(): LatLng? = searchBase()?.let { LatLng(it.lat, it.lng) }

    /** 검색 결과에 적는 거리(m): 내 위치에서, 모르면 순서를 세운 자리([lat], [lng])에서 */
    fun searchMeters(lat: Double, lng: Double, toLat: Double, toLng: Double): Int {
        val (a, o) = me ?: (lat to lng)
        return Geo.meters(a, o, toLat, toLng).toInt()
    }
    val knowsMe: Boolean get() = me != null

    /** AI 장소 검색 (지도 가운데 근처부터) */
    suspend fun aiPlaces(q: String): com.eunho.tagohub.data.PublicGeo.AiPlaces {
        val r = com.eunho.tagohub.data.PublicGeo.aiPlaces(q.trim(), askSpot())
        val at = sortSpot()
        return if (r.near && at != null) r.copy(places = com.eunho.tagohub.data.RoughSpot.nearest(r.places, at.lat, at.lng)) else r
    }

    suspend fun searchPlaces(q: String): List<com.eunho.tagohub.data.Place2> {
        // 장소 검색은 초성을 못 알아듣고 엉뚱한 결과만 줌 → 초성이 섞인 말은 지하철역·정류소 등 앱 안 자료로만 찾음
        if (q.isBlank() || Chosung.hasInitials(q)) return emptyList()
        // 주소처럼 보이면(숫자가 있으면) 주소 검색 결과를 앞에 (브이월드 주소로 좌표 변환)
        val addr = if (com.eunho.tagohub.data.GeoLookup.addressLike(q)) com.eunho.tagohub.data.GeoLookup.address(q) else emptyList()
        return addr + com.eunho.tagohub.data.RoughSpot.sortPlaces(com.eunho.tagohub.data.PlaceSearch.search(q, askSpot()), q, sortSpot())
    }

    /**
     * 검색 화면의 분류(음식점·카페 …) 버튼: 내 위치 주변 그 분류 장소, 가까운 순. 위치를 전혀 모르면 null, 못 받으면 IOException.
     * 지도 화면이 아직 안 열렸으면 지도가 내 위치를 몰라서, 화면이 휴대폰에서 받은 위치([here])를 씀. 그것도 없으면 지도 가운데.
     */
    suspend fun nearbyCategory(code: String, here: Pair<Double, Double>?): List<com.eunho.tagohub.data.Place2>? {
        val (lat, lng) = me ?: here ?: lastView?.let { it.first to it.second } ?: return null
        return nearbyPlaces(code, lat, lng, rough = true).sortedBy { it.distance ?: Int.MAX_VALUE }
    }

    /**
     * 홈 지도 위 분류 단추 (카카오맵·네이버 지도처럼): 누르면 지도 가운데 둘레 그 분류 장소를 가까운 순으로
     * 아래 목록과 지도 점(가까운 15곳은 이름표)에 보여 줌. 같은 단추를 다시 누르거나 null 이면 끔
     */
    val chip = MutableStateFlow<String?>(null)
    /** 분류 단추 결과를 받지 못했는지 (빈 목록과 구분, 화면은 「다시 시도」) */
    val chipFailed = MutableStateFlow(false)
    /** 분류 단추 결과 (null: 찾는 중) */
    val chipPlaces = MutableStateFlow<List<com.eunho.tagohub.data.Place2>?>(null)
    private var chipJob: kotlinx.coroutines.Job? = null

    fun pickChip(code: String?, glyph: String = "") {
        chipJob?.cancel()
        if (code != null && searchView.value != null) closeSearch()
        chip.value = code
        chipPlaces.value = null
        chipFailed.value = false
        canvas?.setPlaceMarks(emptyList())
        if (code == null) return
        val (lat, lng) = lastView?.let { it.first to it.second } ?: me ?: run { chipPlaces.value = emptyList(); return }
        chipJob = viewModelScope.launch {
            val got = try {
                nearbyPlaces(code, lat, lng, rough = true)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                null
            }
            val list = got.orEmpty()
                .map { p -> if (p.distance != null) p else p.copy(distance = com.eunho.tagohub.core.Geo.meters(lat, lng, p.lat, p.lng).toInt()) }
                .sortedBy { it.distance ?: Int.MAX_VALUE }.take(CHIP_MAX)
            if (chip.value != code) return@launch
            chipFailed.value = got == null
            chipPlaces.value = list
            canvas?.setPlaceMarks(list.mapIndexed { i, p -> PlaceMark("c:$i", p.name, glyph, p.lat, p.lng, i < CHIP_LABELS) })
        }
    }

    /** 분류 단추·검색 결과 점을 누름 → 그 곳 카드 (c: 분류 단추, p: 검색 장소, s: 검색 정류장·역) */
    fun onPlaceMarkTap(key: String) {
        val i = key.substringAfter(':').toIntOrNull() ?: return
        when (key.substringBefore(':')) {
            "c" -> chipPlaces.value?.getOrNull(i)?.let { pickPlace(it) }
            "p" -> searchPlacesFound.value?.getOrNull(i)?.let { pickPlace(it) }
            "s" -> searchStopRows().getOrNull(i)?.let { openSearchStop(it) }
        }
    }

    // ───── 검색 결과 (카카오맵·네이버 지도처럼): 검색하면 지도 위 아래 칸에 장소·노선·정류장 탭, 지도에 핀 ─────

    /** 검색 결과 보기: 검색어와 가까운 순의 기준 자리 ([mine] 내 위치인지, 아니면 그때 지도 가운데) */
    data class SearchView(val q: String, val lat: Double, val lng: Double, val mine: Boolean = false)
    val searchView = MutableStateFlow<SearchView?>(null)
    /** 0 장소 · 1 노선 · 2 정류장 */
    val searchTab = MutableStateFlow(0)
    /** 검색 장소 (null: 찾는 중), [SearchView] 자리에서 가까운 순 */
    val searchPlacesFound = MutableStateFlow<List<com.eunho.tagohub.data.Place2>?>(null)
    private var searchPlaceJob: kotlinx.coroutines.Job? = null
    /** 지금 [busResult] 가 어느 검색어 것인지 (검색 화면에서 다른 말을 쳤다가 닫으면 결과 보기 검색어로 다시) */
    var busQuery: String? = null
        private set
    /** 탭마다 지도를 한 번만 결과에 맞춤 (그 뒤엔 사용자가 옮긴 지도를 그대로) */
    private val searchFitted = HashSet<String>()

    /** 지도 가운데 (지도를 아직 못 열었으면 내 위치) */
    fun viewCenter(): Pair<Double, Double>? = lastView?.let { it.first to it.second } ?: me

    /** 정류장 탭 한 줄: 버스 정류장 또는 지하철역, 적을 거리(m) */
    sealed class StopRow(val name: String, val lat: Double, val lng: Double, val dist: Int) {
        class Stop(val stop: BusStop, lat: Double, lng: Double, dist: Int) : StopRow(stop.name, lat, lng, dist)
        class Station(val group: StationGroup, dist: Int) : StopRow(group.name, group.lat, group.lng, dist)
    }

    /** 정류장 탭: 이름이 맞는 정류장(앱 안 전국 목록)과 지하철역을 [SearchView] 자리에서 가까운 순으로 */
    fun searchStopRows(): List<StopRow> {
        val v = searchView.value ?: return emptyList()
        val stops = ((busResult.value as? Load.Ok)?.value?.stops.takeIf { busQuery == v.q }).orEmpty().mapNotNull { s ->
            val la = s.lat ?: return@mapNotNull null
            val ln = s.lng ?: return@mapNotNull null
            StopRow.Stop(s, la, ln, searchMeters(v.lat, v.lng, la, ln))
        }
        val stations = searchStations(v.q, 10).map { StopRow.Station(it, searchMeters(v.lat, v.lng, it.lat, it.lng)) }
        return (stations + stops).sortedBy { Geo.meters(v.lat, v.lng, it.lat, it.lng) }.take(SEARCH_STOP_MAX)
    }

    /** 검색 결과 보기를 엶 (검색 화면에서 키보드 검색 또는 「검색 결과 보기」) */
    fun openSearch(q: String) {
        val k = q.trim()
        if (k.isEmpty()) return
        if (chip.value != null) pickChip(null)
        val b = searchBase() ?: com.eunho.tagohub.data.RoughSpot.Base(36.5, 127.8, false)
        searchView.value = SearchView(k, b.lat, b.lng, b.mine)
        searchFitted.clear()
        searchBus(k)
        loadSearchPlaces(null)
    }

    /** 결과 보기에서 「내 위치 중심」/「지도 중심」을 바꿈: 그 자리에서 다시 찾음 */
    fun rebaseSearch() {
        val v = searchView.value ?: return
        val b = searchBase() ?: return
        searchView.value = v.copy(lat = b.lat, lng = b.lng, mine = b.mine)
        searchFitted.remove("0"); searchFitted.remove("2")
        loadSearchPlaces(null)
    }

    /** 결과 보기의 처음 탭은 검색마다 한 번만 고름 (노선·정류장을 보고 돌아왔을 때 보던 탭 그대로) */
    fun firstSearchTab(): Boolean = searchFitted.add("tab")

    /** 결과 보기를 닫음 (✕·뒤로 가기·홈이 아닌 지도로 감) */
    fun closeSearch() {
        searchPlaceJob?.cancel()
        searchView.value = null
        searchPlacesFound.value = null
        searchTab.value = 0
        clearBusSearch()
        canvas?.setPlaceMarks(emptyList())
    }

    /** 「현 지도에서 검색」: 지금 지도 가운데로 기준을 옮기고, 보이는 범위(반 대각선, 0.5~20km) 안 장소를 다시 */
    fun searchHere() {
        val v = searchView.value ?: return
        val (lat, lng) = viewCenter() ?: return
        val r = lastBox?.let { b -> com.eunho.tagohub.core.Geo.meters(b[0], b[1], b[2], b[3]) / 2000.0 }?.coerceIn(0.5, 20.0)
        searchView.value = v.copy(lat = lat, lng = lng, mine = false)
        searchFitted.add("p")   // 사용자가 맞춘 지도를 그대로 둠
        loadSearchPlaces(r)
        resortRoutes(LatLng(lat, lng))
    }

    private fun loadSearchPlaces(r: Double?) {
        val v = searchView.value ?: return
        searchPlaceJob?.cancel()
        searchPlacesFound.value = null
        pushSearchMarks()
        // 서버에는 약 1km 로 뭉뚱그린 자리만 보냄 ([askSpot]). 지도를 아직 못 열었으면 자리 없이 전국에서 찾음
        val near = if (r == null) askSpot() else viewSpot()
        searchPlaceJob = viewModelScope.launch {
            val addr = if (r == null && com.eunho.tagohub.data.GeoLookup.addressLike(v.q)) runCatching { com.eunho.tagohub.data.GeoLookup.address(v.q) }.getOrDefault(emptyList()) else emptyList()
            val found = runCatching { com.eunho.tagohub.data.PublicGeo.places(v.q, near, r.takeIf { near != null }) }.getOrNull().orEmpty()
            val list = (addr + found)
                // 정류장은 정류장 탭에 (장소 목록에서 뺌)
                .filterNot { p -> p.category?.let { it.contains("정류장") || it.contains("승강장") } == true }
                .map { p -> p.copy(distance = com.eunho.tagohub.core.Geo.meters(v.lat, v.lng, p.lat, p.lng).toInt()) }
                // 범위 검색은 자리를 뭉뚱그리느라 조금 넓게 받았으므로 보이는 범위로 거름
                .filter { p -> r == null || (p.distance ?: 0) <= r * 1000 }
                // 주소로 찾은 곳은 맨 앞. 처음 찾을 때는 이름이 꼭 맞는 곳 먼저(치는 중 미리 보기·웹과 같음), 「현 지도에서 검색」은 가까운 순만
                .let { l ->
                    val rest = l.drop(addr.size)
                    l.take(addr.size) + if (r == null) com.eunho.tagohub.data.RoughSpot.sortPlaces(rest, v.q, LatLng(v.lat, v.lng)) else rest.sortedBy { it.distance }
                }
                .map { p -> p.copy(distance = searchMeters(v.lat, v.lng, p.lat, p.lng)) }
            if (searchView.value?.q != v.q) return@launch
            searchPlacesFound.value = list
            pushSearchMarks()
        }
    }

    /** 고른 탭의 결과를 지도 점으로 (장소: 빨강 15곳·이름표 10곳, 정류장: 파랑 30곳·이름표 10곳, 노선: 점 없음) */
    fun pushSearchMarks() {
        val v = searchView.value ?: return
        val marks = when (searchTab.value) {
            0 -> searchPlacesFound.value.orEmpty().take(15).mapIndexed { i, p -> PlaceMark("p:$i", p.name, "${i + 1}", p.lat, p.lng, i < 10) }
            2 -> searchStopRows().take(30).mapIndexed { i, s ->
                val station = s is StopRow.Station
                PlaceMark("s:$i", s.name, if (station) "역" else "정", s.lat, s.lng, i < 10, if (station) 0xFF6A3FC8.toInt() else 0xFF2F6FED.toInt())
            }
            else -> emptyList()
        }
        canvas?.setPlaceMarks(marks)
        val tabKey = "${searchTab.value}"
        if (marks.isEmpty() || tabKey in searchFitted) return
        searchFitted.add(tabKey)
        // 15km 안 결과에만 맞춤 (멀리 떨어진 같은 이름 하나 때문에 너무 넓어지지 않게)
        val near = marks.filter { com.eunho.tagohub.core.Geo.meters(v.lat, v.lng, it.lat, it.lng) < 15_000 }.ifEmpty { marks.take(1) }.take(15)
        if (near.size == 1) { canvas?.moveTo(near[0].lat, near[0].lng, 16.0); canvas?.centerOn(near[0].lat, near[0].lng, 0.45f); return }
        // 아래 45% 는 결과 칸, 위는 검색창·분류 단추가 가리므로 상자를 위아래로 늘려 점이 보이는 칸에 오게
        val s = near.minOf { it.lat }; val n = near.maxOf { it.lat }
        val span = (n - s).coerceAtLeast(0.002)
        canvas?.fitTo(near.map { LatLng(it.lat, it.lng) } + LatLng(s - span * 0.95, near[0].lng) + LatLng(n + span * 0.3, near[0].lng))
    }

    fun pickSearchTab(t: Int) { searchTab.value = t; pushSearchMarks() }

    fun openSearchStop(r: StopRow) {
        when (r) {
            is StopRow.Stop -> pickStop(r.stop)
            is StopRow.Station -> focusStation(r.group)
        }
    }

    /** 검색 결과의 장소를 누름 → 지도 이동 + 출발·경유·도착·정보 카드 */
    /** 지도가 만들어지기 전에 고른 곳 (지도가 뜨면 그리로 이동) */
    private var pendingFocus: Pair<Double, Double>? = null

    fun pickPlace(p: com.eunho.tagohub.data.Place2) {
        if (canvas == null) pendingFocus = p.lat to p.lng
        clearForPlace()
        picked.value = PickedPlace(p.name, p.address, p.lat, p.lng, com.eunho.tagohub.ui.ModeJump.kindOf(p.name), p.category, p.phone, p.url)
        canvas?.setPin(p.lat, p.lng)
        canvas?.moveTo(p.lat, p.lng, null)
        nearby.value = null
        loadNearbyTransit(p.lat, p.lng)
    }
    val picked = MutableStateFlow<PickedPlace?>(null)

    /** 고른 자리의 역: 기차역 이름과 지하철역 (가까우면 이름이 달라도, 조금 멀면 이름이 그 역일 때만. 웹 placestations.js, 2026-12-23 사용자) */
    data class NearStations(val train: String?, val subways: List<Pair<StationGroup, Double>>)

    /** 축소한 지도에서 아이콘을 눌렀다고 볼 거리(m): 아이콘 반쪽 22dp, 3km 까지 (웹 amenity.js tapSlack, 2026-12-23 사용자) */
    fun tapSlack(lat: Double): Double = com.eunho.tagohub.data.Amenity.tapSlack(lat, viewZoom())

    suspend fun stationsAt(p: PickedPlace): NearStations = withContext(Dispatchers.Default) {
        val geo = com.eunho.tagohub.data.TrainStationGeo
        fun named(station: String): Boolean = com.eunho.tagohub.data.StationNear.names(p.name, station) || com.eunho.tagohub.data.StationNear.names(p.building, station)
        val slack = tapSlack(p.lat)
        val trains = geo.nearest(geo.places(), p.lat, p.lng, 3)
        val train = (trains.firstOrNull { (s, m) -> m <= 250 || (m <= 700 && named(s.name)) } ?: trains.firstOrNull()?.takeIf { it.second <= slack })?.first?.name
        val subs = index?.nearbyGroups(p.lat, p.lng, maxOf(600.0, slack), 6).orEmpty()
        NearStations(train, subs.filterIndexed { i, (g, m) -> m <= 200 || (m <= 600 && named(g.name)) || (i == 0 && m <= slack) }.take(2))
    }

    /** 주소 카드의 역 단추: 기차는 출발에 그 역, 지하철은 누른 노선을 보여 줌 */
    fun openPickedTrain(name: String) { jumpToTrain(name, asOrigin = true); closePick() }
    fun openPickedSubway(g: StationGroup, line: String) = focusStation(g, line = line)

    /** 지도의 POI 를 누름: 정류장이면 정류장, 지하철역이면 역, 아니면 출발·도착 고르기 */
    fun onMapPoi(name: String, lat: Double, lng: Double) {
        if (mapEdit.value != null) { editTap(lat, lng); return }
        if (stopFix.value != null) { stopFixTap(lat, lng); return }
        viewModelScope.launch {
            val selectingEndpoint = panel.value == MapPanel.Plan && trip.editing.value != null
            // 1) 버스 정류장: POI 와 내장 정류소 좌표가 어긋난 경우도 매칭
            val busPoi = name.contains("정류장") || name.contains("정류소") || name.contains("버스")
            // 이름이 기차역·터미널·공항이면 그 시설로 먼저 본다. 같은 이름의 버스 정류장이 더 가까워도
            // ("전주역" 정류장이 "전주역" 역사보다 앞에 있어 KTX 역을 눌렀는데 정류장이 열리던 문제)
            val poiKind = com.eunho.tagohub.ui.ModeJump.kindOf(name)
            // 기차역은 이름만으로 단정하지 않고, 전국 역 목록에 실제 역이 근처에 있는지 확인한다
            val rail = if (poiKind == com.eunho.tagohub.ui.ModeJump.Kind.Train) {
                withContext(Dispatchers.IO) { com.eunho.tagohub.data.TrainStationGeo.matchNear(name, lat, lng, 400.0) }
            } else null
            // 전국 정류소 좌표(내장 DB): 반경 300m 후보를 넉넉히 받아 이름·좌표로 맞춘다
            val dbStops = stopDb?.let { db -> withContext(Dispatchers.IO) { db.near(lat, lng, 300.0, 60) } }.orEmpty().map { it.first }
            // 지도의 버스 정류장 아이콘 이름이 "삼례터미널"처럼 '터미널'로 끝나면 터미널 장소로 보고 장소 카드가 떴음.
            // 이름이 똑같은 정류장이 바로 옆(60m)에 있으면 정류장으로 연다 (웹과 같은 우리 정류장 위치·도착 정보)
            val coachStop = if (poiKind == com.eunho.tagohub.ui.ModeJump.Kind.Coach) {
                com.eunho.tagohub.data.PoiMatch.sameNameNear(name, lat, lng, dbStops, { it.name }, { s -> s.lat?.let { la -> s.lng?.let { la to it } } }, COACH_STOP_M)
            } else null
            val facility = coachStop == null && poiKind != null && (poiKind != com.eunho.tagohub.ui.ModeJump.Kind.Train || rail != null)
            val cachedStops = stops.values.filter { stop ->
                stop.lat != null && stop.lng != null &&
                    com.eunho.tagohub.core.Geo.meters(lat, lng, stop.lat!!, stop.lng!!) <= 300.0
            }
            val near = (dbStops + cachedStops).distinctBy { it.nodeId }
            // 이름이 맞으면 거리와 무관하게 그 정류장을 고르고(PoiMatch.pick 1·2단계),
            // 이름이 안 맞을 때만 좌표로 고른다. 좌표는 내장 DB 것이 정확하므로 문턱을 좁게 둔다.
            val nearM = if (busPoi) 40.0 else 25.0
            val stop = if (facility) null else coachStop ?: com.eunho.tagohub.data.PoiMatch.pick(name, lat, lng, near, { it.name }, { s -> s.lat?.let { la -> s.lng?.let { la to it } } }, nearM)
            // 이름 없이 역 아이콘만 눌렀을 때도(이름이 비면 이름 매칭이 안 됨) 바로 앞(80m)에 있는 역이면 그 역
            val nameSaysBus = name.contains("정류") || name.contains("버스")
            val station = if (facility) null else index?.matchPoi(name, lat, lng)
                ?: if (nameSaysBus) null else index?.nearestGroup(lat, lng, if (name.isBlank()) 80.0 else 40.0)
            val stopDistance = stop?.let { com.eunho.tagohub.core.Geo.meters(lat, lng, it.lat ?: lat, it.lng ?: lng) }
            // 환승역은 중심점이 아니라 노선별 역 중 가까운 곳으로 잼 (중심점으로 재면 실제 역 앞에서도 근처 정류장이 이겼음)
            val stationDistance = station?.distanceTo(lat, lng)
            // 이름이 지하철역("강남역", "강남역 2호선")이면 같은 이름의 정류장이 더 가까워도 역을 연다
            val useStop = stop != null && (
                station == null || busPoi || coachStop != null ||
                    (!com.eunho.tagohub.data.PoiMatch.looksLikeStation(name) && stopDistance!! <= stationDistance!! && stationDistance > STATION_FIRST_M)
            )
            if (useStop) {
                val matchedStop = stop!!
                if (selectingEndpoint) {
                    trip.pick(PlanPoint(matchedStop.name, matchedStop.nodeNo?.let { "정류장 $it" }, matchedStop.lat ?: lat, matchedStop.lng ?: lng, matchedStop.nodeId))
                    return@launch
                }
                closePick()
                pickStop(matchedStop, at = lat to lng)
                return@launch
            }
            // 2) 지하철역: 이름과 가까운 역 데이터
            if (station != null) {
                if (selectingEndpoint) {
                    trip.pick(PlanPoint(station.name, station.displayLines.joinToString(" · "), station.lat, station.lng))
                    return@launch
                }
                closePick()
                focusStation(station, at = lat to lng, line = tappedLine(station, name, lat, lng))
                return@launch
            }
            // 3) 그 밖의 장소: 출발·도착으로 쓸지
            // 기차역·터미널·공항이면 그 시간표로 바로 갈 수 있게 (역 이름은 역 목록의 정식 이름을 씀)
            val title = (rail?.name ?: name).ifBlank { "선택한 장소" }
            if (selectingEndpoint) {
                trip.pick(PlanPoint(title, null, lat, lng))
                return@launch
            }
            val first = PickedPlace(title, "주소 확인 중…", lat, lng, com.eunho.tagohub.ui.ModeJump.kindOf(name))
            clearForPlace()
            picked.value = first
            nearby.value = null
            loadNearbyTransit(lat, lng)
            canvas?.setPin(lat, lng)
            updatePickedAddress(first)
        }
    }

    /** 지도 바닥을 꾹 누름: 그 자리를 출발·도착으로 (이름은 브이월드 좌표→주소로) */
    fun onMapLongPress(lat: Double, lng: Double) {
        if (mapEdit.value != null) { editTap(lat, lng); return }
        if (stopFix.value != null) { stopFixTap(lat, lng); return }
        if (panel.value == MapPanel.Plan && trip.editing.value != null) {
            val point = PlanPoint(UNNAMED, null, lat, lng)
            trip.pick(point)
            trip.nameByAddress(point)
            return
        }
        val p = PickedPlace(UNNAMED, "주소 확인 중…", lat, lng)
        clearForPlace()
        picked.value = p
        nearby.value = null
        loadNearbyTransit(lat, lng)
        canvas?.setPin(lat, lng)
        updatePickedAddress(p)
    }

    /**
     * 지도 바닥(건물·정류장·역이 아닌 곳)을 한 번 누름: 꾹 누른 것과 같이 그 자리 장소 시트 (여기서 출발 / 여기로 도착).
     * 패널이 열려 있거나(정류장·노선·길찾기…) 주행 안내 중이면 실수로 누른 것일 수 있어 아무것도 안 함.
     */
    fun onMapTap(lat: Double, lng: Double) {
        if (mapEdit.value != null) { editTap(lat, lng); return }
        // 지도 고치기: 정류장·역을 골랐으면 그 자리로 옮김
        stopFix.value?.let { f -> if (f.sel != null || f.selStation != null || f.joining) { stopFixTap(lat, lng); return } }
        // 길찾기에서 출발·도착을 고르는 중이면 눌러서 바로 고름
        if (panel.value == MapPanel.Plan && trip.editing.value != null) {
            onMapLongPress(lat, lng)
            return
        }
        if (panel.value != MapPanel.None) return
        if (com.eunho.tagohub.guidance.DriveGuidance.active.value || com.eunho.tagohub.guidance.FreeDriveSession.active.value) return
        onMapLongPress(lat, lng)
    }

    private fun updatePickedAddress(p: PickedPlace) {
        viewModelScope.launch {
            val w = com.eunho.tagohub.data.GeoLookup.placeWhere(p.lat, p.lng)
            val address = w?.name
            val current = picked.value ?: return@launch
            if (current.lat == p.lat && current.lng == p.lng) {
                val road = w?.road?.let(com.eunho.tagohub.data.PublicGeo::roadOnly)?.takeIf { w.lots.isNotEmpty() }
                val next = if (road != null) current.copy(sub = road, detail = null, lots = w.lots, zip = w.zip, building = address?.takeIf { com.eunho.tagohub.data.PublicGeo.roadOnly(it) != road })
                    else current.copy(sub = address ?: "%.5f, %.5f".format(p.lat, p.lng), detail = w?.detail(), building = address)
                picked.value = next
                // 주소뿐인 자리가 휴게소·졸음쉼터면 그 이름을 제목으로 (브이월드는 휴게소 넷 중 셋을 주소로만 줌, 2026-12-25)
                if (next.name == UNNAMED && (address == null || com.eunho.tagohub.data.ExRestParser.addressOnly(address))) {
                    val rest = com.eunho.tagohub.data.Roadside.at(p.lat, p.lng, address ?: UNNAMED, w?.road) ?: return@launch
                    if (picked.value == next) picked.value = next.copy(name = rest.title)
                }
            }
        }
    }

    /** 장소를 고르면 정류장·역·노선·열차 창은 닫고 장소만 */
    private fun clearForPlace() {
        selected.value = null; pushStops()
        station.value = null; pushSelectedStation()
        trainView.value = null; canvas?.selectTrain(null)
        if (route.value != null) { route.value = null; canvas?.setRoute(null, emptyList(), null); canvas?.setBuses(emptyList()) }
        pushKlidBuses()
        if (panel.value != MapPanel.Plan) panel.value = MapPanel.None
    }

    /** 고른 곳을 출발(asOrigin) 또는 도착으로 → 길찾기 (도착이 정해지면 바로 검색) */
    /** 지도에서 고른 곳을 집/회사로 저장 */
    fun saveHomeWork(kind: com.eunho.tagohub.data.SavedKind) {
        val p = picked.value ?: return
        trip.homeWork.set(kind, com.eunho.tagohub.data.SavedPlace(p.name, p.lat, p.lng))
        banner.value = "${kind.label}으로 저장했어요: ${p.name}"
    }

    fun usePicked(asOrigin: Boolean) {
        val p = picked.value ?: return
        // 이름 없는 자리: 받아 둔 주소가 있으면 그것을 이름으로, 아직이면 받아서 바꿈
        val address = p.sub?.takeIf { p.name == UNNAMED && it.isNotBlank() && it != "주소 확인 중…" && !Regex("""^-?\d+\.\d+, -?\d+\.\d+$""").matches(it) }
        val point = if (address != null) PlanPoint(address, null, p.lat, p.lng) else PlanPoint(p.name, p.sub, p.lat, p.lng)
        setTripEndpoint(point, asOrigin)
        trip.nameByAddress(point)
        closePick()
    }

    /** 검색 결과 줄의 「출발」「도착」: 그곳을 바로 길찾기에 넣음 */
    fun useAs(point: PlanPoint, asOrigin: Boolean) = setTripEndpoint(point, asOrigin)

    private fun setTripEndpoint(point: PlanPoint, asOrigin: Boolean) {
        clearBusSearch()
        panel.value = MapPanel.Plan
        trip.editing.value = null
        trip.clearSearch()
        if (asOrigin) trip.origin.value = point else trip.dest.value = point
        if (trip.dest.value != null) trip.plan()
    }

    /** 이 지하철역과 같은 자리에 열차가 서는 기차역이 있으면 그 역 */
    fun railStationFor(g: StationGroup): com.eunho.tagohub.data.Place? = com.eunho.tagohub.data.TrainStationGeo.matchNear(g.name, g.lat, g.lng)

    /** 지하철역 패널에서 같은 자리 기차역의 시간표로 (출발지·도착지로 채움) */
    fun jumpToTrain(name: String, asOrigin: Boolean) {
        com.eunho.tagohub.ui.ModeJump.request.value = com.eunho.tagohub.ui.ModeJump.Jump(com.eunho.tagohub.ui.ModeJump.Kind.Train, name, asOrigin)
    }

    /** 고른 기차역·터미널·공항을 그 시간표의 출발지(asOrigin)·도착지로 */
    fun jumpPicked(asOrigin: Boolean) {
        val p = picked.value ?: return
        val k = p.kind ?: return
        com.eunho.tagohub.ui.ModeJump.request.value = com.eunho.tagohub.ui.ModeJump.Jump(k, p.name, asOrigin)
        closePick()
    }

    /** 고른 곳을 경유지로 → 길찾기 */
    fun usePickedAsVia() {
        val p = picked.value ?: return
        clearBusSearch()
        panel.value = MapPanel.Plan
        // 경유지는 모든 수단이 같은 목록 (5곳까지, TripController.carVias)
        val via = PlanPoint(p.name, p.sub, p.lat, p.lng)
        trip.addCarVia(via)
        trip.nameByAddress(via)
        closePick()
    }

    fun closePick() {
        dropPick()
        canvas?.setPin(null, null)
    }

    /** 장소 카드만 닫음 (핀은 그대로: 역·정류장·열차를 열면 그쪽이 핀을 다시 꽂음) */
    private fun dropPick() {
        nearby.value = null
        picked.value = null
        nearbyTransitJob?.cancel()
        nearbyTransit.value = null
    }

    /** 정류장 패널의 출발지·도착지 버튼 → 길찾기 */
    fun useStopAs(stop: BusStop, asOrigin: Boolean) {
        val lat = stop.lat ?: return
        val lng = stop.lng ?: return
        setTripEndpoint(PlanPoint(stop.name, stop.nodeNo?.let { "정류장 $it" }, lat, lng, stop.nodeId), asOrigin)
    }

    /** 정류장 검색 결과에 '○○ 방면' (앱 안 노선 정류장 순서에서 다음 정류장, 한 번 구하면 기억) */
    private val directionCache = java.util.concurrent.ConcurrentHashMap<String, String>()
    suspend fun stopDirection(stopId: String): String? {
        directionCache[stopId]?.let { return it.ifEmpty { null } }
        val d = stopDb?.let { db -> withContext(Dispatchers.IO) { db.nextStopName(stopId) } }
        directionCache[stopId] = d.orEmpty()
        return d
    }

    /** 노선 패널의 즐겨찾기: 기점·종점은 노선 정보에서 */
    fun routeFavorite(d: BusDest.Route): com.eunho.tagohub.data.Favorite {
        val r = d.info.value.valueOrNull()
        return com.eunho.tagohub.data.Favorite.of(d.routeId, d.routeNo, d.routeType ?: r?.routeType, d.cityCode, r?.startName, r?.endName)
    }

    fun openFavorite(f: com.eunho.tagohub.data.Favorite) = when (f.kind) {
        com.eunho.tagohub.data.Favorite.Kind.Stop -> pickStop(f.toStop())
        com.eunho.tagohub.data.Favorite.Kind.Route -> pickRoute(f.toRoute())
        com.eunho.tagohub.data.Favorite.Kind.Station -> { index?.groupOf(f)?.let { focusStation(it) }; Unit }
    }
    val busCity = MutableStateFlow(
        prefs.getString("cityCode", null)?.let { City(it, prefs.getString("cityName", null).orEmpty()) }
    )

    /** 지도 위치로 자동 판별한 지역 (검색에 우선 사용) */
    val autoCity = MutableStateFlow<City?>(null)
    private var cityAt: Pair<Double, Double>? = null
    private var cityJob: Job? = null
    private var klidBusJob: Job? = null
    private var klidBusCityCode: String? = null
    private var klidBusPositions: List<KlidBusPosition> = emptyList()
    /** 초정밀 버스를 노선 선 따라 앞으로 (KlidLive): 차마다 선에 붙인 자리·평균 속도, 노선 선(처음 보일 때 한 번, 4개씩) */
    private val klidLive = com.eunho.tagohub.data.KlidLive.Tracker()
    /** 정류장·화면 버스를 노선 선 따라 */
    private val busRunner = com.eunho.tagohub.data.KlidLive.Runner()
    private val klidLines = HashMap<String, com.eunho.tagohub.data.KlidLive.Line?>()
    private val klidLineGate = kotlinx.coroutines.sync.Semaphore(4)

    private fun klidLine(routeId: String): com.eunho.tagohub.data.KlidLive.Line? {
        if (klidLines.containsKey(routeId)) return klidLines[routeId]
        klidLines[routeId] = null
        viewModelScope.launch {
            val pts = klidLineGate.withPermit {
                runCatching {
                    withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.shape(routeId) }?.takeIf { it.size >= 2 }
                        ?: com.eunho.tagohub.data.AppShapes.publicShape(routeId)
                }.getOrNull()
            }
            if (pts != null && pts.size >= 2) {
                klidLines[routeId] = com.eunho.tagohub.data.KlidLive.Line(pts)
                pushKlidBuses()
            }
        }
        return null
    }
    /** 마지막 검색에 쓴 지역 (노선 열 때 사용) */
    private var searchCity: City? = null

    /** 사용자가 고른 지도 종류. null 이면 자동 (다크모드 → 야간지도, 아니면 기본지도) */
    val baseMap = MutableStateFlow(prefs.getString("baseMap", null)?.let { n -> BaseMap.entries.firstOrNull { it.name == n } })
    private var dark = false

    /** 로그인·연동으로 받은 레이어·지도 종류·지역도 앱을 다시 켜지 않고 바로 (처음 값은 위에서 이미 읽음, 2026-12-24) */
    init {
        viewModelScope.launch {
            com.eunho.tagohub.data.CloudSync.applied.drop(1).collect {
                val want = readOverlays() - removedOverlays
                ((want - overlays.value) + (overlays.value - want)).forEach { toggleOverlay(it) }
                baseMap.value = prefs.getString("baseMap", null)?.let { n -> BaseMap.entries.firstOrNull { it.name == n } }
                canvas?.setBase(effectiveBase())
                busCity.value = prefs.getString("cityCode", null)?.let { City(it, prefs.getString("cityName", null).orEmpty()) }
            }
        }
    }
    val busResult = MutableStateFlow<Load<BusSearch>>(Load.Idle)
    /** 전국 검색 진행 (끝낸 지역 수, 전체 지역 수). 끝나면 null */
    val busProgress = MutableStateFlow<Pair<Int, Int>?>(null)
    /** 도시코드 → 이름 (검색 결과에 지역 표시) */
    val cityNames = MutableStateFlow<Map<String, String>>(emptyMap())
    private var busSearchJob: Job? = null

    // ── 지하철 ──
    val trainsOn = MutableStateFlow(true)
    val trainCount = MutableStateFlow(0)
    val station = MutableStateFlow<StationDetail?>(null)
    val trainView = MutableStateFlow<TrainView?>(null)

    /** 정류장 예상 시간표 (null = 안 보는 중) */
    val stopTimetable = MutableStateFlow<Load<List<RouteTimes>>?>(null)
    val timetableDay = MutableStateFlow(DayKind.today())
    val timetablePreferredRouteId = MutableStateFlow<String?>(null)
    private var timetableJob: Job? = null

    /** 버스 길찾기 (전주시 시내버스: 직통 + 1회 환승) */
    val trip = TripController(
        scope = viewModelScope,
        repo = repo,
        canvas = { canvas },
        me = { me?.let { LatLng(it.first, it.second) } },
        locate = {
            // 이 위치는 휴대폰 안에서 길을 찾는 데만 씀
            val app = getApplication<Application>()
            if (!com.eunho.tagohub.ui.bus.hasLocationPermission(app)) null
            else runCatching { com.eunho.tagohub.ui.bus.currentLocation(app) }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }.getOrNull()
                ?.let { setMe(it.latitude, it.longitude, center = false); LatLng(it.latitude, it.longitude) }
        },
        center = { lastView?.let { LatLng(it.first, it.second) } },
        busy = busy,
        homeWork = com.eunho.tagohub.data.HomeWorkStore(prefs),
        byInitials = { q, near -> initialPlaces(q, near) },
        similar = { similarNames(it) },
    )
    val stations = StationDetailController(viewModelScope, repo, seoul)
    private var index: StationIndex? = null
    private val trainsByLine = HashMap<String, List<SubwayTrain>>()
    private var trainLines: Set<String> = emptySet()
    private var trainJob: Job? = null
    private var lastTrainError: String? = null
    /** 시간표로 그리는 열차 (대구·대전·광주·부산김해경전철: 실시간 위치 API 가 없음) */
    private var plannedLines: Set<String> = emptySet()
    private var plannedJob: Job? = null
    private var plannedPins: List<VehiclePin> = emptyList()
    private var plannedLoading = false
    /** 시간표로 그리는 KTX·SRT·일반열차 (축척과 상관없이 화면 안 열차) */
    private var railJob: Job? = null
    private var railPins: List<VehiclePin> = emptyList()

    // ── 지도 상태 ──
    /** 합쳐진 정류장: 대표 정류장 id → (대표 + 같은 자리의 다른 시군 정류장) */
    private val merged = HashMap<String, MergedStop>()

    /** 목록에 보일 정류장 번호 (합쳐진 정류장은 "30690 · 3110313") */
    fun stopNumbers(s: BusStop): String? = merged[s.nodeId]?.numbers?.ifBlank { null } ?: s.nodeNo

    /** 지도에 올린 버스 정류소 캐시. 지도를 옮겨도 이미 받은 정류소는 유지 (최대 MAX_STOPS) */
    private val stops = LinkedHashMap<String, BusStop>()
    private var me: Pair<Double, Double>? = null
    private var lastFetch: Pair<Double, Double>? = null
    /** 탭을 바꿨다 돌아와도 같은 위치·배율로 (lat, lng, zoom) */
    private var lastView: Triple<Double, Double, Double>? = null
    /** 지금 지도 배율 (모르면 아주 크게: 레이어 메뉴가 "확대하세요"를 잘못 띄우지 않게) */
    fun viewZoom(): Double = lastView?.third ?: 99.0
    private var lastLevel = 0
    private var lastBox: DoubleArray? = null
    private var nearbyJob: Job? = null
    private var canvas: MapCanvas? = null

    /**
     * 내장 전국 정류장 DB (열기 전·실패 시 null → TAGO 주변 정류소 API 로 대체).
     * 새 데이터를 받으면 DB 가 바뀌고 옛 것은 60초 뒤 닫히므로, 들고 있지 않고 매번 지금 것을 씀 (옛 것을 쓰다 튕기던 문제)
     */
    private val stopDb: StopDb? get() = StopDb.peek()

    init {
        viewModelScope.launch {
            val cachedLayers = withContext(Dispatchers.IO) {
                ITS_ROAD_OVERLAY_IDS.filterNot(STATIC_ITS_ROAD_LAYERS::contains)
                    .mapNotNull { id -> readItsRoadCache(id)?.let { id to it } }
            }
            cachedLayers.forEach { (id, cached) ->
                if (id !in itsRoadItems && itsRoadJobs[id]?.isActive != true) {
                    itsRoadItems[id] = cached.features
                    itsRoadCoverage[id] = cached.bounds
                    itsRoadCachedLayers.value = itsRoadCachedLayers.value + id
                    if (id in LIVE_LAYERS) layerGot.value = layerGot.value + (id to com.eunho.tagohub.data.LayerGot(cached.fetchedAt))
                }
            }
            pushItsRoadFeatures()
        }
        viewModelScope.launch {
            try {
                val staticData = withContext(Dispatchers.IO) {
                    val vds = app.assets.open("its_vds_facilities.tsv").bufferedReader(Charsets.UTF_8).use {
                        com.eunho.tagohub.data.ItsRoadParser.vdsFacilities(it.readText())
                    }
                    val ice = app.assets.open("its_ice_sections.csv").bufferedReader(java.nio.charset.Charset.forName("MS949")).use {
                        com.eunho.tagohub.data.ItsRoadParser.iceSections(it.readText())
                    }
                    val mainline = app.assets.open("its_mainline_sections.tsv").bufferedReader(Charsets.UTF_8).use {
                        itsRoadRepo.mainlineSections(it.readText())
                    }
                    val fog = app.assets.open("its_fog_sections.csv").bufferedReader(java.nio.charset.Charset.forName("MS949")).use {
                        com.eunho.tagohub.data.ItsRoadParser.fogSections(it.readText())
                    }
                    StaticItsRoadData(vds, ice, mainline, fog)
                }
                itsRoadItems["its_vds"] = staticData.vds
                itsRoadItems["its_ice_sections"] = staticData.ice
                itsMainlineSections.value = staticData.mainline
                itsFogSections.value = staticData.fog
                pushItsRoadFeatures()
            } catch (e: IOException) {
                banner.value = "ITS 구간 자료를 읽지 못했어요: ${e.message}"
            }
        }
        viewModelScope.launch {
            val kricCodes = try {
                withContext(Dispatchers.IO) {
                    app.assets.open("kric_subway_station_codes.tsv").bufferedReader(Charsets.UTF_8).use {
                        KricStationCodeIndex.parseTsv(it.readText())
                    }
                }
            } catch (e: IOException) {
                banner.value = "KRIC 역 코드 데이터를 읽지 못했어요: ${e.message}"
                null
            }
            kricCodes?.let(Graph.kricSubway::updateStationCodeIndex)
            try {
                val facilityIndex = withContext(Dispatchers.IO) {
                    app.assets.open("subway_station_facilities.tsv").bufferedReader(Charsets.UTF_8).use {
                        StationFacilityIndex.parseTsv(it.readText())
                    }
                }
                stations.setFacilityIndex(facilityIndex)
            } catch (e: IOException) {
                banner.value = "역 편의정보 데이터를 읽지 못했어요: ${e.message}"
            }
            index = withContext(Dispatchers.IO) {
                runCatching {
                    app.assets.open("subway_stations.tsv").bufferedReader().use { StationIndex.parseTsv(it.readText()) }
                }.getOrNull()
            }
            if (index == null) banner.value = "지하철역 데이터를 읽지 못했어요."
            fixStationFavorites()
            pushStations()
            // 지도가 역 데이터보다 먼저 준비돼 화면 범위를 이미 알려줬으면, 지금 실시간 열차를 시작
            updateTrainLines()
        }
        viewModelScope.launch {
            val db = StopDb.get(app)
            if (db == null) {
                banner.value = "저장된 정류장 데이터를 열지 못해 주변 정류장을 서버에서 받아옵니다."
                return@launch
            }
            cityNames.value = withContext(Dispatchers.IO) { db.cityNames() }
            // DB 가 열리기 전에 지도가 이미 확대돼 있었다면 지금 채운다
            lastBox?.let { box -> if (lastLevel >= 2 && busLayer) loadStopsInView(box, immediate = true) }
        }
    }

    private data class StaticItsRoadData(
        val vds: List<ItsRoadFeature>,
        val ice: List<ItsRoadFeature>,
        val mainline: List<ItsMainlineSection>,
        val fog: List<ItsFogSection>,
    )

    private suspend fun <T> tracked(block: suspend () -> T): T {
        busy.value++
        try {
            return block()
        } finally {
            busy.value--
        }
    }

    fun configure(m: MapMode) {
        if (mapMode == m) return
        mapMode = m
        needZoom.value = if (subwayLayer) lastLevel < 1 else lastLevel < 2
        pushStations()
        pushStops()
        updateTrainLines()
        if (lastLevel >= 2 && busLayer) {
            lastBox?.let { loadStopsInView(it, immediate = true) }
        }
        syncKlidBuses()
    }

    // ───────────────────────── 지도 연결 ─────────────────────────

    private val viewKey get() = "view_${mapMode.name}"

    /** 마지막으로 보던 지도 (탭별). 다음 실행 때 전국 지도 대신 바로 이 자리에서 시작 */
    private fun saveView(lat: Double, lng: Double, zoom: Double) {
        viewPrefs.edit().putString(viewKey, "$lat,$lng,$zoom").apply()
    }

    private fun savedView(): Triple<Double, Double, Double>? {
        val p = viewPrefs.getString(viewKey, null)?.split(',')?.mapNotNull { it.toDoubleOrNull() } ?: return null
        // 전국이 보일 만큼 축소해 둔 상태는 저장값으로 쓰지 않음 (그땐 내 위치로 시작)
        return if (p.size == 3 && p[2] >= 10.0) Triple(p[0], p[1], p[2]) else null
    }

    /** 이번에 저장된 자리(또는 탭 전환 전 자리)에서 시작했는지. 아니면 내 위치로 이동 */
    var startsAtSaved = false
        private set

    /** 위치 권한을 이번 실행에서 아직 안 물었으면 true (한 번만) */
    private var askedLocation = false
    fun askLocationOnce(): Boolean = if (askedLocation) false else { askedLocation = true; true }

    fun attach(c: MapCanvas, isDark: Boolean) {
        canvas = c
        dark = isDark
        c.setVehicle(com.eunho.tagohub.data.VehicleSettings.selected.value)
        // 지도를 다시 만들어도(인증 실패 후 새로고침으로 다시 시도) 실시간 열차가 이어지게
        updateTrainLines()
        c.setBase(effectiveBase())
        c.setOverlays(overlays.value)
        pushUticIncidents()
        pushUticRoadRisks()
        pushUticSafetyPoints()
        pushItsCctvs()
        pushItsRoadFeatures()
        if (UTIC_INCIDENTS_OVERLAY in overlays.value) refreshUticIncidents()
        if (UTIC_ROAD_RISK_OVERLAY in overlays.value) refreshUticRoadRisks()
        if (UTIC_SAFETY_OVERLAY in overlays.value) refreshUticSafetyPoints()
        if (ITS_CCTV_OVERLAY in overlays.value) scheduleItsCctvRefresh()
        ITS_ROAD_OVERLAY_IDS.filter { it in overlays.value && it !in STATIC_ITS_ROAD_LAYERS }
            .forEach(::refreshItsRoadLayer)
        expectedPin(picked.value, panel.value, selected.value, station.value, stationLineName.value)?.let { c.setPin(it.first, it.second) }
        pushStations()
        pushStops()
        pushRoute()
        pushBuses()
        pushKlidBuses()
        pushTrains()
        pushSelectedStation()
        trainView.value?.let {
            c.selectTrain(it.trainId)
            pushTrainPath()
        }
        trip.selected.value?.let { trip.select(it) }
        me?.let { (lat, lng) -> c.setMe(lat, lng) }
        publishHeading()
        val v = lastView ?: savedView()
        // 앱을 새로 켰을 때는 늘 내 위치로. 탭을 바꿨다 돌아온 경우(lastView 있음)만 보던 자리 유지.
        // 저장된 자리는 위치를 받기 전까지 잠깐 보여주는 용도
        startsAtSaved = lastView != null
        if (v != null) {
            c.moveTo(v.first, v.second, v.third)
        }
        // 지도가 아직 없을 때(홈·버스·지하철 탭의 검색) 고른 곳으로 지도를 열면 거기로 이동
        pendingFocus?.let { (la, ln) ->
            c.focus(la, ln)
            startsAtSaved = true   // 내 위치로 다시 옮기지 않음
            pendingFocus = null
        }
        // 저장된 위치로 먼저 띄우고, 위치 권한이 있으면 내 위치 점도 바로 표시
        wantsLocate.value = true
    }

    fun detach(c: MapCanvas) {
        if (canvas === c) canvas = null
        mode.value = null
        // 지도가 안 보이면 실시간 호출 중단 (서울 API 일일 한도 보호)
        trainJob?.cancel()
        trainLines = emptySet()
        plannedJob?.cancel()
        plannedLines = emptySet()
        railJob?.cancel()
        nearbyJob?.cancel()
        klidBusJob?.cancel()
        klidBusJob = null
        klidBusCityCode = null
        klidBusPositions = emptyList()
        if (uticJob?.isActive == true) {
            uticGeneration++
            uticJob?.cancel()
            uticJob = null
            uticRequestedAt = 0L
        }
        uticLoading.value = false
        if (uticRiskJob?.isActive == true) {
            uticRiskGeneration++
            uticRiskJob?.cancel()
            uticRiskJob = null
            uticRiskRequestedAt = 0L
        }
        uticRiskLoading.value = false
        if (uticSafetyJob?.isActive == true) {
            uticSafetyGeneration++
            uticSafetyJob?.cancel()
            uticSafetyJob = null
            uticSafetyRequestedAt = 0L
        }
        uticSafetyLoading.value = false
        itsCctvGeneration++
        itsCctvJob?.cancel()
        itsCctvJob = null
        itsCctvDebounceJob?.cancel()
        itsCctvDebounceJob = null
        itsCctvLoading.value = false
        selectedItsCctv.value = null
        ITS_ROAD_OVERLAY_IDS.forEach { id ->
            itsRoadGenerations[id] = (itsRoadGenerations[id] ?: 0) + 1
            itsRoadJobs.remove(id)?.cancel()
        }
        itsRoadLoading.value = emptySet()
        itsQueryJob?.cancel()
        itsQueryGeneration++
        itsQueryJob = null
        itsQueryLoading.value = false
    }

    fun onMapMode(m: String) { mode.value = m }
    fun onMapProblem(message: String) { mapFailure.value = message }

    /** 지도 축척 막대가 250m 이하(500m 에서는 안 보임)일 때만 지하철 열차 모형을 그림 */
    @Volatile private var lastTrainsVisible = false

    fun onMoveEnd(lat: Double, lng: Double, zoom: Double, level: Int, s: Double, w: Double, n: Double, e: Double, trainsVisible: Boolean = true) {
        lastView = Triple(lat, lng, zoom)
        val trainsChanged = lastTrainsVisible != trainsVisible
        lastTrainsVisible = trainsVisible
        saveView(lat, lng, zoom)
        lastLevel = level
        lastBox = doubleArrayOf(s, w, n, e)
        // 지도 고치기 중이면 화면 안의 고칠 점을 다시 (점이 많은 노선은 화면 안 것만 보임)
        if (mapEdit.value != null) pushEdit()
        pushItsRoadFeatures()
        pushTrafficLights()
        pushLiveSignals()
        // 앱을 다시 켰을 때 켜져 있던 신호 레이어는 여기서 처음 교차로를 받음 (레이어를 눌렀을 때만 받던 것)
        if (TRAFFIC_LIGHT_OVERLAY in overlays.value && !liveSignalsLoaded) loadLiveSignals()
        if (TRAFFIC_LIGHT_OVERLAY in overlays.value && planIntersections.isEmpty()) loadSignalPlans()
        if (UTIC_INCIDENTS_OVERLAY in overlays.value) refreshUticIncidents()
        if (UTIC_ROAD_RISK_OVERLAY in overlays.value) refreshUticRoadRisks()
        if (UTIC_SAFETY_OVERLAY in overlays.value) refreshUticSafetyPoints()
        if (ITS_CCTV_OVERLAY in overlays.value) scheduleItsCctvRefresh()
        ITS_ROAD_OVERLAY_IDS.filter { it in overlays.value && it !in STATIC_ITS_ROAD_LAYERS }
            .forEach(::refreshItsRoadLayer)
        needZoom.value = if (subwayLayer) level < 1 else level < 2
        updateTrainLines()
        if (trainsChanged) pushTrains()
        if (level >= 2 && busLayer) loadStopsInView(doubleArrayOf(s, w, n, e))
        if (level >= 1 && busLayer) detectCity(lat, lng)
        syncKlidBuses()
    }

    /**
     * 화면 안 정류장. 내장 DB 에서 바로 읽으므로 API 호출이 없다 (약 1ms).
     * DB 를 못 열었을 때만 TAGO 주변 정류소 API 로 대체.
     */
    private fun loadStopsInView(box: DoubleArray, immediate: Boolean = false) {
        val db = stopDb
        if (db == null) {
            lastView?.let { (lat, lng, _) -> loadNearbyStops(lat, lng, immediate) }
            return
        }
        nearbyJob?.cancel()
        nearbyJob = viewModelScope.launch {
            if (!immediate) delay(120)
            // 화면보다 조금 넓게 읽어 살짝 움직여도 정류장이 비지 않게
            val dLat = (box[2] - box[0]) * 0.15
            val dLng = (box[3] - box[1]) * 0.15
            val list = withContext(Dispatchers.IO) { db.inBox(box[0] - dLat, box[1] - dLng, box[2] + dLat, box[3] + dLng) }
            // 시군마다 따로 등록된 같은 자리 정류장은 마커 하나로 (지금 지역 정류장을 대표로)
            val groups = withContext(Dispatchers.Default) { StopMerge.merge(list, autoCity.value?.code) }
            stops.clear()
            groups.forEach { g ->
                stops[g.main.nodeId] = g.main
                if (g.others.isNotEmpty()) merged[g.main.nodeId] = g else merged.remove(g.main.nodeId)
            }
            pushStops()
        }
    }

    private fun loadNearbyStops(lat: Double, lng: Double, immediate: Boolean = false) {
        nearbyJob?.cancel()
        nearbyJob = viewModelScope.launch {
            if (!immediate) delay(350) // 연속 이동 중 호출 억제
            lastFetch?.let { (la, ln) -> if (Geo.meters(la, ln, lat, lng) < 250) return@launch }
            when (val r = tracked { repo.busStopsNear(lat, lng) }) {
                is TagoResult.Success -> {
                    r.data.stops.filter { it.lat != null && it.lng != null }.forEach { stops[it.nodeId] = it }
                    trimStops(lat, lng)
                    lastFetch = lat to lng
                    pushStops()
                }
                is TagoResult.Error -> banner.value = r.message
            }
        }
    }

    /**
     * 지도 중심의 지역(TAGO 도시코드)을 자동 판별.
     * 이미 받은 주변 정류소가 있으면 그걸 쓰고, 없으면 중심 좌표로 주변 정류소 1회 조회.
     */
    private fun detectCity(lat: Double, lng: Double) {
        cityAt?.let { (la, ln) -> if (Geo.meters(la, ln, lat, lng) < 3000) return }
        cityJob?.cancel()
        cityJob = viewModelScope.launch {
            val db = stopDb
            val code = if (db != null) {
                withContext(Dispatchers.IO) { db.nearestCity(lat, lng) }
            } else {
                (repo.busStopsNear(lat, lng) as? TagoResult.Success)?.data?.stops?.firstOrNull { it.cityCode.isNotBlank() }?.cityCode
            } ?: return@launch
            cityAt = lat to lng
            if (autoCity.value?.code != code) {
                autoCity.value = City(code, cityNames.value[code] ?: repo.busCityName(code) ?: "지역 $code")
            }
            syncKlidBuses()
        }
    }

    private fun syncKlidBuses() {
        if (!busLayer || lastLevel < 2) {
            klidBusJob?.cancel()
            klidBusJob = null
            klidBusCityCode = null
            klidBusPositions = emptyList()
            clearViewBuses()
            viewBusAt = 0L
            canvas?.setKlidBuses(emptyList())
            return
        }
        val city = autoCity.value ?: return
        if (klidBusCityCode == city.code && klidBusJob?.isActive == true) {
            pushKlidBuses()
            return
        }
        klidBusJob?.cancel()
        klidBusCityCode = city.code
        klidBusPositions = emptyList()
        clearViewBuses()
        viewBusAt = 0L
        pushKlidBuses()
        klidBusJob = viewModelScope.launch {
            val repository = Graph.klidBus
            var region: com.eunho.tagohub.data.KlidBusRegion? = null
            while (klidBusCityCode == city.code && busLayer && lastLevel >= 2) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                try {
                    // 지역 코드: 지도 중심의 법정동 코드(브이월드) → 초정밀 버스 제공 지역 (시군구 → 시도)
                    val activeRegion = region ?: run {
                        val c = lastView ?: throw IOException("지도 위치를 아직 모릅니다.")
                        val (legal, why) = com.eunho.tagohub.data.GeoLookup.legalCodeOrReason(c.first, c.second)
                        if (legal == null) throw IOException(why ?: "지역 코드를 찾지 못했어요.")
                        withContext(Dispatchers.IO) { repository.resolveByLegalCode(legal) }
                    }
                    if (activeRegion == null) {
                        break   // 제공 안 하는 지역: 계속 묻지 않음
                    }
                    region = activeRegion
                    klidBusPositions = withContext(Dispatchers.IO) { repository.positions(activeRegion.stdgCode) }
                    clearKlidBusError()
                    if (!com.eunho.tagohub.data.KlidLive.quiet(klidBusPositions, System.currentTimeMillis(), KLID_FRESH_MS)) clearViewBuses()
                    pushKlidBuses()
                    if (com.eunho.tagohub.data.KlidLive.quiet(klidBusPositions, System.currentTimeMillis(), KLID_FRESH_MS)) refreshViewBuses(city.code)
                } catch (e: IOException) {
                    banner.value = "초정밀 버스 위치를 불러오지 못했어요: ${e.message}"
                }
                com.eunho.tagohub.core.AppState.pause(KLID_BUS_REFRESH_MS, map = true)
            }
        }
    }

    private fun pushKlidBuses() {
        val box = lastBox ?: run {
            canvas?.setKlidBuses(emptyList())
            return
        }
        val latMargin = (box[2] - box[0]) * 0.12
        val lngMargin = (box[3] - box[1]) * 0.12
        val centerLat = (box[0] + box[2]) / 2
        val centerLng = (box[1] + box[3]) / 2
        fun inView(lat: Double, lng: Double) = lat in (box[0] - latMargin)..(box[2] + latMargin) && lng in (box[1] - lngMargin)..(box[3] + lngMargin)
        // 정류장을 골랐으면(노선은 안 엶) 그 정류장 노선들의 버스 (차량번호·저상까지 아는 노선 버스 위치)
        val sb = stopBuses
        if (sb != null && route.value == null && sb.first === selected.value) {
            canvas?.setKlidBuses(sb.second.asSequence()
                .filter { inView(it.lat, it.lng) }
                // 같은 버스가 형제 노선(같은 번호, 다른 노선 id) 답에 함께 들어 있음: 한 대로
                .toList().let { l -> oneEach(l, { it.bus.vehicleNo?.let { v -> it.row.routeNo + "|" + v } }, { it.row.routeId }, { true }) }
                .sortedBy { Geo.meters(centerLat, centerLng, it.lat, it.lng) }
                .take(MAX_KLID_BUS_PINS)
                .mapIndexed { n, it ->
                    onRoad(VehiclePin("sb:${it.row.routeId}|${it.bus.vehicleNo ?: n}", listOf(LatLng(it.lat, it.lng)), 1.0, 1.0, 0L,
                        busRouteColor(it.row.routeType).toArgb(), it.row.routeNo, busCaption(it.bus), guess = it.dir, cars = busCars(it.row.routeId, it.row.routeNo, it.bus.vehicleNo)), it.row.routeId, it.bus.vehicleNo != null, MAP_BUS_REFRESH_MS + 2_000)
                })
            return
        }
        val now = System.currentTimeMillis()
        val routeVehicles = route.value?.buses?.value.orEmpty().mapNotNull { it.vehicleNo }.toSet()
        // 노선마다 물어 버스가 나온 노선은 그것만 (초정밀 자료의 같은 버스가 두 번 보이지 않게)
        val asked = viewBuses.values.filter { it.buses.isNotEmpty() && now - it.at <= VIEW_KEEP_MS }
        val askedNos = asked.mapTo(HashSet()) { plainRouteNo(it.route.routeNo) }
        val viewPins = if (route.value != null) emptyList() else asked.flatMap { vb -> vb.buses.mapIndexed { n, b -> Triple(vb, b, n) } }
            .let { l -> oneEach(l, { (vb, b, _) -> b.vehicleNo?.let { vb.route.routeNo + "|" + it } }, { it.first.route.routeId }, { now - it.first.at < VIEW_FRESH_MS }) }
            .filter { (_, b, _) -> inView(b.lat!!, b.lng!!) }
            .take(MAX_KLID_BUS_PINS)
            .map { (vb, b, n) ->
                onRoad(VehiclePin("vb:${vb.route.routeId}|${b.vehicleNo ?: n}", listOf(LatLng(b.lat!!, b.lng!!)), 1.0, 1.0, 0L,
                    busRouteColor(vb.route.routeType).toArgb(), vb.route.routeNo, busCaption(b), guess = vb.dirs[b], cars = busCars(vb.route.routeId, vb.route.routeNo, b.vehicleNo)), vb.route.routeId, b.vehicleNo != null, VIEW_BUS_MS)
            }
        busRunner.trim()
        val pins = klidBusPositions.asSequence()
            .filter { plainRouteNo(it.routeNo.substringBefore('(')) !in askedNos }
            .filter { it.vehicleNo !in routeVehicles }
            // 며칠 전 마지막 위치(지금 안 다니는 차)는 빼고 최근에 보낸 위치만
            .filter { it.atMs == null || now - it.atMs <= KLID_FRESH_MS }
            .filter { inView(it.latitude, it.longitude) }
            .sortedBy { Geo.meters(centerLat, centerLng, it.latitude, it.longitude) }
            .take(MAX_KLID_BUS_PINS)
            .map {
                // 노선 선이 있으면 그 선 따라 앞으로 갈 길 (지도가 그 길을 따라 움직임), 없으면 받은 자리
                val line = com.eunho.tagohub.data.KlidLive.routeId(it.stdgCode, it.rteId)?.let(::klidLine)
                val at = it.atMs
                val placed = if (line != null && at != null) klidLive.place(it.id, line, it.latitude, it.longitude, at, it.speedKmh, it.headingDeg) else null
                val mv = if (line != null && at != null && placed != null) com.eunho.tagohub.data.KlidLive.move(line, placed.first, placed.second, at, now) else null
                VehiclePin(
                    id = "klid:${it.id}",
                    path = mv?.path ?: listOf(LatLng(it.latitude, it.longitude)),
                    startFrac = mv?.startFrac ?: 1.0,
                    endFrac = 1.0,
                    durationMs = mv?.durationMs ?: 0L,
                    color = it.routeType?.let { t -> busRouteColor(t).toArgb() } ?: KLID_BUS_COLOR,
                    // 이 자료의 차량번호는 번호판이 아닌 내부 번호, 저상 여부도 없어 이름표 없이 번호만
                    routeNo = it.routeNo.ifBlank { "버스" },
                    // 서 있는 차는 방향이 -1 로 와서 북쪽으로 돌아가 보였음 → 노선 선의 방향, 그것도 없으면 앞서 보던 쪽 (2026-12-31)
                    dir = (if (line != null && placed != null) com.eunho.tagohub.data.KlidLive.dirAt(line, placed.first) else null) ?: it.headingDeg?.takeIf { d -> d >= 0 },
                    road = line != null && placed != null,
                    cars = busCars(com.eunho.tagohub.data.KlidLive.routeId(it.stdgCode, it.rteId), it.routeNo, it.vehicleNo),
                )
            }
            .toList()
        klidLive.keep(pins.mapTo(HashSet()) { it.id.removePrefix("klid:") })
        canvas?.setKlidBuses(pins + viewPins)
    }

    /** 같은 버스([car])를 한 대로: 새로 받은 답 먼저, 그다음 앞서 보이던 노선 것 (그릴 때마다 노선이 바뀌면 버스가 사라졌다 다른 자리에 나타남) */
    private val shownBy = HashMap<String, String>()
    private fun <T> oneEach(list: List<T>, car: (T) -> String?, route: (T) -> String, fresh: (T) -> Boolean): List<T> {
        if (shownBy.size > 2000) shownBy.clear()
        return list.groupBy { car(it) ?: it }.map { (k, same) ->
            val no = k as? String
            val one = if (same.size == 1) same[0] else same.maxBy { (if (fresh(it)) 2 else 0) + (if (no != null && shownBy[no] == route(it)) 1 else 0) }
            if (no != null) shownBy[no] = route(one)
            one
        }
    }

    /** 노선 선이 있으면 선 위에서 앞 자리부터 이어 가고 길 방향을 봄, 없으면 가까운 도로에 */
    private fun onRoad(v: VehiclePin, routeId: String, known: Boolean, ms: Long): VehiclePin {
        val p = v.path[0]
        val run = klidLine(routeId)?.let { busRunner.run(v.id + if (known) "" else p.toString(), it, p, v.guess, ms, System.currentTimeMillis()) }
            ?: return v.copy(path = listOf(roadLinks?.snap(p.lat, p.lng) ?: p))
        return v.copy(path = run.path, startFrac = run.startFrac, durationMs = run.leftMs, dir = run.dir, road = true)
    }

    /** 초정밀 자료가 끊긴 지역에서 노선마다 물어 받은 화면 안 버스 (노선 id → 버스). 지도를 옮겨도 [VIEW_KEEP_MS] 동안 둠 */
    private class ViewBuses(val route: BusDest.Route, val buses: List<com.eunho.tagohub.data.BusLocation>, val dirs: Map<com.eunho.tagohub.data.BusLocation, Double> = emptyMap(), val at: Long = System.currentTimeMillis())
    private val viewAsked = HashMap<String, Long>()
    private var viewMore = false
    private fun clearViewBuses() { viewBuses.clear(); viewAsked.clear() }
    private val viewBuses = HashMap<String, ViewBuses>()
    private var viewBusAt = 0L
    private var viewBusCenter: LatLng? = null
    private val viewBusGate = kotlinx.coroutines.sync.Semaphore(4)

    /**
     * 화면 안 정류장에 서는 노선의 버스 위치 (가운데 정류장부터 [VIEW_STOPS]곳·[VIEW_ROUTES]개, 15초마다 또는 300m 넘게 옮겼을 때).
     * 양산·제천·함평은 초정밀 자료가 끊겨 지도에 버스가 하나도 없었음 (웹 app.js viewBuses 와 같은 방법, 2026-12-24)
     */
    private suspend fun refreshViewBuses(city: String) {
        val v = lastView ?: return
        val box = lastBox ?: return
        if (v.third < VIEW_BUS_ZOOM || route.value != null || selected.value != null) return
        val now = System.currentTimeMillis()
        val moved = viewBusCenter?.let { Geo.meters(it.lat, it.lng, v.first, v.second) > 300 } ?: true
        if (now - viewBusAt < if (moved || viewMore) 3_000 else VIEW_BUS_MS) return
        viewBusAt = now
        viewBusCenter = LatLng(v.first, v.second)
        val near = (stops.values + stops.keys.flatMap { merged[it]?.others.orEmpty() })
            .filter { s -> s.cityCode == city && s.lat != null && s.lng != null && s.lat!! in box[0]..box[2] && s.lng!! in box[1]..box[3] }
            .distinctBy { it.nodeId }.sortedBy { Geo.meters(v.first, v.second, it.lat!!, it.lng!!) }.take(VIEW_STOPS)
        val routes = coroutineScope {
            near.map { s -> async { viewBusGate.withPermit { (com.eunho.tagohub.ui.bus.stopRoutesFor(repo, s) as? TagoResult.Success)?.data.orEmpty() } } }.awaitAll()
        }.flatten().distinctBy { it.routeId }.let { all ->
            // 버스가 보이는 노선 → 아직 안 물은 노선 → 물은 지 오래된 노선 (새 노선 몫 1/4). 전에는 가까운 것만 물어 지도를 옮기면 버스가 사라졌음 (웹 routeTurns 와 같음)
            val due = all.filter { now - (viewAsked[it.routeId] ?: 0L) >= VIEW_BUS_MS - 3_000 }.sortedBy { viewAsked[it.routeId] ?: 0L }
            val (live, rest) = due.partition { viewBuses[it.routeId]?.buses?.isNotEmpty() == true }
            val first = live.take(VIEW_ROUTES - minOf(rest.size, VIEW_ROUTES / 4))
            (first + rest.take(VIEW_ROUTES - first.size)).also { ask -> viewMore = rest.count { it.routeId !in viewAsked } > ask.size - first.size }
        }
        routes.forEach { viewAsked[it.routeId] = now }
        viewBuses.entries.removeAll { now - it.value.at > VIEW_KEEP_MS * 2 }
        if (viewAsked.size > 1000) viewAsked.clear()
        coroutineScope {
            routes.forEach { r ->
                launch {
                    val c = r.cityCode.ifBlank { city }
                    val got = viewBusGate.withPermit { com.eunho.tagohub.ui.bus.routeBuses(repo, c, r.routeId, emptyList()) }
                    // 못 받으면 직전 위치 유지
                    if (got is TagoResult.Success) {
                        val raw = got.data.filter { it.lat != null && it.lng != null }
                        val line = if (raw.isEmpty()) emptyList() else withContext(Dispatchers.IO) { stopDb?.routeStops(r.routeId).orEmpty() }
                        val shown = raw.map { onward.of(r.routeId, line, it) }
                        val dirs = shown.mapNotNull { b -> com.eunho.tagohub.data.VehicleLook.aheadDir(line, b)?.let { b to it } }.toMap()
                        viewBuses[r.routeId] = ViewBuses(BusDest.Route(c, r.routeId, r.routeNo, r.routeType, null), shown, dirs)
                    }
                }
            }
        }
        pushKlidBuses()
    }

    /** 정류장 노선 버스 한 대 (그 노선 줄과 위치) */
    private class StopBus(val row: StopRouteRow, val bus: com.eunho.tagohub.data.BusLocation, val dir: Double?) {
        val lat get() = bus.lat!!
        val lng get() = bus.lng!!
    }

    /** (정류장, 그 정류장 노선들의 버스) — 정류장 패널이 열려 있는 동안 [stopBusLoop] 가 채움 */
    private var stopBuses: Pair<BusDest.Stop, List<StopBus>>? = null

    /**
     * 정류장 패널이 열려 있는 동안 그 정류장을 지나는 노선들(운행 시간 안)의 버스 위치를 5초마다 받아 지도에 (노선 화면과 같은 지역별 위치 자료).
     * 노선마다 정류장 목록은 처음 한 번만 받음
     */
    private suspend fun stopBusLoop(d: BusDest.Stop) {
        val dests = HashMap<String, BusDest.Route>()
        try {
            while (true) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                val rows = (d.rows.value as? Load.Ok)?.value.orEmpty()
                // 첫차·막차가 같은(하루 한 번) 노선만 서는 정류장은 모든 줄이 "운행 종료"라도 버스가 달려오는 중일 수 있음 (보령·홍성, 2026-12-24)
                val nowMin = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
                if (rows.none { !it.ended || com.eunho.tagohub.ui.bus.runsNow(it.firstTime, it.lastTime, nowMin, LATE_TRIP_MIN, com.eunho.tagohub.ui.bus.variantGraceMin(it.routeId)) }) {
                    delay(1_000)
                    continue
                }
                if (route.value == null && selected.value === d) {
                    val got = coroutineScope {
                        rows.map { r -> async { runCatching { stopRouteBuses(d, r, dests) }.getOrDefault(emptyList()) } }.awaitAll()
                    }.flatten()
                    if (selected.value === d) {
                        stopBuses = d to got
                        pushKlidBuses()
                        // 도착 정보가 없는 노선은 방금 받은 위치로 채움
                        if (d.lastArrivals != null) com.eunho.tagohub.ui.bus.publishBoard(d, stopDb)
                    }
                }
                com.eunho.tagohub.core.AppState.pause(MAP_BUS_REFRESH_MS, map = true)
            }
        } finally {
            if (stopBuses?.first === d) stopBuses = null
            pushKlidBuses()
        }
    }

    private val onward = com.eunho.tagohub.data.VehicleLook.Onward()

    private suspend fun stopRouteBuses(d: BusDest.Stop, r: StopRouteRow, dests: HashMap<String, BusDest.Route>): List<StopBus> {
        val rd = dests.getOrPut(r.routeId) { BusDest.Route(r.cityCode ?: d.stop.cityCode, r.routeId, r.routeNo, r.routeType, d.stop.nodeId).also { it.background = true } }
        if (rd.stops.value is Load.Loading) {
            try { loadRouteData(repo, rd) } finally { rd.stopsReady.complete(Unit) }
        }
        val stops = (rd.stops.value as? Load.Ok)?.value.orEmpty()
        val nowMin = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
        // 막차가 떠난 지 오래여도 노선이 길면 아직 오는 중일 수 있음 → 끝까지 달리는 시간 안이면 위치를 봄
        val runs = com.eunho.tagohub.ui.bus.runsNow(r.firstTime, r.lastTime, nowMin,
            com.eunho.tagohub.ui.bus.tripMinutes(TripPlanner.Line(r.routeId, r.routeNo, stops), stops), com.eunho.tagohub.ui.bus.variantGraceMin(r.routeId))
        if (r.ended && !runs) return emptyList()
        refreshBusData(repo, rd)
        if (runs && r.arrivals.all { it.estimated }) {
            d.posArrivals[r.routeId] = System.currentTimeMillis() to com.eunho.tagohub.ui.bus.arrivalsAt(rd, d.stop.nodeId, r, maxStops = Int.MAX_VALUE)
        } else d.posArrivals.remove(r.routeId)
        return rd.buses.value.filter { it.lat != null && it.lng != null }.map { onward.of(r.routeId, stops, it) }.map { StopBus(r, it, com.eunho.tagohub.data.VehicleLook.aheadDir(stops, it)) }
    }

    /** 지도 버스를 누름: 정류장에서 노선 번호를 누른 것처럼 그 노선 선형을 띄움 */
    fun onBusPinClick(id: String) {
        when {
            id.startsWith("sb:") -> {
                val rid = id.removePrefix("sb:").substringBefore('|')
                val s = selected.value as? BusDest.Stop ?: return
                val row = (s.rows.value as? Load.Ok)?.value?.firstOrNull { it.routeId == rid } ?: return
                showRoute(row)
            }
            id.startsWith("vb:") -> viewBuses[id.removePrefix("vb:").substringBefore('|')]?.route?.let { r ->
                route.value = BusDest.Route(r.cityCode, r.routeId, r.routeNo, r.routeType, null)
                panel.value = MapPanel.Route
            }
            id.startsWith("klid:") -> klidBusPositions.firstOrNull { "klid:${it.id}" == id }?.let(::openKlidRoute)
        }
    }

    /** 지도 범위 버스는 노선 번호만 알아서 번호로 노선을 찾아 엶 (같은 번호가 여럿이면 기점·종점 이름이 맞는 것) */
    private fun openKlidRoute(p: KlidBusPosition) {
        val no = plainRouteNo(p.routeNo.substringBefore('('))
        val code = autoCity.value?.code ?: return
        if (no.isBlank()) return
        viewModelScope.launch {
            // 울산: 초정밀 버스 노선 id 가 TAGO 울산 노선 id 와 같음 (rteId 192000001 = USB192000001) → 번호로 찾지 않고 바로
            val parts = p.id.split(':')
            if (parts.size >= 2 && parts[0] == "3100000000") {
                val local = stopDb?.let { db -> withContext(Dispatchers.IO) { runCatching { db.routeById("USB" + parts[1]) }.getOrNull() } }
                if (local != null) {
                    route.value = BusDest.Route("26", local.routeId, local.routeNo, local.routeType ?: p.routeType, null)
                    panel.value = MapPanel.Route
                    return@launch
                }
            }
            val cands = (repo.routesByNo(code, no) as? TagoResult.Success)?.data.orEmpty().filter { plainRouteNo(it.routeNo) == no }
            fun same(a: String?, b: String?) = !a.isNullOrBlank() && !b.isNullOrBlank() && (a.contains(b) || b.contains(a))
            val r = cands.firstOrNull { same(it.startName, p.startName) && same(it.endName, p.endName) } ?: cands.firstOrNull()
            if (r == null) {
                banner.value = "$no 번 노선을 찾지 못했어요."
                return@launch
            }
            route.value = BusDest.Route(r.cityCode.ifBlank { code }, r.routeId, r.routeNo, r.routeType ?: p.routeType, null)
            panel.value = MapPanel.Route
        }
    }

    private fun clearKlidBusError() {
        if (banner.value?.startsWith("초정밀 버스") == true) banner.value = null
    }

    fun onStopClick(id: String) {
        // 지도 고치기: 정류장을 옮길 것으로 고름 (묶기 중이면 고르기만, 아니면 패널도 열어 다른 고치기로 갈 수 있게)
        stopFix.value?.let { f -> stopFixPick(id); if (f.joining || f.busy) return }
        closeStopTimetable()
        if (subwayLayer) {
            index?.group(id)?.let {
                openStation(it)
                return
            }
            if (!busLayer) return
        }
        val stop = stops[id] ?: routeStopAsBusStop(id) ?: return
        dropPick()
        selected.value = BusDest.Stop(stop, merged[stop.nodeId]?.others)
        panel.value = MapPanel.Stop
        pushStops()
        if (stop.lat != null && stop.lng != null) canvas?.setPin(stop.lat, stop.lng)
        // 누른 정류장을 현위치 버튼과 똑같이 지도 정중앙에
        if (stop.lat != null && stop.lng != null) canvas?.focus(stop.lat!!, stop.lng!!)
    }

    fun onStationClick(id: String) {
        val g = index?.group(id) ?: return
        // 지도 고치기: 역을 옮길 것으로 고름 (묶기 중이면 무시)
        stopFix.value?.let { f -> if (f.joining || f.busy) return; stopFixPickStation(g) }
        tappedPin = null
        canvas?.setPin(g.lat, g.lng)
        openStation(g)
        canvas?.focus(g.lat, g.lng)
    }

    fun useStationAs(group: StationGroup, asOrigin: Boolean) {
        val point = PlanPoint(group.name, group.displayLines.joinToString(" · "), group.lat, group.lng)
        setTripEndpoint(point, asOrigin)
    }

    /** 지도에서 열차를 누름 → 행선지까지 경로 */
    fun onTrainClick(id: String) {
        when {
            id.startsWith("r:") -> railTrainView(id)
            id.startsWith("p:") -> plannedTrainView(id)
            else -> seoulTrainView(id)
        }?.let { dropPick(); showTrain(it) }
    }

    /** KTX·ITX·무궁화 (id "r:번호"): 시간표의 모든 정차역과 도착·출발 시각 */
    private fun railTrainView(id: String, open: TimedTrain? = null): TrainView? {
        val rail = com.eunho.tagohub.data.RailTrains.peek() ?: return null
        val no = id.removePrefix("r:")
        // [open]: 이미 열어 둔 창. 지연을 줄여 벌써 도착한 것이 된 열차도 새 시각과 "운행이 끝났어요"로 바꿈
        val (run, m) = rail.running(no, LocalDateTime.now())
            ?: open?.clock?.invoke()?.let { sec -> rail.runOf(no, LocalDateTime.now(), sec >= 86_400)?.let { it to sec / 60.0 } } ?: return null
        if (run.train == null) return null
        val pair = rail.positions(LocalDateTime.now()).firstOrNull { it.no == no && it.coupled.isNotEmpty() }   // 중련이면 두 번호를 함께
        val shift = if (m >= 1440) 86_400 else 0   // 어제 출발해 자정을 넘긴 열차
        fun timed(it: com.eunho.tagohub.data.RailTrains.StopLate) = TimedStop(it.name, it.arr * 60, it.dep * 60, it.planArr * 60, it.planDep * 60, it.late, it.key)
        val stops = rail.stopsOf(run).map(::timed)
        val day = java.time.LocalDate.now().minusDays(if (shift > 0) 1 else 0)
        val solos = rail.solosOf(run, day).map { it.title to it.stops.map(::timed) }
        val live = rail.liveOf(run)
        val late = com.eunho.tagohub.data.TrainLate.let { TimedLate(no, live?.avg == true, live?.user == true, it.from(no), it.canReset(no), com.eunho.tagohub.data.MapEdits.admin.value) }
        return TrainView(
            lineId = "rail", lineName = run.kind, dest = pair?.dests ?: run.destName, trainId = id, trainNo = pair?.let { "${it.nos} 중련" } ?: no, status = null, path = emptyList(),
            focusNorm = null, trainAtNorm = null,
            timed = TimedTrain(run.kind, railKindColor(run.kind), stops, late, solos,
                extras = (listOf(run) + pair?.coupled.orEmpty().mapNotNull { (n, _) -> rail.running(n, LocalDateTime.now())?.first })
                    .filter { com.eunho.tagohub.data.TrainTimetable.isExtra(it.remark) }.map { it.no }) { LocalDateTime.now().toLocalTime().toSecondOfDay() + shift },
        )
    }

    /** 대구·대전·광주·김해 시간표 열차 (id "p:운영기관:노선:번호") */
    private fun plannedTrainView(id: String): TrainView? {
        val mt = com.eunho.tagohub.data.MetroTrains
        val data = mt.peek() ?: return null
        val rest = id.removePrefix("p:")
        val lineKey = rest.substringBeforeLast(':')
        val no = rest.substringAfterLast(':')
        val (day, sec) = mt.serviceClock(LocalDateTime.now())
        val t = mt.running(data, day, sec, lineKey, no) ?: return null
        val names = t.stops.map { data.stations["$lineKey:${it.code}"] }
        val dest = names.lastOrNull { it != null } ?: return null
        val lineName = mt.displayLine(dest)
        return TrainView(
            lineId = lineKey, lineName = lineName, dest = dest.name, trainId = id, trainNo = no.takeUnless { lineKey.startsWith("BS:") }, status = null, path = emptyList(),   // 부산은 번호가 자료에 없어 우리가 붙인 차례
            focusNorm = null, trainAtNorm = null,
            timed = TimedTrain(lineName, subwayLineColor(lineName).toArgb(), t.stops.mapIndexedNotNull { k, s -> names[k]?.let { TimedStop(it.name, s.arr, s.dep) } }, made = mt.madeText(data, lineKey)) {
                mt.serviceClock(LocalDateTime.now()).second
            },
        )
    }

    /** 수도권 실시간 열차 (id "t:노선:번호"): 기점 → 지금 역 → 행선지 */
    private fun seoulTrainView(id: String): TrainView? {
        val idx = index ?: return null
        val t = trainsByLine.values.flatten().firstOrNull { "t:${it.lineId}:${it.trainNo}" == id } ?: return null
        val cur = idx.locate(t.lineId, t.stationName) ?: return null
        val dest = t.destName?.let { idx.locate(t.lineId, it) }
        val behind = idx.pathBehind(t.lineId, cur, dest)
        return TrainView(
                lineId = t.lineId,
                lineName = SeoulLines.byId[t.lineId]?.apiName ?: cur.displayLine,
                dest = t.destName,
                trainId = id,
                trainNo = t.trainNo,
                status = "${t.stationName} ${SeoulMappers.statusText(t.status)}".trim(),
                // 기점 → 전역 → 현재 → … → 종점 전부 (예전에는 현재 역부터라 기점·전역이 안 보였음)
                path = behind + idx.pathToward(t.lineId, cur, dest),
                focusNorm = cur.norm,
                trainAtNorm = cur.norm,
                originNorm = (behind.firstOrNull() ?: cur).norm,
                previousNorm = behind.lastOrNull()?.norm,
                live = true,
        )
    }

    /** 수도권 열차 위치를 다시 받았을 때: 지도에서 누른 열차 창이 떠 있으면 상태·경로를 새로 (사라진 열차면 그대로) */
    private fun refreshLiveTrainView() {
        val v = trainView.value ?: return
        if (!v.live || v.trainId == null) return
        val n = seoulTrainView(v.trainId) ?: return
        if (n == v) return
        trainView.value = n
        pushTrainPath()
    }

    /** 간선 열차 지연을 고침: 고른 역부터 [min] 분 늦게 (중련이면 함께). 개발자 로그인이면 모두에게, 아니면 이 기기에만 */
    fun putTrainLate(no: String, station: String, min: Int) { com.eunho.tagohub.data.RailTrains.peek()?.let { com.eunho.tagohub.data.TrainLate.put(it, no, station, min) } }
    fun clearTrainLate(no: String) { com.eunho.tagohub.data.RailTrains.peek()?.let { com.eunho.tagohub.data.TrainLate.clear(it, no) } }

    init {
        // 평균 지연을 받았거나 누가(이 화면·웹·다른 기기) 지연을 고치면 열차 자리와 열린 열차 창을 다시
        viewModelScope.launch {
            com.eunho.tagohub.data.TrainLate.version.collect { v ->
                val rail = com.eunho.tagohub.data.RailTrains.peek()
                if (v == 0L || rail == null) return@collect
                withContext(Dispatchers.Default) { com.eunho.tagohub.data.TrainLate.applyTo(rail) }
                updateRailTrains()
                val open = trainView.value?.trainId?.takeIf { it.startsWith("r:") }
                if (open != null) railTrainView(open, trainView.value?.timed)?.let { trainView.value = it }
            }
        }
    }

    /** 역 상세의 실시간 도착 "~행"을 누름 → 그 열차가 지금 있는 역부터 행선지까지 */
    fun showArrivalPath(g: StationGroup, a: SubwayArrival) {
        val idx = index ?: return
        val here = g.stations.firstOrNull { it.seoulLine?.id == a.lineId } ?: return
        val at = a.current?.let { idx.locate(a.lineId, it) }
        val dest = a.dest?.let { idx.locate(a.lineId, it) }
        val from = at ?: here
        val train = a.trainNo?.trimStart('0')?.let { no ->
            trainsByLine[a.lineId]?.firstOrNull { it.trainNo.trimStart('0') == no }
        }
        val behind = idx.pathBehind(a.lineId, from, dest)
        showTrain(
            TrainView(
                lineId = a.lineId,
                lineName = SeoulLines.byId[a.lineId]?.apiName ?: here.displayLine,
                dest = a.dest,
                trainId = train?.let { "t:${it.lineId}:${it.trainNo}" },
                trainNo = a.trainNo,
                status = a.message.ifBlank { null },
                path = behind + idx.pathToward(a.lineId, from, dest),
                focusNorm = here.norm,
                trainAtNorm = at?.norm,
                originNorm = (behind.firstOrNull() ?: from).norm,
                previousNorm = behind.lastOrNull()?.norm,
            ),
        )
    }

    private fun showTrain(v: TrainView) {
        trainView.value = v
        panel.value = MapPanel.Train
        canvas?.selectTrain(v.trainId)
        pushTrainPath() // 열차 경로도 지도는 보던 그대로
    }

    /** 경로의 역을 누름 → 지도 이동 + 역 상세 */
    fun focusMetro(s: MetroStation) {
        val g = index?.groupIdOf(s)?.let { index?.group(it) } ?: return
        focusStation(g)
    }

    private fun openStation(g: StationGroup, line: String? = null) {
        // 장소를 누른 뒤 역을 열면 장소 카드는 지움 (사용자 제보 2026-12-08: 도라산역 위에 "선택한 위치"가 남음)
        dropPick()
        val existing = station.value?.takeIf { it.group.id == g.id }
        if (existing == null) station.value = stations.open(g).also { it.preferLine = line }
        else if (line != null) {
            existing.preferLine = line
            (existing.tagoLines.value as? Load.Ok)?.value?.firstOrNull { com.eunho.tagohub.data.StationName.sameLine(it.routeName, line) }
                ?.let { stations.selectLine(existing, it) }
        }
        panel.value = MapPanel.Station
        pushSelectedStation()
    }

    private fun routeStopAsBusStop(id: String): BusStop? {
        val d = route.value ?: return null
        val s = d.stops.value.valueOrNull()?.firstOrNull { it.nodeId == id } ?: return null
        return BusStop(d.cityCode, s.nodeId, s.name, s.nodeNo, s.lat, s.lng)
    }

    // ───────────────────────── 버스 검색 ─────────────────────────

    /**
     * 정류소명·정류소번호·노선번호 전국 통합 검색.
     * - 정류장: 내장 DB(전국 227,059곳)에서 바로 → API 호출 없음
     * - 노선번호: TAGO 는 도시별로만 검색돼서, 검색어에 숫자가 있을 때만 전국 도시를 3곳씩 동시에 조회
     *   (지금 지도 지역 → 같은 도 → 나머지 순, 찾는 대로 추가)
     */
    fun searchBus(q: String) {
        val k = q.trim()
        if (k.isEmpty()) return
        busSearchJob?.cancel()
        busProgress.value = null   // 앞 검색이 도중에 끊기면 진행 막대가 남았음
        resort = null
        busQuery = k
        busSearchJob = viewModelScope.launch {
            busResult.value = Load.Loading
            val here = (autoCity.value ?: busCity.value)?.code
            val db = stopDb
            val localStops = if (db != null) withContext(Dispatchers.IO) { if (Chosung.hasInitials(k)) db.searchInitials(k) else db.search(k) } else emptyList()
            // 같은 자리의 시군별 정류장은 한 줄로 (번호 두 개)
            val localGroups = withContext(Dispatchers.Default) { StopMerge.merge(localStops, here) }
            localGroups.filter { it.others.isNotEmpty() }.forEach { merged[it.main.nodeId] = it }
            val stopsSorted = localGroups.map { it.main }
                .sortedWith(compareBy({ it.cityCode != here }, { here == null || it.cityCode.take(2) != here.take(2) }))
            val wantRoutes = k.any(Char::isDigit)
            if (wantRoutes) busProgress.value = 0 to 1   // 노선을 찾는 중 (첫 탭을 노선이 나온 뒤에 고름)
            busResult.value = Load.Ok(BusSearch(stopsSorted, emptyList()))
            if (!wantRoutes) {
                if (db == null) busResult.value = Load.Fail("저장된 정류장 데이터를 열지 못했어요.")
                return@launch
            }

            val cities = when (val r = busCitiesCached()) {
                is TagoResult.Success -> r.data
                is TagoResult.Error -> {
                    busProgress.value = null
                    busResult.value = Load.Ok(BusSearch(stopsSorted, emptyList(), warning = "노선 검색 실패: ${r.message}"))
                    return@launch
                }
            }
            if (cityNames.value.isEmpty()) cityNames.value = cities.associate { it.code to it.name }
            val kotsaCities = stopDb?.routeCities.orEmpty()
            // 「임실 201」처럼 지역을 함께 적은 것, 가까이 지나는 노선 먼저 (2027-01-01)
            val (want, around) = withContext(Dispatchers.IO) {
                com.eunho.tagohub.data.RouteQuery.split(k, stopDb?.cityNames().orEmpty()) to stopDb?.routesAround(sortSpot()).orEmpty()
            }
            var nearIds = around
            val order = cities.filter {
                it.code != com.eunho.tagohub.data.Jeju.CITY && !com.eunho.tagohub.data.Gyeonggi.isGyeonggiCity(it.code) && it.code !in kotsaCities
            }.sortedWith(
                compareBy<City>({ it.code != here }, { here == null || it.code.take(2) != here.take(2) }, { it.name })
            )
            val rank = order.withIndex().associate { (i, c) -> c.code to i } +
                (com.eunho.tagohub.data.Jeju.CITY to if (here == com.eunho.tagohub.data.Jeju.CITY) -1 else order.size) +
                ("31" to if (here != null && com.eunho.tagohub.data.Gyeonggi.isGyeonggiCity(here)) -1 else order.size) +
                kotsaCities.associateWith { if (it == here) -1 else order.size }
            val foundRoutes = ArrayList<BusRoute>()
            // 교통안전공단 노선 (농어촌·시외 지역): 앱 안 목록에서 바로
            stopDb?.let { db -> foundRoutes += withContext(Dispatchers.IO) { db.searchRoutes(want, nearIds) } }
            // 적은 지역에서 찾았으면 다른 지역은 묻지 않음
            val inRegion = want.cities != null && foundRoutes.any { want.inRegion(it.cityCode) && want.exact(it.routeNo) }
            // 경기: GBIS 노선번호 검색 한 번으로 경기 전체 (TAGO 시군별 조회 대신)
            // 경기: 노선 번호부(처음 한 번 받아 계속 저장)에서, 없으면 경기 API
            fun sorted() = com.eunho.tagohub.data.RouteQuery.sort(foundRoutes.toList(), want, nearIds) { rank[it.cityCode] ?: Int.MAX_VALUE }
            resort = { ids -> nearIds = ids; (busResult.value as? Load.Ok)?.let { busResult.value = Load.Ok(it.value.copy(routes = sorted())) } }
            // 앱 안 목록에서 찾은 것부터 바로 보여 줌. 나머지를 받는 동안은 「없어요」가 뜨지 않게 진행 중으로
            val ask = if (inRegion) order.filter { want.inRegion(it.code) } else order
            busProgress.value = 0 to ask.size.coerceAtLeast(1)
            busResult.value = Load.Ok(BusSearch(stopsSorted, sorted()))
            if (!inRegion || want.gyeonggi) {
            val gBook = tracked { com.eunho.tagohub.data.GyeonggiRouteBook.get(Graph.gyeonggi) }
            if (gBook != null) foundRoutes += com.eunho.tagohub.data.GyeonggiRouteBook.search(gBook, want.no)
            else (tracked { Graph.gyeonggi.searchRoutes(want.no) } as? TagoResult.Success)?.data?.let { foundRoutes += it }
            }
            // 제주: 제주 BIS 노선 목록에서 번호로 (TAGO 대신)
            if (!inRegion || want.inRegion(com.eunho.tagohub.data.Jeju.CITY)) (Graph.jeju.routes() as? TagoResult.Success)?.data
                ?.filter { it.routeNo.contains(want.no, ignoreCase = true) && foundRoutes.none { f -> f.routeId == it.routeId } }   // 앱 안 자료에서 이미 찾은 노선은 빼고
                ?.let { foundRoutes += it }
            busResult.value = Load.Ok(BusSearch(stopsSorted, sorted()))
            var done = 0
            var failed = 0
            if (ask.isNotEmpty()) busProgress.value = 0 to ask.size
            val gate = Semaphore(3)
            coroutineScope {
                ask.forEach { c ->
                    launch {
                        val r = gate.withPermit { tracked { repo.routesByNo(c.code, want.no) } }
                        done++
                        when (r) {
                            is TagoResult.Success -> foundRoutes += r.data.filter { x -> foundRoutes.none { it.routeId == x.routeId } }
                            is TagoResult.Error -> failed++
                        }
                        busProgress.value = done to ask.size
                        busResult.value = Load.Ok(
                            BusSearch(
                                stops = stopsSorted,
                                routes = sorted(),
                                warning = if (failed > 0) "${failed}개 지역은 노선 응답이 없어 빠졌을 수 있어요." else null,
                            )
                        )
                    }
                }
            }
            busProgress.value = null
        }
    }

    /** 찾아 둔 노선을 새 자리에서 가까운 순으로 다시 세움 (서버에 묻지 않음) */
    private var resort: ((Set<String>) -> Unit)? = null
    private fun resortRoutes(at: LatLng?) {
        val f = resort ?: return
        viewModelScope.launch { val ids = withContext(Dispatchers.IO) { stopDb?.routesAround(at).orEmpty() }; if (resort === f) f(ids) }
    }
    init { viewModelScope.launch { var first = true; com.eunho.tagohub.data.SearchBase.map.collect { if (first) first = false else resortRoutes(sortSpot()) } } }

    fun clearBusSearch() {
        // 검색 결과 보기에서 노선·정류장을 연 것이면 그대로 둠. 예전엔 지워서, 닫고 돌아오면 「찾는 중…」에서 멈췄음 (2026-12-23)
        if (searchView.value != null && searchView.value?.q == busQuery) return
        busQuery = null
        busSearchJob?.cancel()
        busProgress.value = null
        busResult.value = Load.Idle
    }

    /**
     * 지도에서 정류장 모양을 눌러 연 경우 누른 그 자리 ([at]). 핀을 정류장 데이터의 좌표가 아니라 누른 자리에 두고
     * 지도도 움직이지 않는다 (예전엔 데이터 좌표로 핀이 옮겨지고 화면이 그쪽으로 튀었음). 검색 등으로 연 경우는 null.
     */
    private var tappedPin: Pair<Double, Double>? = null

    fun pickStop(s: BusStop, at: Pair<Double, Double>? = null) {
        if (canvas == null && s.lat != null && s.lng != null) pendingFocus = s.lat!! to s.lng!!
        nearbyTransitJob?.cancel()
        nearbyTransit.value = null
        clearBusSearch()
        closeStopTimetable()
        stops[s.nodeId] = s
        tappedPin = at
        if (at == null && s.lat != null && s.lng != null) canvas?.focus(s.lat!!, s.lng!!)
        selected.value = BusDest.Stop(s, merged[s.nodeId]?.others)
        panel.value = MapPanel.Stop
        pushStops()
    }

    fun pickRoute(r: BusRoute) {
        val code = r.cityCode.ifBlank { (searchCity ?: autoCity.value ?: busCity.value)?.code.orEmpty() }
        if (code.isEmpty()) return
        clearBusSearch()
        route.value = BusDest.Route(code, r.routeId, r.routeNo, r.routeType, null, fitOnOpen = true)
        panel.value = MapPanel.Route
    }

    /** 노선 타임라인에서 정류소를 누름 */
    fun focusRouteStop(nodeId: String) {
        val s = routeStopAsBusStop(nodeId) ?: return
        if (s.lat != null && s.lng != null) canvas?.focus(s.lat!!, s.lng!!)
        onStopClick(nodeId)
    }

    // ───────────────────────── 지하철 검색 ─────────────────────────

    /** 역 이름 검색 (내장 데이터) */
    /** 찾는 말과 비슷한 역·정류장 이름 (정류장은 첫 글자가 같은 것만, 웹과 같음) */
    suspend fun similarNames(q: String): List<String> = withContext(Dispatchers.Default) {
        val first = q.trim().firstOrNull() ?: return@withContext emptyList()
        val stops = if (first in '가'..'힣') com.eunho.tagohub.data.StopDb.peek()?.namesFrom(first).orEmpty() else emptyList()
        com.eunho.tagohub.data.Suggest.similar(q, (index?.groups.orEmpty().map { it.name } + com.eunho.tagohub.data.TrainStationGeo.places().map { it.name }).map { if (it.endsWith("역")) it else it + "역" } + stops)
    }

    /** 길찾기의 초성 검색: 지하철역·기차역·정류장 (웹 places.js initialPlaces 와 같음) */
    private suspend fun initialPlaces(q: String, near: LatLng?): List<com.eunho.tagohub.data.Place2> = withContext(Dispatchers.IO) {
        fun key(n: String) = n.removeSuffix("역")
        val sub = index?.groups.orEmpty().map { com.eunho.tagohub.data.Place2(it.name, it.displayLines.joinToString(" · "), it.lat, it.lng, "지하철역") }
        val names = sub.groupBy { key(it.name) }
        // 지하철역과 같은 자리의 기차역은 한 번만
        val rail = com.eunho.tagohub.data.TrainStationGeo.stations().filter { it.served }.mapNotNull { s -> s.point?.let { com.eunho.tagohub.data.Place2(s.name, "기차역", it.lat, it.lng, "기차역") } }
            .filter { t -> names[key(t.name)].orEmpty().none { com.eunho.tagohub.core.Geo.meters(it.lat, it.lng, t.lat, t.lng) < 1000 } }
        val stops = stopDb?.searchInitials(q)?.take(40).orEmpty().mapNotNull { com.eunho.tagohub.data.Place2(it.name, "버스 정류장" + (it.nodeNo?.takeIf { n -> n.isNotBlank() }?.let { n -> " $n" } ?: ""), it.lat ?: return@mapNotNull null, it.lng ?: return@mapNotNull null, "버스정류장") }
        com.eunho.tagohub.data.InitialPlaces.pick(q, sub + rail, stops, near)
    }

    fun searchStations(q: String, limit: Int = 8): List<StationGroup> {
        val idx = index ?: return emptyList()
        val k = q.replace(" ", "").removeSuffix("역")
        if (k.isEmpty()) return emptyList()
        // 초성("ㄱㄴ")도 되고, 초성과 글자를 섞어도("ㄱ남") 됨
        return idx.groups
            .map { it to Chosung.indexOf(it.name, k) }
            .filter { it.second >= 0 }
            .sortedWith(compareBy({ it.second != 0 }, { it.first.name.length }, { it.first.name }))
            .map { it.first }
            .take(limit)
    }

    /** 노선도를 그리는 데 쓰는 전국 지하철역 */
    fun metroStations(): List<com.eunho.tagohub.data.MetroStation> = index?.stations.orEmpty()

    /** 노선도 그림에서 누른 역 이름 → 수도권의 그 역 묶음 (같은 이름이 다른 권역에도 있으면 수도권 것을 먼저) */
    fun stationGroupNamed(name: String): StationGroup? =
        index?.groups.orEmpty().filter { it.name == name }
            .minByOrNull { if (com.eunho.tagohub.data.SubwayRegion.of(it.lat, it.lng) == com.eunho.tagohub.data.SubwayRegion.Capital) 0 else 1 }

    /** 이름이 같은 역 중 [from] 에서 가장 가까운 것 (노선 띠에서 이전·다음 역을 눌렀을 때) */
    fun stationGroupNear(name: String, from: StationGroup): StationGroup? {
        val n = com.eunho.tagohub.data.StationName.norm(name)
        return index?.groups.orEmpty().filter { com.eunho.tagohub.data.StationName.norm(it.name) == n && it.id != from.id }
            .minByOrNull { com.eunho.tagohub.core.Geo.meters(from.lat, from.lng, it.lat, it.lng) }
    }

    /** 노선도에서 누른 역이 속한 역 묶음 */
    fun groupOfMetro(s: com.eunho.tagohub.data.MetroStation): StationGroup? = index?.groupIdOf(s)?.let { index?.group(it) }

    /**
     * [line] 이 있으면(환승역에서 그 노선의 역을 눌렀을 때) 그 노선으로 연다.
     */
    fun focusStation(g: StationGroup, at: Pair<Double, Double>? = null, line: String? = null) {
        if (canvas == null) pendingFocus = g.lat to g.lng
        nearbyTransitJob?.cancel()
        nearbyTransit.value = null
        tappedPin = at
        if (at == null) canvas?.focus(g.lat, g.lng)
        openStation(g, line)
    }

    /** 열차 위치 표시용: 이 역에 닿는 [dest] 방향 열차가 지나오는 역 이름들 (기점 쪽이 앞, 마지막이 이 역). 모르면 빈 목록 */
    fun trainTrackNames(g: StationGroup, lineId: String, dest: String?, maxBehind: Int = 8): List<String> {
        val idx = index ?: return emptyList()
        val here = g.stations.firstOrNull { it.seoulLine?.id == lineId } ?: return emptyList()
        val d = dest?.let { idx.locate(lineId, it) }
        return (idx.pathBehind(lineId, here, d).takeLast(maxBehind) + here).map { it.name }
    }

    /** 노선 띠의 이전·다음 역: 지선이 있는 노선도 위치로 맞게, 운영기관 구간이 끊긴 쪽은 표준데이터로 채움 */
    fun neighborsOf(g: StationGroup, line: String, all: List<com.eunho.tagohub.data.KricRouteStation>, code: String?): StationIndex.Around? =
        index?.neighborsOf(g, line, all, code)

    /** 환승역에서 눌린 노선: POI 이름에 노선이 들어 있으면 그 노선, 아니면 눌린 곳에서 가장 가까운 노선의 역 */
    private fun tappedLine(g: StationGroup, name: String, lat: Double, lng: Double): String? {
        if (g.stations.size < 2) return null
        g.stations.firstOrNull { name.contains(it.displayLine) || name.contains(it.line) }?.let { return it.displayLine }
        return g.stations.minByOrNull { com.eunho.tagohub.core.Geo.meters(lat, lng, it.lat, it.lng) }?.displayLine
    }

    // ───────────────────────── 사용자 동작 ─────────────────────────

    // 내가 향하는 방위: 움직일 땐 GPS 방향, 서 있을 땐 나침반 (HeadingMath.choose)
    private var compassDeg: Double? = null
    private var gpsDeg: Double? = null
    private var gpsAt = 0L

    fun onCompass(deg: Double) {
        compassDeg = deg
        publishHeading()
    }

    /** GPS 한 번 받을 때마다: 방향이 있고 충분히 빨리 움직이면 그 방향을 씀 */
    fun onGpsFix(hasBearing: Boolean, bearing: Float, speedMps: Float) {
        if (!HeadingMath.gpsUsable(hasBearing, speedMps)) return
        gpsDeg = HeadingMath.smooth(gpsDeg, bearing.toDouble(), alpha = 0.5)
        gpsAt = System.currentTimeMillis()
        publishHeading()
    }

    private fun publishHeading() {
        canvas?.setMeHeading(HeadingMath.choose(gpsDeg, System.currentTimeMillis() - gpsAt, compassDeg))
    }

    fun setMe(lat: Double, lng: Double, center: Boolean) {
        me = lat to lng
        canvas?.setMe(lat, lng)
        publishHeading()
        // 우리나라 밖이면 지도 끝(서해 바다)에 멈춰 파란 화면만 나옴 → 지도는 그대로 둠 (2026-12-25)
        if (center && Geo.inKorea(lat, lng)) {
            canvas?.focus(lat, lng)
            following.value = true
        }
    }

    /** 안내 중 지도가 내 위치를 따라가는 중인지 (손으로 움직이면 멈추고, 내 위치 버튼으로 다시 켬) */
    val following = MutableStateFlow(true)

    fun onUserMovedMap() {
        if (com.eunho.tagohub.guidance.DriveGuidance.active.value || com.eunho.tagohub.guidance.FreeDriveSession.active.value) following.value = false
    }

    /** 안내 중 마지막으로 구한 진행 방향 (내 위치 버튼으로 돌아올 때 앞쪽을 더 보여주려고) */
    private var lastBearing: Double? = null

    /**
     * 안내 중 내 위치 버튼: 지도를 안내 중인 차 위치(모의주행이면 가상 위치)로 되돌리고 다시 따라가게 함.
     * 안내 중이 아니면 false (일반 내 위치 이동은 호출한 쪽이 처리).
     */
    fun recenterGuidance(): Boolean {
        // 자유주행 중이면 내 위치로 돌아와 다시 따라감
        val fd = com.eunho.tagohub.guidance.FreeDriveSession.state.value
        if (fd != null && com.eunho.tagohub.guidance.FreeDriveSession.active.value && !com.eunho.tagohub.guidance.DriveGuidance.active.value) {
            following.value = true
            followMe(fd.lat, fd.lng, fd.speedKmh, fd.heading)
            return true
        }
        val i = com.eunho.tagohub.guidance.DriveGuidance.info.value ?: return false
        if (!com.eunho.tagohub.guidance.DriveGuidance.active.value) return false
        following.value = true
        followMe(i.lat, i.lng, i.speedKmh, lastBearing)
        return true
    }

    /** 안내 중: 내 위치 표시를 옮기고, 따라가는 중이면 지도도 속도에 맞는 배율로 따라감 */
    fun followMe(lat: Double, lng: Double, speedKmh: Int, bearingDeg: Double?) {
        me = lat to lng
        canvas?.setMe(lat, lng)
        if (bearingDeg != null) {
            lastBearing = bearingDeg
            gpsDeg = bearingDeg
            gpsAt = System.currentTimeMillis()
        }
        publishHeading()
        if (!following.value) return
        val zoom = when {
            speedKmh >= 80 -> 15
            speedKmh >= 45 -> 16
            else -> 17
        }
        canvas?.follow(lat, lng, zoom, bearingDeg, 250.0 * Math.pow(2.0, (15 - zoom).toDouble()))
    }

    /** 같은 번호의 다른 갈래 노선으로 바꿔 엶 (정류장에서 연 노선이면 그 정류장은 그대로) */
    fun showSibling(from: BusDest.Route, r: com.eunho.tagohub.data.BusRoute) {
        route.value = BusDest.Route(r.cityCode.ifBlank { from.cityCode }, r.routeId, r.routeNo, r.routeType ?: from.routeType, from.focusNodeId)
        panel.value = MapPanel.Route
    }

    fun showRoute(row: StopRouteRow) {
        val s = selected.value ?: return
        // 다른 시군 노선이면 그 시군 도시코드로 연다
        route.value = BusDest.Route(row.cityCode ?: s.stop.cityCode, row.routeId, row.routeNo, row.routeType, s.stop.nodeId)
        panel.value = MapPanel.Route
    }

    /**
     * 홈 탭을 다시 누름: 열린 노선·정류장·역·열차·길찾기 패널과 장소 카드를 모두 닫고 첫 화면으로
     * (사용자 신고 2026-12-17: 노선 목록에서 홈을 눌러도 안 꺼졌음). 노선 → 정류장처럼 겹쳐 열린 것도 다 닫음
     */
    fun closeAllPanels() {
        repeat(8) { if (panel.value != MapPanel.None) closePanel() }
        closePick()
    }

    fun closePanel() {
        val closingPickedMapFeature = panel.value == MapPanel.Stop || panel.value == MapPanel.Station
        when (panel.value) {
            MapPanel.Route -> {
                route.value = null
                canvas?.setRoute(null, emptyList(), null)
                canvas?.setBuses(emptyList())
            }
            MapPanel.Stop -> {
                // 정류장 ✕ = 정류장 해제 (예전에 본 역·열차가 다시 나오지 않게)
                selected.value = null
                pushStops()
                station.value = null
                pushSelectedStation()
                trainView.value = null
                canvas?.selectTrain(null)
            }
            MapPanel.Station -> {
                // 역 ✕ = 역 해제 (예전 정류장·노선이 다시 나오지 않게)
                station.value = null
                pushSelectedStation()
                selected.value = null
                pushStops()
                route.value = null
                canvas?.setRoute(null, emptyList(), null)
                canvas?.setBuses(emptyList())
            }
            MapPanel.Train -> {
                trainView.value = null
                canvas?.selectTrain(null)
                canvas?.setRoute(null, emptyList(), null)
            }
            MapPanel.Plan -> {
                // 경로 상세에서 닫으면 목록으로, 목록에서 닫으면 길찾기 종료
                if (trip.selected.value != null) {
                    trip.select(null)
                    return
                }
                trip.reset()
            }
            MapPanel.None -> Unit
        }
        panel.value = when {
            route.value != null -> MapPanel.Route
            selected.value != null -> MapPanel.Stop
            station.value != null -> MapPanel.Station
            trainView.value != null -> MapPanel.Train
            else -> MapPanel.None
        }
        if (closingPickedMapFeature && panel.value == MapPanel.None) canvas?.setPin(null, null)
        if (route.value == null && trainView.value == null) {
            canvas?.setRoute(null, emptyList(), null)
            canvas?.selectTrain(null)
        }
    }

    fun openPanel(p: MapPanel) { panel.value = p }

    // ───────────────────────── 정류장 예상 시간표 ─────────────────────────

    fun openStopTimetable(
        day: DayKind = timetableDay.value,
        preferredRouteId: String? = timetablePreferredRouteId.value,
    ) {
        val d = selected.value ?: return
        timetableDay.value = day
        timetablePreferredRouteId.value = preferredRouteId
        timetableJob?.cancel()
        stopTimetable.value = Load.Loading
        timetableJob = viewModelScope.launch {
            val board = d.rows.first { it !is Load.Loading }
            if (board !is Load.Ok) {
                stopTimetable.value = Load.Fail("정류장 노선 정보를 불러오지 못했어요.")
                return@launch
            }
            stopTimetable.value = tracked { loadStopTimes(d, day) }
            // 노선을 고를 때마다 계산하지 않고 열 때 모든 노선을 한꺼번에 (고르면 바로 보이게)
            (stopTimetable.value as? Load.Ok)?.value?.filter { !it.loaded }?.forEach { ensureTimes(it.routeId) }
        }
    }

    /** 노선 상세에서 고른 정류장으로 이동해 해당 노선을 우선 선택한 시간표를 연다. */
    fun openRouteStopTimetable(nodeId: String, routeId: String) {
        onStopClick(nodeId)
        openStopTimetable(preferredRouteId = routeId)
    }

    fun closeStopTimetable() {
        timetableJob?.cancel()
        stopTimetable.value = null
        timetablePreferredRouteId.value = null
    }

    /**
     * 정류장 시간표: 이 정류장에 서는 모든 노선 (다른 시군 노선 포함).
     * - 전주 노선: 회차별 실제 출발시각(전주시 API) + 이 정류장까지 소요시간
     * - 그 외 전국 노선: 첫차·막차·배차간격(TAGO·경기·제주 노선 정보)으로 만든 예상 시각. 고를 때 계산 (노선마다 요청 2건)
     */
    private suspend fun loadStopTimes(d: BusDest.Stop, day: DayKind): Load<List<RouteTimes>> {
        val rows = (d.rows.value as? Load.Ok)?.value.orEmpty()
        val jeonju = if (Jeonju.isJeonju(d.stop.nodeId)) jeonjuStopTimes(d, day) else emptyList()
        val done = jeonju.map { it.routeId }.toSet()
        val others = rows.filter { it.routeId !in done }.distinctBy { it.routeId + "|" + it.cityCode }.map {
            RouteTimes(it.routeId, it.routeNo, it.routeType, emptyList(), it.startName, it.endName,
                loaded = false, estimated = true, cityCode = it.cityCode ?: d.stop.cityCode)
        }
        val list = jeonju + others
        if (list.isEmpty()) return Load.Fail("이 정류장을 지나는 노선을 아직 불러오지 못했어요. 잠시 후 다시 눌러주세요.")
        return Load.Ok(list)
    }

    /** 전주 노선: 회차별 실제 출발시각 */
    private suspend fun jeonjuStopTimes(d: BusDest.Stop, day: DayKind, only: Set<String>? = null): List<RouteTimes> {
        val routes = LinkedHashMap<String, Pair<String, String?>>()
        val ends = HashMap<String, Pair<String?, String?>>()
        d.lastRoutes.orEmpty().forEach { routes[it.routeId] = it.routeNo to it.routeType; ends[it.routeId] = it.startName to it.endName }
        d.lastArrivals.orEmpty().forEach { routes.putIfAbsent(it.routeId, it.routeNo to it.routeType) }
        val ids = routes.keys.filter(Jeonju::isJeonju).filter { only == null || it in only }.take(20)
        val db = stopDb
        val passes = com.eunho.tagohub.data.PassFit.fetch(d.stop.nodeId, routes.keys.filter(Jeonju::isJeonju))
        val list = coroutineScope {
            ids.map { id ->
                async {
                    val rows = (Graph.jeonju.routeStopRows(id) as? TagoResult.Success)?.data ?: return@async null
                    val courses = (Graph.jeonju.courses(id) as? TagoResult.Success)?.data.orEmpty()
                    val schedule = (Graph.jeonju.schedule(id) as? TagoResult.Success)?.data
                    val coords = if (db != null) withContext(Dispatchers.IO) {
                        db.coords(rows.mapNotNull { it.str("stopStandardid", "bnodeId")?.let(Jeonju::tago) })
                    } else emptyMap()
                    val stops = JeonjuMappers.routeStops(rows) { coords[it] }
                    val line = TripPlanner.Line(id, routes[id]?.first ?: id, stops)
                    val seqs = stops.filter { it.nodeId == d.stop.nodeId }.map { it.ord }
                    val starts = JeonjuTimetable.startsFor(day, courses, schedule)
                    // 이 정류장까지 오는 시간: 실제 운행 기록으로 잰 정류장 사이 시간, 없는 구간은 거리 어림 (웹과 같은 계산)
                    val segs = com.eunho.tagohub.data.SharedSegTimes.fetch(id)
                    val fn = RouteTravel.timetableFn(stops, segs, id)
                    // 실제 통과 기록에 맞춘 만큼 옮김 (웹 plannedFor 의 fit 과 같음)
                    val origin = stops.firstOrNull()?.ord
                    val shift = if (origin != null && seqs.isNotEmpty()) fn(origin, seqs.min()).let { off ->
                        com.eunho.tagohub.data.PassFit.fit(off, DayKind.entries.associateWith { k -> JeonjuTimetable.startsFor(k, courses, schedule).filter { it.startSeq == origin }.map { it.minute } }, passes[id], day) - off
                    } else 0.0
                    val mins = { a: Int, b: Int -> fn(a, b) + if (a == origin) shift else 0.0 }
                    val times = JeonjuTimetable.stopTimes(starts, seqs, mins)
                    val measured = seqs.any { RouteTravel.measuredBefore(stops, segs, it) }
                    RouteTimes(
                        id, routes[id]?.first ?: id, routes[id]?.second, times, ends[id]?.first, ends[id]?.second,
                        cityCode = "35010", measured = measured,
                    )
                }
            }.awaitAll().filterNotNull().filter { it.minutes.isNotEmpty() }
        }
        val now = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
        return list.sortedBy { r -> r.minutes.firstOrNull { it >= now } ?: (r.minutes.first() + 1440) }
    }

    /**
     * 실시간 버스가 없는 노선 줄에 보일 이 정류장 시각 (웹 bus.js askPlan 과 같음). 시간표 화면과 같은 계산이라 두 화면 시각이 같음.
     * 노선마다 하루 한 번만 묻고, 전주 밖 노선은 요청이 몰리지 않게 하나씩. 종점(내리는 곳)은 타는 시각이 아니라서 뺌
     */
    private suspend fun fillPlans(d: BusDest.Stop) {
        val day = DayKind.today()
        if (d.plansDay != day) { d.plansDay = day; d.plansAsked.clear(); d.plans.value = emptyMap() }
        val (ends, open) = d.rows.value.valueOrNull().orEmpty().filter { it.arrivals.isEmpty() }.partition { it.endName?.trim() == d.stop.name.trim() && it.startName?.trim() != d.stop.name.trim() }   // 순환 노선은 여기서 탐
        d.plans.value += ends.associate { it.routeId to (emptyList<Int>() to false) }
        val rows = open.filter { d.plansAsked.add(it.routeId) }
        if (rows.isEmpty()) return
        val left = rows.map { it.routeId }.toMutableSet()
        try {
            val jeonju = rows.map { it.routeId }.filter(Jeonju::isJeonju).toSet()
            if (jeonju.isNotEmpty() && Jeonju.isJeonju(d.stop.nodeId)) {
                val got = jeonjuStopTimes(d, day, jeonju)
                d.plans.value += got.associate { it.routeId to (it.minutes to true) }
                left -= got.map { it.routeId }.toSet()
            }
            for (r in rows) {
                if (r.routeId in jeonju) continue
                val item = RouteTimes(r.routeId, r.routeNo, r.routeType, emptyList(), r.startName, r.endName, loaded = false, estimated = true, cityCode = r.cityCode ?: d.stop.cityCode)
                val t = estimateTimes(d, item, day)
                d.plans.value += r.routeId to (t.minutes to !t.estimated)
                left -= r.routeId
            }
        } finally {
            d.plans.value += left.associateWith { emptyList<Int>() to false }
            d.plansAsked -= left   // 못 받은 노선은 다음 새로고침 때 다시
        }
    }

    private val timesComputing = HashSet<String>()

    /** 시간표에서 노선을 고르면 그 노선 예상 시각 계산 (전국 노선) */
    fun ensureTimes(routeId: String) {
        val d = selected.value ?: return
        val item = (stopTimetable.value as? Load.Ok)?.value?.firstOrNull { it.routeId == routeId } ?: return
        if (item.loaded || !timesComputing.add(routeId)) return
        val day = timetableDay.value
        viewModelScope.launch {
            val r = try {
                tracked { estimateTimes(d, item, day) }
            } finally {
                timesComputing.remove(routeId)
            }
            val cur = stopTimetable.value as? Load.Ok ?: return@launch
            stopTimetable.value = Load.Ok(cur.value.map { x -> if (x.routeId == routeId) r else x })
        }
    }

    /** 첫차·막차·배차간격 + 이 정류장까지 소요시간(실측 구간 시간, 없으면 노선 정류장 거리) */
    private suspend fun estimateTimes(d: BusDest.Stop, item: RouteTimes, day: DayKind): RouteTimes {
        val raw = item.cityCode ?: d.stop.cityCode
        val city = if (raw.startsWith("TS")) stopDb?.let { db -> withContext(Dispatchers.IO) { db.tagoCity(raw) } } ?: raw else raw
        val (live, stops) = coroutineScope {
            val i = async { routeInfoFor(repo, item.routeId, city) }
            val st = async { routeStopsFor(repo, item.routeId, city) }
            i.await() to st.await()
        }
        // 첫차·막차·배차: 웹 버전과 같은 출처(앱 안 노선 자료 route_info)를 먼저, 없을 때만 실시간 노선 정보
        val fileInfo = stopDb?.let { db -> withContext(Dispatchers.IO) { runCatching { db.routeById(item.routeId) }.getOrNull() } }
            ?.takeIf { JeonjuTimetable.parseClock(it.firstTime) != null }
        val info = if (fileInfo != null) fileInfo.copy(endName = fileInfo.endName ?: live?.endName) else live
        val first = JeonjuTimetable.parseClock(info?.firstTime)
        val last = JeonjuTimetable.parseClock(info?.lastTime)
        val ids = setOf(d.stop.nodeId) + d.others.value.map { it.nodeId }
        val seqs = stops.filter { it.nodeId in ids }.map { it.ord }
        if (seqs.isEmpty()) return item.copy(loaded = true, failed = stops.isEmpty())
        // 정류장 사이 소요시간: 서버가 실제 운행 기록으로 잰 시간, 없는 구간은 거리 어림 (웹과 같은 계산 → 앱·웹 시각이 같음)
        val segs = com.eunho.tagohub.data.SharedSegTimes.fetch(item.routeId)
        val mins = RouteTravel.timetableFn(stops, segs, item.routeId)
        val measured = seqs.any { RouteTravel.measuredBefore(stops, segs, it) }
        // 지자체 버스정보시스템 공식 배차시간표 (울산·천안·창원·대구·제주·진주·구미, 중계 서버) — 있으면 그것을 먼저
        com.eunho.tagohub.data.CityTimetable.fetch(item.routeId, item.routeNo)?.let { deps ->
            // 종점에서도 출발하거나 통과 시각표가 따로 있는 노선은 빼고, 실제 통과 기록에 맞춤 (웹 plannedFor 의 fit 과 같음)
            val origin = stops.first().ord; val off = mins(origin, seqs.min())
            val plain = deps.tables.isEmpty() && deps.downStarts.values.all { it.isEmpty() }
            val shift = if (plain) com.eunho.tagohub.data.PassFit.fit(off, deps.starts, com.eunho.tagohub.data.PassFit.fetch(d.stop.nodeId, listOf(item.routeId))[item.routeId], day) - off else 0.0
            val times = com.eunho.tagohub.data.CityTimetable.stopTimes(deps, day, stops, seqs, info?.endName ?: item.endName) { a, b -> mins(a, b) + if (a == origin) shift else 0.0 }
            if (times.isNotEmpty()) return item.copy(minutes = times, loaded = true, estimated = false, measured = measured)
        }
        // 앱에 넣어둔 실제 운행 시간표(광주 평일, 창녕 농어촌)가 있으면 그 출발 시각 — 첫차·막차 정보가 없는 노선도
        val real = if (day == DayKind.Weekday) stopDb?.let { db -> withContext(Dispatchers.IO) { db.timetable(city, item.routeNo) } }.orEmpty() else emptyMap()
        val endName = info?.endName ?: stops.lastOrNull()?.name
        val realDir = real.entries.firstOrNull { (dir, _) -> val end = endName?.take(2); end != null && dir.contains(end) }?.value
            // 맞는 방향이 없으면 방향이 하나뿐일 때만 그걸 씀 (여러 방향·노선이 같은 번호를 쓰면 다른 노선 시각을 빌려오지 않음)
            ?: real.values.singleOrNull()
        if (realDir != null && realDir.isNotEmpty()) {
            val starts = realDir.map { com.eunho.tagohub.data.CourseStart(it, stops.first().ord) }
            val times = JeonjuTimetable.stopTimes(starts, seqs, mins)
            return item.copy(minutes = times, loaded = true, estimated = false, measured = measured)
        }
        if (info == null || first == null || last == null) return item.copy(loaded = true)
        val interval = JeonjuTimetable.intervalFor(day, info.interval, info.intervalSat, info.intervalSun)
        val starts = JeonjuTimetable.fromInterval(first, last, interval, stops.first().ord)
        val times = JeonjuTimetable.stopTimes(starts, seqs, mins)
        return item.copy(minutes = times, loaded = true, measured = measured)
    }

    /** 노선 패널: 정류장마다 첫차·막차 예상 시각 (전주는 회차별 실제 출발, 그 외 전국은 첫차·막차 + 소요시간) */
    private suspend fun loadRouteStopTimes(d: BusDest.Route) {
        val stops = d.stops.value.valueOrNull() ?: return
        val line = TripPlanner.Line(d.routeId, d.routeNo, stops)
        if (Jeonju.isJeonju(d.routeId)) {
            val day = DayKind.today()
            val courses = (Graph.jeonju.courses(d.routeId) as? TagoResult.Success)?.data.orEmpty()
            val schedule = if (day != DayKind.Weekday) (Graph.jeonju.schedule(d.routeId) as? TagoResult.Success)?.data else null
            val starts = JeonjuTimetable.startsFor(day, courses, schedule)
            if (starts.isEmpty()) return
            d.originDeps.value = starts.filter { it.startSeq == stops.first().ord }.map { it.minute }.sorted().takeIf { it.isNotEmpty() }?.let { it to false }
            val mins = RouteTravel.minutesFn(d.routeId, stops) { a, b -> TripPlanner.minutesBetween(line, a, b) }
            d.stopTimes.value = stops.associate { st ->
                val t = JeonjuTimetable.stopTimes(starts, listOf(st.ord), mins)
                st.ord to ((t.firstOrNull() ?: -1) to (t.lastOrNull() ?: -1))
            }.filterValues { it.first >= 0 }
            fitRealTimes(d, stops, day, null)
            return
        }
        val info = d.info.value.valueOrNull() ?: return
        val first = JeonjuTimetable.parseClock(info.firstTime) ?: return
        var last = JeonjuTimetable.parseClock(info.lastTime) ?: return
        if (last < first) last += 1440
        d.originDeps.value = listOf(first) to true
        val startOrd = stops.firstOrNull()?.ord ?: return
        val mins = RouteTravel.minutesFn(d.routeId, stops) { a, b -> TripPlanner.minutesBetween(line, a, b) }
        d.stopTimes.value = stops.associate { st ->
            val off = Math.round(mins(startOrd, st.ord)).toInt()
            st.ord to ((first + off) to (last + off))
        }
        val day = DayKind.today()
        fitRealTimes(d, stops, day, JeonjuTimetable.intervalFor(day, info.interval, info.intervalSat, info.intervalSun))
    }

    /** 첫차·막차를 거리 어림 대신 실제로 지난 시각에 맞춤 (data/RouteEdges.kt, 2026-12-23 사용자) */
    private suspend fun fitRealTimes(d: BusDest.Route, stops: List<RouteStop>, day: DayKind, interval: Int?) {
        val edges = com.eunho.tagohub.data.RouteEdges.fetch(d.routeId)
        d.stopTimes.value = com.eunho.tagohub.data.RouteEdges.adjust(d.stopTimes.value, stops.map { it.ord to it.nodeId }, edges, day, interval)
    }

    /** TAGO 도시 목록 (거의 안 바뀜 → 휴대폰에 저장, 7일) */
    private suspend fun busCitiesCached(): TagoResult<List<City>> {
        // 앱 안 노선 자료에 있으면 그것 (서버에 묻지 않음)
        stopDb?.let { db -> withContext(Dispatchers.IO) { db.tagoCities() } }?.takeIf { it.isNotEmpty() }?.let { list ->
            return TagoResult.Success(list.map { City(it.first, it.second) })
        }
        withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.pairs("tago_cities") }?.let { saved ->
            return TagoResult.Success(saved.map { City(it.first, it.second) })
        }
        val r = repo.allBusCities()
        if (r is TagoResult.Success && r.data.isNotEmpty()) {
            withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.putPairs("tago_cities", r.data.map { it.code to it.name }) }
        }
        return r
    }

    fun openPlanner() {
        clearBusSearch()
        if (panel.value != MapPanel.Plan) trip.reset()
        panel.value = MapPanel.Plan
    }

    /** 길찾기 탭에서 "지도에서 고르기": 입력 중이던 출발·도착을 지우지 않고 지도 위 길찾기 패널로 (openPlanner 가 비우지 않게 미리 열어 둠) */
    fun keepPlannerForMap() { panel.value = MapPanel.Plan }

    fun effectiveBase(): BaseMap = baseMap.value ?: BaseMap.Base

    fun setBaseMap(type: BaseMap) {
        baseMap.value = type
        prefs.edit().putString("baseMap", type.name).apply()
        canvas?.setBase(type)
    }

    /** 새로고침: 열린 패널·실시간 열차·주변 정류소를 바로 다시 받는다 */
    fun refreshNow() {
        selected.value?.resetLive()
        refreshTick.value++
        lastFetch = null
        lastBox?.let { box -> if (lastLevel >= 2 && busLayer) loadStopsInView(box, immediate = true) }
        trainLines = emptySet()
        trainJob?.cancel()
        plannedLines = emptySet()
        plannedJob?.cancel()
        updateTrainLines()
    }

    // ───────────────────────── 화면이 떠 있는 동안의 루프 ─────────────────────────

    /** TAGO 실시간 버스 서비스 지역 (도시 목록에 없는 지역은 정류장 위치만 제공) */
    private var tagoCities: Set<String>? = null

    suspend fun runStop(d: BusDest.Stop) {
        val supported = tagoCities ?: (busCitiesCached() as? TagoResult.Success)?.data?.map { it.code }?.toSet()?.also { tagoCities = it }
        if (supported != null && d.stop.cityCode !in supported && !com.eunho.tagohub.data.Jeju.isJeju(d.stop.nodeId) && !com.eunho.tagohub.data.Gyeonggi.isGyeonggi(d.stop.nodeId) &&
            !Jeonju.isJeonju(d.stop.nodeId) && !com.eunho.tagohub.data.SeoulBus.isSeoul(d.stop.nodeId) &&
            // 서울처럼 TAGO 실시간은 없어도 앱 안 노선 데이터가 있으면 노선 목록은 보여준다
            stopDb?.let { db -> withContext(Dispatchers.IO) { db.stopRoutes(d.stop.nodeId) } }.isNullOrEmpty()) {
            // 바로 옆에 같은 이름의 실시간 지역 정류장이 있으면 가장 가까운 그 정류장으로.
            // 앱 안 정류장 파일에 없는 정류장도 있어서 TAGO 주변 정류장까지 봄
            // (예: 완주 TSB 우석대학교 3120093 → 6m 옆 익산 우석대학교 ISB312000010, 익산 버스만 섬. 파일에는 67m 떨어진 전주 정류장만 있음)
            val alt = nearestSameNameLive(d.stop, supported)
            if (alt != null && selected.value === d) {
                stops[alt.nodeId] = alt
                selected.value = BusDest.Stop(alt, merged[alt.nodeId]?.others)
                pushStops()
                return
            }
            val name = cityNames.value[d.stop.cityCode] ?: "이 지역"
            d.rows.value = Load.Fail("$name 은(는) 국토교통부 TAGO 실시간 버스 서비스 지역이 아니라 도착정보를 받을 수 없어요. 정류장 위치만 표시해요.")
            return
        }
        val busJob = viewModelScope.launch { stopBusLoop(d) }
        try { runStopBoard(d, supported) } finally { busJob.cancel() }
    }

    private suspend fun runStopBoard(d: BusDest.Stop, supported: Set<String>?) {
        var first = true
        var fails = 0
        var loads = 0
        // 노선이 몇 개 안 되는 정류장은 노선 목록이 나오자마자 (지역 도착이 늦어도 다음 시각이 먼저 보이게)
        var planJob: Job? = viewModelScope.launch {
            val few = d.rows.first { it !is Load.Loading }.valueOrNull().orEmpty()
            if (few.size <= 5) try { fillPlans(d) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { }
        }
        while (true) {
            com.eunho.tagohub.core.AppState.awaitMapVisible()
            tracked { loadStopBoard(repo, d) }
            loads++
            if (selected.value === d && planJob?.isActive != true) planJob = viewModelScope.launch {
                try { fillPlans(d) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { /* 첫차·막차 글로 남음 */ }
            }
            // 못 받았으면(처음부터 실패, 또는 이전 정보를 보여 주는 중) 15초 대신 2·4·6초 뒤 다시
            fails = if (d.rows.value is Load.Fail || d.note.value?.startsWith("새로고침에 실패") == true) fails + 1 else 0
            if (first) {
                first = false
                // 실시간 지역인데 지나는 노선이 하나도 없는 정류장: 같은 자리의 다른 ID 정류장으로
                // (예: 익산 금마터미널 TSB308000649 → TAGO 는 익산 정류장 ISB308000085 로만 노선을 줌. 익산 교통안전공단 정류장 1,476곳이 이럼)
                if ((d.rows.value as? Load.Ok)?.value?.isEmpty() == true) {
                    val alt = nearestSameNameLive(d.stop, supported.orEmpty())
                    if (alt != null && selected.value === d) {
                        stops[alt.nodeId] = alt
                        selected.value = BusDest.Stop(alt, merged[alt.nodeId]?.others)
                        pushStops()
                        return
                    }
                }
                viewModelScope.launch { loadDirection(repo, d) }
            }
            // 다른 앱에 갔다 오면 남은 시간을 기다리지 않고 바로 새로 받음
            // 처음 연 뒤 한 번은 4초 만에 다시: 지역 도착(전주시 등)이 늦어 TAGO 를 먼저 보여 줬으면 곧 지역 도착으로 바꿈
            com.eunho.tagohub.core.AppState.pause(if (loads == 1 && fails == 0) 4_000 else com.eunho.tagohub.core.AppState.retryMs(fails, 15_000), map = true)
        }
    }

    /**
     * [stop] 과 같은 이름(공백 무시)이고 150m 안에 있는 실시간 지역 정류장 중, 지나는 노선이 실제로 있는 가장 가까운 것 (앱 안 파일 + TAGO 주변 정류장).
     * 노선이 없는 정류장끼리(같은 자리의 교통안전공단 정류장 두 개 등) 서로 넘겨주며 도는 일이 없게 가까운 3곳까지 노선을 확인한다.
     */
    private suspend fun nearestSameNameLive(stop: BusStop, supported: Set<String>): BusStop? {
        val lat = stop.lat ?: return null
        val lng = stop.lng ?: return null
        fun live(s: BusStop) = s.cityCode in supported || com.eunho.tagohub.data.Jeju.isJeju(s.nodeId) || com.eunho.tagohub.data.Gyeonggi.isGyeonggi(s.nodeId) ||
            Jeonju.isJeonju(s.nodeId) || com.eunho.tagohub.data.SeoulBus.isSeoul(s.nodeId)
        val key = stop.name.replace(" ", "")
        val fromFile = stopDb?.let { db -> withContext(Dispatchers.IO) { db.nearbySameName(stop) } }.orEmpty()
        val fromTago = (repo.busStopsNear(lat, lng) as? TagoResult.Success)?.data?.stops.orEmpty()
            .filter { it.nodeId != stop.nodeId && it.name.replace(" ", "") == key }
        val cands = (fromFile + fromTago).filter(::live).distinctBy { it.nodeId }
            .mapNotNull { s -> if (s.lat != null && s.lng != null) s to com.eunho.tagohub.core.Geo.meters(lat, lng, s.lat!!, s.lng!!) else null }
            .filter { it.second <= 150.0 }
            .sortedBy { it.second }
            .take(3)
            .map { it.first }
        return cands.firstOrNull { s ->
            (com.eunho.tagohub.ui.bus.stopRoutesFor(repo, s) as? TagoResult.Success)?.data?.isNotEmpty() == true
        }
    }

    suspend fun runRoute(d: BusDest.Route) {
        val first = d.stops.value.valueOrNull() == null
        // 도로 선은 정류장·버스를 기다리지 않고 지금부터 받아 둠
        val road = if (d.shape.value == null) viewModelScope.async { com.eunho.tagohub.data.AppShapes.publicShape(d.routeId) } else null
        if (road != null) viewModelScope.launch { com.eunho.tagohub.data.MapEdits.refresh() }
        if (first) {
            // 다시 연 노선이면 마지막 버스 위치를 먼저 보여 주고 새 위치로 곧 고친다.
            if (d.buses.value.isEmpty()) d.buses.value = RouteBusCache.get(d.routeId)
            coroutineScope {
                val load = launch {
                    try {
                        tracked { loadRouteData(repo, d) }
                    } finally {
                        // 정류장을 못 받았더라도 아래 버스 조회가 영원히 기다리지 않게
                        d.stopsReady.complete(Unit)
                    }
                }
                // 정류장이 확정되는 즉시 버스 위치를 노선 정보와 병렬로 받는다.
                val buses = launch {
                    d.stopsReady.await()
                    tracked { refreshBusData(repo, d) }
                    pushBuses()
                }
                // 노선 선은 정류장만 있으면 바로 그림. 예전엔 버스 위치까지 다 받은 뒤에 그려 전주 75번이 3초쯤 늦게 떴음 (2026-12-23)
                val draw = launch {
                    d.stopsReady.await()
                    if (d.stops.value.valueOrNull() != null) showRoute(d, fit = d.fitOnOpen, road)
                }
                load.join()
                buses.join()
                draw.join()
            }
        }
        // 그사이 정류장이 바뀌었을 수 있어(경기: 앱 안 목록 → 경기 API) 한 번 더. 처음에 못 그렸으면 여기서 그림
        showRoute(d, fit = false, road)
        if (d.stopTimes.value.isEmpty()) viewModelScope.launch { loadRouteStopTimes(d) }
        while (true) {
            com.eunho.tagohub.core.AppState.awaitMapVisible()
            tracked { refreshBusData(repo, d) }
            pushBuses()
            com.eunho.tagohub.core.AppState.pause(MAP_BUS_REFRESH_MS, map = true)
        }
    }

    /** 노선 선과 정류장을 지도에 그리고 도로 선을 받기 시작함. 같은 정류장으로 다시 부르면 도로 선은 다시 받지 않음 */
    private fun showRoute(d: BusDest.Route, fit: Boolean, road: kotlinx.coroutines.Deferred<List<LatLng>?>?) {
        if (!d.dirChosen) {
            // 정류장에서 노선을 열었으면 그 정류장을 지나는 방향부터
            d.dirChosen = true
            val l = located(d)
            d.dir.value = RouteDirections.dirOf(l, RouteDirections.splitIndex(l, d.routeNo), d.focusNodeId)
        }
        pushRoute()
        // 노선 검색에서 열었을 때만 노선 전체가 보이게. 정류장에서 노선을 누른 경우는 지도 그대로
        if (fit) {
            // 아래쪽은 노선 패널이 가리므로 노선이 그 위 지도에 들어오게 맞춤
            located(d).map { s -> LatLng(s.lat!!, s.lng!!) }
                .takeIf { it.size >= 2 }?.let { canvas?.fitTo(com.eunho.tagohub.data.Shapes.withRoomBelow(it, ROUTE_SHEET_FRAC.toDouble())) }
        }
        // 도로 선형은 처음 한 번만 (노선별 캐시). 받는 동안에도 버스는 직선 구간으로 움직인다
        val pts = located(d).map { s -> LatLng(s.lat!!, s.lng!!) }
        if (d.shape.value == null && d.shapeFor != pts) {
            d.shapeFor = pts
            viewModelScope.launch {
                // 노선 선: 공공 자료 노선 길(서버 자료 조각, 인천·대구는 앱 안 파일) → 지역 공식 모양(서울시·경기·전주시).
                // 저장해 둔 모양도 지금 정류장과 맞을 때만 씀 (예전에 잘못 저장됐거나 노선이 바뀌었으면 새로 만듦)
                // 1) 바로 그림: 손으로 고친 모양(받아 둔 것) 또는 폰에 저장된 모양 — 서버를 기다리지 않음 (노선을 열 때마다 늦던 문제)
                val fixedNow = com.eunho.tagohub.data.MapEdits.busShape(d.routeId)
                val saved = if (fixedNow == null) withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.shape(d.routeId) }
                    ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts, 100.0, 0.85) } else null
                (fixedNow ?: saved)?.let { quick ->
                    if (route.value === d) { d.shape.value = tidyShape(d, quick); pushRoute(); pushBuses() }
                }
                // 2) 뒤에서 확인: 지도에서 손으로 고친 모양(웹과 같이 씀, MapEdits), 앱이 만들어 서버에 올린 모양(AppShapes) → 다르면 바꿔 그림
                com.eunho.tagohub.data.MapEdits.refresh()
                val fixed = com.eunho.tagohub.data.MapEdits.busShape(d.routeId)
                // 공공 자료 노선 길이 정류장과 맞으면 그것이 먼저 (폰이 예전에 만들어 올린 모양보다):
                // 인천·대구는 앱 안 파일, 그 밖의 전국 노선은 서버 자료 조각(표준노드링크로 이은 길, 웹과 같은 선, 2026-12-01)
                val incheon = if (fixed == null) (
                    (if (com.eunho.tagohub.data.RouteShapes.isRegionFile(d.routeId))
                        withContext(Dispatchers.IO) { com.eunho.tagohub.data.RouteShapes.regionFile(getApplication(), d.routeId) }
                            ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts) } else null)
                        ?: (road?.await() ?: com.eunho.tagohub.data.AppShapes.publicShape(d.routeId))
                            ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts) }
                    ) else null
                val shared = if (fixed == null && incheon == null) com.eunho.tagohub.data.AppShapes.fetch(d.routeId) else null
                val shape = fixed ?: incheon ?: shared ?: saved ?: run {
                    val official: List<LatLng>? = when {
                        com.eunho.tagohub.data.SeoulBus.isSeoul(d.routeId) ->
                            // 앱 안 노선 모양(서울시 TBIS). 지금 노선 정류장 90% 가 100m 안을 지나야 씀 (아니면 서울 API)
                            withContext(Dispatchers.IO) { com.eunho.tagohub.data.RouteShapes.seoul(getApplication(), d.routeId) }
                                ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts) }
                                ?: (Graph.seoulBus.path(d.routeId) as? TagoResult.Success)?.data?.takeIf { it.size >= 2 }
                                    ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts, 120.0, 0.8) }
                        com.eunho.tagohub.data.Gyeonggi.isGyeonggi(d.routeId) ->
                            // 앱 안 노선 모양(경기 경로이력 2025-10). 지금 노선 정류장 90% 가 100m 안을 지나야 씀 (노선이 바뀌었으면 경기 API)
                            stopDb?.let { db -> withContext(Dispatchers.IO) { db.gyeonggiShape(d.routeId) } }
                                ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts) }
                                ?: (Graph.gyeonggi.line(d.routeId) as? TagoResult.Success)?.data?.takeIf { it.size >= 2 }
                                    ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts, 120.0, 0.8) }
                        com.eunho.tagohub.data.Jeonju.isJeonju(d.routeId) ->
                            (Graph.jeonju.drawing(d.routeId) as? TagoResult.Success)?.data?.takeIf { it.size >= 2 }
                                ?.takeIf { pts.size < 2 || com.eunho.tagohub.data.Shapes.fitsStops(it, pts, 120.0, 0.8) }
                        else -> null
                    }
                    RoadShapeClient.shape(d.routeId, pts, official)
                }
                // 폰에 저장: 다음에 열 때 바로 보이게 (서버 모양이 폰 것과 다르면 서버 것으로 바꿔 저장)
                if (fixed == null && shape != null && shape != saved) withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.putShape(d.routeId, shape) }
                if (shape != null && shape != d.shape.value && route.value === d) {
                    d.shape.value = tidyShape(d, shape)
                    pushRoute()
                    pushBuses()
                }
                // 못 받았거나 그사이 다른 노선으로 갔으면 다음에 열 때 다시 받게
                if (d.shape.value == null) d.shapeFor = null
            }
        }
    }

    /**
     * 화면 안에 역이 있는 서울 노선만 30초마다 조회.
     * 노선 집합이 그대로면 지도를 조금 움직여도 루프를 재시작하지 않는다.
     */
    private fun updateTrainLines() {
        updatePlannedLines()
        updateRailTrains()
        updateCoaches()
        val box = lastBox
        val idx = index
        val want: Set<String> = if (subwayLayer && trainsOn.value && seoul.hasKey && lastTrainsVisible && box != null && idx != null) {
            val dLat = (box[2] - box[0]) * 0.1
            val dLng = (box[3] - box[1]) * 0.1
            idx.seoulLinesIn(box[0] - dLat, box[1] - dLng, box[2] + dLat, box[3] + dLng)
        } else emptySet()
        if (want == trainLines && (want.isEmpty() || trainJob?.isActive == true)) return
        trainLines = want
        trainJob?.cancel()
        trainsByLine.keys.retainAll(want)
        pushTrains()
        if (want.isEmpty()) return
        trainJob = viewModelScope.launch {
            var trainFails = 0
            while (true) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                val results = coroutineScope {
                    want.mapNotNull { SeoulLines.byId[it] }.map { line -> async { line.id to tracked { seoul.positions(line) } } }.awaitAll()
                }
                var error: String? = null
                results.forEach { (id, r) ->
                    when (r) {
                        is TagoResult.Success -> { trainsByLine[id] = r.data }
                        is TagoResult.Error -> { error = r.message }
                    }
                }
                trainFails = if (error != null) trainFails + 1 else 0
                if (error != null && error != lastTrainError) banner.value = error
                lastTrainError = error
                pushTrains()
                refreshLiveTrainView()
                com.eunho.tagohub.core.AppState.pause(com.eunho.tagohub.core.AppState.retryMs(trainFails, 30_000), map = true)
            }
        }
    }

    /**
     * 화면 안에 역이 있는 시간표 노선(대구·대전·광주·부산김해경전철)의 열차를 15초마다 다시 놓음.
     * 인터넷 호출 없이 앱 안 시각표([com.eunho.tagohub.data.MetroTrains])로 계산한다.
     */
    private fun updatePlannedLines() {
        val box = lastBox
        val on = subwayLayer && trainsOn.value && lastTrainsVisible && box != null
        val data = com.eunho.tagohub.data.MetroTrains.peek()
        if (on && data == null) {
            // 처음 한 번은 시각표 파일을 백그라운드에서 읽고 다시
            if (!plannedLoading) {
                plannedLoading = true
                viewModelScope.launch {
                    withContext(Dispatchers.IO) { com.eunho.tagohub.data.MetroTrains.load() }
                    if (com.eunho.tagohub.data.MetroTrains.peek() != null) updatePlannedLines()
                }
            }
            return
        }
        val want: Set<String> = if (on && data != null && box != null) {
            val dLat = (box[2] - box[0]) * 0.1
            val dLng = (box[3] - box[1]) * 0.1
            com.eunho.tagohub.data.MetroTrains.linesIn(data, box[0] - dLat, box[1] - dLng, box[2] + dLat, box[3] + dLng)
        } else emptySet()
        if (want == plannedLines && (want.isEmpty() || plannedJob?.isActive == true)) return
        plannedLines = want
        plannedJob?.cancel()
        if (want.isEmpty()) {
            if (plannedPins.isNotEmpty()) {
                plannedPins = emptyList()
                pushTrains()
            }
            return
        }
        plannedJob = viewModelScope.launch {
            while (true) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                plannedPins = withContext(Dispatchers.Default) { plannedTrainPins(want, LocalDateTime.now()) }
                pushTrains()
                com.eunho.tagohub.core.AppState.pause(PLANNED_REFRESH_MS, map = true)
            }
        }
    }

    /**
     * 화면 안의 KTX·SRT·일반열차를 시간표 위치로 (지도를 움직일 때마다, 그리고 15초마다 다시).
     * 인터넷 호출 없음 ([com.eunho.tagohub.data.RailTrains]).
     */
    private fun updateRailTrains() {
        railJob?.cancel()
        val box = lastBox
        if (!(subwayLayer && trainsOn.value) || box == null) {
            if (railPins.isNotEmpty()) {
                railPins = emptyList()
                pushTrains()
            }
            return
        }
        railJob = viewModelScope.launch {
            val rail = withContext(Dispatchers.IO) { com.eunho.tagohub.data.RailTrains.load() } ?: return@launch
            while (true) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                val b = lastBox ?: box
                com.eunho.tagohub.data.TrainLate.loadAvg()
                railPins = withContext(Dispatchers.Default) { com.eunho.tagohub.data.TrainLate.applyTo(rail); railTrainPins(rail, b, LocalDateTime.now()) }
                pushTrains()
                com.eunho.tagohub.core.AppState.pause(PLANNED_REFRESH_MS, map = true)
            }
        }
    }

    private var coachJob: Job? = null
    private var coachShown = false

    /** 화면 안에서 달리는 고속·시외버스를 시간표 자리로. 멀거나 많으면 작은 점 (웹 topis.js coachDots 와 같음). 인터넷 호출 없음 */
    private fun updateCoaches() {
        coachJob?.cancel()
        val on = com.eunho.tagohub.data.CoachAll.LAYER in overlays.value && mapMode != MapMode.Subway && lastBox != null
        if (!on) {
            if (coachShown) canvas?.setCoaches(emptyList(), emptyList())
            coachShown = false
            return
        }
        coachJob = viewModelScope.launch {
            val net = withContext(Dispatchers.IO) { com.eunho.tagohub.data.CoachAll.load() } ?: return@launch
            while (true) {
                com.eunho.tagohub.core.AppState.awaitMapVisible()
                val b = lastBox ?: return@launch
                val zoom = lastView?.third ?: 7.0
                val (dots, pins) = withContext(Dispatchers.Default) { coachMarks(net, b, zoom) }
                coachShown = true
                canvas?.setCoaches(dots, pins)
                com.eunho.tagohub.core.AppState.pause(COACH_REFRESH_MS, map = true)
            }
        }
    }

    private fun coachMarks(net: com.eunho.tagohub.data.CoachAll.Net, b: DoubleArray, zoom: Double): Pair<List<ManyDot>, List<VehiclePin>> {
        val all = com.eunho.tagohub.data.CoachAll
        val dLat = (b[2] - b[0]) * 0.1
        val dLng = (b[3] - b[1]) * 0.1
        val min = coachClock() / 60.0
        val list = all.now(net, min, doubleArrayOf(b[0] - dLat, b[1] - dLng, b[2] + dLat, b[3] + dLng))
        if (zoom < COACH_ZOOM || list.size > COACH_MAX) {
            // 1dp 가 몇 m 인지 × 5dp 칸
            return all.thin(list, 126_600 / Math.pow(2.0, zoom) * 5).map { ManyDot("c:${it.i}", it.at, COACH_COLOR) } to emptyList()
        }
        val today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"))
        // 떠난 날(오늘·어제)이 쉬는 날인지
        val off = listOf(0L, 1L).map { com.eunho.tagohub.data.Holidays.scheduleDay(today.minusDays(it)).value > 5 }
        return emptyList<ManyDot>() to list.mapNotNull { x ->
            val mark = all.mark(net, x.i, zoom, off[if (x.day > 0) 1 else 0])
            val t = net.trips[x.i]
            val w = x.where
            val path = net.line(t.stops[w.k], t.stops[w.k + 1])?.pts ?: return@mapNotNull null
            // 다음 갱신을 조금 넘긴 만큼만 움직임: 다음 정류장까지(몇 시간) 맡기면 지도를 가린 뒤에도 계속 그림
            val left = if (w.stopped) 0L else ((t.arr[w.k + 1] - min - x.day) * 60_000).toLong().coerceAtLeast(0)
            val ms = minOf(left, COACH_REFRESH_MS * 2)
            VehiclePin(
                id = "c:${x.i}", path = path, startFrac = w.f, endFrac = if (left > 0) w.f + (1 - w.f) * ms / left else w.f,
                durationMs = ms,
                color = COACH_COLOR, routeNo = mark.no,
                caption = mark.caption,
                cars = listOf(com.eunho.tagohub.data.VehiclePhrases.coachCar(t.stops.first(), t.stops.last(), t.dep[0], t.arr.last())),
            )
        }
    }

    private fun coachClock() = LocalDateTime.now(java.time.ZoneId.of("Asia/Seoul")).toLocalTime().toSecondOfDay()

    /** 고속·시외버스(id "c:차례")를 누름 → 서는 곳과 시각 (열차 창과 같은 모양) */
    fun onCoachClick(id: String) {
        val net = com.eunho.tagohub.data.CoachAll.peek() ?: return
        val i = id.removePrefix("c:").toIntOrNull() ?: return
        val t = net.trips.getOrNull(i) ?: return
        val kind = net.kind(t).ifEmpty { "고속·시외" }
        val shift = if (com.eunho.tagohub.data.CoachAll.legAt(t, coachClock() / 60.0) == null) 86_400 else 0   // 어제 떠나 자정을 넘긴 버스
        dropPick()
        showTrain(TrainView(
            lineId = com.eunho.tagohub.data.CoachAll.LAYER, lineName = kind, dest = net.name(t.stops.last()), trainId = id, trainNo = null, status = null, path = emptyList(),
            focusNorm = null, trainAtNorm = null,
            timed = TimedTrain(kind, COACH_COLOR, t.stops.indices.map { TimedStop(net.name(t.stops[it]), t.arr[it] * 60, t.dep[it] * 60) }) { coachClock() + shift },
        ))
    }

    private fun railTrainPins(rail: com.eunho.tagohub.data.RailTrains, box: DoubleArray, now: LocalDateTime): List<VehiclePin> {
        val dLat = (box[2] - box[0]) * 0.1
        val dLng = (box[3] - box[1]) * 0.1
        fun inBox(p: Pair<Double, Double>) = p.first in (box[0] - dLat)..(box[2] + dLat) && p.second in (box[1] - dLng)..(box[3] + dLng)
        val named = (lastView?.third ?: 7.0) >= TRAIN_LABEL_ZOOM
        return rail.positions(now).mapNotNull { p ->
            val path = p.path.map { LatLng(it.first, it.second) }
            val here = Shapes.along(path, p.frac)
            if (!inBox(here.lat to here.lng)) return@mapNotNull null
            VehiclePin(
                id = "r:${p.no}",
                path = path,
                startFrac = p.frac,
                endFrac = 1.0,
                durationMs = p.toArriveSec * 1000L,
                color = railKindColor(p.kind),
                // 전국을 볼 때는 이름표가 서로 겹쳐 다른 열차와 버스 점을 덮음 (웹 TRAIN_LABEL_ZOOM 과 같음)
                caption = if (named) "${p.kind} ${p.nos} ${p.dests}행" else null,
                kind = com.eunho.tagohub.data.VehicleKind.Rail,
                cars = (listOf(p.no) + p.coupled.map { it.first }).mapNotNull(com.eunho.tagohub.data.VehiclePhrases::railCar),
            )
        }
    }

    private fun railKindColor(kind: String): Int = when {
        kind.startsWith("SRT") -> 0xFF5B2C83.toInt()
        kind.startsWith("KTX") -> 0xFF0B3C8C.toInt()
        "새마을" in kind -> 0xFFD32F2F.toInt()
        "청춘" in kind -> 0xFF2E7D32.toInt()
        "마음" in kind -> 0xFF00838F.toInt()
        "무궁화" in kind || "누리로" in kind -> 0xFFEF6C00.toInt()
        else -> 0xFF546E7A.toInt()
    }

    private fun plannedTrainPins(lines: Set<String>, now: LocalDateTime): List<VehiclePin> {
        val mt = com.eunho.tagohub.data.MetroTrains
        val data = mt.load() ?: return emptyList()
        val (day, sec) = mt.serviceClock(now)
        return mt.positions(data, day, sec, lines).map { p ->
            // 역에 서 있으면 다음 역으로 가는 선로 방향 (종점이면 들어온 방향). 예전엔 종점 쪽을 봐서 선로와 어긋났음 (2026-12-31)
            val bearing = if (p.stopped) {
                val leg = p.leg?.let { (a, b) -> mt.track(data, p.lineKey, a, b).map { (la, ln) -> LatLng(la, ln) } }.orEmpty()
                com.eunho.tagohub.data.VehicleLook.headingAt(leg, if (p.leg?.second == p.from) 1.0 else 0.0) ?: Geo.bearing(p.from.lat, p.from.lng, p.dest.lat, p.dest.lng)
            } else {
                Geo.bearing(p.from.lat, p.from.lng, p.to.lat, p.to.lng)
            }
            fun pt(la0: Double, ln0: Double): LatLng {
                val (la, ln) = Geo.offset(la0, ln0, bearing + 90.0, TRAIN_SIDE_M)
                return LatLng(la, ln)
            }
            val stopped = p.stopped || p.toArriveSec <= 0
            VehiclePin(
                id = "p:${p.lineKey}:${p.trainNo}",
                // 역 사이는 선로 모양(metro_paths.tsv)을 따라: 지도에 그려진 노선 색 선 위로
                path = if (stopped) listOf(pt(p.from.lat, p.from.lng)) else mt.track(data, p.lineKey, p.from, p.to).map { (la, ln) -> pt(la, ln) },
                startFrac = if (stopped) 0.0 else p.frac,
                endFrac = if (stopped) 0.0 else 1.0,
                durationMs = if (stopped) 0L else p.toArriveSec * 1000L,
                color = subwayLineColor(p.lineName).toArgb(),
                routeNo = p.lineName,
                caption = "${p.dest.name}행 · 시간표",
                kind = com.eunho.tagohub.data.VehicleKind.Metro,
                dir = bearing,
                cars = listOfNotNull(com.eunho.tagohub.data.VehiclePhrases.metroCar(p.lineKey, p.trainNo)),
            )
        }
    }

    // ───────────────────────── 지도 고치기 (노선 모양·정류장·역 위치) ─────────────────────────
    // 고친 것은 서버(/w/edits)에 저장돼 웹 버전과 같이 씀 ([com.eunho.tagohub.data.MapEdits])

    /** 고치는 중인 것. points: 선(버스·지하철 노선)이면 점 목록, 위치(정류장·역)면 점 하나 */
    data class MapEditState(
        val kind: com.eunho.tagohub.data.MapEdits.Kind,
        val ids: List<String>,
        val title: String,
        val points: List<LatLng>,
        val orig: List<LatLng>,
        val color: Int,
        val sel: Int = -1,
        val hasEdit: Boolean = false,
        val busy: Boolean = false,
        val msg: String? = null,
        /** 역: 묶음 안 역마다 (고침 id, 지금 좌표) — 같이 옮김 */
        val group: List<Pair<String, LatLng>> = emptyList(),
        /** 선 고치기: 이 노선의 정류장(지하철은 역) 자리. 누르거나 가까이 누르면 선을 그 자리에 딱 붙임 */
        val stops: List<LatLng> = emptyList(),
    ) {
        val isLine: Boolean get() = kind == com.eunho.tagohub.data.MapEdits.Kind.Bus || kind == com.eunho.tagohub.data.MapEdits.Kind.Rail
    }
    val mapEdit = MutableStateFlow<MapEditState?>(null)

    init {
        // 앱을 열 때 고친 것 목록을 받고, 바뀌면(다른 기기·웹에서 고침) 다시 그림
        viewModelScope.launch {
            var seen = com.eunho.tagohub.data.MapEdits.version.value
            // 지도가 보이는 동안 15초마다 확인 (안 바뀌었으면 서버가 목록 없이 답함) → 누가 고치면 바로 보임
            launch {
                while (true) {
                    com.eunho.tagohub.core.AppState.awaitMapVisible()
                    com.eunho.tagohub.data.MapEdits.refresh()
                    com.eunho.tagohub.core.AppState.pause(com.eunho.tagohub.data.MapEdits.POLL_MS, map = true)
                }
            }
            com.eunho.tagohub.data.MapEdits.version.collect { v -> if (v != seen) { seen = v; if (mapEdit.value == null) applyEdits() } }
        }
    }

    private fun startEdit(s: MapEditState) {
        if (!com.eunho.tagohub.data.MapEdits.admin.value) return // 관리자만 (설정의 관리자 키)
        mapEdit.value = s
        canvas?.setRoute(null, emptyList(), null)
        canvas?.setBuses(emptyList())
        if (s.points.size >= 2) canvas?.fitTo(s.points) else s.points.firstOrNull()?.let { canvas?.moveTo(it.lat, it.lng, 18.0) }
        pushEdit()
    }

    /** 노선 패널에서: 이 노선 모양 고치기 */
    fun startRouteShapeEdit() {
        val d = route.value ?: return
        val stopsLine = located(d).map { LatLng(it.lat!!, it.lng!!) }
        val edited = com.eunho.tagohub.data.MapEdits.busShape(d.routeId)
        viewModelScope.launch {
            // 처음 모양: 자동으로 만든 모양(휴대폰에 저장된 것), 없으면 정류장을 이은 선
            // 지도에 보이는 선과 같게: 정류장 사이 길 고치기(회차 길 등)를 끼우고 골목 들르기를 뺀 선에서 시작 (tidyShape)
            val saved = withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.shape(d.routeId) }?.takeIf { it.size >= 2 }
            val auto = saved?.let { tidyShape(d, it) }
                ?: d.shape.value?.takeIf { it.size >= 2 && edited == null } ?: stopsLine
            if (auto.size < 2 && edited == null) { banner.value = "노선 정류장 위치가 없어 고칠 수 없어요"; return@launch }
            // 정차하는 정류장은 처음부터 선 위의 점으로 (정류장 자리를 지나게), 점은 2m 단순화로 섬세하게
            startEdit(MapEditState(
                com.eunho.tagohub.data.MapEdits.Kind.Bus, listOf(d.routeId), "${d.routeNo} 노선 모양 고치기",
                com.eunho.tagohub.data.EditPath.passStops(edited ?: com.eunho.tagohub.data.EditPath.simplify(auto, EDIT_TOL_M), stopsLine),
                auto, busRouteColor(d.routeType).toArgb(), hasEdit = edited != null,
                stops = stopsLine,
            ))
        }
    }

    /** 역 패널에서: 이 지하철 노선 모양 고치기 (처음 모양은 같은 권역의 역을 이은 선) */
    fun startRailEdit(lineName: String) {
        val idx = index ?: return
        val g = station.value?.group
        val region = g?.let { com.eunho.tagohub.data.SubwayRegion.of(it.lat, it.lng) }
        val list = idx.stations.filter { it.displayLine == lineName && (region == null || com.eunho.tagohub.data.SubwayRegion.of(it.lat, it.lng) == region) }
            .distinctBy { it.norm }
        val chain = railChain(list)
        val key = com.eunho.tagohub.data.MapEdits.railKey(region, lineName)
        val edited = com.eunho.tagohub.data.MapEdits.railShape(region, lineName)
        if (chain.size < 2 && edited == null) return
        val stations = list.map { LatLng(it.lat, it.lng) }
        startEdit(MapEditState(
            com.eunho.tagohub.data.MapEdits.Kind.Rail, listOf(key), "$lineName 노선 모양 고치기",
            com.eunho.tagohub.data.EditPath.passStops(edited ?: chain, stations), chain,
            subwayLineColor(lineName).toArgb(), hasEdit = edited != null,
            stops = stations,
        ))
    }

    /** 역들을 잇는 나무([com.eunho.tagohub.data.SubwayMap.tree])를 한쪽 끝에서 깊이 우선으로 따라간 선 (갈래는 돌아 나옴) */
    private fun railChain(list: List<com.eunho.tagohub.data.MetroStation>): List<LatLng> {
        if (list.size < 2) return list.map { LatLng(it.lat, it.lng) }
        val edges = com.eunho.tagohub.data.SubwayMap.tree(list)
        val adj = HashMap<com.eunho.tagohub.data.MetroStation, MutableList<com.eunho.tagohub.data.MetroStation>>()
        edges.forEach { (a, b) -> adj.getOrPut(a) { ArrayList() } += b; adj.getOrPut(b) { ArrayList() } += a }
        val start = list.firstOrNull { (adj[it]?.size ?: 0) == 1 } ?: list.first()
        val out = ArrayList<LatLng>()
        val seen = HashSet<com.eunho.tagohub.data.MetroStation>()
        fun walk(s: com.eunho.tagohub.data.MetroStation) {
            seen += s
            val here = LatLng(s.lat, s.lng)
            out += here
            adj[s].orEmpty().filter { it !in seen }.forEach { n -> walk(n); if (out.last() != here) out += here }
        }
        walk(start)
        // 마지막 갈래에서 돌아 나온 꼬리는 지움
        while (out.size > 2 && out[out.size - 1] == out[out.size - 3]) { out.removeAt(out.lastIndex); out.removeAt(out.lastIndex) }
        return out
    }

    /** 고치는 중 지도를 누름 */
    fun editTap(lat: Double, lng: Double) {
        val s = mapEdit.value ?: return
        if (s.busy) return
        val p = LatLng(lat, lng)
        if (!s.isLine) { mapEdit.value = s.copy(points = listOf(p), msg = null); pushEdit(); return }
        val box = lastBox
        // 손가락 크기만큼(화면 폭의 약 3%) 안의 점은 고르기, 정류장 붙이기는 더 좁게(2%) — 정류장 옆에도 점을 둘 수 있게
        val near = if (box != null) ((box[3] - box[1]) * 88_000.0 * 0.03).coerceIn(2.0, 300.0) else 15.0
        val stop = com.eunho.tagohub.data.EditPath.nearestStop(s.stops, p, near * 0.66)
        mapEdit.value = when {
            s.sel >= 0 -> s.copy(points = s.points.toMutableList().also { it[s.sel] = stop ?: p }, sel = -1, msg = if (stop != null) "정류장에 연결했어요" else null)
            else -> {
                val v = com.eunho.tagohub.data.EditPath.nearestVertex(s.points, p, near)
                when {
                    v >= 0 -> s.copy(sel = v, msg = null)
                    // 정류장은 선에서 좀 떨어져 있어도 가까운 구간 사이에 넣음
                    stop != null -> s.copy(points = com.eunho.tagohub.data.EditPath.insertNear(s.points, stop, 600.0).first, msg = "정류장에 연결했어요")
                    else -> s.copy(points = com.eunho.tagohub.data.EditPath.insertNear(s.points, p, 80.0).first, msg = null)
                }
            }
        }
        pushEdit()
    }

    /** 정류장 표시를 누름: 고른 점을 그 정류장으로 옮기거나, 고른 점이 없으면 그 정류장에 새 점 */
    private fun editStopTap(i: Int) {
        val s = mapEdit.value ?: return
        val q = s.stops.getOrNull(i) ?: return
        mapEdit.value = if (s.sel >= 0) s.copy(points = s.points.toMutableList().also { it[s.sel] = q }, sel = -1, msg = "정류장에 연결했어요")
        else s.copy(points = com.eunho.tagohub.data.EditPath.insertNear(s.points, q, 600.0).first, msg = "정류장에 연결했어요")
        pushEdit()
    }

    /** 지도에서 고칠 점 표시를 누름 (key "e:번호") */
    fun editMarkClick(key: String) {
        val s = mapEdit.value ?: return
        if (key.startsWith("s:")) { key.removePrefix("s:").toIntOrNull()?.let(::editStopTap); return }
        val i = key.removePrefix("e:").toIntOrNull() ?: return
        if (!s.isLine) return
        mapEdit.value = s.copy(sel = if (s.sel == i) -1 else i, msg = null)
        pushEdit()
    }

    fun editDeleteSelected() {
        val s = mapEdit.value ?: return
        if (s.sel < 0 || s.points.size <= 2) return
        mapEdit.value = s.copy(points = s.points.filterIndexed { i, _ -> i != s.sel }, sel = -1)
        pushEdit()
    }

    /** 자동으로 만든 처음 모양으로 (저장해야 반영) */
    fun editRestart() {
        val s = mapEdit.value ?: return
        mapEdit.value = s.copy(points = if (s.isLine) com.eunho.tagohub.data.EditPath.passStops(com.eunho.tagohub.data.EditPath.simplify(s.orig, EDIT_TOL_M), s.stops) else s.orig, sel = -1, msg = "처음 모양으로 돌렸어요 (저장해야 반영돼요)")
        pushEdit()
    }

    fun editSave() = editWrite(remove = false)
    /** 고친 것을 지우고 원래 자료로 */
    fun editReset() = editWrite(remove = true)

    private fun editWrite(remove: Boolean) {
        val s = mapEdit.value ?: return
        if (s.busy) return
        mapEdit.value = s.copy(busy = true, msg = null)
        viewModelScope.launch {
            var err: String? = null
            if (s.kind == com.eunho.tagohub.data.MapEdits.Kind.Station) {
                // 환승역: 노선별 역을 같은 만큼 옮김
                val to = s.points.first()
                val dLat = to.lat - s.orig.first().lat
                val dLng = to.lng - s.orig.first().lng
                for ((key, at) in s.group) {
                    err = com.eunho.tagohub.data.MapEdits.save(s.kind, key, if (remove) null else listOf(LatLng(at.lat + dLat, at.lng + dLng)))
                    if (err != null) break
                }
            } else {
                err = com.eunho.tagohub.data.MapEdits.save(s.kind, s.ids.first(), if (remove) null else s.points)
            }
            val cur = mapEdit.value ?: return@launch
            mapEdit.value = if (err != null) cur.copy(busy = false, msg = err)
            else cur.copy(
                busy = false, hasEdit = !remove, sel = -1,
                msg = if (remove) "고친 것을 지웠어요. 원래 자료로 보여요." else "저장했어요. 앱과 웹에서 모두 이렇게 보여요.",
                points = if (remove) (if (cur.isLine) com.eunho.tagohub.data.EditPath.passStops(com.eunho.tagohub.data.EditPath.simplify(cur.orig, EDIT_TOL_M), cur.stops) else cur.orig) else cur.points,
            )
            pushEdit()
        }
    }

    /** 고치기 끝 (저장한 것은 이미 반영됨) */
    fun editClose() {
        mapEdit.value = null
        canvas?.setTrip(emptyList(), emptyList())
        applyEdits()
    }

    private fun pushEdit() {
        val c = canvas ?: return
        val s = mapEdit.value ?: return
        val marks = ArrayList<TripMark>()
        val segs = ArrayList<TripSegment>()
        if (s.isLine) {
            segs += TripSegment(s.points, s.color, false)
            val box = lastBox
            val onLine = s.points.toHashSet()
            // 선에 아직 안 붙은 정류장만 회색 "정" (누르면 연결)
            val stopsIn = s.stops.withIndex().filter { (_, q) -> q !in onLine && (box == null || (q.lat in box[0]..box[2] && q.lng in box[1]..box[3])) }
            if (stopsIn.size <= 300) stopsIn.forEach { (i, q) -> marks += TripMark(q.lat, q.lng, "정", 0xFF9AA3B2.toInt(), key = "s:$i") }
            val stopSet = s.stops.toHashSet()
            val shown = s.points.withIndex().filter { (_, q) -> box == null || (q.lat in box[0]..box[2] && q.lng in box[1]..box[3]) }
            // 선 위 점: 정류장 자리 점은 "정"(노선 색), 고른 점은 빨강 (화면 안 600개까지 — 확대하면 다 보임)
            if (shown.size <= 600) shown.forEach { (i, q) ->
                val label = if (i == s.sel) "●" else if (q in stopSet) "정" else ""
                marks += TripMark(q.lat, q.lng, label, if (i == s.sel) 0xFFD7262E.toInt() else s.color, key = "e:$i")
            }
        } else {
            val o = s.orig.first()
            val p = s.points.first()
            if (com.eunho.tagohub.data.EditPath.dist(o, p) > 1) {
                segs += TripSegment(listOf(o, p), 0xFF9AA3B2.toInt(), true)
                marks += TripMark(o.lat, o.lng, "원", 0xFF9AA3B2.toInt())
            }
            marks += TripMark(p.lat, p.lng, "여", 0xFFD7262E.toInt())
        }
        c.setTrip(segs, marks)
    }

    /** 고친 것이 바뀜(저장·서버에서 새로 받음): 역 목록·지금 노선 모양·정류장을 다시 */
    private fun applyEdits() {
        index?.let { old -> index = StationIndex(old.rawStations); pushStations() }
        route.value?.let { d ->
            // 열린 노선: 정류장 좌표와 모양을 고친 것으로 (고친 것을 지웠으면 자동 모양으로)
            (d.stops.value as? Load.Ok)?.let { ok ->
                d.stops.value = Load.Ok(ok.value.map { s -> com.eunho.tagohub.data.MapEdits.stop(s.nodeId)?.let { f -> s.copy(lat = f.lat, lng = f.lng) } ?: s })
            }
            val fixed = com.eunho.tagohub.data.MapEdits.busShape(d.routeId)
            if (fixed != null) d.shape.value = fixed
            else viewModelScope.launch {
                withContext(Dispatchers.IO) { com.eunho.tagohub.data.StaticCache.shape(d.routeId) }?.let { if (route.value === d) { d.shape.value = tidyShape(d, it); pushRoute() } }
            }
            pushRoute(); pushBuses()
        }
        stops.clear()
        lastBox?.let { box -> if (lastLevel >= 2 && busLayer) loadStopsInView(box, immediate = true) }
    }

    // ───────────────────────── 지도 고치기: 정류장·역 위치 한꺼번에 ─────────────────────────
    // 설정에서 지도 고치기를 시작하면 바로 이 상태 (MapScreen). 정류장·역을 누르고 새 위치를 누르면 옮김.
    // 옮긴 것은 모았다가 "저장하기"로 한 번에, "끝내기"로 고치기를 마침 (웹 지도 고치기와 같음).
    // 정류장·역을 누르면 패널도 그대로 열려서 노선 모양 고치기·묶기 같은 다른 고치기로 갈 수 있음

    /** 옮긴 역 (환승역은 노선별 역을 같은 만큼 같이 옮김): 열쇠와 각 역의 원래 자리, 묶음 원래 자리 → 새 자리 */
    data class StationMove(val group: List<Pair<String, LatLng>>, val name: String, val orig: LatLng, val to: LatLng)

    data class StopFixState(
        /** 고른 정류장 (다음에 누르는 곳으로 옮김) */
        val sel: BusStop? = null,
        /** 정류장 id → (원래 자리, 새 자리) — 아직 저장 안 함 */
        val moves: Map<String, Pair<LatLng, LatLng>> = emptyMap(),
        val names: Map<String, String> = emptyMap(),
        val busy: Boolean = false,
        val msg: String? = null,
        /** 고른 정류장과 지금 한 점으로 묶여 있는 다른 정류장 */
        val together: List<BusStop> = emptyList(),
        /** 묶기 중: 고른 정류장과 함께 묶을 정류장을 누르는 중 */
        val joining: Boolean = false,
        val joinPick: List<BusStop> = emptyList(),
        /** 고른 정류장이 어느 방면인지 (다음 정류장 이름, 같은 이름의 길 건너 정류장과 가려 고치게) */
        val toward: String? = null,
        /** 고른 정류장에 서는 버스 번호 (같이 묶인 정류장 것까지). null = 찾는 중 */
        val buses: List<String>? = null,
        /** 고른 역 (다음에 누르는 곳으로 옮김) */
        val selStation: StationGroup? = null,
        /** 역 묶음 id → 옮긴 역 (아직 저장 안 함) */
        val stationMoves: Map<String, StationMove> = emptyMap(),
        /** 저장 안 한 채 끝내기를 한 번 누름 (한 번 더 누르면 버리고 끝냄) */
        val endAsk: Boolean = false,
    ) {
        /** 옮긴 곳 수 (정류장 + 역) */
        val count: Int get() = moves.size + stationMoves.size
    }
    val stopFix = MutableStateFlow<StopFixState?>(null)

    private fun togetherOf(stop: BusStop?): List<BusStop> = stop?.let { merged[it.nodeId]?.others }.orEmpty()

    /** 지도 고치기 창 열기 (관리자). [pre] 를 주면 그 정류장을 골라 둠 */
    fun startStopFixMode(pre: BusStop? = null) {
        if (!com.eunho.tagohub.data.MapEdits.admin.value) return
        mapEdit.value = null
        closePanel()
        stopFix.value = StopFixState(sel = pre, together = togetherOf(pre))
        pre?.lat?.let { la -> pre.lng?.let { lo -> canvas?.moveTo(la, lo, 18.0) } }
        pushStopFix()
    }

    /** 정류장을 누름: 고르기 (다시 누르면 고르기 취소) */
    private fun stopFixPick(id: String) {
        val s = stopFix.value ?: return
        if (s.busy) return
        val stop = stops[id] ?: stopDb?.byId(id) ?: return
        if (s.joining) {
            // 묶기 중: 누른 정류장을 함께 묶을 목록에 넣고 빼기
            if (stop.nodeId == s.sel?.nodeId) return
            val has = s.joinPick.any { it.nodeId == stop.nodeId }
            stopFix.value = s.copy(joinPick = if (has) s.joinPick.filter { it.nodeId != stop.nodeId } else s.joinPick + stop, msg = null)
            pushStopFix()
            return
        }
        val sel = if (s.sel?.nodeId == stop.nodeId) null else stop
        stopFix.value = s.copy(sel = sel, selStation = null, together = togetherOf(sel), msg = null, toward = null, buses = null, endAsk = false)
        pushStopFix()
        if (sel != null) viewModelScope.launch {
            val t = runCatching { stopDirection(sel.nodeId) }.getOrNull()
            stopFix.value?.let { now -> if (now.sel?.nodeId == sel.nodeId) stopFix.value = now.copy(toward = t) }
        }
        if (sel != null) viewModelScope.launch {
            val nos = stopFixBuses(listOf(sel) + togetherOf(sel).take(4))
            stopFix.value?.let { now -> if (now.sel?.nodeId == sel.nodeId) stopFix.value = now.copy(buses = nos) }
        }
    }

    /** 정류장들에 서는 버스 번호 (정류장 화면과 같은 경유 노선 목록, 번호순) */
    private suspend fun stopFixBuses(list: List<BusStop>): List<String> = list.flatMap { st ->
        (runCatching { stopRoutesFor(repo, st) }.getOrNull() as? TagoResult.Success)?.data.orEmpty()
    }.map { it.routeNo.trim() }.filter { it.isNotEmpty() }.distinct()
        .sortedWith(compareBy<String>({ it.takeWhile(Char::isDigit).toIntOrNull() ?: Int.MAX_VALUE }, { it }))

    // ── 같은 자리 정류장 손으로 묶기·따로 떼기 (앱·웹 모두에 보임, 서버 /w/edits 의 group) ──

    /** 묶기 시작: 고른 정류장과 함께 묶을 정류장을 지도에서 누름 */
    fun stopFixJoinStart() {
        val s = stopFix.value ?: return
        if (s.sel == null || s.busy) return
        stopFix.value = s.copy(joining = true, joinPick = emptyList(), msg = null)
        pushStopFix()
    }

    fun stopFixJoinCancel() { stopFix.value = stopFix.value?.copy(joining = false, joinPick = emptyList()); pushStopFix() }

    /** 고른 정류장 + 누른 정류장들을 한 점으로 저장 */
    fun stopFixJoinSave() {
        val s = stopFix.value ?: return
        val sel = s.sel ?: return
        if (s.busy || s.joinPick.isEmpty()) return
        val before = com.eunho.tagohub.data.MapEdits.group(sel.nodeId).orEmpty()
        val ids = (before + s.joinPick.map { it.nodeId }).distinct().take(8)
        saveGroup(sel.nodeId, ids, "「${sel.name}」과(와) ${s.joinPick.size}곳을 한 정류장으로 묶었어요.")
    }

    /** 고른 정류장을 자동 묶음에서 떼어 따로 보이게 */
    fun stopFixSplit() {
        val sel = stopFix.value?.sel ?: return
        saveGroup(sel.nodeId, emptyList(), "「${sel.name}」을(를) 따로 떼었어요.")
    }

    /** 손으로 묶은 것·따로 뗀 것 지우기 (자동 규칙대로) */
    fun stopFixGroupReset() {
        val sel = stopFix.value?.sel ?: return
        saveGroup(sel.nodeId, null, "손으로 고친 묶음을 지웠어요. 자동 규칙대로 보여요.")
    }

    private fun saveGroup(id: String, ids: List<String>?, ok: String) {
        val s = stopFix.value ?: return
        if (s.busy) return
        stopFix.value = s.copy(busy = true, msg = null)
        viewModelScope.launch {
            var err = com.eunho.tagohub.data.MapEdits.saveGroup(id, ids)
            // 따로 떼기·지우기: 다른 정류장 기록에 이 정류장을 묶어 둔 것도 지움 (A 에서 B 를 묶었으면 B 에서 풀어도 A 쪽 기록이 남아 계속 묶였음).
            // 그쪽 목록이 비면 지우기(null) — 빈 목록은 "따로 떼기"라는 뜻이라
            if (err == null && ids.isNullOrEmpty()) {
                val m = com.eunho.tagohub.data.StopMerge.manual
                for (o in m.listedBy(id)) {
                    val rest = m.joins[o].orEmpty().filter { com.eunho.tagohub.data.TagoIds.legacy(it) != com.eunho.tagohub.data.TagoIds.legacy(id) }
                    err = com.eunho.tagohub.data.MapEdits.saveGroup(o, rest.ifEmpty { null })
                    if (err != null) break
                }
            }
            stopFix.value = stopFix.value?.copy(busy = false, joining = false, joinPick = emptyList(), sel = null, together = emptyList(), msg = err ?: ok)
            applyEdits()
            pushStopFix()
        }
    }

    /** 역을 누름: 옮길 역으로 고르기 (다시 누르면 고르기 취소) */
    private fun stopFixPickStation(g: StationGroup) {
        val s = stopFix.value ?: return
        if (s.busy || s.joining) return
        val pick = if (s.selStation?.id == g.id) null else g
        stopFix.value = s.copy(selStation = pick, sel = null, together = emptyList(), toward = null, buses = null, msg = null, endAsk = false)
        pushStopFix()
    }

    /** 지도를 누름: 고른 정류장·역을 그 자리로 (저장 전) */
    private fun stopFixTap(lat: Double, lng: Double) {
        val s = stopFix.value ?: return
        if (s.busy || s.joining) return
        s.selStation?.let { g ->
            val prev = s.stationMoves[g.id]
            val group = prev?.group ?: g.stations.map { com.eunho.tagohub.data.MapEdits.stationKey(it) to LatLng(it.lat, it.lng) }
            val orig = prev?.orig ?: LatLng(g.lat, g.lng)
            stopFix.value = s.copy(selStation = null, stationMoves = s.stationMoves + (g.id to StationMove(group, g.name, orig, LatLng(lat, lng))),
                msg = "「${g.name}역」을(를) 옮겼어요 (저장하기를 눌러야 반영돼요)", endAsk = false)
            closePanel()
            pushStopFix()
            return
        }
        val sel = s.sel ?: return
        val orig = s.moves[sel.nodeId]?.first ?: LatLng(sel.lat ?: lat, sel.lng ?: lng)
        stopFix.value = s.copy(
            sel = null, moves = s.moves + (sel.nodeId to (orig to LatLng(lat, lng))), names = s.names + (sel.nodeId to sel.name),
            msg = "「${sel.name}」을(를) 옮겼어요 (저장하기를 눌러야 반영돼요)", endAsk = false,
        )
        closePanel()
        pushStopFix()
    }

    fun stopFixUnpick() { stopFix.value = stopFix.value?.copy(sel = null, selStation = null, together = emptyList(), joining = false, joinPick = emptyList()); pushStopFix() }

    /** 고른 역의 옮김 되돌리기 */
    fun stopFixStationUndo() {
        val s = stopFix.value ?: return
        val id = s.selStation?.id ?: return
        stopFix.value = s.copy(stationMoves = s.stationMoves - id, selStation = null)
        pushStopFix()
    }

    /** 고른 정류장의 옮김 되돌리기 */
    fun stopFixUndo() {
        val s = stopFix.value ?: return
        val id = s.sel?.nodeId ?: return
        stopFix.value = s.copy(moves = s.moves - id)
        pushStopFix()
    }

    /** 옮긴 정류장·역 모두 저장 */
    fun stopFixSaveAll() {
        val s = stopFix.value ?: return
        if (s.busy || s.count == 0) return
        stopFix.value = s.copy(busy = true, msg = null, endAsk = false)
        viewModelScope.launch {
            var done = 0
            var err: String? = null
            val left = s.moves.toMutableMap()
            for ((id, m) in s.moves) {
                err = com.eunho.tagohub.data.MapEdits.save(com.eunho.tagohub.data.MapEdits.Kind.Stop, id, listOf(m.second))
                if (err != null) break
                left.remove(id); done++
            }
            val leftStations = s.stationMoves.toMutableMap()
            if (err == null) for ((id, m) in s.stationMoves) {
                // 환승역: 노선별 역을 같은 만큼 옮김 (역 하나 고치기와 같음)
                val dLat = m.to.lat - m.orig.lat
                val dLng = m.to.lng - m.orig.lng
                for ((key, at) in m.group) {
                    err = com.eunho.tagohub.data.MapEdits.save(com.eunho.tagohub.data.MapEdits.Kind.Station, key, listOf(LatLng(at.lat + dLat, at.lng + dLng)))
                    if (err != null) break
                }
                if (err != null) break
                leftStations.remove(id); done++
            }
            stopFix.value = stopFix.value?.copy(busy = false, moves = left, stationMoves = leftStations, sel = null, selStation = null,
                msg = if (err == null) "${done}곳 저장했어요. 앱과 웹에서 모두 새 위치로 보여요." else (if (done > 0) "${done}곳 저장, " else "") + err)
            applyEdits()
            pushStopFix()
        }
    }

    /** 고른 정류장의 고친 위치 지우기 (원래 자료로) */
    fun stopFixReset() {
        val s = stopFix.value ?: return
        val sel = s.sel ?: return
        if (s.busy) return
        stopFix.value = s.copy(busy = true)
        viewModelScope.launch {
            val err = com.eunho.tagohub.data.MapEdits.save(com.eunho.tagohub.data.MapEdits.Kind.Stop, sel.nodeId, null)
            stopFix.value = stopFix.value?.copy(busy = false, sel = null, moves = s.moves - sel.nodeId, msg = err ?: "고친 위치를 지웠어요. 원래 자료 위치로 보여요.")
            applyEdits()
            pushStopFix()
        }
    }

    fun stopFixClose() {
        stopFix.value = null
        pushStations()
        canvas?.setTrip(emptyList(), emptyList())
        applyEdits()
    }

    /** 끝내기: 지도 고치기를 마침. 저장 안 한 것이 있으면 한 번 묻고(다시 누르면 버림) */
    fun stopFixEnd() {
        val s = stopFix.value
        if (s != null && s.count > 0 && !s.endAsk) {
            stopFix.value = s.copy(endAsk = true, msg = "저장하지 않은 ${s.count}곳이 있어요. 끝내기를 한 번 더 누르면 저장하지 않고 끝내요.")
            return
        }
        stopFixClose()
        com.eunho.tagohub.data.MapEdits.editing.value = false
    }

    /** 다른 고치기(노선 모양 등)를 마치고 돌아왔을 때 옮긴 점 다시 그리기 */
    fun redrawStopFix() = pushStopFix()

    private fun pushStopFix() {
        val c = canvas ?: return
        val s = stopFix.value ?: return
        pushStations()
        val segs = ArrayList<TripSegment>()
        val marks = ArrayList<TripMark>()
        s.moves.forEach { (_, m) ->
            segs += TripSegment(listOf(m.first, m.second), 0xFF9AA3B2.toInt(), true)
            marks += TripMark(m.second.lat, m.second.lng, "새", 0xFFE08A00.toInt())
        }
        s.stationMoves.forEach { (_, m) ->
            segs += TripSegment(listOf(m.orig, m.to), 0xFF9AA3B2.toInt(), true)
            marks += TripMark(m.to.lat, m.to.lng, "새", 0xFFE08A00.toInt())
        }
        s.sel?.let { st -> st.lat?.let { la -> st.lng?.let { lo -> marks += TripMark(la, lo, "●", 0xFFD7262E.toInt()) } } }
        s.selStation?.let { g -> val at = s.stationMoves[g.id]?.to ?: LatLng(g.lat, g.lng); marks += TripMark(at.lat, at.lng, "●", 0xFFD7262E.toInt()) }
        // 묶기 중: 함께 묶을 정류장은 초록 "+"
        s.joinPick.forEach { st -> st.lat?.let { la -> st.lng?.let { lo -> marks += TripMark(la, lo, "+", 0xFF16A34A.toInt()) } } }
        c.setTrip(segs, marks)
    }

    // ───────────────────────── 지도에 그리기 ─────────────────────────

    /** 지하철역 점은 평소엔 고른 역만 (역은 꾹 누르기 카드로 엶, 사용자 요청 2026-12-24). 지도 고치기 중엔 옮길 수 있게 모두 */
    private fun pushStations() {
        val c = canvas ?: return
        val idx = index
        if (!subwayLayer || idx == null) {
            c.setStations(emptyList())
            return
        }
        c.setStations((if (stopFix.value != null) idx.groups else listOfNotNull(station.value?.group)).map { g ->
            StationPin(g.id, g.name, g.lat, g.lng, g.displayLines.map { subwayLineColor(it).toArgb() })
        })
    }

    /** 열차 경로를 그리기만 함 (지도 이동·축소 없음) */
    private fun pushTrainPath() {
        val c = canvas ?: return
        val v = trainView.value ?: return
        if (v.timed != null) { c.setRoute(null, emptyList(), null); return }
        val idx = index ?: return
        // 지도 고치기로 고친 지하철 노선 모양이 있으면 그 선의 이 구간 (없으면 역을 잇는 직선)
        val shape = v.path.takeIf { it.size >= 2 }?.let { p ->
            val a = LatLng(p.first().lat, p.first().lng)
            val b = LatLng(p.last().lat, p.last().lng)
            com.eunho.tagohub.data.MapEdits.railShape(com.eunho.tagohub.data.SubwayRegion.of(a.lat, a.lng), v.lineName)?.let { rail ->
                Shapes.slice(rail, a, b, 300.0) ?: Shapes.slice(rail.reversed(), a, b, 300.0)
            }
        }
        c.setRoute(
            subwayLineColor(v.lineName).toArgb(),
            v.path.map { st -> RoutePin(idx.groupIdOf(st) ?: st.code, st.name.let(com.eunho.tagohub.data.StationName::norm), st.lat, st.lng, st.norm == v.focusNorm) },
            shape,
        )
    }

    private fun pushSelectedStation() {
        pushStations()
        canvas?.selectStation(station.value?.group?.id)
    }

    /**
     * 열차 위치 = 서울 API 의 역 + 상태(진입/도착/출발/전역출발) + 수신 시각.
     * 이전·다음 역은 행선지 방향으로 추정하고, 수신 후 지난 시간만큼 평균 속도로 다음 역 쪽으로 움직인다.
     */
    private fun pushTrains() {
        val idx = index
        val list = ArrayList<VehiclePin>()
        if (idx != null && trainsOn.value && subwayLayer && lastTrainsVisible) {
            val now = LocalDateTime.now()
            trainsByLine.values.flatten().forEach { t ->
                val cur = idx.locate(t.lineId, t.stationName) ?: return@forEach
                val dest = t.destName?.let { idx.locate(t.lineId, it) }
                val (prev, next) = idx.neighbors(t.lineId, cur, dest)
                val elapsed = t.received?.let { Duration.between(it, now).toMillis().coerceIn(0, 120_000) } ?: 0L
                // 선로(역과 역을 잇는 선) 위에 두되, 상·하행이 겹치지 않게 진행 방향 오른쪽으로 아주 조금(약 7m)만 비켜 놓음.
                // 예전에는 방향과 상관없이 대각선으로 약 35m 비켜서 노선에서 벗어나 보였음
                val ahead = next ?: dest
                val facing = when {
                    ahead != null && ahead.norm != cur.norm -> Geo.bearing(cur.lat, cur.lng, ahead.lat, ahead.lng)
                    prev != null -> Geo.bearing(prev.lat, prev.lng, cur.lat, cur.lng)
                    else -> if (t.upDown == 0) 0.0 else 180.0
                }
                fun pt(s: MetroStation, bearing: Double = facing): LatLng {
                    val (la, ln) = Geo.offset(s.lat, s.lng, bearing + 90.0, TRAIN_SIDE_M)
                    return LatLng(la, ln)
                }

                var path = listOf(pt(cur))
                var start = 0.0
                var end = 0.0
                var duration = 0L
                fun move(from: MetroStation, to: MetroStation, startAt: Double, endAt: Double, already: Long) {
                    val b = Geo.bearing(from.lat, from.lng, to.lat, to.lng)
                    path = listOf(pt(from, b), pt(to, b))
                    val travel = (Shapes.length(path) / TRAIN_SPEED * 1000).toLong().coerceIn(40_000, 600_000)
                    start = (startAt + already.toDouble() / travel).coerceAtMost(endAt)
                    end = endAt
                    duration = ((end - start) * travel).toLong().coerceAtLeast(0)
                }
                when (t.status) {
                    0 -> if (prev != null) move(prev, cur, 0.75, 0.98, elapsed)   // 진입: 현재 역 바로 앞
                    2 -> if (next != null) move(cur, next, 0.0, HOLD, elapsed)    // 출발: 다음 역으로
                    3 -> if (prev != null) move(prev, cur, 0.0, HOLD, elapsed)    // 전역출발: 현재 역으로 오는 중
                    else -> Unit                                                  // 도착: 역에 정차
                }
                val line = SeoulLines.byId[t.lineId]?.apiName ?: cur.displayLine
                list += VehiclePin(
                    id = "t:${t.lineId}:${t.trainNo}",
                    path = path,
                    startFrac = start,
                    endFrac = end,
                    durationMs = duration,
                    color = subwayLineColor(line).toArgb(),
                    routeNo = line,
                    caption = listOfNotNull(t.destName?.let { "${it}행" }, "급행".takeIf { t.express }, SeoulMappers.statusText(t.status)).joinToString(" · "),
                    kind = com.eunho.tagohub.data.VehicleKind.Metro,
                    dir = facing,
                    state = if (t.last) "막차" else null,
                    cars = listOfNotNull(com.eunho.tagohub.data.VehiclePhrases.metroCar(t.lineId, t.trainNo)),
                )
            }
        }
        if (trainsOn.value && subwayLayer && lastTrainsVisible) list += plannedPins
        if (trainsOn.value && subwayLayer) list += railPins
        trainCount.value = list.size
        canvas?.setTrains(list)
    }

    private fun pushStops() {
        val c = canvas ?: return
        if (!busLayer) {
            c.setStops(emptyList())
            return
        }
        val sel = selected.value?.stop
        val all = if (sel != null && sel.nodeId !in stops) stops.values + sel else stops.values
        // 노선을 보는 중이면 노선 정류장과 같은 정류장(같은 id, 또는 번호 체계가 달라 id 가 달라도 40m 안)은 빼고 노선 점 하나로
        val onRoute = route.value?.let { located(it) }.orEmpty()
        val routeIds = onRoute.mapTo(HashSet()) { it.nodeId }
        fun sameAsRouteStop(id: String, lat: Double, lng: Double) = id in routeIds ||
            onRoute.any { r -> kotlin.math.abs(r.lat!! - lat) < 0.0005 && kotlin.math.abs(r.lng!! - lng) < 0.0006 && Geo.meters(r.lat!!, r.lng!!, lat, lng) <= SAME_STOP_M }
        c.setStops(all.mapNotNull { s ->
            val lat = s.lat ?: return@mapNotNull null
            val lng = s.lng ?: return@mapNotNull null
            if (s.nodeId != sel?.nodeId && sameAsRouteStop(s.nodeId, lat, lng)) return@mapNotNull null
            StopPin(s.nodeId, s.name, lat, lng, s.nodeId == sel?.nodeId)
        })
    }

    // ───────────────────────── 노선 방향 (상·하행 한 방향씩) ─────────────────────────

    private fun located(d: BusDest.Route) = d.stops.value.valueOrNull().orEmpty().filter { it.lat != null && it.lng != null }

    /** 노선 선 다듬기: 큰길 옆 정류장 때문에 생긴 골목 들르기를 곧게(Shapes.despike), 곧은 길의 짧은 꺾임·떨림을 폄(Shapes.straighten). 회차·회전교차로·터미널 들르기는 남김 */
    private fun tidyShape(d: BusDest.Route, shape: List<LatLng>): List<LatLng> {
        val st = located(d)
        val named = st.map { LatLng(it.lat!!, it.lng!!) to it.name }
        // 정류장 사이 길 고치기(회차 길 등)를 먼저 끼우고 다듬음
        val fixed = com.eunho.tagohub.data.SegFixes.apply(shape, st.map { it.nodeId to LatLng(it.lat!!, it.lng!!) })
        return com.eunho.tagohub.data.Shapes.removeKnots(com.eunho.tagohub.data.Shapes.straighten(com.eunho.tagohub.data.Shapes.despike(fixed, named), named))
    }

    /** 회차 정류장 순번 (패널 목록에 회차 표시). 나눌 수 없으면 null */
    fun routeTurnOrd(d: BusDest.Route): Int? {
        val l = located(d)
        return RouteDirections.turnIndex(l)?.let { l[it].ord }
    }

    /** 방향 버튼 이름 ("○○ 방면" 의 ○○ = 그 방향 마지막 정류장). 나눌 수 없는 노선은 null */
    fun routeDirLabels(d: BusDest.Route): List<String>? {
        val l = located(d)
        val t = RouteDirections.splitIndex(l, d.routeNo) ?: return null
        return listOf(RouteDirections.label(l, t, 0).orEmpty(), RouteDirections.label(l, t, 1).orEmpty())
    }

    /** 패널 정류장 목록: 지금 방향만 (나눌 수 없으면 전체) */
    fun routeStopsInDir(d: BusDest.Route, list: List<RouteStop>): List<RouteStop> {
        val l = located(d)
        val t = RouteDirections.splitIndex(l, d.routeNo) ?: return list
        val r = RouteDirections.range(l.size, t, d.dir.value)
        val ords = l[r.first].ord..l[r.last].ord
        return list.filter { it.ord in ords }
    }

    /** "○○ 방면" 버튼: 패널 목록이 그 방향으로, 지도에서는 그 방향 선이 진하게 */
    fun setRouteDir(d: BusDest.Route, dir: Int) {
        if (d.dir.value == dir) return
        d.dir.value = dir
        pushRoute()
    }

    /** 주변 정류장이 노선 정류장과 이만큼(m) 안이면 같은 정류장으로 봄 (웹 bus.js SAME_STOP_M 과 같게) */
    private val SAME_STOP_M = 40.0

    /** 노선을 그리기만 함 (지도 이동·축소 없음). 상·하행은 나란히 띄워 그리도록 방향별 선으로 나눠 넘긴다 */
    private fun pushRoute() {
        val c = canvas ?: return
        if (mapEdit.value != null) return // 지도 고치기 중엔 고치는 선만
        pushStops()   // 노선이 바뀌면 겹치는 주변 정류장도 다시 거름
        val d = route.value
        if (d == null || d.stops.value.valueOrNull() == null) {
            c.setRoute(null, emptyList(), null)
            return
        }
        val all = located(d)
        val t = RouteDirections.splitIndex(all, d.routeNo)
        // 노선 선은 첫 정류장 ~ 끝 정류장 사이만 (기종점을 지나 차고지 쪽으로 더 그려지지 않게)
        val shape = d.shape.value?.takeIf { it.size >= 2 }?.let { s ->
            if (all.size >= 2) {
                val pts = all.map { LatLng(it.lat!!, it.lng!!) }
                val (i, j) = Shapes.routeEnds(pts, all.map { it.name })
                Shapes.trimToStops(s, pts[i], pts[j], stops = pts)
            } else s
        }
        val base = shape ?: all.map { LatLng(it.lat!!, it.lng!!) }
        val parts = if (t != null && base.size >= 2) {
            val idx = Shapes.stopIndices(base, all.map { LatLng(it.lat!!, it.lng!!) })
            val k = idx[t]
            if (k in 1 until base.lastIndex) listOf(base.subList(0, k + 1), base.subList(k, base.size)) else null
        } else null
        c.setRoute(
            busRouteColor(d.routeType).toArgb(),
            // part: 회차점까지는 0(앞 선), 그 뒤는 1(뒤 선) — 점을 자기 방향 선 위에 붙이는 데 씀
            all.mapIndexed { i, s -> RoutePin(s.nodeId, s.name, s.lat!!, s.lng!!, s.nodeId == d.focusNodeId, if (t != null && i > t) 1 else 0, fixed = com.eunho.tagohub.data.MapEdits.stop(s.nodeId) != null) },
            shape,
            parts,
            // 패널에서 고른 방향은 진하게, 반대 방향은 흐리게
            if (parts != null) d.dir.value else null,
        )
    }

    /**
     * 노선 화면 지도의 버스: GPS 를 주는 API(제주 BIS, TAGO, 서울)는 그 좌표, GPS 가 없는 API(경기 GBIS·전주시: 정류장 순번만)는
     * 버스가 마지막으로 지난 정류장 자리에 연하게, 이름표에 "정류장 기준"을 붙여 GPS 로 오해하지 않게 (웹 bus.js 와 같음).
     * 홈 지도에는 이런 버스를 그리지 않음.
     * GPS 버스는 실제 좌표를 지도 도로(국토부 표준 링크, road_links.bin) 위로 붙여 그리고, 직전 위치 → 새 위치로 움직임.
     * 노선 선을 따라가게 하지 않음 (노선 모양이 실제와 다른 곳에서 버스가 엉뚱한 길로 가 보였음). 도로가 30m 안에 없으면 받은 좌표 그대로.
     * 그대로면 멈춤, 뒤로 오는 늦은 좌표는 GpsTracker 가 거름.
     */
    /** 탄 버스 ("이 버스에 탔어요", 개발자 로그인일 때만). 위치는 이 폰 안에서만 쓰고 서버로 보내지 않음 */
    private var ride: com.eunho.tagohub.data.Ride? = null
    private var rideTrack: Triple<Any?, Any?, com.eunho.tagohub.data.RideTrack>? = null
    /** 탄 버스가 바뀔 때마다 1씩 (화면이 다시 읽게) */
    val rideTick = MutableStateFlow(0)

    fun rideOf(d: BusDest.Route) = ride?.takeIf { it.routeId == d.routeId && it.ended == null && com.eunho.tagohub.data.IdAccount.developer.value }

    fun startRide(d: BusDest.Route) {
        ride = com.eunho.tagohub.data.Ride(d.routeId, System.currentTimeMillis())
        rideTick.value++
    }

    fun stopRide() {
        ride = null
        rideTick.value++
        pushBuses()
    }

    /** 타고 있는 동안 받은 GPS 하나 */
    fun onRideFix(d: BusDest.Route, lat: Double, lng: Double, accM: Double, headingDeg: Double?, speedMps: Double) {
        val r = rideOf(d) ?: return
        val stops = d.stops.value.valueOrNull() ?: return
        val shape = d.shape.value
        val track = rideTrack?.takeIf { it.first === stops && it.second === shape }?.third
            ?: com.eunho.tagohub.data.RideTrack(stops, shape).also { rideTrack = Triple(stops, shape, it) }
        val busAt = d.buses.value.mapNotNull { b ->
            // 차량 번호가 없는 버스(임시 번호 "#…")는 정류장마다 번호가 바뀌어 따라갈 수 없음
            val no = b.vehicleNo?.takeIf { !it.startsWith("#") } ?: return@mapNotNull null
            val i = stops.indexOfFirst { if (b.ord != null) it.ord == b.ord else it.nodeId == b.nodeId }
            if (i < 0) null else no to i
        }
        r.fix(track, LatLng(lat, lng), accM, headingDeg, speedMps, System.currentTimeMillis(), busAt)
        r.ended?.let { banner.value = it; ride = null }
        rideTick.value++
        pushBuses()
    }

    private fun busCars(routeId: String?, no: String?, vehicleNo: String?) = com.eunho.tagohub.data.VehiclePhrases.busCar(routeId, no, vehicleNo)

    private fun pushBuses() {
        if (mapEdit.value != null) return // 지도 고치기 중엔 고치는 선만
        val d = route.value
        if (d == null) {
            canvas?.setBuses(emptyList())
            pushKlidBuses()
            return
        }
        val color = busRouteColor(d.routeType).toArgb()
        val now = System.currentTimeMillis()
        val stops = d.stops.value.valueOrNull().orEmpty()
        // GPS 자리를 한 번도 못 본 노선은 좌표가 있어도 정류장 자리 (배지의 "위치는 정류장 기준"과 같게)
        val byStop = !d.gpsSeen && d.buses.value.none { com.eunho.tagohub.data.BusSource.gps(it, stops) }
        val standing = HashMap<LatLng, Int>()
        canvas?.setBuses(d.buses.value.mapIndexedNotNull { n, b ->
            val id = b.vehicleNo ?: "bus$n"
            val mine = rideOf(d)?.takeIf { it.vehicleNo == b.vehicleNo && it.live(now) }
            mine?.spot?.let { s ->
                val from = mine.prevPoint ?: s.point
                return@mapIndexedNotNull VehiclePin(id, listOf(from, s.point), 0.0, 1.0, if (from == s.point) 0L else 2_000L, color, d.routeNo, busCaption(b),
                    dir = if (from == s.point) null else com.eunho.tagohub.core.Geo.bearing(from.lat, from.lng, s.point.lat, s.point.lng))
            }
            val state = b.vehicleNo?.let { d.gps[it] }
            val g = state?.track
            // GPS 좌표가 없는 버스(정류장 순번만 주는 지역, TAGO 가 정류장 좌표만 주는 버스)는 마지막으로 지난 정류장 자리에 연하게.
            // 같은 정류장에 여럿이면 조금씩 비켜 그림 (웹과 같음)
            if (byStop || state?.live != true && (b.lat == null || b.lng == null)) {
                val at = com.eunho.tagohub.ui.bus.stopPosition(b, stops) ?: return@mapIndexedNotNull null
                val k = standing[at] ?: 0
                standing[at] = k + 1
                return@mapIndexedNotNull VehiclePin(id, listOf(LatLng(at.lat + k * 0.00008, at.lng)), 1.0, 1.0, 0L, color, d.routeNo,
                    com.eunho.tagohub.ui.bus.pinCaption(com.eunho.tagohub.data.LiveBadge.vehicleNote(true, b.dataAtMs, now), b),
                    guess = com.eunho.tagohub.data.VehicleLook.aheadDir(stops, b),
                    state = if (b.ord != null && b.ord == stops.firstOrNull()?.ord) "출발 대기" else null, faint = true)
            }
            // 기관이 위치를 만든 지 1분이 넘었으면 이름표에 알리고 연하게
            val note = com.eunho.tagohub.data.LiveBadge.vehicleNote(false, b.dataAtMs, now)
            val label = com.eunho.tagohub.ui.bus.pinCaption(note, b)
            if (g == null || state?.live != true) return@mapIndexedNotNull null
            val prevRaw = g.fromRaw
            // 움직인 방향 (15m 넘게 움직였을 때만): 그 방향 도로에만 붙여 반대 차로·옆 골목에 붙지 않게
            val heading = prevRaw?.takeIf { Geo.meters(it.lat, it.lng, g.raw.lat, g.raw.lng) >= 15.0 }?.let { GpsTracker.bearingDeg(it, g.raw) }
            fun onRoad(p: LatLng) = roadLinks?.snap(p.lat, p.lng, heading) ?: roadLinks?.snap(p.lat, p.lng) ?: p
            // 늦은 만큼 앞으로 (BusAhead): 받은 위치에서 진행 방향으로, 앞 정류장은 넘지 않게. 멈춘 버스는 받은 자리
            val ahead = if (heading == null || state?.still == true) null else {
                val cap = com.eunho.tagohub.data.BusAhead.stopAhead(g.raw, heading, aheadStops(d)) ?: com.eunho.tagohub.data.BusAhead.MAX_AHEAD_M
                fun at(t: Long) = com.eunho.tagohub.data.BusAhead.aheadM(g.speedMps, g.at, g.ageMs, t, cap)
                at(now) to at(now + AHEAD_STEP_MS)
            }
            if (ahead != null && ahead.second > 0.0) {
                // 앞으로 당긴 점이 도로에서 벗어나면(굽은 길) 조금씩 덜 당겨 도로 위 점을 찾음
                fun aheadOnRoad(m: Double): LatLng {
                    for (f in doubleArrayOf(1.0, 0.66, 0.33)) {
                        val q = com.eunho.tagohub.data.BusAhead.move(g.raw, heading!!, m * f)
                        (roadLinks?.snap(q.lat, q.lng, heading) ?: if (roadLinks == null) q else null)?.let { return it }
                    }
                    return onRoad(g.raw)
                }
                val p1 = aheadOnRoad(ahead.first)
                val p2 = aheadOnRoad(ahead.second)
                // 지도는 지금 보이는 자리에서 이어서 움직임 (뒤에 있으면 짧게 미끄러져 옴)
                return@mapIndexedNotNull VehiclePin(id, listOf(p1, p2), 0.0, 1.0, if (p1 == p2) 0L else AHEAD_STEP_MS, color, d.routeNo, label, dir = heading, faint = note != null)
            }
            val to = onRoad(g.raw)
            val path = if (prevRaw != null) listOf(onRoad(prevRaw), to) else listOf(to)
            val dur = g.durMs.toDouble()
            val k = if (prevRaw == null || state?.still == true) 1.0 else ((now - g.at).toDouble() / dur).coerceIn(0.0, 1.0)
            VehiclePin(id, path, k, 1.0, ((1 - k) * dur).toLong(), color, d.routeNo, label, dir = heading, faint = note != null,
                // 기점에 서 있는 버스 (웹 bus.js 와 같음)
                state = if (b.ord == 1 && (state.still || prevRaw == null)) "출발 대기" else null)
        }.map { p -> p.copy(cars = busCars(d.routeId, d.routeNo, p.id.takeUnless { it.startsWith("bus") })) })
        pushKlidBuses()
    }

    /** 앞으로 당겨 그릴 때 한 번에 그려 둘 시간 (버스 위치를 10초마다 받으니 조금 길게) */
    private val AHEAD_STEP_MS = 12_000L

    /** 앞으로 당길 때 넘지 않을 정류장 좌표 (노선마다 한 번 만듦) */
    private var aheadStopsOf: Pair<Any?, List<LatLng>>? = null
    private fun aheadStops(d: BusDest.Route): List<LatLng> {
        val stops = d.stops.value.valueOrNull()
        aheadStopsOf?.let { (k, v) -> if (k === stops) return v }
        val v = stops.orEmpty().mapNotNull { s -> if (s.lat != null && s.lng != null) LatLng(s.lat!!, s.lng!!) else null }
        aheadStopsOf = stops to v
        return v
    }

    /** 현재 중심에서 먼 정류소부터 버려 마커 수를 제한 */
    private fun trimStops(lat: Double, lng: Double) {
        if (stops.size <= MAX_STOPS) return
        val keep = stops.values
            .sortedBy { s -> Geo.meters(lat, lng, s.lat ?: lat, s.lng ?: lng) }
            .take(MAX_STOPS)
        stops.clear()
        keep.forEach { stops[it.nodeId] = it }
    }

    /** 열린 역 패널에서 고른 노선 이름 (핀을 그 노선 역의 자리에 꽂기 위함) */
    private val stationLineName = MutableStateFlow<String?>(null)

    /**
     * 역의 핀 자리: 고른(또는 누른) 노선의 역 좌표. 환승역은 노선마다 역 위치가 다르고, 누른 자리나 역들의 평균 좌표는 실제 역이 아닌 곳일 수 있음.
     * 노선을 아직 모르면 누른 곳에서 가장 가까운 노선의 역.
     */
    private fun stationPin(st: StationDetail, lineName: String?): Pair<Double, Double> {
        val member = st.group.stationOn(lineName ?: st.preferLine, tappedPin)
        return member?.let { it.lat to it.lng } ?: (st.group.lat to st.group.lng)
    }

    /** 지도에 꽂을 핀 자리: 고른 장소 → 열린 정류장 → 열린 역. 아무것도 없으면 null */
    private fun expectedPin(p: PickedPlace?, pn: MapPanel, sel: BusDest.Stop?, st: StationDetail?, lineName: String? = null): Pair<Double, Double>? = when {
        p != null -> p.lat to p.lng
        pn == MapPanel.Stop && sel?.stop?.lat != null && sel.stop.lng != null -> tappedPin ?: (sel.stop.lat!! to sel.stop.lng!!)
        pn == MapPanel.Station && st != null -> stationPin(st, lineName)
        else -> null
    }

    init {
        // 선형이 없는 노선의 버스를 도로 위에 붙일 때 씀 (한 번만 읽음, 약 14MB)
        viewModelScope.launch { roadLinks = com.eunho.tagohub.data.RoadLinkIndex.get(getApplication()) }
        // 핀(꾹 누른 곳·고른 정류장·역)은 위 상태에서 계산해서 그림. 닫을 때 일일이 지우던 방식은 빠뜨리는 경로가 있어 아이콘이 남았음
        viewModelScope.launch {
            combine(picked, panel, selected, station, stationLineName) { p, pn, sel, st, line -> expectedPin(p, pn, sel, st, line) }
                .distinctUntilChanged()
                .collect { pos -> canvas?.setPin(pos?.first, pos?.second) }
        }
        // 열린 역에서 노선을 바꾸면(알약 누름·노선 목록이 늦게 도착) 핀도 그 노선 역으로
        viewModelScope.launch {
            station.collectLatest { st ->
                if (st == null) stationLineName.value = null
                else st.line.collect { stationLineName.value = it?.routeName }
            }
        }
        // 부가 기능 문구는 화면에 띄우지 않고 로그로만
        viewModelScope.launch { banner.collect { text -> if (text != null) android.util.Log.w("TagoMap", "알림: $text") } }
    }

    private companion object {
        /** 분류 단추 목록 최대 수와 이름표 붙이는 수 (웹 chips.js 와 같음) */
        const val CHIP_MAX = 45
        const val CHIP_LABELS = 15
        const val SEARCH_STOP_MAX = 60
        /** 노선 모양 고치기: 점 줄이기 기준(m). 작을수록 점이 많고 섬세함 */
        const val EDIT_TOL_M = 2.0
        /** 지하철 열차 모형을 선로에서 비켜 놓는 거리(m) */
        const val TRAIN_SIDE_M = 7.0
        /** 시간표 열차를 다시 놓는 간격 (그 사이는 지도가 다음 역까지 움직임) */
        const val PLANNED_REFRESH_MS = 15_000L
        /** 고속·시외버스: 다시 셈하는 간격, 버스 모양으로 그리는 축척과 대수 (그보다 멀거나 많으면 작은 점) */
        const val COACH_REFRESH_MS = 5_000L
        const val TRAIN_LABEL_ZOOM = 10.0
        const val COACH_ZOOM = 11.0
        const val COACH_MAX = 60
        val COACH_COLOR = 0xFF0F766E.toInt()
        /** 지도 버스 위치를 다시 받는 간격 (노선 버스·정류장 노선 버스·지도 범위 버스 모두). 그 사이는 늦은 만큼 앞으로 움직여 그림 */
        const val MAP_BUS_REFRESH_MS = 5_000L
        /** 막차가 기점을 떠난 뒤 버스 위치를 물어볼지 먼저 거를 때의 한 바퀴 시간(분). 노선 정류장을 받으면 실제 길이로 다시 봄 */
        const val LATE_TRIP_MIN = 180
        const val KLID_BUS_REFRESH_MS = MAP_BUS_REFRESH_MS
        /** 지도 범위 버스(초정밀 버스): 이보다 오래전에 보낸 위치는 지금 안 다니는 차의 마지막 위치라 안 그림 (2026-11-24 울산 2,675대 중 1분 안 321대, 하루 넘은 1,554대) */
        const val KLID_FRESH_MS = 3 * 60_000L
        const val MAX_KLID_BUS_PINS = 300
        /** 초정밀 자료가 끊긴 지역에서 노선마다 물을 때 (웹 app.js VIEW_BUS_ZOOM·MAP_BUS_MS 와 같은 배율·주기, 폰 화면이 작아 노선은 20개까지) */
        const val VIEW_BUS_ZOOM = 15.0
        const val VIEW_BUS_MS = 15_000L
        const val VIEW_STOPS = 24
        /** 한 번 받은 버스를 새 답 없이 보여 두는 시간 (웹 app.js BUS_KEEP_MS) */
        const val VIEW_KEEP_MS = 75_000L
        /** 이보다 새 답이면 같은 버스의 다른 답보다 먼저 */
        private const val VIEW_FRESH_MS = 30_000L
        const val VIEW_ROUTES = 20
        const val KLID_BUS_COLOR = 0xFF008577.toInt()
        const val MAX_STOPS = 400
        const val UTIC_INCIDENTS_OVERLAY = "utic_incidents"
        const val UTIC_ROAD_RISK_OVERLAY = "utic_road_risk"
        const val UTIC_SAFETY_OVERLAY = "utic_safety"
        const val ITS_CCTV_OVERLAY = "its_cctv"
        const val TRAFFIC_LIGHT_OVERLAY = "traffic_lights"
        /** 예전에 따로 있던 실시간 신호·신호 계획 레이어 (지금은 [TRAFFIC_LIGHT_OVERLAY] 하나) */
        val LEGACY_SIGNAL_OVERLAYS = setOf("live_signals", "signal_plans")

        /** 실시간 신호 교차로 가운데에서 이 거리(m) 안의 신호등 위치는 지도에서 뺌 (교차로 가운데와 합쳐진 신호등 점 사이 거리를 넉넉히 덮음) */
        const val LIVE_SIGNAL_HIDES_LIGHT_M = 70.0
        val ITS_ROAD_OVERLAY_IDS = listOf(
            "its_events",
            "its_disasters",
            "its_vsl",
            "its_vms",
            "its_safe_driving",
            "its_vds",
            "its_ice_sections",
            "ex_rest",
            "ex_toll",
            "ex_ic",
            "ex_vms",
            "ex_congest",
            "ex_burst",
            "ex_flow",
            "ex_safe",
            // 댐 방류·하천 수위·기상특보·여객선 통제 (data/AlertLayers.kt, 웹과 같은 레이어 2026-12-22)
            com.eunho.tagohub.data.AlertLayers.DAM, com.eunho.tagohub.data.AlertLayers.RIVER, com.eunho.tagohub.data.AlertLayers.WARN, com.eunho.tagohub.data.AlertLayers.FERRY,
            // 서울 실시간 교통 (TOPIS, data/SeoulTopis.kt): 도로 소통 색 선, 돌발, 따릉이 대여소
            com.eunho.tagohub.data.SeoulTopis.FLOW,
            com.eunho.tagohub.data.SeoulTopis.ACC,
            com.eunho.tagohub.data.SeoulTopis.BIKE,
            // 국도·지방도 소통 (국가교통정보센터, data/RoadFlow.kt): 확대했을 때 화면 둘레 칸만
            com.eunho.tagohub.data.RoadFlow.LAYER,
            // 주차장 (전국주차장정보표준데이터, data/Parking.kt)
            com.eunho.tagohub.data.Parking.LAYER,
            // 전기차 충전소 (한국전력, data/EvCharger.kt): 지금 충전 가능한 대수
            com.eunho.tagohub.data.EvCharger.LAYER,
            // 건물 가게 (상가정보, data/BuildingShops.kt): 건물마다 가게 수, 누르면 층별 목록
            com.eunho.tagohub.data.BuildingShops.LAYER,
        ) + com.eunho.tagohub.data.Amenity.LAYERS // 편의시설 (화장실·전동휠체어 충전기·졸음쉼터·교통약자 이동지원센터·환승센터, data/Amenity.kt)
        val STATIC_ITS_ROAD_LAYERS = setOf("its_vds", "its_ice_sections")
        const val UTIC_REFRESH_INTERVAL_MS = 60_000L
        const val UTIC_ROAD_RISK_REFRESH_MS = 30 * 60_000L
        const val UTIC_SAFETY_REFRESH_MS = 30L * 24 * 60 * 60 * 1_000
        const val UTIC_SAFETY_MAX_MARKERS = 500
        const val ITS_CCTV_REFRESH_INTERVAL_MS = 30_000L
        const val ITS_CCTV_DEBOUNCE_MS = 250L
        const val ITS_CCTV_MAX_LAT_SPAN = 1.5
        const val ITS_CCTV_MAX_LNG_SPAN = 2.0
        const val ITS_CCTV_MAX_MARKERS = 300
        /** 실시간 도로 소통 선 레이어 */
        val FLOW_LAYERS = listOf("ex_flow", com.eunho.tagohub.data.RoadFlow.LAYER, com.eunho.tagohub.data.SeoulTopis.FLOW)
        /** 1분마다 새로 받고, 못 받으면 [com.eunho.tagohub.data.LayerGot.dropMs] 뒤 지우는 레이어 */
        val DROP_LAYERS = listOf("ex_burst", "ex_congest", "its_events", com.eunho.tagohub.data.SeoulTopis.ACC, com.eunho.tagohub.data.SeoulTopis.BIKE)
        /** 공사·사고·통제와 같은 일이 겹치는 레이어 */
        val COPY_LAYERS = setOf("ex_burst", com.eunho.tagohub.data.SeoulTopis.ACC)
        /** 받은 때를 보여 줄 실시간 레이어 */
        val LIVE_LAYERS = FLOW_LAYERS + DROP_LAYERS + com.eunho.tagohub.data.AlertLayers.LAYERS + UTIC_INCIDENTS_OVERLAY + ITS_CCTV_OVERLAY + com.eunho.tagohub.data.EvCharger.LAYER
        /** 재난·통제 레이어를 새로 받는 간격 (서버가 5~10분 저장) */
        const val NATION_REFRESH_MS = 5 * 60_000L
        const val ITS_ROAD_REFRESH_INTERVAL_MS = 60_000L
        const val ITS_ROAD_MAX_LAT_SPAN = 4.0
        const val ITS_ROAD_MAX_LNG_SPAN = 4.0
        const val ITS_ROAD_MAX_PER_LAYER = 300
        const val ITS_ROAD_MAX_MARKERS = 2_000
        /** 고속도로 소통은 짧은 선이 많아서 한 화면에 이만큼까지 */
        const val ITS_ROAD_MAX_FLOW_LINES = 1_500

        /** 눌린 곳이 역(노선별 역 위치)에서 이 거리(m) 안이면, 이름이 정류장 같아도(예: "당산역.지하철2호선") 같은 자리의 정류장보다 역을 먼저 엶 */
        const val STATION_FIRST_M = 30.0
        /** "○○터미널" 지도 아이콘을 같은 이름 정류장으로 볼 거리 */
        const val COACH_STOP_M = 60.0
        const val ITS_ROAD_CACHE_MAX_FEATURES = 150
        const val ITS_ROAD_CACHE_TTL_MS = 24L * 60 * 60 * 1_000
        /** 도시철도 평균 속도 (정차 포함) m/s ≈ 40km/h */
        const val TRAIN_SPEED = 11.0
        /** 다음 역 직전에서 멈춰 다음 갱신을 기다리는 지점 */
        const val HOLD = 0.92
    }
}
