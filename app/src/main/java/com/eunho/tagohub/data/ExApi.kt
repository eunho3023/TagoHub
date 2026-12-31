package com.eunho.tagohub.data

import com.eunho.tagohub.BuildConfig
import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * 한국도로공사 고속도로 공공데이터 포털(data.ex.co.kr) OpenAPI.
 * 목록·요청변수·출력변수는 assets/ex_catalog.json (pipeline/build_ex_catalog.py 가 사이트에서 모음).
 */
data class ExParam(val code: String, val label: String, val required: Boolean)

data class ExApi(
    val id: String,
    val service: String,
    val name: String,
    val url: String,
    val params: List<ExParam>,
    /** 출력변수 코드 → 한글 이름 */
    val outputs: Map<String, String>,
)

data class ExResult(val rows: List<Map<String, String>>, val total: Int?)

object ExCatalog {
    /** assets/ex_catalog.json 내용 → API 목록 */
    fun parse(json: String): List<ExApi> {
        val list = MiniJson.parse(json) as? List<*> ?: return emptyList()
        return list.mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            val url = m["url"]?.toString()?.takeIf { it.startsWith("/") } ?: return@mapNotNull null
            val req = (m["req"] as? List<*>).orEmpty().mapNotNull { r ->
                val s = r?.toString() ?: return@mapNotNull null
                val code = s.substringBefore(':')
                ExParam(code.removeSuffix("*"), s.substringAfter(':', ""), code.endsWith("*"))
            }
            val out = (m["out"] as? List<*>).orEmpty().mapNotNull { o ->
                val s = o?.toString() ?: return@mapNotNull null
                s.substringBefore(':') to s.substringAfter(':', "")
            }.toMap()
            ExApi(
                id = m["id"]?.toString().orEmpty(),
                service = m["svc"]?.toString().orEmpty().ifBlank { "기타" },
                name = m["name"]?.toString().orEmpty(),
                url = url,
                params = req,
                outputs = out,
            )
        }
    }

    /**
     * "고속도로 정보" 화면에 보여줄 API (93개 중 이동·운전에 쓸모 있는 것). 나머지(전자조달 계약, 지적재산권, 지가, 생활기상지수,
     * 교통량 통계 등)는 사용자에게 필요 없어서 숨김. 지도 레이어(휴게소·영업소·IC·전광판·정체)는 따로 호출하므로 영향 없음.
     * 번호는 assets/ex_catalog.json 의 id.
     */
    val CURATED_IDS = setOf(
        "0620",                                                         // 영업소간 통행요금
        "0147", "0115",                                                 // 실시간·평균 영업소간 통행시간
        "0102", "0103", "0405", "0406", "0303",                         // 교통량·소통·정체·교통예보
        "0614", "0613",                                                 // 공사현황·도로 차단 계획
        "0611", "0148", "0119",                                         // 실시간 문자정보·이력, 전광판 표출 내용
        "0615", "0317", "0316", "0506", "0501", "0505", "0507",         // 휴게소 코드·시설·매장·이벤트
        "0503", "0504", "0502", "0508",                                 // 편의시설·주유소·푸드메뉴·휴게소 날씨
        "0312", "0313", "0314",                                         // 주유 가격·알뜰·LPG
        "0125", "0126", "0129",                                         // 버스전용차로·LCS(차로제어) 시행
        "0621", "0623", "0304",                                         // 영업소 차로·하이패스, 안전주행 콘텐츠
    )

    /** 응답에 같이 오는 공통 항목 (카드에서는 숨김) */
    val META_FIELDS = setOf("code", "message", "count", "pageNo", "numOfRows", "pageSize", "pagingYn")
}

object ExParser {
    /** 응답 JSON → 첫 번째 배열(행 목록). code 가 SUCCESS 가 아니면 메시지와 함께 오류 */
    fun parse(body: String): ExResult {
        val text = body.trim()
        if (!text.startsWith("{")) {
            throw IOException("한국도로공사 API가 JSON이 아닌 응답을 보냈습니다. (필수 요청변수가 빠졌을 수 있어요)")
        }
        val root = MiniJson.parse(text) as? Map<*, *> ?: throw IOException("응답 형식이 올바르지 않습니다.")
        val code = root["code"]?.toString()
        val message = root["message"]?.toString().orEmpty()
        if (code != null && !code.equals("SUCCESS", ignoreCase = true)) {
            throw IOException(message.ifBlank { "한국도로공사 API 오류 ($code)" })
        }
        val rows = root.values.firstNotNullOfOrNull { v ->
            (v as? List<*>)?.takeIf { l -> l.isNotEmpty() && l.all { it is Map<*, *> } }
        }.orEmpty().map { r ->
            (r as Map<*, *>).entries.mapNotNull { (k, v) ->
                val value = v?.toString()?.trim()?.takeIf { it.isNotEmpty() && it != "null" } ?: return@mapNotNull null
                k.toString() to value
            }.toMap()
        }
        return ExResult(rows, root["count"]?.toString()?.toDoubleOrNull()?.toInt())
    }
}

