package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.core.MiniJson
import com.eunho.tagohub.core.TagoResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/**
 * 교통안전공단 버스정보시스템(tsbis.kr) 노선 버스 위치·정류장 도착. 교통안전공단 노선·정류장(TSB…, 전국 52개 시군)은 이것을 TAGO 보다 먼저 씀:
 * 홍천·봉화·합천처럼 TAGO 에는 0대인데 여기에는 버스가 있었고 (2026-12-08), 같은 순간에 비교하니 여기는 0.1초, TAGO 는 보통 2.7초·길면 12초에
 * 1~2분 옛것이었음 (2026-12-30 사용자 신고 "구례 버스가 늦게 뜨고, 다니는데 없다고 나온다"). 웹은 서버 /w/tsbis 로 (브라우저는 다른 사이트라 막힘)
 */
object Tsbis {
    const val PREFIX = "TSB"
    /** 이보다 오래된 위치는 지금 안 다니는 차 (철원 노선에 4월에 멈춘 차가 그대로 옴) */
    const val FRESH_MS = 5 * 60 * 1000L
    private val TIME = DateTimeFormatter.ofPattern("yyyyMMddHHmmss")
    private val KST = ZoneId.of("Asia/Seoul")

    /** 노선 id 앞 세 자리 → 운영하는 시군의 TAGO 도시코드 (웹 busdata.js TSB_CITY 와 같음) */
    private val CITY = mapOf(
        "254" to "32050", "257" to "32310", "259" to "32330", "262" to "32360", "277" to "33340", "279" to "33350", "280" to "33360", "281" to "33370",
        "282" to "33380", "290" to "34060", "294" to "34330", "300" to "34390", "309" to "35040", "311" to "35060", "313" to "35320", "314" to "35330",
        "315" to "35340", "316" to "35350", "317" to "35360", "318" to "35370", "319" to "35380", "331" to "36330", "332" to "36350", "335" to "36380",
        "337" to "36400", "338" to "36410", "342" to "36450", "343" to "36460", "344" to "36470", "345" to "36480", "356" to "37060", "358" to "37080",
        "359" to "37090", "362" to "37320", "366" to "37360", "367" to "37370", "368" to "37380", "369" to "37390", "371" to "37410", "372" to "37420",
        "373" to "37430", "383" to "38050", "389" to "38310", "390" to "38320", "391" to "38330", "392" to "38340", "393" to "38350", "394" to "38360",
        "395" to "38370", "396" to "38380", "397" to "38390", "398" to "38400",
    )

    /** 이 노선을 운영하는 시군 (교통안전공단 노선이 아니거나 모르면 null) */
    fun cityOf(routeId: String): String? = if (isTsbis(routeId)) CITY[routeId.substring(3, 6)] else null

    fun isTsbis(routeId: String) = routeId.length == 12 && routeId.startsWith(PREFIX) && routeId.drop(3).all { it.isDigit() }

    /** 공단의 노선 종류 이름("일반형농어촌버스") → 색이 같은 우리 이름 (웹 tsbisType 과 같음) */
    private fun type(t: String?): String = when {
        t == null -> "일반버스"
        "농어촌" in t -> "농어촌"
        "마을" in t -> "마을버스"
        listOf("좌석", "직행", "급행", "광역").any { it in t } -> t
        else -> "일반버스"
    }

