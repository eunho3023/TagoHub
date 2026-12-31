package com.eunho.tagohub.data

import android.util.Log
import com.eunho.tagohub.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

data class Place2(val name: String, val address: String?, val lat: Double, val lng: Double,
    val category: String? = null, val phone: String? = null, val url: String? = null, val distance: Int? = null,
    /** 상가정보 건물관리번호·건물 이름 (같은 건물 가게를 물을 때, [PublicGeo.building]) */
    val bldg: String? = null, val building: String? = null)

/**
 * 장소 이름 검색: 공공기관 [PublicGeo] (국토교통부 브이월드, 타볼까 서버를 거침).
 * 서버에 못 물으면 빈 결과 → 길찾기는 정류장 이름으로만 목적지를 고른다.
 */
object PlaceSearch {
    val available: Boolean get() = PublicGeo.on()

    suspend fun search(query: String, near: LatLng?): List<Place2> =
        searchResult(query, near).getOrElse {
            Log.w("TagoMap", "장소 검색 실패: ${it.message}")
            emptyList()
        }

    suspend fun searchResult(query: String, near: LatLng?): Result<List<Place2>> = withContext(Dispatchers.IO) {
        if (query.isBlank()) return@withContext Result.success(emptyList())
        if (!PublicGeo.on()) return@withContext Result.failure(IllegalStateException("장소 검색 서버 주소가 설정되지 않았습니다."))
        PublicGeo.places(query, near)?.let { Result.success(it) } ?: Result.failure(IOException("장소 검색 서버에 연결하지 못했어요."))
    }
}

/** 초성 검색(ㄱㄴㅇ·강ㄴㅇ): 앱 안의 지하철역·기차역·정류장 이름에서 고름. 역 먼저, 꼭 맞는 이름 먼저, 가까운 순 (웹 placefallback.js localPlaces 와 같음) */
object InitialPlaces {
    fun pick(q: String, stations: List<Place2>, stops: List<Place2>, near: LatLng?, limit: Int = 15): List<Place2> {
        val k = q.replace(" ", "")
        if (k.isEmpty()) return emptyList()
        fun one(name: String): Int { val i = com.eunho.tagohub.core.Chosung.indexOf(name, k); return if (i < 0) -1 else if (i > 0) 2 else if (name.replace(" ", "").length == k.length) 0 else 1 }
        // "ㄱㄴㅇ" 은 "강남역" 과도, "ㄱㄴ" 은 "강남" 과도 꼭 맞게
        fun rank(name: String, station: Boolean) = if (!station || name.endsWith("역")) one(name) else if (one(name) == 0) 0 else one(name + "역")
        fun best(l: List<Place2>, station: Boolean) = l.map { it to rank(it.name, station) }.filter { it.second >= 0 }
            .sortedWith(compareBy({ it.second }, { near?.let { n -> com.eunho.tagohub.core.Geo.meters(n.lat, n.lng, it.first.lat, it.first.lng).toDouble() } ?: 0.0 })).map { it.first }
        return (best(stations, true).take(8).map { if (it.name.endsWith("역")) it else it.copy(name = it.name + "역") } + best(stops, false)).take(limit)
    }
}

/** 대중교통 경로: 공공 자료(국가교통DB 전국 GTFS, [TransitRouter])로만 찾음 */
object TransitSearch {
    /** 경로가 없거나 실패하면 결과 코드([TransitPlan.message])와 함께 빈 목록 */
    suspend fun find(fromLat: Double, fromLng: Double, toLat: Double, toLng: Double, nowMs: Long = System.currentTimeMillis(), trains: Boolean = true): Pair<String, List<TripPlan>> = try {
        TransitRouter.find(fromLat, fromLng, toLat, toLng, nowMs, trains)
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        Log.w("TagoMap", "공공 대중교통 길찾기 실패: ${e.message}")
        "ERROR" to emptyList()
    }
}

/** 좌표 → 이름·법정동·주소, 주소 → 좌표, 주변 분류 장소. 모두 공공기관 자료 ([PublicGeo], 타볼까 서버를 거침) */
object GeoLookup {
    private val addressCache = android.util.LruCache<String, String>(128)

