package com.eunho.tagohub.ui.timetable

import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.toLoad
import com.eunho.tagohub.data.Grade
import com.eunho.tagohub.data.Place
import com.eunho.tagohub.data.DelayNote
import com.eunho.tagohub.data.RunSummary
import com.eunho.tagohub.data.StopTime
import com.eunho.tagohub.data.TrainTransfer
import com.eunho.tagohub.data.Trip
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.time.LocalDate

/**
 * 기차·항공·고속·시외 시간표는 모두 "출발지 → 도착지 + 날짜 + 등급필터" 구조라
 * 상태와 동작을 하나로 묶었다. ViewModel 이 viewModelScope 로 인스턴스를 만든다.
 */
class TimetableController(
    private val scope: CoroutineScope,
    val placeLoader: suspend (String) -> TagoResult<List<Place>>,
    private val gradeLoader: (suspend () -> TagoResult<List<Grade>>)?,
    private val tripLoader: suspend (dep: Place, arr: Place, date: LocalDate, grade: Grade?) -> TagoResult<List<Trip>>,
    /** 기차만: 모든 역 목록 (가나다순·지역별로 고르기) */
    val browseLoader: (suspend () -> TagoResult<List<Place>>)? = null,
    /** 기차만: 환승 1회 경로 */
    private val transferLoader: (suspend (dep: Place, arr: Place, date: LocalDate, minWait: Int) -> TagoResult<List<TrainTransfer>>)? = null,
    /** 기차만: 열차별 정차역 */
    private val stopsLoader: (suspend (trip: Trip, date: LocalDate) -> TagoResult<List<StopTime>>)? = null,
    /** 기차만: 지난 7일 실제 운행(지연) */
    private val historyLoader: (suspend (trip: Trip) -> TagoResult<RunSummary>)? = null,
    /** 기차만: 지난 조회의 저장본 (같은 조회를 하면 받는 동안 먼저 보여줌) */
    private val cachedTrips: ((dep: Place, arr: Place, date: LocalDate, grade: Grade?) -> List<Trip>?)? = null,
    /** 기차만: 카드마다 지난주 도착 지연 요약 (열차번호 → 요약) */
    private val delayLoader: (suspend (trips: List<Trip>) -> TagoResult<Map<String, DelayNote>>)? = null,
    /** 선택 화면의 거리순·지역별에 쓰는 위치·시·도 표 (있으면 가나다순·거리순·지역별로 고르기) */
    val geo: com.eunho.tagohub.data.PlaceGeo? = null,
    /** 한쪽을 골랐을 때 다른 쪽에 고를 수 있는 곳의 이름들 (fixedIsDep: 고른 쪽이 출발지). 모르면 null → 전체 목록 */
    private val connectedNames: (suspend (fixed: Place, fixedIsDep: Boolean) -> List<String>?)? = null,
    /** 위와 같되 이름 대신 번호로 (고속버스: 자료마다 이름이 다름) */
    private val connectedIds: (suspend (fixed: Place, fixedIsDep: Boolean) -> Set<String>?)? = null,
) {
    /** 출발(pickDep=true)·도착을 고를 때의 목록. 다른 쪽이 이미 정해져 있으면 그곳과 이어지는 곳만 */
    suspend fun placesFor(pickDep: Boolean, q: String): TagoResult<List<Place>> {
        val base = placeLoader(q)
        val fixed = (if (pickDep) arr.value else dep.value) ?: return base
        connectedIds?.let { load ->
            val ids = runCatching { load(fixed, !pickDep) }.getOrNull() ?: return base
            return (base as? TagoResult.Success)?.let {
                // 이름으로 찾았는데 이어진 곳이 하나도 없으면 찾은 곳을 그대로 (표가 만들어진 뒤 새로 생긴 노선일 수 있음, 2026-12-27 전주역)
                val near = it.data.filter { p -> p.id in ids }
                TagoResult.Success(if (near.isEmpty() && q.isNotBlank()) it.data.filter { p -> p.id != fixed.id } else near)
            } ?: base
        }
        val loader = connectedNames ?: return base
        val names = runCatching { loader(fixed, !pickDep) }.getOrNull() ?: return base
        return (base as? TagoResult.Success)?.let { TagoResult.Success(com.eunho.tagohub.data.PlaceNames.keepConnected(it.data, names)) } ?: base
    }

    /** 다른 쪽에 맞춰 목록이 줄어드는 화면인지 (그러면 전체 둘러보기는 끔) */
    val restrictsPicker: Boolean get() = connectedNames != null || connectedIds != null

    val supportsTransfer: Boolean get() = transferLoader != null
    val supportsStops: Boolean get() = stopsLoader != null
    val supportsHistory: Boolean get() = historyLoader != null
    val dep = MutableStateFlow<Place?>(null)
    val arr = MutableStateFlow<Place?>(null)
    val date = MutableStateFlow(LocalDate.now())
    val grades = MutableStateFlow<Load<List<Grade>>>(Load.Idle)
    val grade = MutableStateFlow<Grade?>(null)
    val trips = MutableStateFlow<Load<List<Trip>>>(Load.Idle)

    /** 카드에 보여줄 지난주 도착 지연 요약 (열차번호 → 요약) */
    val delayNotes = MutableStateFlow<Map<String, DelayNote>>(emptyMap())

    /** 환승할 때 갈아타는 데 필요한 최소 시간(분) */
    val minWait = MutableStateFlow(com.eunho.tagohub.data.TrainTransfers.MIN_WAIT_MIN)

    fun setMinWait(minutes: Int) {
        if (minWait.value == minutes) return
        minWait.value = minutes
        if (transfers.value !is Load.Idle) loadTransfers()
    }

    private var delayJob: Job? = null

    private fun loadDelayNotes(list: List<Trip>) {
        val loader = delayLoader ?: return
        if (list.isEmpty()) return
        delayJob?.cancel()
        delayJob = scope.launch { (loader(list) as? TagoResult.Success)?.let { delayNotes.value = it.data } }
    }

    /** 환승 경로 (직통이 없으면 자동으로, 있으면 버튼을 눌렀을 때) */
    val transfers = MutableStateFlow<Load<List<TrainTransfer>>>(Load.Idle)

    /** 정차역을 펼친 열차: 키 → 정차역 (키는 [stopsKey]) */
    val stops = MutableStateFlow<Map<String, Load<List<StopTime>>>>(emptyMap())

    /** 지난 7일 운행을 펼친 열차: 키 → 요약 (키는 [stopsKey]) */
    val history = MutableStateFlow<Map<String, Load<RunSummary>>>(emptyMap())

    fun toggleHistory(t: Trip) {
        val loader = historyLoader ?: return
        val key = stopsKey(t)
        if (history.value.containsKey(key)) {
            history.value = history.value - key
            return
        }
        history.value = history.value + (key to Load.Loading)
        scope.launch {
            val r = loader(t).toLoad()
            if (history.value.containsKey(key)) history.value = history.value + (key to r)
        }
    }

    private var job: Job? = null
    private var transferJob: Job? = null

    fun stopsKey(t: Trip): String = "${t.depId}|${t.arrId}|${t.number}|${t.dep}"

    fun toggleStops(t: Trip) {
        val loader = stopsLoader ?: return
        val key = stopsKey(t)
        if (stops.value.containsKey(key)) {
            stops.value = stops.value - key
            return
        }
        stops.value = stops.value + (key to Load.Loading)
        scope.launch {
            val r = loader(t, date.value).toLoad()
            if (stops.value.containsKey(key)) stops.value = stops.value + (key to r)
        }
    }

    fun loadTransfers() {
        val loader = transferLoader ?: return
        val d = dep.value ?: return
        val a = arr.value ?: return
        transferJob?.cancel()
        transferJob = scope.launch {
            transfers.value = Load.Loading
            transfers.value = loader(d, a, date.value, minWait.value).toLoad()
        }
    }

    fun ensureGrades() {
        val loader = gradeLoader ?: return
        if (grades.value is Load.Ok || grades.value is Load.Loading) return
        scope.launch {
            grades.value = Load.Loading
            grades.value = loader().toLoad()
        }
    }

    /** 지도에서 누른 역·터미널·공항 이름으로 출발지(asOrigin) 또는 도착지를 채움. 못 찾으면 false */
    suspend fun jumpTo(name: String, asOrigin: Boolean): Boolean {
        val key = name.replace(Regex("\\(.*?\\)"), "")
            .replace(Regex("(국제공항|공항|종합버스터미널|고속버스터미널|시외버스터미널|버스터미널|터미널|역)"), " ").trim()
            .ifEmpty { name }
        val places = (placeLoader(key) as? com.eunho.tagohub.core.TagoResult.Success)?.data.orEmpty()
        // 이름이 비슷한 것만 (전에는 못 찾으면 목록 첫 번째를 넣어서 엉뚱한 공항·역이 출발지가 됐음)
        val p = places.firstOrNull { com.eunho.tagohub.data.PoiMatch.similar(it.name, name) || com.eunho.tagohub.data.PoiMatch.similar(it.name, key) } ?: return false
        if (asOrigin) setDep(p) else setArr(p)
        return true
    }

    fun setDep(p: Place) { dep.value = p; search() }
    fun setArr(p: Place) { arr.value = p; search() }
    fun setDate(d: LocalDate) { date.value = d; search() }
    fun setGrade(g: Grade?) { grade.value = g; search() }

    fun swap() {
        val d = dep.value
        dep.value = arr.value
        arr.value = d
        search()
    }

    fun search() {
        val d = dep.value ?: return
        val a = arr.value ?: return
        job?.cancel()
        transferJob?.cancel()
        transfers.value = Load.Idle
        stops.value = emptyMap()
        history.value = emptyMap()
        if (d.id == a.id) {
            trips.value = Load.Fail("출발지와 도착지가 같어요.")
            return
        }
        delayJob?.cancel()
        delayNotes.value = emptyMap()
        job = scope.launch {
            // 지난번에 받아 둔 같은 조회가 있으면 새로 받는 동안 먼저 보여줌 (못 받아도 그대로 둠)
            val saved = cachedTrips?.invoke(d, a, date.value, grade.value)
            trips.value = if (saved != null) Load.Ok(saved) else Load.Loading
            val r = tripLoader(d, a, date.value, grade.value).toLoad()
            if (r is Load.Ok || saved == null) trips.value = r
            (r as? Load.Ok)?.value?.let(::loadDelayNotes)
            // 직통이 하나도 없으면 환승 경로를 바로 찾아 줌
            if (r is Load.Ok && r.value.isEmpty() && grade.value == null) loadTransfers()
        }
    }
}