    /**
     * 정류장 도착 응답 {"success":true,"data":[{routeId, routeNm, routeTyNm, buses:[{arrvTimeSeconds, remainStaCnt, curStationNm, procTime}]}]}.
     * 남은 초는 자료 시각(procTime) 기준이라 지난 만큼 뺌. success 가 아니면 IOException (웹 tsbisArrivalList 와 같음)
     */
    fun arrivals(body: String, now: Long = System.currentTimeMillis()): List<BusArrival> {
        val root = MiniJson.parse(body) as? Map<*, *> ?: throw IOException("교통안전공단 도착 응답 형식이 올바르지 않습니다.")
        if (root["success"]?.toString() != "true") throw IOException("교통안전공단 도착 응답 실패")
        val data = root["data"] as? List<*> ?: throw IOException("교통안전공단 도착 응답에 자료가 없습니다.")
        return data.flatMap { v ->
            val r = v as? Map<*, *> ?: return@flatMap emptyList()
            val id = r["routeId"]?.toString()?.takeIf { it.length == 9 } ?: return@flatMap emptyList()
            (r["buses"] as? List<*>).orEmpty().mapNotNull { x ->
                val b = x as? Map<*, *> ?: return@mapNotNull null
                val at = time(b["procTime"]?.toString()) ?: return@mapNotNull null
                val sec = b["arrvTimeSeconds"]?.toString()?.toDoubleOrNull()?.toInt() ?: return@mapNotNull null
                if (now - at > FRESH_MS) return@mapNotNull null
                val left = sec - ((now - at) / 1000).toInt().coerceAtLeast(0)
                val stops = b["remainStaCnt"]?.toString()?.toDoubleOrNull()?.toInt()
                // 이미 지나간 버스(다 줄었고 바로 앞이던 것, 1분 넘게 지난 것)는 뺌: 홈 카드·위젯·승차 알림은 받은 그대로 씀
                if (left < -60 || (left < -3 && (stops == null || stops <= 1))) return@mapNotNull null
                // 지금 있는 정류장(curStationNm)은 넣지 않음: 기점 이름과 같으면 "기점 출발 전"으로 바뀌는데, 구례 노선은 기점·종점이 모두 터미널이고 출발 시각표도 없음
                BusArrival(
                    routeId = PREFIX + id,
                    routeNo = r["routeNm"]?.toString()?.trim().orEmpty(),
                    routeType = type(r["routeTyNm"]?.toString()),
                    vehicleType = null,
                    prevStops = stops,
                    arrSeconds = left.coerceAtLeast(0),
                )
            }
        }.sortedBy { it.arrSeconds }
    }

    /** 공단 자료가 보여 주는 거리 밖으로 보는 정류장 수 (구례·거창에서 18~20정류장 앞 버스까지 줌) */
    const val FAR_STOPS = 20

    /**
     * TAGO 도착([far], [ageSec]초 전에 받음)에서 공단 자료([near])에 없는 먼 버스만 (논산·부안은 40정류장 넘게 남은 버스가 TAGO 에만 있음).
     * TAGO 가 1~2분 옛것이라 같은 버스가 두 번 보이지 않게: 공단에 그 노선 버스가 n대 있으면 TAGO 의 앞 n대와, 그새(받은 뒤 + TAGO 가 늦는 2분) 옮겨 왔을 만큼 가까운 것은 같은 버스로 보고,
     * 한 대도 없으면 [FAR_STOPS]정류장 밖만 (가까운데 공단에 없으면 이미 지나간 버스). 웹 tsbFarOnly 와 같음
     */
    fun farOnly(near: List<BusArrival>, far: List<BusArrival>, ageSec: Int): List<BusArrival> {
        val have = near.groupBy { it.routeId }
        val seen = HashMap<String, Int>()
        val moved = 2 + (ageSec + 120 + 29) / 30   // 30초에 한 정류장
        return far.sortedBy { it.arrSeconds ?: Int.MAX_VALUE }.mapNotNull { a ->
            val k = (seen[a.routeId] ?: 0) + 1
            seen[a.routeId] = k
            val stops = a.prevStops ?: return@mapNotNull null
            val sec = (a.arrSeconds ?: return@mapNotNull null) - ageSec
            val mine = have[a.routeId]
            val same = if (mine != null) k <= mine.size || stops <= mine.maxOf { it.prevStops ?: 0 } + moved else stops < FAR_STOPS
            if (same || sec <= 0) null else a.copy(arrSeconds = sec)
        }
    }

    /** 마지막 정류장에 도착한 버스를 뺀 것 (구례 4-10: 다 돌고 터미널에 선 버스가 TAGO 에 남아 있었음) */
    fun unfinished(buses: List<BusLocation>, stops: List<RouteStop>): List<BusLocation> {
        val last = stops.maxByOrNull { it.ord } ?: return buses
        return buses.filter { b -> b.ord?.let { it < last.ord } ?: (b.nodeId != last.nodeId) }
    }

    /** "20261208183353"(한국 시각) → epoch ms. 못 읽으면 null */
    fun time(s: String?): Long? = runCatching { LocalDateTime.parse(s?.trim(), TIME).atZone(KST).toInstant().toEpochMilli() }.getOrNull()