    /** 분류 단추: 코드(서버와 약속한 이름표) → 이름. 장소 카드의 '주변 찾기' */
    val CATEGORIES = listOf("SW8" to "지하철역", "CS2" to "편의점", "CE7" to "카페", "FD6" to "음식점", "PK6" to "주차장",
        "PM9" to "약국", "HP8" to "병원", "OL7" to "주유소", "BK9" to "은행")

    /** 좌표의 법정동 코드 10자리 (브이월드) */
    suspend fun legalCode(lat: Double, lng: Double): String? =
        if (PublicGeo.on()) areaWhere(lat, lng)?.legal else null

    /**
     * 어느 시·군·구인지만 알면 되는 물음: 약 1km 로 뭉뚱그려 묻고, 그 자리가 바다 등이라 답이 없을 때만 약 100m 로 다시.
     * 지도가 내 위치를 따라갈 때 지도 가운데가 곧 GPS 라서 (2026-12-22)
     */
    private suspend fun areaWhere(lat: Double, lng: Double): PublicGeo.Where? {
        val c = RoughSpot.km(lat, lng)
        val w = PublicGeo.where(c.lat, c.lng) ?: return null
        if (w.legal != null) return w
        val b = RoughSpot.block(lat, lng)
        return PublicGeo.where(b.lat, b.lng)
    }

    /**
     * 법정동 코드와, 못 받았을 때는 그 이유(화면에 그대로 보여줄 문장). 이유를 구분해 두면
     * "키 확인" 같은 짐작 대신 실제 원인(서버 연결·바다 위 좌표 …)을 알 수 있음.
     */
    suspend fun legalCodeOrReason(lat: Double, lng: Double): Pair<String?, String?> {
        if (!PublicGeo.on()) return null to com.eunho.tagohub.core.DevMode.msg("공공기관 위치 서버 주소가 설정되지 않았습니다.")
        val w = areaWhere(lat, lng) ?: return null to "공공기관 위치 서버에 연결하지 못했습니다."
        return w.legal?.let { it to null }
            ?: (null to "이 위치(%.4f, %.4f)의 법정동 코드를 찾지 못했습니다. (바다·국외이거나 응답이 비어 있음)".format(lat, lng))
    }

    /** 주소처럼 생긴 말: 길·동·리 이름 뒤에 번호 ("세종대로 110", "서노송동 568-1"). "전주 61"(버스 번호)은 아님. 웹 placefallback.js addressLike 와 같음 */
    private val ADDRESS = Regex("[가-힣0-9](로|길|동|리|가|읍|면)\\s*(산\\s*)?\\d")
    fun addressLike(q: String) = ADDRESS.containsMatchIn(q)

    /** 주소로 좌표 변환 (브이월드) */
    suspend fun address(q: String): List<Place2> =
        (if (PublicGeo.on()) PublicGeo.addresses(q) else null).orEmpty()

    /**
     * 분류로 장소 찾기 (주변 1.5km, 가까운 순). 주유소(OL7)는 오피넷, 주차장(PK6)은 앱 주차장 자료(공공데이터),
     * 편의점·카페·음식점·약국·병원은 소상공인시장진흥공단 상가정보, 은행(BK9)은 브이월드 장소 (지하철역은 MapViewModel 이 앱 역 자료로)
     * 못 받으면 IOException: 빈 목록은 정말 없을 때만 (화면이 "없어요"와 "받지 못했어요"를 구분하게)
     * [rough]: 내 위치나 지도 가운데 둘레면 정확한 자리 대신 약 1km 칸으로 물음 (고른 장소 둘레면 그 장소 자리로)
     */
    suspend fun category(code: String, lat: Double, lng: Double, rough: Boolean): List<Place2> = when (code) {
        "OL7" -> if (AdTerms.GAS_STATIONS && PublicGeo.on()) got(if (rough) PublicGeo.gasRough(lat, lng) else PublicGeo.gas(lat, lng)) else emptyList()
        "PK6" -> if (PublicGeo.on()) PublicGeo.parking(lat, lng) else emptyList()
        "TOILET" -> Amenity.toilets(lat, lng)
        "SIGHT" -> Amenity.sights(lat, lng)
        in PublicGeo.STORE_CODES -> if (PublicGeo.on()) got(if (rough) PublicGeo.storesRough(code, lat, lng) else PublicGeo.stores(code, lat, lng)) else emptyList()
        else -> emptyList()
    }
    private fun got(list: List<Place2>?): List<Place2> = list ?: throw java.io.IOException("장소를 받지 못했어요")

