package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.core.Row
import com.eunho.tagohub.core.TagoApiException
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.TagoTime
import com.eunho.tagohub.core.TagoXml
import com.eunho.tagohub.core.naturalOrder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import java.io.IOException
import java.net.SocketTimeoutException
import java.time.LocalDate
import java.time.LocalDateTime

class TagoRepository(private val api: TagoApi) {

    // ───────────────────────── 공통 ─────────────────────────

    private suspend fun <T> run(block: suspend () -> T): TagoResult<T> {
        if (!Network.hasKey) {
            return TagoResult.Error(com.eunho.tagohub.core.DevMode.msg("서비스키가 없습니다. local.properties 에 TAGO_SERVICE_KEY=... 를 추가하고 다시 빌드하세요."))
        }
        return try {
            TagoResult.Success(block())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            TagoResult.Error(message(e))
        }
    }

    private fun message(e: Throwable): String = when (e) {
        is TagoApiException -> e.message ?: "API 오류"
        is HttpStatusException -> {
            // 4xx/5xx 바디에 게이트웨이 오류 XML 이 들어있는 경우가 많다
            e.body.takeIf { it.isNotBlank() }?.let { runCatching { TagoXml.parse(it) }.exceptionOrNull()?.message } ?: "HTTP ${e.code} 오류"
        }
        is SocketTimeoutException -> "응답 시간이 초과됐습니다. 잠시 후 다시 시도하세요."
        is IOException -> "네트워크 연결을 확인하세요."
        else -> e.message ?: e.javaClass.simpleName
    }

