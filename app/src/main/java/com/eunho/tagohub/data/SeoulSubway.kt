package com.eunho.tagohub.data

import com.eunho.tagohub.BuildConfig
import com.eunho.tagohub.core.SeoulXml
import com.eunho.tagohub.core.TagoApiException
import com.eunho.tagohub.core.TagoResult
import kotlinx.coroutines.CancellationException
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.io.IOException
import java.util.concurrent.TimeUnit

/** 서울 열린데이터광장 실시간 지하철 (http://swopenapi.seoul.go.kr) */
interface SeoulSubwayApi {
    /** 노선별 운행 중 열차 위치. line 은 "1호선", "경의중앙선" 같은 한글 노선명 */
    suspend fun positions(key: String, start: Int, end: Int, line: String): String

    /** 역별 도착 예정 열차. station 은 "서울", "종각" 같은 역명 */
    suspend fun arrivals(key: String, start: Int, end: Int, station: String): String
}

/** [SeoulSubwayApi] 를 Ktor 로 (기본 주소·OkHttp 설정은 [httpGetter] 를 만드는 쪽이 정함) */
class SeoulSubwayApiHttp(private val get: HttpGetter) : SeoulSubwayApi {
    override suspend fun positions(key: String, start: Int, end: Int, line: String): String =
        get("${key}/xml/realtimePosition/${start.toString()}/${end.toString()}/${line}", listOf())

    override suspend fun arrivals(key: String, start: Int, end: Int, station: String): String =
        get("${key}/xml/realtimeStationArrival/${start.toString()}/${end.toString()}/${station}", listOf())
}

/**
 * 도착을 물을 때 서울시가 쓰는 역 이름이 우리 이름과 다른 곳 ("노선 ID|우리 이름" → 서울시 이름).
 * 2026-12-24 realtimeStationArrival/ALL 응답으로 19개 노선 모든 역을 맞대어 찾음. 웹 trainpos.js ASK_NAMES 와 같은 목록
 */
object SeoulStationNames {
    private val names = mapOf(
        "1032|서울" to "서울역", "1001|평택지제" to "지제", "1063|신촌" to "신촌(경의중앙선)", "1081|세종대왕릉" to "세종왕릉", "1006|응암" to "응암순환(상선)",
        "1007|공릉" to "공릉(서울산업대입구)", "1007|자양" to "뚝섬유원지", "1007|상도" to "상도(중앙대앞)", "1008|남한산성입구" to "남한산성입구(성남법원,검찰청)",
        "1009|올림픽공원" to "올림픽공원", "1092|4.19민주묘지" to "4.19 민주묘지", "1007|이수" to "총신대입구(이수)", "1007|총신대입구" to "총신대입구(이수)",
        "1004|총신대입구" to "총신대입구(이수)", "1001|쌍용" to "쌍용(나사렛대)",
    )

    /** 역 [name] 의 노선 [lines] 가운데 다른 이름으로 물어야 하는 것들 */
    fun ask(name: String, lines: Set<String>): List<String> = lines.mapNotNull { names["$it|${StationName.norm(name)}"] }.distinct()
}

class SeoulSubwayRepository(private val api: SeoulSubwayApi) {
    private val key = BuildConfig.SEOUL_SUBWAY_KEY.trim()
    val hasKey: Boolean get() = key.isNotEmpty()

    private suspend fun <T> run(block: suspend () -> T): TagoResult<T> {
        if (!hasKey) return TagoResult.Error(com.eunho.tagohub.core.DevMode.msg("서울 실시간 지하철 키가 없습니다. local.properties 에 SEOUL_SUBWAY_KEY 를 추가하세요."))
        return try {
            TagoResult.Success(block())
        } catch (e: CancellationException) {
            throw e
        } catch (e: TagoApiException) {
            TagoResult.Error(e.message ?: "서울 API 오류")
        } catch (e: IOException) {
            TagoResult.Error("서울 실시간 API 연결 실패")
        } catch (e: Exception) {
            TagoResult.Error(e.message ?: e.javaClass.simpleName)
        }
    }

    suspend fun positions(line: SeoulLine) = run {
        SeoulMappers.newest(SeoulXml.parse(api.positions(key, 0, 300, line.apiName)).map(SeoulMappers::train))
    }

    /**
     * 역 도착정보. 서울 API 역명은 괄호를 붙이는 경우가 있어(예: 총신대입구(이수)) 정규화한 이름으로 먼저 찾고,
     * 비면 원래 표기로 한 번 더 찾는다.
     */
    suspend fun arrivals(group: StationGroup) = run {
        val lines = group.seoulLineIds
        val rows = ArrayList<SubwayArrival>()
        // 서울시가 노선마다 다른 이름을 쓰는 역이 있어 (서울역 GTX-A 는 "서울역") 그 이름부터 모두 물음
        val own = SeoulStationNames.ask(group.name, lines)
        for (n in own) rows += SeoulXml.parse(api.arrivals(key, 0, 60, n)).map(SeoulMappers::arrival)
        val names = (listOf(group.name) + group.stations.map { it.name.removeSuffix("역") }).distinct() - own.toSet()
        for (n in names) {
            if (rows.map { it.lineId }.containsAll(lines)) break
            val got = SeoulXml.parse(api.arrivals(key, 0, 60, n)).map(SeoulMappers::arrival)
            val have = rows.map { it.lineId }.toSet()
            rows += got.filter { it.lineId !in have }
            if (got.isNotEmpty()) break
        }
        rows.filter { it.lineId in lines } // 같은 이름 다른 역(양평 등) 제거
            .sortedWith(compareBy({ it.lineId }, { it.upDown }, { it.order ?: "" }, { it.seconds ?: Int.MAX_VALUE }))
    }

    /** 길찾기: 역 [name] 의 노선 [line] 하나만 ([SubRide.trainsFor] 가 골라 씀) */
    suspend fun arrivalsOn(name: String, line: String) = run {
        for (n in SubRide.askNames(name, line)) {
            val got = SeoulXml.parse(api.arrivals(key, 0, 60, n)).map(SeoulMappers::arrival).filter { it.lineId == line }
            if (got.isNotEmpty()) return@run got
        }
        emptyList()
    }

    companion object {
        fun create(): SeoulSubwayRepository {
            val client = Http.builder()
                .protocols(listOf(Protocol.HTTP_1_1))
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(15, TimeUnit.SECONDS)
                .build()
            val api = SeoulSubwayApiHttp(httpGetter("http://swopenapi.seoul.go.kr/api/subway/", client))
            return SeoulSubwayRepository(api)
        }
    }
}