    /** 지도에서 누른 곳 주소 묶음 (이름·도로명·지번·우편번호), 공공 위치 서버가 꺼져 있으면 null */
    suspend fun placeWhere(lat: Double, lng: Double): PublicGeo.Where? = if (PublicGeo.on()) PublicGeo.where(lat, lng) else null

    /** 지도에서 꾹 누른 곳 이름: 건물 이름 → 도로명 주소 → 지번 주소 */
    suspend fun placeName(lat: Double, lng: Double): String? {
        val cacheKey = "%.5f,%.5f".format(java.util.Locale.ROOT, lat, lng)
        addressCache.get(cacheKey)?.let { return it }
        // 브이월드 (건물 이름 → 도로명 → 지번)
        val name = (if (PublicGeo.on()) PublicGeo.where(lat, lng)?.name else null)
        if (name != null) addressCache.put(cacheKey, name)
        return name
    }
}

/** 한국공항공사 국제선 운항 스케줄 (공공데이터포털 인증키 = TAGO_SERVICE_KEY) */
object KacIntlClient {
    private val client = Http.builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build()

    private suspend fun fetch(dep: String, arr: String, date: java.time.LocalDate): List<KacIntl.Flight> = withContext(Dispatchers.IO) {
        val raw = BuildConfig.KAC_API_KEY.trim()
        val key = if ('%' in raw) raw else java.net.URLEncoder.encode(raw, "UTF-8")
        val out = ArrayList<KacIntl.Flight>()
        for (page in 1..5) {
            val url = KacIntl.URL.toHttpUrl().newBuilder()
                .addEncodedQueryParameter("serviceKey", key)
                .addQueryParameter("type", "json").addQueryParameter("pageNo", page.toString()).addQueryParameter("numOfRows", "1000")
                .addQueryParameter("schDate", date.format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE))
                .addQueryParameter("schDeptCityCode", dep).addQueryParameter("schArrvCityCode", arr)
                .build()
            val body = client.newCall(Request.Builder().url(url).build()).execute().use { it.body?.string().orEmpty() }
            DataGoError.check(body, "한국공항공사 국제선 운항 스케줄")
            val got = KacIntl.parse(body)
            out += got
            val total = Regex("\"totalCount\"\\s*:\\s*(\\d+)").find(body)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            if (got.isEmpty() || out.size >= total) break
        }
        out
    }

    /** dep→arr 의 date 운항편. 출발이 한국공항공사 공항이면 출발편(OUT), 아니면 도착편(IN) */
    /**
     * 앱에 든 한국공항공사 스케줄 파일(CSV)에 이 구간이 있으면 그날 운항편이 없더라도 파일만 쓰고 API 는 부르지 않는다
     * (출발·도착 시각 모두; 파일 기간 밖 날짜는 요일 패턴으로 만든 "예상"). 파일에 이 구간이 아예 없을 때만 운항 API 로 조회한다.
     */
    suspend fun trips(dep: String, arr: String, date: java.time.LocalDate): com.eunho.tagohub.core.TagoResult<List<Trip>> =
        withStatus(dep, arr, date, scheduled(dep, arr, date))

    private suspend fun scheduled(dep: String, arr: String, date: java.time.LocalDate): com.eunho.tagohub.core.TagoResult<List<Trip>> {
        if (AirSchedule.hasPair(dep, arr)) return fileOrLive(AirSchedule.trips(dep, arr, date)) { apiTrips(dep, arr, date) }
        return apiTrips(dep, arr, date)
    }

    /** 정기 스케줄 위에 그날의 실제 운항 상태·변경 시각을 얹음(한국공항공사 실시간 운항정보). 인천공항 편은 인천공항공사 API 가 이미 상태를 줌 */
    suspend fun withStatus(
        dep: String, arr: String, date: java.time.LocalDate, base: com.eunho.tagohub.core.TagoResult<List<Trip>>,
    ): com.eunho.tagohub.core.TagoResult<List<Trip>> {
        if (base !is com.eunho.tagohub.core.TagoResult.Success) return base
        val withState = if (dep == "ICN" || arr == "ICN") base.data else KacStatusClient.apply(dep, arr, date, base.data)
        // 노선 비행시간·거리를 각 편 끝에 붙임
        val route = AirRoutesClient.find(dep, arr) ?: return com.eunho.tagohub.core.TagoResult.Success(withState)
        return com.eunho.tagohub.core.TagoResult.Success(withState.map { it.copy(kind = it.kind + " · 비행 " + route.time()) })
    }

    /**
     * 파일 기간 안이면 파일 그대로. 기간이 지나 "예상"이 된 날짜는 실시간 운항 API 가 실제 스케줄을 주면 그것을 쓰고,
     * API 가 안 되거나 비어 있으면 예상을 그대로 보여 준다.
     */
    internal suspend fun fileOrLive(
        file: AirSchedule.Result,
        live: suspend () -> com.eunho.tagohub.core.TagoResult<List<Trip>>,
    ): com.eunho.tagohub.core.TagoResult<List<Trip>> {
        if (!file.projected) return com.eunho.tagohub.core.TagoResult.Success(file.trips)
        val got = live()
        return if (got is com.eunho.tagohub.core.TagoResult.Success && got.data.isNotEmpty()) got
        else com.eunho.tagohub.core.TagoResult.Success(file.trips)
    }

    private suspend fun apiTrips(dep: String, arr: String, date: java.time.LocalDate): com.eunho.tagohub.core.TagoResult<List<Trip>> = runCatching {
        if (dep == "ICN" || arr == "ICN") return@runCatching icn(dep, arr, date)
        val outbound = KacIntl.isKac(dep)
        if (!outbound && !KacIntl.isKac(arr)) error("출발·도착 중 하나는 인천·김포·김해·제주·청주·대구·무안·양양이어야 합니다")
        var rows = fetch(dep, arr, date)
        if (rows.isEmpty() && !outbound) rows = fetch(arr, dep, date)   // 도착편 조회 방식이 다를 때를 대비
        val mine = rows.filter { f -> if (outbound) f.out && f.airportCode == dep && f.cityCode == arr else !f.out && f.airportCode == arr && f.cityCode == dep }
        KacIntl.toTrips(KacIntl.forDate(mine, date), date)
    }.fold({ com.eunho.tagohub.core.TagoResult.Success(it) }, { com.eunho.tagohub.core.TagoResult.Error(it.message ?: "국제선 조회 실패") })

    /**
     * 국내선: TAGO 국내선 API 는 오늘·내일만 제대로 주므로 다른 날은 한국공항공사 정기 운항 스케줄로 찾는다.
     * [dep]·[arr] 는 공항 코드(GMP·CJU …).
     */
    suspend fun domesticTrips(dep: String, arr: String, date: java.time.LocalDate): com.eunho.tagohub.core.TagoResult<List<Trip>> = runCatching {
        val rows = withContext(Dispatchers.IO) {
            val raw = BuildConfig.KAC_API_KEY.trim()
            val key = if ('%' in raw) raw else java.net.URLEncoder.encode(raw, "UTF-8")
            val out = ArrayList<KacDom.Flight>()
            for (page in 1..5) {
                val url = KacDom.URL.toHttpUrl().newBuilder()
                    .addEncodedQueryParameter("serviceKey", key)
                    .addQueryParameter("type", "json").addQueryParameter("pageNo", page.toString()).addQueryParameter("numOfRows", "1000")
                    .addQueryParameter("schDate", date.format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE))
                    .addQueryParameter("schDeptCityCode", dep).addQueryParameter("schArrvCityCode", arr)
                    .build()
                val body = client.newCall(Request.Builder().url(url).build()).execute().use { it.body?.string().orEmpty() }
                DataGoError.check(body, "한국공항공사 국내선 운항 스케줄")
                val got = KacDom.parse(body)
                out += got
                if (got.isEmpty() || out.size >= KacDom.totalCount(body)) break
            }
            out
        }
        KacDom.toTrips(KacDom.forDate(rows.filter { it.depCode == dep && it.arrCode == arr }, date), date)
    }.fold({ com.eunho.tagohub.core.TagoResult.Success(it) }, { com.eunho.tagohub.core.TagoResult.Error(it.message ?: "국내선 스케줄 조회 실패") })

    /** 인천공항 운항 현황을 받은 때 ("출발|도착|날짜" → ms) */
    private val icnGot = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /** 항공편 목록 위 안내: 오늘 실시간 운항을 못 받았으면 (웹 air.js NO_STATUS 와 같음), 아니면 null */
    fun failNote(dep: String, arr: String, date: java.time.LocalDate): String? =
        if (date == java.time.LocalDate.now() && KacStatusClient.gotAt(dep, arr, date) == 0L) "실시간 지연·결항 정보를 받지 못했어요. 시간표만 보여 드려요." else null

    /** 항공편 목록 아래: 오늘 실시간 운항을 언제 어디서 받았는지, 받지 않았으면 null */
    fun gotNote(dep: String, arr: String, date: java.time.LocalDate): String? {
        if (date != java.time.LocalDate.now()) return null
        icnGot["$dep|$arr|$date"]?.let { return LiveInfo.gotText(it, "인천국제공항공사") }
        return KacStatusClient.gotAt(dep, arr, date)?.takeIf { it > 0 }?.let { LiveInfo.gotText(it, "한국공항공사") }
    }

    /** 인천공항 실시간 운항 현황 (조회일 기준 -3일 ~ +6일) */
    private suspend fun icn(dep: String, arr: String, date: java.time.LocalDate): List<Trip> = withContext(Dispatchers.IO) {
        val today = java.time.LocalDate.now()
        if (date.isBefore(today.minusDays(3)) || date.isAfter(today.plusDays(6))) error("인천공항은 오늘 기준 3일 전부터 6일 후까지만 조회됩니다")
        icnGot.remove("$dep|$arr|$date")   // 이번에 못 받으면 지난번 받은 때를 보이지 않게
        val departure = dep == "ICN"
        val other = if (departure) arr else dep
        val raw = BuildConfig.TAGO_SERVICE_KEY.trim()
        val key = if ('%' in raw) raw else java.net.URLEncoder.encode(raw, "UTF-8")
        val url = (IcnFlights.BASE + if (departure) "/getFltDeparturesDeOdp" else "/getFltArrivalsDeOdp").toHttpUrl().newBuilder()
            .addEncodedQueryParameter("serviceKey", key)
            .addQueryParameter("type", "json").addQueryParameter("numOfRows", "1000").addQueryParameter("pageNo", "1")
            .addQueryParameter("searchdtCode", "S").addQueryParameter("searchDate", date.format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE))
            .addQueryParameter("searchFrom", "0000").addQueryParameter("searchTo", "2400")
            .addQueryParameter("passengerOrCargo", "P").addQueryParameter("airportCode", other)
            .build()
        val body = client.newCall(Request.Builder().url(url).build()).execute().use { it.body?.string().orEmpty() }
        DataGoError.check(body, "인천국제공항공사 운항 현황")
        icnGot["$dep|$arr|$date"] = System.currentTimeMillis()
        IcnFlights.toTrips(IcnFlights.parse(body).filter { it.airportCode == other }, departure, date)
    }
}