class ExRepository(
    private val key: String = BuildConfig.EX_API_KEY.trim(),
    private val client: OkHttpClient = httpClient,
) {
    suspend fun call(api: ExApi, params: Map<String, String>, page: Int = 1, rows: Int = 30): ExResult =
        call(api.url, params, page, rows)

    suspend fun call(path: String, params: Map<String, String> = emptyMap(), page: Int = 1, rows: Int = 30): ExResult =
        withContext(Dispatchers.IO) {
            if (key.isBlank()) throw IOException(com.eunho.tagohub.core.DevMode.msg("local.properties에 EX_API_KEY를 설정하세요. (한국도로공사 인증키)"))
            val url = (BASE + path).toHttpUrl().newBuilder().apply {
                addQueryParameter("key", key)
                addQueryParameter("type", "json")
                addQueryParameter("numOfRows", rows.toString())
                addQueryParameter("pageNo", page.toString())
                params.forEach { (k, v) -> if (v.isNotBlank()) addQueryParameter(k, v.trim()) }
            }.build()
            client.newCall(Request.Builder().url(url).header("User-Agent", UA).build()).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) throw IOException("한국도로공사 API HTTP ${r.code}")
                ExParser.parse(text)
            }
        }

    /**
     * 전체 목록 모으기. 이 API 들은 한 쪽에 최대 99건만 주고(요청 개수를 키워도 같음), 일부(IC 등)는 한 번에 다 줌.
     * → count 만큼 모일 때까지 쪽을 넘기되, 새 행이 없거나 [MAX_PAGES] 쪽이면 멈춤.
     */
    suspend fun all(path: String, params: Map<String, String> = emptyMap()): List<Map<String, String>> {
        val out = ArrayList<Map<String, String>>()
        var page = 1
        while (page <= MAX_PAGES) {
            val res = call(path, params, page = page, rows = PAGE_ROWS)
            if (res.rows.isEmpty()) break
            out += res.rows
            val total = res.total ?: break
            if (out.size >= total || res.rows.size >= total) break
            page++
        }
        return out
    }

    private companion object {
        const val PAGE_ROWS = 99
        const val MAX_PAGES = 60
        const val BASE = "https://data.ex.co.kr"
        const val UA = "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36"
        val httpClient: OkHttpClient = Http.builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(40, TimeUnit.SECONDS)
            .build()
    }
}

/** 지도에 점으로 찍을 수 있는 한국도로공사 데이터 (휴게소·영업소·IC/JCT·전광표지판) */
object ExMapLayers {
    const val REST = "ex_rest"
    const val TOLL = "ex_toll"
    const val IC = "ex_ic"
    const val VMS = "ex_vms"
    const val CONGEST = "ex_congest"
    /** 고속도로 돌발(사고·작업·강우 등 문자정보) */
    const val BURST = "ex_burst"
    /** 안전주행 안내(작업 중·사고·낙하물 등 앞쪽 주의) */
    const val SAFE = "ex_safe"
    /** 고속도로 소통: 모든 구간의 속도를 색으로 (초록 원활·주황 서행·빨강 정체) */
    const val FLOW = "ex_flow"
    val IDS = listOf(REST, TOLL, IC, VMS, CONGEST, BURST, SAFE, FLOW)

    /** VDS(차량 검지기) 위치 파일 assets/ex_vds.json 내용을 읽는 방법. 앱 시작 때 지정 (pipeline/build_ex_vds.py 가 만듦) */
    @Volatile var vdsJson: (() -> String)? = null
    /** 두 검지기 사이를 고속도로 위로 잇는 선 (앱 시작 때 지정, RoadLinkIndex.highwayPath). 못 이으면 null */
    @Volatile var roadRoute: ((LatLng, LatLng) -> List<LatLng>?)? = null
    private var vdsCache: Map<String, Pair<Double, Double>>? = null