    /**
     * 응답 {"success":true,"data":[{plateNo, lowYn, coordsX, coordsY, eventTime, curPnodeRouteSeq, curStationId, curStationNm}]} → 최근 위치만.
     * 지금 정류장이 없으면 노선 정류장 중 300m 안 가장 가까운 곳. success 가 아니면 IOException
     */
    fun buses(body: String, stops: List<RouteStop>, now: Long = System.currentTimeMillis()): List<BusLocation> {
        val root = MiniJson.parse(body) as? Map<*, *> ?: throw IOException("교통안전공단 버스 응답 형식이 올바르지 않습니다.")
        if (root["success"]?.toString() != "true") throw IOException("교통안전공단 버스 응답 실패")
        val data = root["data"] as? List<*> ?: return emptyList()
        return data.mapNotNull { v ->
            val m = v as? Map<*, *> ?: return@mapNotNull null
            val lat = m["coordsY"].toString().toDoubleOrNull() ?: return@mapNotNull null
            val lng = m["coordsX"].toString().toDoubleOrNull() ?: return@mapNotNull null
            val at = time(m["eventTime"]?.toString()) ?: return@mapNotNull null
            if (now - at > FRESH_MS) return@mapNotNull null
            val cur = m["curStationId"]?.toString()?.takeIf { it.isNotBlank() && it != "null" }
            var nodeId = cur?.let { PREFIX + it }
            // curPnodeRouteSeq 는 정류장 순번이 아니라 도로 지점까지 센 번호 (진안67: 14번째 정류장인데 52) → 정류장 id 로 찾음
            var ord: Int? = null
            var name = m["curStationNm"]?.toString()?.takeIf { it.isNotBlank() && it != "null" }
            if (nodeId == null) {
                val near = stops.filter { it.lat != null && it.lng != null }
                    .map { it to Geo.meters(lat, lng, it.lat!!, it.lng!!) }
                    .filter { it.second < 300 }.minByOrNull { it.second }?.first
                if (near != null) { nodeId = near.nodeId; ord = near.ord; name = near.name }
            } else {
                // 같은 정류장을 두 번 지나는 노선은 다음 정류장까지 맞는 자리
                val next = m["nextStationId"]?.toString()?.let { PREFIX + it }
                val same = stops.indices.filter { stops[it].nodeId == nodeId }
                ord = (same.firstOrNull { stops.getOrNull(it + 1)?.nodeId == next } ?: same.firstOrNull())?.let { stops[it].ord }
            }
            BusLocation(
                nodeId = nodeId,
                nodeName = name,
                ord = ord,
                vehicleNo = m["plateNo"]?.toString()?.takeIf { it.isNotBlank() && it != "null" } ?: m["vehId"]?.toString() ?: return@mapNotNull null,
                lat = lat,
                lng = lng,
                lowFloor = when (m["lowYn"]?.toString()) { "Y" -> true; "N" -> false; else -> null },
                dataAtMs = at,
            )
        }
    }
}

class TsbisRepository(private val client: OkHttpClient = httpClient) {
    /** 노선 버스 위치 ([routeId] = TSB + 9자리) */
    suspend fun buses(routeId: String, stops: List<RouteStop>): TagoResult<List<BusLocation>> =
        ask("routes/${routeId.removePrefix(Tsbis.PREFIX)}/vehicles") { Tsbis.buses(it, stops) }

    /** 정류장 도착 ([stopId] = TSB + 9자리) */
    suspend fun arrivals(stopId: String): TagoResult<List<BusArrival>> =
        ask("stations/${stopId.removePrefix(Tsbis.PREFIX)}/arrivals") { Tsbis.arrivals(it) }

    private suspend fun <T> ask(path: String, parse: (String) -> T): TagoResult<T> = try {
        TagoResult.Success(withContext(Dispatchers.IO) {
            val req = Request.Builder().url("https://www.tsbis.kr/api/$path")
                // 우리 앱 이름을 밝혀 물음 (curl 기본 이름은 막힘)
                .header("User-Agent", "TagoHub/1.0 (Android bus info app)")
                .header("Referer", "https://www.tsbis.kr/search")
                .get().build()
            client.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (!res.isSuccessful) throw IOException("교통안전공단 버스 HTTP ${res.code}")
                parse(text)
            }
        })
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        TagoResult.Error(e.message ?: "교통안전공단 버스 오류")
    }

    private companion object {
        val httpClient: OkHttpClient = Http.builder()
            // 보통 0.1초. 늦으면 오래 기다리지 않고 TAGO 로
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .build()
    }
}