/**
 * 공지사항 받기: 타볼까 서버 /w/notices (관리자가 웹에서 쓴 공지 + 깃허브 notices.json, server/tago-proxy/src/notices.js).
 * 서버에 못 물으면 예전처럼 깃허브 notices.json. 서버가 빈 목록을 주면(관리자가 모두 지움) 그대로 빈 목록
 */
object NoticeClient {
    private val client = Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build()
    private fun get(url: String): String? = client.newCall(Request.Builder().url(url).build()).execute().use { r ->
        r.body?.string()?.takeIf { r.isSuccessful && it.trimStart().startsWith("[") }
    }
    /** 차량 문구 예약. 못 받으면 null (있던 것 그대로) */
    suspend fun phrases(): List<VehiclePhrases.Phrase>? = withContext(Dispatchers.IO) {
        DataProxy.current?.url?.trimEnd('/')?.let { base -> runCatching { get("$base/w/phrases") }.getOrNull() }?.let(VehiclePhrases::parse)
    }
    suspend fun load(): List<Notices.Notice> = withContext(Dispatchers.IO) {
        val server = DataProxy.current?.url?.trimEnd('/')?.let { base -> runCatching { get("$base/w/notices") }.getOrNull() }
        if (server != null) return@withContext Notices.parse(server)
        runCatching { get(Notices.URL)?.let(Notices::parse) }.getOrNull().orEmpty()
    }
}