    /** CancellationException 은 다시 던지는 runCatching */
    private suspend fun <T> attempt(block: suspend () -> T): Result<T> = try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Result.failure(e)
    }

    /**
     * 전체 페이지 수집 + 페이지 크기 폴백 래더 (TagoTransit KAC 패턴과 동일).
     * 서버가 큰 numOfRows 를 거부하면(HTTP_ERROR 04, 타임아웃 등) 한 단계 작게 재시도.
     * 키·권한 오류처럼 재시도해도 소용없는 오류는 즉시 던진다.
     */
    /**
     * TAGO 는 동시 요청이 많으면 "가용한 세션이 존재하지 않습니다"(코드 99) 로 거절한다.
     * 도착정보가 새로고침 때마다 떴다 안 떴다 하던 원인 → 동시 요청을 4개로 제한하고 99 는 잠깐 쉬었다 재시도.
     */
    private val gate = Semaphore(4)

    private suspend fun fetch(page: Int, rows: Int, call: suspend (page: Int, rows: Int) -> String): com.eunho.tagohub.core.TagoPage {
        var attempt = 0
        while (true) {
            try {
                return gate.withPermit { TagoXml.parse(call(page, rows)) }
            } catch (e: TagoApiException) {
                if (e.code != "99" || attempt >= 2) throw e
                attempt++
                delay(400L * attempt)
            }
        }
    }

    private suspend fun all(
        ladder: List<Int> = listOf(1000, 300, 100),
        maxPages: Int = 30,
        call: suspend (page: Int, rows: Int) -> String,
    ): List<Row> {
        var lastError: Exception? = null
        for (rows in ladder) {
            val first = try {
                fetch(1, rows, call)
            } catch (e: CancellationException) {
                throw e
            } catch (e: TagoApiException) {
                if (e.isFatal) throw e
                lastError = e; continue
            } catch (e: Exception) {
                lastError = e; continue
            }
            val out = first.rows.toMutableList()
            var page = 2
            while (out.size < first.totalCount && page <= maxPages) {
                val next = fetch(page, rows, call)
                if (next.rows.isEmpty()) break
                out += next.rows
                page++
            }
            return out
        }
        throw lastError ?: TagoApiException("EMPTY", "응답이 없습니다.")
    }

    private val mutex = Mutex()
    private val cache = HashMap<String, Any>()

    @Suppress("UNCHECKED_CAST")
    private suspend fun <T : Any> cached(key: String, load: suspend () -> T): T {
        mutex.withLock { cache[key]?.let { return it as T } }
        val v = load()
        mutex.withLock { cache[key] = v }
        return v
    }

    private fun search(list: List<Place>, q: String) = PlaceFilter.filter(list, q)

    // ───────────────────────── 시내버스 ─────────────────────────

    private suspend fun busCityList(): List<City> = cached("busCities") {
        all(listOf(300)) { p, n -> api.busCities(p, n) }
            .map(Mappers::city).filter { it.code.isNotBlank() }.sortedBy { it.name }
    }

    /** 버스 도시 전체 (전국 통합 검색용) */
    suspend fun allBusCities() = run { busCityList() }

    /** 도시 코드 → 이름 (지도 위치로 지역을 자동 판별할 때 표시용) */
    suspend fun busCityName(code: String): String? = try {
        busCityList().firstOrNull { it.code == code }?.name
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }

    /** 정류소명·정류소번호·노선번호 통합 검색 (병렬) */
    suspend fun searchBus(cityCode: String, q: String) = run {
        coroutineScope {
            val byName = async {
                attempt { all(listOf(100), 3) { p, n -> api.busStops(cityCode, q, null, p, n) }.map { Mappers.busStop(it, cityCode) } }
            }
            val byNo = if (q.all(Char::isDigit)) async {
                attempt { all(listOf(100), 2) { p, n -> api.busStops(cityCode, null, q, p, n) }.map { Mappers.busStop(it, cityCode) } }
            } else null
            val routes = async {
                attempt { all(listOf(100), 3) { p, n -> api.busRoutes(cityCode, q, p, n) }.map { Mappers.busRoute(it).copy(cityCode = cityCode) } }
            }
            val parts = listOfNotNull(byNo?.await(), byName.await())
            val r = routes.await()
            val failures = parts.mapNotNull { it.exceptionOrNull() } + listOfNotNull(r.exceptionOrNull())
            if (failures.size == parts.size + 1) throw failures.first()

            BusSearch(
                stops = parts.flatMap { it.getOrDefault(emptyList()) }.distinctBy { it.nodeId },
                routes = r.getOrDefault(emptyList()).distinctBy { it.routeId }
                    .sortedWith(compareBy<BusRoute, String>(naturalOrder) { it.routeNo }),
                warning = failures.firstOrNull()?.let { "일부 결과를 불러오지 못했습니다: ${message(it)}" },
            )
        }
    }

    /** 노선번호 검색만 (정류장은 내장 DB 에서 찾으므로 전국 검색 호출이 절반으로 준다) */
    suspend fun routesByNo(cityCode: String, q: String) = run {
        all(listOf(100), 3) { p, n -> api.busRoutes(cityCode, q, p, n) }
            .map { Mappers.busRoute(it).copy(cityCode = cityCode) }
            .distinctBy { it.routeId }
    }

    /** 앱 안 정류장 자료를 못 열었을 때만 씀. 자리는 약 100m 로 뭉뚱그려 보냄 */
    suspend fun busStopsNear(lat: Double, lng: Double) = run {
        val spot = RoughSpot.block(lat, lng)
        val stops = all(listOf(100), 2) { p, n -> api.busStopsNear(spot.lat, spot.lng, p, n) }.map { Mappers.busStop(it) }
        BusSearch(
            stops = stops.sortedBy { s -> if (s.lat != null && s.lng != null) Geo.meters(lat, lng, s.lat!!, s.lng!!) else Double.MAX_VALUE },
            routes = emptyList(),
            origin = lat to lng,
        )
    }

    suspend fun stopArrivals(cityCode: String, nodeId: String) = run {
        all(listOf(100), 3) { p, n -> api.busArrivals(cityCode, nodeId, p, n) }
            .map(Mappers::busArrival).let(::dropRepeated).sortedBy { it.arrSeconds ?: Int.MAX_VALUE }
    }

    suspend fun stopRoutes(cityCode: String, nodeId: String) = run {
        all(listOf(100), 3) { p, n -> api.busStopRoutes(cityCode, nodeId, p, n) }
            .map(Mappers::busRoute).distinctBy { it.routeId }
    }

    suspend fun routeInfo(cityCode: String, routeId: String) = run {
        all(listOf(10), 1) { _, _ -> api.busRouteInfo(cityCode, routeId) }.firstOrNull()?.let(Mappers::busRoute)
    }

    suspend fun routeStops(cityCode: String, routeId: String) = run {
        all(listOf(300, 100)) { p, n -> api.busRouteStops(cityCode, routeId, p, n) }
            .map(Mappers::routeStop).sortedBy { it.ord }
    }

    suspend fun busLocations(cityCode: String, routeId: String) = run {
        all(listOf(100), 3) { p, n -> api.busLocations(cityCode, routeId, p, n) }.map(Mappers::busLocation)
    }

    // ───────────────────────── 지하철 ─────────────────────────

    // 역 ID·시간표·출구는 잘 안 바뀌어서 한 번 받으면 휴대폰에 계속 저장 (앱 업데이트 때 새로 받음)

    suspend fun subwayStations(q: String): TagoResult<List<SubwayStation>> {
        // 앱 안 파일(subway_schedule.tsv) 먼저 → 휴대폰 저장 → API
        withContext(Dispatchers.IO) { SubwayScheduleFile.stations(q) }?.let { return TagoResult.Success(it) }
        withContext(Dispatchers.IO) { StaticCache.subwayStations(q) }?.let { return TagoResult.Success(it) }
        val r = run {
            all(listOf(100), 2) { p, n -> api.subwayStations(q, p, n) }
                .map(Mappers::subwayStation).filter { it.id.isNotBlank() }
        }
        if (r is TagoResult.Success) withContext(Dispatchers.IO) { StaticCache.putSubwayStations(q, r.data) }
        return r
    }

    suspend fun subwaySchedule(stationId: String, dailyType: String, upDown: String): TagoResult<List<SubwayDeparture>> {
        // 앱 안 파일(전국 시간표) 먼저 → 휴대폰 저장 → API
        withContext(Dispatchers.IO) { SubwayScheduleFile.schedule(stationId, dailyType, upDown) }?.let { return TagoResult.Success(it) }
        withContext(Dispatchers.IO) { StaticCache.schedule(stationId, dailyType, upDown) }?.let { return TagoResult.Success(it) }
        val r = run { Mappers.cleanSchedule(all(maxPages = 10) { p, n -> api.subwaySchedule(stationId, dailyType, upDown, p, n) }) }
        if (r is TagoResult.Success) withContext(Dispatchers.IO) { StaticCache.putSchedule(stationId, dailyType, upDown, r.data) }
        return r
    }

    suspend fun subwayExits(stationId: String): TagoResult<List<ExitInfo>> {
        withContext(Dispatchers.IO) { StaticCache.exits(stationId) }?.let { return TagoResult.Success(it) }
        val r = subwayExitsFromApi(stationId)
        if (r is TagoResult.Success) withContext(Dispatchers.IO) { StaticCache.putExits(stationId, r.data) }
        return r
    }

    private suspend fun subwayExitsFromApi(stationId: String) = run {
        coroutineScope {
            val b = async { attempt { all(listOf(300, 100)) { p, n -> api.subwayExitBuses(stationId, p, n) } } }
            val f = async { attempt { all(listOf(300, 100)) { p, n -> api.subwayExitFacilities(stationId, p, n) } } }
            val br = b.await()
            val fr = f.await()
            if (br.isFailure && fr.isFailure) throw br.exceptionOrNull()!!
            Mappers.exits(br.getOrDefault(emptyList()), fr.getOrDefault(emptyList()))
        }
    }

    // ───────────────────────── 기차 ─────────────────────────

    @Volatile private var trainStationCache: List<Place>? = null

    /** 시·도 17곳의 역 목록을 병렬로 받아 전국 역 검색을 만든다 (최초 1회) */
    private suspend fun trainStationList(): List<Place> {
        // 미리 만들어 둔 역 목록이 있으면 그걸 씀: 앱을 켤 때마다 국토교통부에서 받아오지 않음
        TrainStationGeo.places().takeIf { it.isNotEmpty() }?.let { return it }
        trainStationCache?.let { return it }
        val cities = all(listOf(100)) { p, n -> api.trainCities(p, n) }.map(Mappers::city)
        val results = coroutineScope {
            cities.map { c ->
                async { attempt { all(listOf(300, 100)) { p, n -> api.trainStations(c.code, p, n) }.map { Mappers.trainStation(it, c.name) } } }
            }.awaitAll()
        }
        val ok = results.mapNotNull { it.getOrNull() }
        if (ok.isEmpty()) throw results.firstNotNullOf { it.exceptionOrNull() }
        // 어느 열차도 서지 않는 역(폐지·휴지)은 고를 필요가 없으므로 뺌
        val list = ok.flatten().filter { it.id.isNotBlank() && !TrainStationGeo.isUnserved(it.id) }.distinctBy { it.id }.sortedBy { it.name }
        if (results.all { it.isSuccess }) trainStationCache = list // 일부 실패 시 다음에 다시 시도
        return list
    }

    suspend fun trainStationPlaces(q: String) = run { search(trainStationList(), q) }

    suspend fun trainKinds() = run {
        // SRT 는 KTX 에 통합되어 따로 없으므로 차종에서 뺌
        cached("trainKinds") { all(listOf(100)) { p, n -> api.trainKinds(p, n) }.map(Mappers::trainKind).filterNot { it.name.contains("SRT", ignoreCase = true) } }
    }

    suspend fun trainTrips(dep: String, arr: String, date: LocalDate, grade: String?) = run {
        // 국토교통부(TAGO) 열차 조회는 당일 열차를 주지 않거나 비는 날이 있어서, 비면 한국철도공사 시간표(앱 안)로 채움. 차종을 고른 경우는 종류를 몰라 채우지 않음
        val tago = try {
            all(listOf(300, 100), 5) { p, n -> api.trainTrips(dep, arr, TagoTime.ymd(date), grade, p, n) }
                .map(Mappers::trainTrip).map { it.copy(depId = dep, arrId = arr) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (grade != null) throw e
            emptyList<Trip>().also { if (localTrainTrips(dep, arr, date).isEmpty()) throw e }
        }
        val merged = if (grade == null && (tago.isEmpty() || date == LocalDate.now())) {
            val have = tago.map { it.number to it.dep }.toSet()
            tago + localTrainTrips(dep, arr, date).filter { (it.number to it.dep) !in have && tago.none { t -> t.number == it.number } }
        } else tago
        TrainKinds.learn(tago)
        merged.sortedBy { it.dep ?: LocalDateTime.MAX }
            .also { if (tago.isNotEmpty()) TripCache.put(TripCache.key(dep, arr, date, grade), it) }   // 다음에 같은 조회를 하면 받는 동안 먼저 보여줌
            .let { list -> val extra = TrainTimetable.extraNos(date); if (extra.isEmpty()) list else list.map { if (it.number in extra) it.copy(extra = true) else it } }
    }

    private suspend fun localTrainTrips(dep: String, arr: String, date: LocalDate): List<Trip> {
        val stations = runCatching { trainStationList() }.getOrNull() ?: return emptyList()
        val d = stations.firstOrNull { it.id == dep } ?: return emptyList()
        val a = stations.firstOrNull { it.id == arr } ?: return emptyList()
        var list = TrainTimetable.tripsBetween(d.name, a.name, date)
        // 시간표 파일에는 열차 이름이 없으니, 이름을 모르는 열차가 있으면 같은 구간의 다른 날(내일) TAGO 조회에서 번호별 이름을 배워 붙임
        if (list.any { it.kind == TrainKinds.UNKNOWN }) {
            val learned = runCatching { trainLeg(dep, arr, date.plusDays(1)) }.getOrDefault(emptyList())
            if (learned.isNotEmpty()) {
                TrainKinds.learn(learned)
                list = TrainTimetable.tripsBetween(d.name, a.name, date)
            }
        }
        return list.map { it.copy(depId = dep, arrId = arr) }
    }

    /** 길찾기 요금용: 국토교통부 답 그대로 (요금이 없는 앱 안 시간표로 채우지 않음) */
    suspend fun trainFares(dep: String, arr: String, date: LocalDate) = run {
        cached("trainFares:$dep:$arr:$date") { all(listOf(300, 100), 5) { p, n -> api.trainTrips(dep, arr, TagoTime.ymd(date), null, p, n) }.map(Mappers::trainTrip) }
    }
    /** 고속(NAEK…)·시외(NAI…) 터미널 두 곳 사이 그날 편과 요금 */
    suspend fun coachFares(dep: String, arr: String, date: LocalDate) = run {
        cached("coachFares:$dep:$arr:$date") {
            all(listOf(300, 100), 5) { p, n -> if (dep.startsWith("NAEK")) api.expTrips(dep, arr, TagoTime.ymd(date), null, p, n) else api.suburbTrips(dep, arr, TagoTime.ymd(date), null, p, n) }.map(Mappers::coachTrip)
        }
    }

    /** 마지막으로 받아 둔 같은 조회의 결과 (없으면 null) */
    fun cachedTrainTrips(dep: String, arr: String, date: LocalDate, grade: String?): List<Trip>? =
        TripCache.get(TripCache.key(dep, arr, date, grade))

    /** 전국 역 전체 (가나다순·지역별로 고르는 화면용) */
    suspend fun trainStationsAll() = run { trainStationList() }

    /** 한 구간(출발역→도착역)의 그날 직통 열차. 환승·정차역 찾기가 같은 구간을 되풀이해 부르므로 기억해 둔다 */
    private suspend fun trainLeg(dep: String, arr: String, date: LocalDate): List<Trip> = cached("trainLeg:$dep:$arr:$date") {
        all(listOf(300, 100), 5) { p, n -> api.trainTrips(dep, arr, TagoTime.ymd(date), null, p, n) }
            .map(Mappers::trainTrip).map { it.copy(depId = dep, arrId = arr) }.sortedBy { it.dep ?: LocalDateTime.MAX }
            .also { TrainKinds.learn(it) }
    }

    /** 직통이 없을 때: 주요 환승역을 거치는 환승 1회 경로 (환승역마다 두 구간을 조회해 이어 붙임) */
    suspend fun trainTransfers(dep: String, arr: String, date: LocalDate, minWait: Int = TrainTransfers.MIN_WAIT_MIN): TagoResult<List<TrainTransfer>> = run {
        val stations = trainStationList()
        // 시간표로 "출발역 다음에 서고 도착역 앞에 서는" 역만 골라 조회 (정해 둔 29곳 × 2 → 보통 10곳 안쪽).
        // 이어지는 역이 없으면 조회 없이 바로 없음. 시간표에 출발·도착역이 없을 때만 정해 둔 환승역을 씀.
        val depName = stations.firstOrNull { it.id == dep }?.name
        val arrName = stations.firstOrNull { it.id == arr }?.name
        val names = if (depName != null && arrName != null) TrainTimetable.hubsBetween(depName, arrName) else null
        val hubs = (names ?: TrainTransfers.HUBS).mapNotNull { n ->
            stations.firstOrNull { TrainTimetable.norm(it.name) == TrainTimetable.norm(n) && it.id != dep && it.id != arr }
        }
        // 같은 도시의 다른 역으로 옮겨 타기 (서울역에 내려 용산역에서 타기 등): 시간표로 이어지는 짝만, 많아야 6짝
        val moves = if (depName == null || arrName == null) emptyList() else TrainTransfers.CITY_STATIONS.flatMap { city ->
            city.flatMap { a -> city.filter { it != a }.map { b -> a to b } }
        }.filter { (a, b) ->
            TrainTimetable.norm(a) != TrainTimetable.norm(depName) && TrainTimetable.norm(b) != TrainTimetable.norm(arrName) &&
                TrainTimetable.connects(depName, a) && TrainTimetable.connects(b, arrName)
        }.mapNotNull { (a, b) ->
            val sa = stations.firstOrNull { TrainTimetable.norm(it.name) == TrainTimetable.norm(a) }
            val sb = stations.firstOrNull { TrainTimetable.norm(it.name) == TrainTimetable.norm(b) }
            if (sa == null || sb == null || sa.id == dep || sb.id == arr) null else sa to sb
        }.take(6)
        val results = coroutineScope {
            (hubs.map { h -> async { attempt { TrainTransfers.combine(trainLeg(dep, h.id, date), trainLeg(h.id, arr, date), h.name, minWait) } } } +
                moves.map { (a, b) -> async { attempt { TrainTransfers.combine(trainLeg(dep, a.id, date), trainLeg(b.id, arr, date), a.name, maxOf(minWait, TrainTransfers.MOVE_MIN), b.name) } } }).awaitAll()
        }
        if (results.isNotEmpty() && results.all { it.isFailure }) throw results.first().exceptionOrNull()!!
        TrainTransfers.select(results.mapNotNull { it.getOrNull() }.flatten())
    }

    /**
     * 한 열차의 정차역 (출발역~도착역, 시각순). 한국철도공사 열차시간표·운행기록(assets)에서 바로 찾으므로 인터넷이 필요 없고 빠르다.
     * 시간표에 없는 열차만 못 찾음.
     */
    suspend fun trainStops(trip: Trip, date: LocalDate): TagoResult<List<StopTime>> = run {
        TrainTimetable.stopsFor(trip, date) ?: error("이 열차의 정차역을 시간표에서 찾지 못했습니다.")
    }

    /**
     * 지난 7일(어제까지) 이 열차의 실제 운행: 날짜별 출발·도착 지연. 한국철도공사 여객열차 운행정보(호출 1번).
     * 계획 시각은 조회한 열차 카드의 시각을 씀.
     */
    suspend fun trainHistory(trip: Trip): TagoResult<RunSummary> = run {
        val no = trip.number ?: error("열차번호를 알 수 없습니다.")
        val today = LocalDate.now()
        RunHistory.summarize(KorailRunClient.history(no, today.minusDays(7), today.minusDays(1)), trip)
    }

    /**
     * 카드마다 보여줄 "지난주 도착 지연" 요약: 도착역 한 곳의 지난 7일 운행기록을 한 번에(2~3쪽) 받아 열차별로 계산.
     * 같은 도착역·같은 날이면 기억해 둔 걸 씀. 열차번호 → 요약
     */
    suspend fun trainDelayNotes(trips: List<Trip>): TagoResult<Map<String, DelayNote>> = run {
        val station = trips.firstOrNull()?.arrName ?: return@run emptyMap()
        val today = LocalDate.now()
        val rows = cached("arrRows:$station:$today") { KorailRunClient.arrivalsAt(station, today.minusDays(7), today.minusDays(1)) }
        RunHistory.delayNotes(rows, trips)
    }

    // ───────────────────────── 항공 ─────────────────────────

    suspend fun airlines() = run {
        cached("airlines") { all(listOf(100)) { p, n -> api.airlines(p, n) }.map(Mappers::airline) }
    }

    suspend fun flights(dep: String, arr: String, date: LocalDate, airline: String?) = run {
        all(listOf(300, 100), 5) { p, n -> api.flights(dep, arr, TagoTime.ymd(date), airline, p, n) }
            .map(Mappers::flight).sortedBy { it.dep ?: LocalDateTime.MAX }
    }

    // ───────────────────────── 고속버스 ─────────────────────────

    /** 국토교통부 목록 + 앱 파일. 목록을 못 받아도 앱 파일의 터미널로 (받은 것만 저장해 둠) */
    private suspend fun expTerminals(): List<Place> {
        val live = attempt { cached("expTerminals") { all { p, n -> api.expTerminals(null, p, n) }.map(Mappers::terminal).filter { it.id.isNotBlank() && CoachGroups.real(it) } } }
        return CoachTerminalGeo.withLocal(live.getOrDefault(emptyList()), true).ifEmpty { live.getOrThrow() }
    }

    /** 같은 고속버스 터미널의 번호 모두 (목록을 못 받으면 그 번호 하나) */
    suspend fun expTerminalIds(id: String): List<String> = attempt { expTerminals() }.map { CoachGroups.ids(it, id) }.getOrDefault(listOf(id))

    /** 번호 짝을 모두 물어 합침. 모두 실패해야 실패 (하나라도 받으면 그것으로) */
    private suspend fun tripsOfPairs(dep: List<String>, arr: List<String>, load: suspend (String, String) -> List<Trip>): List<Trip> {
        val got = coroutineScope { CoachGroups.pairs(dep, arr).map { (d, a) -> async { attempt { load(d, a).map { it.copy(depId = d, arrId = a) } } } }.awaitAll() }
        val ok = got.mapNotNull { it.getOrNull() }
        if (ok.isEmpty()) got.firstOrNull()?.exceptionOrNull()?.let { throw it }
        return CoachGroups.mergeTrips(ok)
    }

    suspend fun expTerminalPlaces(q: String) = run {
        val list = expTerminals()
        // 전체 목록이 비어 오면 서버 검색으로 폴백
        if (list.isEmpty() && q.isNotBlank()) {
            CoachGroups.merge(all(listOf(100)) { p, n -> api.expTerminals(q, p, n) }.map(Mappers::terminal))
        } else search(CoachGroups.merge(list), q)
    }

    suspend fun expGrades() = run {
        cached("expGrades") { all(listOf(100)) { p, n -> api.expGrades(p, n) }.map(Mappers::grade) }
    }

    suspend fun expTrips(dep: String, arr: String, date: LocalDate, grade: String?, depName: String = "", arrName: String = ""): TagoResult<List<Trip>> {
        val from = expTerminalIds(dep)
        val to = expTerminalIds(arr)
        return weekdayIfEmpty(run {
            tripsOfPairs(from, to) { d, a -> all(listOf(300, 100), 5) { p, n -> api.expTrips(d, a, TagoTime.ymd(date), grade, p, n) }.map(Mappers::coachTrip) }
        }, from, to, date, grade, depName, arrName, suburb = false)
    }

    /**
     * 국토교통부 고속·시외 시간표가 0편(또는 실패)이면 국가교통DB 평일 기준 시간표 (CoachWeekday).
     * 시외는 당일만·고속은 3일만 주고, 전주시외 출발편처럼 아예 빠진 터미널도 있음 (2026-12-08 확인). 등급을 고른 때는 쓰지 않음
     */
    private suspend fun weekdayIfEmpty(r: TagoResult<List<Trip>>, dep: List<String>, arr: List<String>, date: LocalDate, grade: String?, depName: String, arrName: String, suburb: Boolean): TagoResult<List<Trip>> {
        if (grade != null || (r is TagoResult.Success && r.data.isNotEmpty())) return r
        val db = withContext(Dispatchers.IO) { runCatching { CoachWeekday.db() }.getOrNull() } ?: return r
        val wk = CoachWeekday.trips(db, dep, arr, depName, arrName, date, CoachWeekday.notice(date, LocalDate.now(java.time.ZoneId.of("Asia/Seoul")), suburb, failed = r !is TagoResult.Success), missed = r !is TagoResult.Success)
        return if (wk.isEmpty()) r else TagoResult.Success(wk)
    }

    // ───────────────────────── 시외버스 ─────────────────────────

    suspend fun suburbTerminalPlaces(q: String) = run {
        val live = attempt { cached("suburbTerminals") { all { p, n -> api.suburbTerminals(null, p, n) }.map(Mappers::terminal).filter { it.id.isNotBlank() } } }
        val list = CoachTerminalGeo.withLocal(live.getOrDefault(emptyList()), false).ifEmpty { live.getOrThrow() }
        if (list.isEmpty() && q.isNotBlank()) {
            all(listOf(100)) { p, n -> api.suburbTerminals(q, p, n) }.map(Mappers::terminal)
        } else search(list, q)
    }

    suspend fun suburbGrades() = run {
        cached("suburbGrades") { all(listOf(100)) { p, n -> api.suburbGrades(p, n) }.map(Mappers::grade) }
    }

    suspend fun suburbTrips(dep: String, arr: String, date: LocalDate, grade: String?, depName: String = "", arrName: String = "") =
        weekdayIfEmpty(run {
            // NAG… 는 국토교통부 목록에 없는 정류소라 물을 수 없음 (평일 기준표로)
            if (listOf(dep, arr).any { it.startsWith("NAG") }) emptyList()
            else all(listOf(300, 100), 5) { p, n -> api.suburbTrips(dep, arr, TagoTime.ymd(date), grade, p, n) }
                .map(Mappers::coachTrip).sortedBy { it.dep ?: LocalDateTime.MAX }
        }, listOf(dep), listOf(arr), date, grade.takeIf { listOf(dep, arr).none { it.startsWith("NAG") } }, depName, arrName, suburb = true)   // NAG 는 평일표뿐이라 등급을 골라도 보여 줌

    // ───────────────────────── 고속버스 실시간 도착 ─────────────────────────

    private suspend fun expArrTerminals(): List<Place> = cached("expArrTerminals") {
        named(all { p, n -> api.expArrTerminals(null, p, n) }.map(Mappers::expArrTerminal).filter { it.id.isNotBlank() })
    }

    /** 실시간 자료의 줄인 이름(서울호남·세종TR)을 시간표 이름(센트럴시티(서울)·세종터미널)으로. 번호는 시간표 번호의 뒤 세 자리 */
    private suspend fun named(list: List<Place>): List<Place> {
        val names = attempt { expTerminals() }.getOrNull().orEmpty().associate { it.id to it.name }
        return list.map { p -> names["NAEK" + p.id]?.let { p.copy(name = it) } ?: p }
    }

    /** 이 탭의 번호는 세 자리라 이름만으로 묶음 */
    private fun sameName(list: List<Place>, id: String): List<String> {
        val name = list.firstOrNull { it.id == id }?.name ?: return listOf(id)
        return (listOf(id) + list.filter { it.name == name }.map { it.id }).distinct()
    }

    private suspend fun expArrDest(depCode: String): List<Place> = cached("expArrDest:$depCode") {
        named(all(listOf(300, 100)) { p, n -> api.expArrDestinations(depCode, p, n) }.map(Mappers::expArrTerminal))
    }

    /** 같은 이름의 출발 번호마다 가는 곳 (모두 실패해야 실패) */
    private suspend fun expArrDests(depCode: String): Map<String, List<Place>> {
        val ids = sameName(expArrTerminals(), depCode)
        val got = coroutineScope { ids.map { d -> async { d to attempt { expArrDest(d) } } }.awaitAll() }
        if (got.none { it.second.isSuccess }) got.first().second.getOrThrow()
        return got.mapNotNull { (d, r) -> r.getOrNull()?.let { d to it } }.toMap()
    }

    suspend fun expArrDepPlaces(q: String) = run {
        val list = expArrTerminals()
        if (list.isEmpty() && q.isNotBlank()) {
            all(listOf(100)) { p, n -> api.expArrTerminals(q, p, n) }.map(Mappers::expArrTerminal).distinctBy { it.name }
        } else search(list.distinctBy { it.name }, q)
    }

    suspend fun expArrDestPlaces(depCode: String, q: String) = run {
        search(expArrDests(depCode).values.flatten().distinctBy { it.name }.sortedBy { it.id }, q)
    }

    /**
     * 고속버스: 출발 터미널에서 가는 도착 터미널 번호들 (모르면 null). 실시간 자료의 노선과 평일 기준표의 노선을 합침.
     * 이름으로 맞추지 않음: 실시간 자료는 센트럴시티를 "서울호남"이라 해서 호남 쪽에서 센트럴시티를 고를 수 없었음 (2026-12-27)
     */
    suspend fun expDestinationIds(id: String): Set<String>? {
        val list = attempt { expTerminals() }.getOrNull() ?: return null
        val ids = CoachGroups.ids(list, id)
        val table = withContext(Dispatchers.IO) { runCatching { CoachWeekday.db() }.getOrNull() }?.let { CoachWeekday.reachable(it, ids) }
        // 번호 하나라도 못 받았으면 실시간 쪽은 모르는 것으로 (받은 것만으로 거르면 가는 곳이 빠져 보임)
        val live = attempt { coroutineScope { ids.map { d -> async { expArrDest(d.takeLast(3)) } }.awaitAll() }.flatten().map { "NAEK" + it.id } }.getOrNull()
        if (live == null && table == null) return null
        return CoachGroups.expand(list, live.orEmpty().toSet() + table.orEmpty()).takeIf { it.isNotEmpty() }
    }

    suspend fun expArrivals(depCode: String, arrCode: String) = run {
        all(listOf(100), 5) { p, n -> api.expArrivals(depCode, arrCode, p, n) }
            .map(Mappers::expArrival).sortedWith(Mappers.expArrivalOrder)
    }

    /** 같은 이름의 번호를 모두 물은 것: 그 번호에서 실제로 가는 짝만 (모두 실패해야 실패) */
    suspend fun expArrivalsAll(depCode: String, arrCode: String): TagoResult<List<ExpArrival>> = run {
        val dests = expArrDests(depCode)
        val name = dests.values.flatten().firstOrNull { it.id == arrCode }?.name
        val pairs = dests.flatMap { (d, l) -> l.filter { it.id == arrCode || it.name == name }.map { d to it.id } }.distinct().ifEmpty { listOf(depCode to arrCode) }
        val got = coroutineScope {
            pairs.map { (d, a) -> async { attempt { all(listOf(100), 5) { p, n -> api.expArrivals(d, a, p, n) }.map(Mappers::expArrival) } } }.awaitAll()
        }
        if (got.none { it.isSuccess }) got.first().getOrThrow()
        got.mapNotNull { it.getOrNull() }.flatten().distinct().sortedWith(Mappers.expArrivalOrder)
    }
}
