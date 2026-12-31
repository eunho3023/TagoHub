package com.eunho.tagohub.ui.subway

import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.toLoad
import com.eunho.tagohub.data.ExitInfo
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.KricRouteStation
import com.eunho.tagohub.data.KricSubwayCodes
import com.eunho.tagohub.data.KricSubwayRepository
import com.eunho.tagohub.data.KricStopTime
import com.eunho.tagohub.data.KricSubwayRegion
import com.eunho.tagohub.data.KricTrainStop
import com.eunho.tagohub.data.MetroStation
import com.eunho.tagohub.data.SeoulSubwayRepository
import com.eunho.tagohub.data.StationGroup
import com.eunho.tagohub.data.StationFacility
import com.eunho.tagohub.data.StationFacilityIndex
import com.eunho.tagohub.data.StationName
import com.eunho.tagohub.data.SubwayArrival
import com.eunho.tagohub.data.SubwayDeparture
import com.eunho.tagohub.data.SubwayStation
import com.eunho.tagohub.data.TagoRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDateTime
import java.time.LocalTime

internal fun matchTagoStations(
    group: StationGroup,
    candidates: List<SubwayStation>,
    expectedCodes: (MetroStation) -> KricSubwayCodes?,
): List<SubwayStation> {
    val sameName = candidates.filter { StationName.norm(it.name) == StationName.norm(group.name) }
    return sameName.filter { candidate ->
        group.stations.any { metro ->
            if (!StationName.sameLine(candidate.routeName, metro.line) &&
                !StationName.sameLine(candidate.routeName, metro.displayLine)
            ) {
                false
            } else {
                val officialCodes = expectedCodes(metro)
                officialCodes == null || officialCodes in KricSubwayCodes.candidates(candidate.id)
            }
        }
    }.distinctBy { it.id }
}

enum class DayType(val code: String, val kricCode: String, val label: String) {
    Weekday("01", "8", "평일"), Saturday("02", "7", "토요일"), Sunday("03", "9", "일요일·공휴일");

    companion object {
        /** 공휴일이면 일요일·공휴일 ([com.eunho.tagohub.data.Holidays]). 새벽 3시 전 막차까지는 전날 운행이라 전날 요일 (웹 core.js serviceDay 와 같음) */
        fun today(now: LocalDateTime = LocalDateTime.now()): DayType = when (com.eunho.tagohub.data.Holidays.scheduleDay(now.toLocalDate().minusDays(if (now.hour < 3) 1L else 0L))) {
            DayOfWeek.SATURDAY -> Saturday
            DayOfWeek.SUNDAY -> Sunday
            else -> Weekday
        }
    }
}

enum class StationTab(val label: String) {
    Live("실시간"), Timetable("시간표"), Info("역 정보")
}

enum class StationInfoTab(val label: String) {
    Exits("출구"), Facilities("편의시설"), Route("노선도"), Congestion("혼잡도")
}

enum class SubwayTimetableSource { Tago, Kric }

/** 지도에서 역을 눌렀을 때의 상세 상태 (역 하나당 인스턴스 하나) */
class StationDetail(val group: StationGroup) {
    val realtime: Boolean = group.seoulLineIds.isNotEmpty()

    val tab = MutableStateFlow(StationTab.Live)
    val infoTab = MutableStateFlow(StationInfoTab.Exits)

    // 실시간 도착 (서울 API)
    val arrivals = MutableStateFlow<Load<List<SubwayArrival>>>(Load.Loading)
    /** 마지막으로 받은 때 (밀리초)와 그 뒤 새로 받지 못했는지 */
    val arrivalsAt = MutableStateFlow<Long?>(null)
    /** 서울시가 그 도착 자료를 만든 때 (밀리초, 가장 새 열차 기준). 배지에 씀 (웹과 같음) */
    val arrivalsMade = MutableStateFlow<Long?>(null)
    val arrivalsFailed = MutableStateFlow(false)