    /** 위치 목록은 10분, 실시간 정보(전광판 문구·정체)는 짧게 */
    private fun cacheMs(layer: String) = when (layer) {
        VMS -> 3 * 60_000L
        CONGEST -> 2 * 60_000L
        BURST -> 2 * 60_000L
        FLOW -> 2 * 60_000L
        SAFE -> 3 * 60_000L
        else -> 10 * 60_000L
    }
    private val cache = HashMap<String, Pair<Long, List<ItsRoadFeature>>>()

    /** 큰 목록(수백~천 건)이라 10분 동안 메모리에 둠 */
    /** 고속도로 소통 실시간 행 (2분 기억) */
    private var flowRows: Pair<Long, List<Map<String, String>>>? = null

    /** 이보다 좁은 화면에서만 소통 선을 도로 위로 이음 (넓으면 검지기가 많아 계산이 길고, 직선도 티가 안 남) */
    private const val FLOW_ROUTE_MAX_SPAN = 0.6

    /**
     * 고속도로 소통을 지도 범위 [box] (남, 서, 북, 동) 안만: 좁은 화면이면 검지기 사이를 고속도로 위로 이음.
     * 전국을 한 번에 이으면 처음 계산이 길어(휴대폰에서 수 초) 화면 둘레의 검지기만 씀
     */
    suspend fun flowIn(box: DoubleArray, repo: ExRepository = ExRepository()): List<ItsRoadFeature> = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val rows = synchronized(cache) { flowRows?.takeIf { now - it.first < cacheMs(FLOW) }?.second }
            ?: FlowAge.dropBehind(repo.all("/openapi/odtraffic/trafficAmountByRealtime")).also { synchronized(cache) { flowRows = now to it } }
        val coords = vdsCoords()
        val dLat = (box[2] - box[0]) * 0.3
        val dLng = (box[3] - box[1]) * 0.3
        val near = coords.filterValues { (la, ln) -> la in (box[0] - dLat)..(box[2] + dLat) && ln in (box[1] - dLng)..(box[3] + dLng) }
        val narrow = box[2] - box[0] <= FLOW_ROUTE_MAX_SPAN && box[3] - box[1] <= FLOW_ROUTE_MAX_SPAN
        // 측정 시각 (가장 새것): 도로공사가 멈추면 지도에서 빼게 (FlowAge)
        val at = rows.maxOfOrNull { FlowAge.rowTime(it) ?: 0L }?.takeIf { it > 0 } ?: synchronized(cache) { flowRows?.first } ?: now
        flowFeatures(rows.filter { it["vdsId"] in near }, near, roadRoute.takeIf { narrow }).map { it.copy(at = at) }
    }

    suspend fun features(layer: String, repo: ExRepository = ExRepository()): List<ItsRoadFeature> {
        val now = System.currentTimeMillis()
        synchronized(cache) { cache[layer]?.takeIf { now - it.first < cacheMs(layer) }?.let { return it.second } }
        val list = withContext(Dispatchers.IO) { when (layer) {
            // 위치(휴게소·영업소·IC)는 앱 안 파일 먼저 (pipeline/build_api_files.py), 없으면 API
            REST -> rest(placeRows(REST) ?: repo.all("/openapi/locationinfo/locationinfoRest"))
            TOLL -> toll(placeRows(TOLL) ?: repo.all("/openapi/locationinfo/locationinfoUnit"))
            IC -> ic(placeRows(IC) ?: repo.all("/openapi/locationinfo/locationinfoIc"))
            VMS -> vms(repo.all("/openapi/vms/vmsMessageSrch"))
            CONGEST -> repo.all("/openapi/odtraffic/trafficAmountByCongest").let { all ->
                val fresh = freshCongest(all)
                // 줄은 왔는데 모두 옛것이면 "막히는 곳 없음"이 아니라 늦는 것 (지도 위 안내)
                congestLate = all.isNotEmpty() && fresh.isEmpty()
                congest(fresh, vdsCoords())
            }
            BURST -> burst(repo.all("/openapi/burstInfo/realTimeSms"))
            FLOW -> flowFeatures(repo.all("/openapi/odtraffic/trafficAmountByRealtime"), vdsCoords())
            SAFE -> safe(repo.all("/openapi/safeDriving/safeDrivingSupport"))
            else -> emptyList()
        } }
        synchronized(cache) { cache[layer] = now to list }
        return list
    }

    /** assets/ex_places.json 의 [layer] 행 (없거나 비면 null) */
    private fun placeRows(layer: String): List<Map<String, String>>? = AssetText.read("ex_places.json")?.let { parsePlaces(it, layer) }?.takeIf { it.isNotEmpty() }

    fun parsePlaces(json: String, layer: String): List<Map<String, String>> =
        ((MiniJson.parse(json) as? Map<*, *>)?.get(layer) as? List<*>).orEmpty().mapNotNull { r ->
            (r as? Map<*, *>)?.entries?.associate { (k, v) -> k.toString() to (v?.toString() ?: "") }
        }

    /** {"VDS ID": [위도, 경도, "노선"]} → 아이디별 좌표 */
    private fun vdsCoords(): Map<String, Pair<Double, Double>> {
        vdsCache?.let { return it }
        val text = vdsJson?.invoke() ?: return emptyMap()
        return parseVds(text).also { vdsCache = it }
    }

    fun parseVds(json: String): Map<String, Pair<Double, Double>> =
        (MiniJson.parse(json) as? Map<*, *>).orEmpty().mapNotNull { (k, v) ->
            val l = v as? List<*> ?: return@mapNotNull null
            val la = l.getOrNull(0)?.toString()?.toDoubleOrNull() ?: return@mapNotNull null
            val lo = l.getOrNull(1)?.toString()?.toDoubleOrNull() ?: return@mapNotNull null
            k.toString() to (la to lo)
        }.toMap()

    /** 도로공사 정체 자료가 모두 옛것인지 (지도 위 "늦어지고 있어요" 안내) */
    @Volatile var congestLate = false

    /**
     * 정체 목록이 멈췄다고 지도에 알릴지. 고속도로 소통([flowOn])을 켜 두었고 그것은 새것이면 알리지 않음:
     * 도로공사만 멈춘 날 고속도로가 없는 시내에서도 전국에 안내가 떴음 (2026-12-26, 웹 topis.js flowLate 와 같게)
     */
    fun tellCongestLate(congestOn: Boolean, flowOn: Boolean, late: Boolean = congestLate, flowLate: Boolean = HighwayFlow.late): Boolean =
        congestOn && late && (!flowOn || flowLate)

    /** 측정한 지 오래됐거나 측정 시각을 모르는 정체는 뺌 (도로공사 자료가 멈추면 몇 시간 전 정체가 지금 것처럼 남음, 2026-12-24. 웹 road.js freshJams 와 같음) */
    fun freshCongest(rows: List<Map<String, String>>, now: Long = System.currentTimeMillis()): List<Map<String, String>> =
        rows.filter { r -> FlowAge.rowTime(r)?.let { !FlowAge.isOld(it, now) } ?: false }

    /**
     * 실시간 정체 구간: API 는 정체(등급 3)인 구간만 주고 좌표가 없어서 VDS ID 로 위치를 찾음. 위치를 모르는 VDS 는 건너뜀.
     * 같은 구간(콘존)이 여러 VDS 로 오면 가장 느린 것 하나만.
     */
    fun congest(rows: List<Map<String, String>>, coords: Map<String, Pair<Double, Double>>): List<ItsRoadFeature> =
        rows.groupBy { it["conzoneId"] ?: it["vdsId"] }.values.mapNotNull { group ->
            val r = group.minByOrNull { it["speed"]?.toDoubleOrNull() ?: Double.MAX_VALUE } ?: return@mapNotNull null
            val pos = coords[r["vdsId"]] ?: return@mapNotNull null
            val hh = r["stdHour"]?.takeIf { it.length >= 4 }?.let { "${it.take(2)}:${it.substring(2, 4)} 기준" }
            ItsRoadFeature(
                id = "$CONGEST:${r["conzoneId"] ?: r["vdsId"]}",
                layer = CONGEST,
                title = listOfNotNull(r["routeName"], r["conzoneName"]).joinToString(" ") + " 정체",
                details = listOfNotNull(
                    r["speed"]?.let { "속도 ${it}km/h" },
                    r["updownTypeCode"]?.let { d -> if (d == "S") "기점 방향" else "종점 방향" },
                    hh,
                ).joinToString("\n"),
                lat = pos.first,
                lng = pos.second,
                at = FlowAge.rowTime(r),
            )
        }

    /**
     * 실시간 돌발 문자정보: 좌표(latitude 가 위도, altitude 가 경도 — 이름과 달리)가 있는 것만 지도에 찍음.
     * 이벤트/홍보 문구(상황실 전화 안내 등)는 지도에 쓸모가 없어 뺀다.
     */
    fun burst(rows: List<Map<String, String>>): List<ItsRoadFeature> = rows.mapNotNull { r ->
        if (r["accType"] == "이벤트/홍보" || Regex("종료|완료|해제").containsMatchIn(r["accProcessNM"].orEmpty())) return@mapNotNull null
        val lat = lat(r["latitude"]) ?: return@mapNotNull null
        val lng = lng(r["altitude"]) ?: return@mapNotNull null
        val text = r["smsText"]?.replace("*", "")?.trim().orEmpty()
        ItsRoadFeature(
            id = "$BURST:${r["nosunNM"]}:${r["seriesNM"] ?: "$lat,$lng"}",
            layer = BURST,
            title = listOfNotNull(r["accType"], r["roadNM"]).joinToString(" · ").ifBlank { "고속도로 돌발" },
            details = listOfNotNull(
                text.takeIf { it.isNotEmpty() },
                r["accPointNM"]?.takeIf { it.isNotBlank() }?.let { "위치: $it" },
                r["startEndTypeCode"]?.let { "방향: $it" },
                r["lateLength"]?.let { "정체 ${it}m" },
                r["accProcessNM"]?.let { "상태: $it" },
                listOfNotNull(r["accDate"], r["accHour"]?.take(5)).joinToString(" ").takeIf { it.isNotBlank() },
            ).joinToString("\n"),
            lat = lat,
            lng = lng,
            from = listOfNotNull(r["accDate"], r["accHour"]?.take(5)).joinToString(" "),
        )
    }

    /**
     * 고속도로 소통 전체: 구간(콘존·방향)마다 가장 느린 검지기 하나의 속도와 소통등급(1 원활·2 서행·3 정체)을 점으로.
     * 지도에서는 등급 색으로 칠한다. id 는 "ex_flow:{등급}:{구간}:{방향}". 위치를 모르는 검지기는 건너뜀.
     */
    /** 속도(km/h)로 매기는 등급: 이 이상 원활, 이 이상 서행, 그 밑 정체 (웹 서버 proxy.js EX_FREE_KMH 와 같음) */
    const val FREE_KMH = 70
    const val SLOW_KMH = 40
    /** 5분 동안 지나간 차가 이보다 적고 점유율(%)도 이보다 낮으면 정체로 보지 않음 (한두 대가 느린 것) */
    const val FEW_CARS = 5
    const val FEW_SHARE = 5

    /**
     * 검지기 한 줄의 소통 등급 (0 자료 없음, 웹 서버 proxy.js exFlowGrade 와 같음). 도로공사 grade 를 그대로 쓰면 밤에 차가 몇 대 없을 때 엉뚱했음
     * (사용자 보고 2026-12-08: 호남선 서전주IC→전주IC 가 안 밀리는데 빨강 — 5분에 3대. 시속 77~95km 인데 '서행'인 줄도 전국 수백 개) →
     * 속도로 매기고, 차가 너무 적으면 원활. 속도가 없으면 도로공사 등급
     */
    fun flowGrade(r: Map<String, String>): Int {
        val g = r["grade"]?.trim()?.toIntOrNull()?.takeIf { it in 1..3 } ?: return 0
        val sp = r["speed"]?.trim()?.toIntOrNull()?.takeIf { it > 0 } ?: return g
        val mine = if (sp >= FREE_KMH) 1 else if (sp >= SLOW_KMH) 2 else 3
        val cars = r["trafficAmout"]?.trim()?.toIntOrNull()
        val share = r["shareRatio"]?.trim()?.toIntOrNull()
        return if (mine > 1 && cars != null && cars < FEW_CARS && (share == null || share < FEW_SHARE)) 1 else mine
    }

    fun flow(rows: List<Map<String, String>>, coords: Map<String, Pair<Double, Double>>): List<ItsRoadFeature> =
        rows.filter { flowGrade(it) > 0 }
            .groupBy { (it["conzoneId"] ?: it["vdsId"]) + ":" + (it["updownTypeCode"] ?: "") }.values.mapNotNull { group ->
                val r = group.minByOrNull { it["speed"]?.toDoubleOrNull() ?: Double.MAX_VALUE } ?: return@mapNotNull null
                val pos = coords[r["vdsId"]] ?: group.firstNotNullOfOrNull { coords[it["vdsId"]] } ?: return@mapNotNull null
                val grade = flowGrade(r).toString()
                ItsRoadFeature(
                    id = "$FLOW:$grade:${r["conzoneId"] ?: r["vdsId"]}:${r["updownTypeCode"].orEmpty()}",
                    layer = FLOW,
                    title = listOfNotNull(r["routeName"], r["conzoneName"]).joinToString(" "),
                    details = listOfNotNull(
                        r["speed"]?.let { "속도 ${it}km/h" },
                        r["timeAvg"]?.let { "통행시간 ${it}초" },
                        r["updownTypeCode"]?.let { d -> if (d == "S") "기점 방향" else "종점 방향" },
                        when (grade) { "1" -> "소통 원활"; "2" -> "서행"; else -> "정체" },
                    ).joinToString("\n"),
                    lat = pos.first,
                    lng = pos.second,
                )
            }

    /** 이웃한 검지기끼리 이만큼(m) 넘게 떨어져 있으면 사이를 선으로 잇지 않음 (정보가 없는 구간을 가로질러 긋지 않게) */
    private const val FLOW_MAX_GAP_M = 6_000.0

    /** 한 선이 이 점 수를 넘으면 끊음 (화면에 보이는 만큼만 그리게, 긴 도로 하나가 통째로 안 보이는 일 방지) */
    private const val FLOW_MAX_POINTS = 9

    /**
     * 고속도로 소통을 도로 위의 색 선으로. 검지기 ID(노선·방향 + 순번)가 같은 노선·방향끼리 순번대로 이어지므로,
     * 이웃한 두 검지기 사이를 가운데에서 반씩 나눠 각자 자기 소통등급 색으로 칠한다. 선으로 못 잇는 검지기(이웃이 없음)는 [flow] 의 점으로.
     */
    fun flowFeatures(rows: List<Map<String, String>>, coords: Map<String, Pair<Double, Double>>, route: ((LatLng, LatLng) -> List<LatLng>?)? = null): List<ItsRoadFeature> {
        val (lines, used) = flowLines(rows, coords, route)
        return lines + flow(rows.filter { it["vdsId"] !in used }, coords)
    }

    /** 선을 길이로 반 나눔 (앞 반, 뒤 반: 가운데 점을 둘 다 가짐) */
    fun splitHalf(pts: List<LatLng>): Pair<List<LatLng>, List<LatLng>> {
        if (pts.size < 2) return pts to pts
        val seg = (0 until pts.size - 1).map { com.eunho.tagohub.core.Geo.meters(pts[it].lat, pts[it].lng, pts[it + 1].lat, pts[it + 1].lng) }
        var left = seg.sum() / 2
        for (i in seg.indices) {
            if (left <= seg[i] || i == seg.lastIndex) {
                val f = if (seg[i] == 0.0) 0.0 else (left / seg[i]).coerceIn(0.0, 1.0)
                val mid = LatLng(pts[i].lat + (pts[i + 1].lat - pts[i].lat) * f, pts[i].lng + (pts[i + 1].lng - pts[i].lng) * f)
                return (pts.subList(0, i + 1) + mid) to (listOf(mid) + pts.subList(i + 1, pts.size))
            }
            left -= seg[i]
        }
        return pts to pts
    }

    /** 고속도로 위로 못 이은 두 검지기는 이보다 가까울 때만 직선으로 (먼 직선은 산·마을을 가로질러 보였음, 사용자 제보 2026-12-08) */
    private const val FLOW_STRAIGHT_MAX_M = 1_500.0

    /** 자료 없는 검지기는 줄을 따라 이 거리(m) 안 자료 있는 검지기 등급으로 (웹 exflow.js FILL_M 과 같음) */
    private const val FLOW_FILL_M = 4_000.0

    /**
     * [route] 가 있으면 이웃 검지기 사이를 고속도로 위의 선으로 (없거나 못 이으면 [FLOW_STRAIGHT_MAX_M] 안에서만 직선).
     */
    fun flowLines(rows: List<Map<String, String>>, coords: Map<String, Pair<Double, Double>>, route: ((LatLng, LatLng) -> List<LatLng>?)? = null): Pair<List<ItsRoadFeature>, Set<String>> {
        // 검지기마다 가장 나쁜 등급(같으면 가장 느린 것) 한 줄
        val byVds = rows.filter { flowGrade(it) > 0 && (it["vdsId"]?.length ?: 0) > 5 && it["vdsId"] in coords }
            .groupBy { it["vdsId"]!! }
            .mapValues { (_, g) -> g.maxByOrNull { flowGrade(it) * 1000 - (it["speed"]?.toIntOrNull() ?: 0) }!! }
        val out = ArrayList<ItsRoadFeature>()
        val used = HashSet<String>()
        // 소통 자료를 아예 못 받았으면 회색 선만 남지 않게 그리지 않음
        if (byVds.isEmpty()) return out to used

        // 자료 없는 검지기도 줄에 넣음 (웹 exflow.js 와 같음): 앞뒤 [FLOW_FILL_M] 안 자료 있는 검지기 등급(둘이면 나은 것), 없으면 0(회색 · 정보 없음).
        // 전엔 자료 있는 검지기끼리만 이어 익산장수선(검지기 24개 중 20개가 자료 없음)처럼 빈 곳이 많았음 (사용자 보고 2026-12-08)
        for ((prefix, ids) in coords.keys.filter { it.length > 5 }.groupBy { it.dropLast(5) }) {
            val chain = ids.sorted()
            if (chain.none { it in byVds }) continue
            val at = DoubleArray(chain.size)
            for (i in 1 until chain.size) {
                val p = coords[chain[i - 1]]!!
                val q = coords[chain[i]]!!
                at[i] = at[i - 1] + com.eunho.tagohub.core.Geo.meters(p.first, p.second, q.first, q.second)
            }
            val own = IntArray(chain.size) { k -> byVds[chain[k]]?.let { flowGrade(it) } ?: 0 }
            val gradeOf = IntArray(chain.size) { i ->
                if (own[i] > 0) own[i] else {
                    var before = 0
                    var after = 0
                    var j = i - 1
                    while (j >= 0 && at[i] - at[j] <= FLOW_FILL_M) { if (own[j] > 0) { before = own[j]; break }; j-- }
                    j = i + 1
                    while (j < chain.size && at[j] - at[i] <= FLOW_FILL_M) { if (own[j] > 0) { after = own[j]; break }; j++ }
                    if (before > 0 && after > 0) minOf(before, after) else maxOf(before, after)
                }
            }
            var path = ArrayList<LatLng>()
            var grade = 0
            var first: Map<String, String>? = null
            var part = 0
            var steps = 0
            fun flush() {
                if (path.size >= 2 && first != null) {
                    val r = first!!
                    val mid = path[path.size / 2]
                    out += ItsRoadFeature(
                        id = "$FLOW:$grade:$prefix:${part++}",
                        layer = FLOW,
                        title = listOfNotNull(r["routeName"], r["conzoneName"]).joinToString(" ").ifBlank { "고속도로" },
                        details = listOfNotNull(
                            r["speed"]?.takeIf { grade > 0 }?.let { "속도 ${it}km/h" },
                            r["updownTypeCode"]?.let { d -> if (d == "S") "기점 방향" else "종점 방향" },
                            when (grade) { 0 -> "소통 정보 없음 (한국도로공사 검지기 자료 없음)"; 1 -> "소통 원활"; 2 -> "서행"; else -> "정체" },
                        ).joinToString("\n"),
                        lat = mid.lat, lng = mid.lng, path = path.toList(),
                    )
                }
                path = ArrayList()
                first = null
                steps = 0
            }
            fun add(g: Int, row: Map<String, String>, pts: List<LatLng>) {
                // 한 선은 검지기 반 구간 [FLOW_MAX_POINTS]-1 개까지 (도로 모양 점 수와 상관없이)
                if (path.isNotEmpty() && (g != grade || steps >= FLOW_MAX_POINTS - 1 || path.last() != pts.first())) flush()
                if (path.isEmpty()) { grade = g; first = row; path.add(pts.first()) }
                path.addAll(pts.drop(1))
                steps++
            }
            for (i in 0 until chain.size - 1) {
                val a = chain[i]
                val b = chain[i + 1]
                val pa = coords[a]!!
                val pb = coords[b]!!
                val gap = com.eunho.tagohub.core.Geo.meters(pa.first, pa.second, pb.first, pb.second)
                if (gap > FLOW_MAX_GAP_M) { flush(); continue }
                val la = LatLng(pa.first, pa.second)
                val lb = LatLng(pb.first, pb.second)
                val onRoad = route?.invoke(la, lb)?.takeIf { it.size >= 2 }
                if (onRoad == null && route != null && gap > FLOW_STRAIGHT_MAX_M) { flush(); continue }
                // 도로 위 선의 양 끝을 검지기 자리로 (이웃 구간과 끝점이 같아야 한 선으로 이어짐)
                val line = onRoad?.let { listOf(la) + it.subList(1, it.size - 1) + lb } ?: listOf(la, lb)
                val (h1, h2) = splitHalf(line)
                val ra = byVds[a] ?: mapOf("vdsId" to a)
                val rb = byVds[b] ?: mapOf("vdsId" to b)
                add(gradeOf[i], ra, h1)
                add(gradeOf[i + 1], rb, h2)
                used += a
                used += b
            }
            flush()
        }
        return out to used
    }

    /** 안전주행 안내: 같은 사건(incId)은 메시지를 받는 곳마다 여러 줄로 오므로 사건 위치(startX·startY) 하나로 합침 */
    fun safe(rows: List<Map<String, String>>): List<ItsRoadFeature> =
        rows.filter { !it["incId"].isNullOrBlank() }.groupBy { it["incId"] }.values.mapNotNull { group ->
            val r = group.first()
            val lat = lat(r["startY"]) ?: return@mapNotNull null
            val lng = lng(r["startX"]) ?: return@mapNotNull null
            val at = r["analDtmc"]?.takeIf { it.length >= 12 }?.let { "${it.substring(4, 6)}.${it.substring(6, 8)} ${it.substring(8, 10)}:${it.substring(10, 12)} 기준" }
            ItsRoadFeature(
                id = "$SAFE:${r["incId"]}",
                layer = SAFE,
                title = r["contentMsg"]?.trim().orEmpty().ifBlank { "안전주행 안내" },
                details = listOfNotNull(
                    r["routeName"]?.let { n -> "노선: $n" + (r["updownDiv"]?.let { d -> if (d == "S") " (기점 방향)" else " (종점 방향)" }.orEmpty()) },
                    at,
                ).joinToString("\n"),
                lat = lat,
                lng = lng,
            )
        }

    private fun lat(v: String?) = v?.toDoubleOrNull()?.takeIf { it in 30.0..40.0 }
    private fun lng(v: String?) = v?.toDoubleOrNull()?.takeIf { it in 123.0..133.0 }

    fun rest(rows: List<Map<String, String>>): List<ItsRoadFeature> = rows.mapNotNull { r ->
        val lat = lat(r["yValue"]) ?: return@mapNotNull null
        val lng = lng(r["xValue"]) ?: return@mapNotNull null
        ItsRoadFeature(
            id = "$REST:${r["stdRestCd"] ?: r["unitCode"]}",
            layer = REST,
            title = r["unitName"].orEmpty().ifBlank { "휴게소" },
            details = listOfNotNull(r["routeName"]?.let { "노선: $it" }).joinToString("\n"),
            lat = lat,
            lng = lng,
        )
    }

    fun toll(rows: List<Map<String, String>>): List<ItsRoadFeature> = rows.mapNotNull { r ->
        val lat = lat(r["yValue"]) ?: return@mapNotNull null
        val lng = lng(r["xValue"]) ?: return@mapNotNull null
        ItsRoadFeature(
            id = "$TOLL:${r["unitCode"]?.trim()}",
            layer = TOLL,
            title = r["unitName"].orEmpty().ifBlank { "영업소" } + " 영업소",
            details = listOfNotNull(r["routeName"]?.let { "노선: $it" }).joinToString("\n"),
            lat = lat,
            lng = lng,
        )
    }

    fun ic(rows: List<Map<String, String>>): List<ItsRoadFeature> = rows.mapNotNull { r ->
        val lat = lat(r["yValue"]) ?: return@mapNotNull null
        val lng = lng(r["xValue"]) ?: return@mapNotNull null
        ItsRoadFeature(
            id = "$IC:${r["icCode"]}",
            layer = IC,
            title = r["icName"].orEmpty().ifBlank { "IC·JCT" },
            details = listOfNotNull(r["routeName"]?.let { "노선: $it" }).joinToString("\n"),
            lat = lat,
            lng = lng,
        )
    }

    /** 전광표지판: 이 API 는 xCoord 가 위도, yCoord 가 경도 (이름과 반대) */
    fun vms(rows: List<Map<String, String>>): List<ItsRoadFeature> = rows.mapNotNull { r ->
        val lat = lat(r["xCoord"]) ?: return@mapNotNull null
        val lng = lng(r["yCoord"]) ?: return@mapNotNull null
        val message = listOfNotNull(r["vmsMessage"], r["vmsMessage2"]).map { it.trim() }.filter { it.isNotEmpty() }
        ItsRoadFeature(
            id = "$VMS:${r["vmsId"]}",
            layer = VMS,
            title = message.firstOrNull() ?: "전광표지판",
            details = listOfNotNull(
                message.drop(1).takeIf { it.isNotEmpty() }?.joinToString("\n"),
                r["routeName"]?.let { n -> "노선: $n" + (r["updownType"]?.let { d -> if (d == "E") " (하행)" else " (상행)" }.orEmpty()) },
                r["centerName"],
            ).joinToString("\n"),
            lat = lat,
            lng = lng,
        )
    }
}
