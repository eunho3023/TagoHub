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
 * 교통안전공단 버스정보시스템(tsbis.kr) 노선 버스 위치. 교통안전공단 노선(TSB…)에서 TAGO 가 비었을 때 씀:
 * 홍천·봉화·합천처럼 TAGO 에는 0대인데 여기에는 버스가 있었음 (2026-12-08). 웹은 서버 /w/tsbis 로 (브라우저는 다른 사이트라 막힘)
 */
object Tsbis {
    const val PREFIX = "TSB"
    /** 이보다 오래된 위치는 지금 안 다니는 차 (철원 노선에 4월에 멈춘 차가 그대로 옴) */
    const val FRESH_MS = 5 * 60 * 1000L
    private val TIME = DateTimeFormatter.ofPattern("yyyyMMddHHmmss")
    private val KST = ZoneId.of("Asia/Seoul")

    fun isTsbis(routeId: String) = routeId.length == 12 && routeId.startsWith(PREFIX) && routeId.drop(3).all { it.isDigit() }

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
    suspend fun buses(routeId: String, stops: List<RouteStop>): TagoResult<List<BusLocation>> = try {
        TagoResult.Success(withContext(Dispatchers.IO) {
            val req = Request.Builder().url("https://www.tsbis.kr/api/routes/${routeId.removePrefix(Tsbis.PREFIX)}/vehicles")
                // 우리 앱 이름을 밝혀 물음 (curl 기본 이름은 막힘)
                .header("User-Agent", "TagoHub/1.0 (Android bus info app)")
                .header("Referer", "https://www.tsbis.kr/search")
                .get().build()
            client.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (!res.isSuccessful) throw IOException("교통안전공단 버스 HTTP ${res.code}")
                Tsbis.buses(text, stops)
            }
        })
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        TagoResult.Error(e.message ?: "교통안전공단 버스 오류")
    }

    private companion object {
        val httpClient: OkHttpClient = Http.builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
    }
}