    // TAGO 역별 시간표·출구, KRIC 열차별 시간표·노선정보: 노선마다 역 ID 가 달라 노선 선택이 필요
    val tagoLines = MutableStateFlow<Load<List<SubwayStation>>>(Load.Loading)
    val line = MutableStateFlow<SubwayStation?>(null)
    val dayType = MutableStateFlow(DayType.today())
    val upDown = MutableStateFlow("U")
    val schedule = MutableStateFlow<Load<List<SubwayDeparture>>>(Load.Idle)
    /**
     * 이 역(노선)은 토요일 시간표가 따로 없음 → 요일을 "평일 / 토요일·휴일" 둘로 보이고 토요일엔 휴일 시간표.
     * 국토교통부 지하철 시간표는 서울교통공사·코레일 수도권 전철·인천 등의 토요일 칸을 비워 줌 (평일·휴일 두 가지로 다님).
     * 토요일이 따로 있는 부산 도시철도·우이신설 등은 평일·토요일·일요일 셋 그대로 (사용자 요청 2026-12-16)
     */
    val noSaturday = MutableStateFlow(false)
    val timetableSource = MutableStateFlow(SubwayTimetableSource.Tago)
    val kricTimetable = MutableStateFlow<Load<List<KricTrainStop>>>(Load.Idle)
    val kricRoute = MutableStateFlow<Load<List<KricRouteStation>>>(Load.Idle)

    /** 열차별 시각표에서 정차역을 펼친 열차: 열차번호 → 정차역 */
    val kricStops = MutableStateFlow<Map<String, Load<List<KricStopTime>>>>(emptyMap())
    val kricCodes = MutableStateFlow<KricSubwayCodes?>(null)
    val exits = MutableStateFlow<Load<List<ExitInfo>>>(Load.Idle)
    val facilities = MutableStateFlow<List<StationFacility>>(emptyList())

    /** 지도에서 이 노선의 역을 눌러 열었으면 노선 목록이 오면 이 노선을 먼저 고름 (환승역에서 누른 노선 그대로) */
    @Volatile var preferLine: String? = null

    internal var scheduleJob: Job? = null
    internal var kricTimetableJob: Job? = null
    internal var kricRouteJob: Job? = null
    internal var exitsJob: Job? = null
}

/**
 * 역 상세 동작. 지도 탭과 지하철 탭이 같이 쓴다.
 * 역별 시간표·출구는 TAGO, 열차별 시각·노선정보는 KRIC, 실시간 도착은 서울 API.
 */
class StationDetailController(
    private val scope: CoroutineScope,
    private val tago: TagoRepository,
    private val seoul: SeoulSubwayRepository,
    private val kric: KricSubwayRepository = Graph.kricSubway,
) {
    @Volatile
    private var facilityIndex = StationFacilityIndex.parseTsv("")

    fun setFacilityIndex(index: StationFacilityIndex) {
        facilityIndex = index
    }

    fun open(group: StationGroup): StationDetail {
        val d = StationDetail(group)
        d.facilities.value = facilityIndex.forStation(group)
        scope.launch { loadTagoLines(d) }
        return d
    }

    /** 화면에 떠 있는 동안 20초마다 (LaunchedEffect 에서 호출) */
    suspend fun runArrivals(d: StationDetail) {
        if (!d.realtime) {
            d.arrivals.value = Load.Ok(emptyList())
            return
        }
        var fails = 0
        while (true) {
            com.eunho.tagohub.core.AppState.awaitMapVisible()
            val fetched = seoul.arrivals(d.group)
            fails = if (fetched is TagoResult.Success) 0 else fails + 1
            // 새로고침해도 남은 시간이 거꾸로 늘지 않게
            val r = if (fetched is TagoResult.Success) TagoResult.Success(com.eunho.tagohub.data.ArrivalSmoothing.subway((d.arrivals.value as? Load.Ok)?.value, fetched.data, java.time.LocalDateTime.now())) else fetched
            // 받아 둔 도착은 2분까지만: 더 묵으면 지나간 열차가 "곧 도착"으로 남음 (웹과 같음, 2026-12-30)
            val old = d.arrivalsAt.value?.let { com.eunho.tagohub.data.LiveBadge.late(it, System.currentTimeMillis()) } != false
            if (r is TagoResult.Success || old || d.arrivals.value !is Load.Ok) d.arrivals.value = r.toLoad()
            if (r is TagoResult.Success) d.arrivalsAt.value = System.currentTimeMillis()
            if (fetched is TagoResult.Success) d.arrivalsMade.value = com.eunho.tagohub.data.LiveBadge.dataTime(
                System.currentTimeMillis(), fetched.data.map { it.received?.atZone(java.time.ZoneId.of("Asia/Seoul"))?.toInstant()?.toEpochMilli() },
            )
            d.arrivalsFailed.value = r !is TagoResult.Success
            // 못 받으면 2·4·6초 뒤 다시(받아 둔 도착은 그대로), 다른 앱에 갔다 오면 바로
            com.eunho.tagohub.core.AppState.pause(com.eunho.tagohub.core.AppState.retryMs(fails, 20_000), map = true)
        }
    }

    /**
     * 표준데이터 역 ↔ TAGO 지하철역 연결. 동명이역은 공식 KRIC 역 코드로 구분한다.
     */
    private suspend fun loadTagoLines(d: StationDetail) {
        val r = tago.subwayStations(d.group.name)
        if (r is TagoResult.Error) {
            d.tagoLines.value = Load.Fail(r.message)
            return
        }
        val list = matchTagoStations(d.group, (r as TagoResult.Success).data) { metro ->
            val regionCode = KricSubwayRegion.fromOperator(metro.operator) ?: return@matchTagoStations null
            kric.stationCodes(
                stationName = metro.name,
                lineNames = listOf(metro.line, metro.displayLine),
                operatorNames = listOf(metro.operator),
                regionCode = regionCode,
            )
        }
        d.tagoLines.value = Load.Ok(list)
        val preferred = d.preferLine?.let { p -> list.firstOrNull { com.eunho.tagohub.data.StationName.sameLine(it.routeName, p) } }
        (preferred ?: list.firstOrNull())?.let { selectLine(d, it) }
    }

    fun setTab(d: StationDetail, t: StationTab) {
        d.tab.value = t
        if (t == StationTab.Info) setInfoTab(d, d.infoTab.value)
        if (t == StationTab.Timetable && d.timetableSource.value == SubwayTimetableSource.Kric &&
            d.kricTimetable.value !is Load.Ok
        ) loadKricTimetable(d)
    }

    fun setInfoTab(d: StationDetail, t: StationInfoTab) {
        d.infoTab.value = t
        when (t) {
            StationInfoTab.Exits -> if (d.exits.value !is Load.Ok) loadExits(d)
            StationInfoTab.Route -> if (d.kricRoute.value !is Load.Ok) loadKricRoute(d)
            StationInfoTab.Facilities, StationInfoTab.Congestion -> Unit
        }
    }

    fun selectLine(d: StationDetail, s: SubwayStation) {
        d.line.value = s
        d.exits.value = Load.Idle
        d.kricTimetableJob?.cancel()
        d.kricRouteJob?.cancel()
        d.kricTimetable.value = Load.Idle
        d.kricStops.value = emptyMap()
        d.kricRoute.value = Load.Idle
        d.kricCodes.value = null
        loadSchedule(d)
        if (d.timetableSource.value == SubwayTimetableSource.Kric) loadKricTimetable(d)
        if (d.tab.value == StationTab.Info && d.infoTab.value == StationInfoTab.Route) loadKricRoute(d)
        if (d.tab.value == StationTab.Info && d.infoTab.value == StationInfoTab.Exits) loadExits(d)
    }

    fun setDay(d: StationDetail, t: DayType) {
        d.dayType.value = t
        d.kricStops.value = emptyMap()
        if (d.timetableSource.value == SubwayTimetableSource.Kric) loadKricTimetable(d) else loadSchedule(d)
    }
    fun setUpDown(d: StationDetail, v: String) { d.upDown.value = v; loadSchedule(d) }

    fun setTimetableSource(d: StationDetail, source: SubwayTimetableSource) {
        d.timetableSource.value = source
        if (source == SubwayTimetableSource.Kric) loadKricTimetable(d) else loadSchedule(d)
    }

    fun loadSchedule(d: StationDetail) {
        val s = d.line.value ?: return
        d.scheduleJob?.cancel()
        d.scheduleJob = scope.launch {
            d.schedule.value = Load.Loading
            // 토요일 칸이 양방향 모두 비고 휴일 칸은 있으면 "토요일·휴일" 하나로 (역 id 가 노선마다 달라 노선을 고를 때마다 봄)
            val satEmpty = listOf("U", "D").all { ud -> (tago.subwaySchedule(s.id, DayType.Saturday.code, ud) as? TagoResult.Success)?.data?.isEmpty() == true }
            val holiAny = satEmpty && listOf("U", "D").any { ud -> (tago.subwaySchedule(s.id, DayType.Sunday.code, ud) as? TagoResult.Success)?.data?.isNotEmpty() == true }
            d.noSaturday.value = satEmpty && holiAny
            val day = if (d.noSaturday.value && d.dayType.value == DayType.Saturday) DayType.Sunday else d.dayType.value
            d.schedule.value = tago.subwaySchedule(s.id, day.code, d.upDown.value).toLoad()
        }
    }

    fun loadKricTimetable(d: StationDetail) {
        d.kricTimetableJob?.cancel()
        val s = d.line.value ?: return
        val regionCode = kricRegionCode(d, s)
        if (regionCode == null) {
            d.kricTimetable.value = Load.Fail("이 운영기관의 KRIC 광역권 코드를 찾지 못했어요.")
            return
        }
        d.kricTimetableJob = scope.launch {
            d.kricTimetable.value = Load.Loading
            val route = kric.routeForStation(s, regionCode, kricStationCodes(d, s, regionCode))
            d.kricTimetable.value = when (route) {
                is TagoResult.Error -> route.toLoad()
                is TagoResult.Success -> {
                    d.kricCodes.value = route.data.codes
                    kric.timetable(route.data.codes, d.dayType.value.kricCode).toLoad()
                }
            }
        }
    }

    /** 열차별 시각표의 "정차역 보기": 누르면 그 열차가 서는 역을 시각과 함께 펼치고, 다시 누르면 접음 */
    fun toggleKricStops(d: StationDetail, trainNo: String) {
        if (d.kricStops.value.containsKey(trainNo)) {
            d.kricStops.value = d.kricStops.value - trainNo
            return
        }
        d.kricStops.value = d.kricStops.value + (trainNo to Load.Loading)
        val s = d.line.value
        val regionCode = s?.let { kricRegionCode(d, it) }
        scope.launch {
            val r: Load<List<KricStopTime>> = if (s == null || regionCode == null) Load.Fail("이 노선의 KRIC 정보를 찾지 못했어요.") else {
                when (val route = kric.routeForStation(s, regionCode, kricStationCodes(d, s, regionCode))) {
                    is TagoResult.Error -> route.toLoad()
                    is TagoResult.Success -> kric.trainStops(route.data.codes, d.dayType.value.kricCode, trainNo, route.data.stations).toLoad()
                }
            }
            if (d.kricStops.value.containsKey(trainNo)) d.kricStops.value = d.kricStops.value + (trainNo to r)
        }
    }

    fun loadKricRoute(d: StationDetail) {
        if (d.kricRoute.value is Load.Loading) return
        d.kricRouteJob?.cancel()
        val s = d.line.value ?: return
        val regionCode = kricRegionCode(d, s)
        if (regionCode == null) {
            d.kricRoute.value = Load.Fail("이 운영기관의 KRIC 광역권 코드를 찾지 못했어요.")
            return
        }
        d.kricRoute.value = Load.Loading
        d.kricRouteJob = scope.launch {
            d.kricRoute.value = when (val result =
                kric.routeForStation(s, regionCode, kricStationCodes(d, s, regionCode))
            ) {
                is TagoResult.Error -> result.toLoad()
                is TagoResult.Success -> {
                    d.kricCodes.value = result.data.codes
                    Load.Ok(result.data.stations)
                }
            }
        }
    }

    private fun kricRegionCode(d: StationDetail, station: SubwayStation): String? {
        val metro = d.group.stations.firstOrNull {
            StationName.sameLine(station.routeName, it.displayLine) ||
                StationName.sameLine(station.routeName, it.line)
        } ?: d.group.stations.firstOrNull()
        return metro?.let { KricSubwayRegion.fromOperator(it.operator) }
    }

    private fun kricStationCodes(d: StationDetail, station: SubwayStation, regionCode: String): KricSubwayCodes? {
        val matchingStations = d.group.stations.filter {
            StationName.sameLine(station.routeName, it.displayLine) ||
                StationName.sameLine(station.routeName, it.line)
        }.ifEmpty { d.group.stations }
        val lineNames = buildSet {
            add(station.routeName)
            matchingStations.forEach {
                add(it.line)
                add(it.displayLine)
            }
        }
        return kric.stationCodes(
            stationName = station.name,
            lineNames = lineNames,
            operatorNames = matchingStations.map { it.operator }.distinct(),
            regionCode = regionCode,
        )
    }

    fun loadExits(d: StationDetail) {
        val s = d.line.value ?: return
        d.exitsJob?.cancel()
        d.exitsJob = scope.launch {
            d.exits.value = Load.Loading
            d.exits.value = tago.subwayExits(s.id).toLoad()
        }
    }
}
