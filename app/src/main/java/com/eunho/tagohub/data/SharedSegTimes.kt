package com.eunho.tagohub.data

import android.util.Log
import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * 정류장 사이 실제 소요시간 (서버 /w/log/segs, server/tago-proxy/src/log.js): 서버가 버스 위치를 받을 때마다
 * 같은 버스가 정류장 A 에 온 때부터 다음 정류장 B 에 온 때까지 걸린 시간을 노선·정류장 쌍마다 평균한 것.
 * 정류장 시간표의 "기점에서 이 정류장까지 걸리는 시간"에 씀 ([RouteTravel.timetableFn]). 웹도 같은 자료라 앱·웹 시각이 같음 (2026-12-17)
 */
object SharedSegTimes {
    private const val KEEP_MS = 60 * 60 * 1000L
    private val client by lazy { Http.builder().connectTimeout(4, TimeUnit.SECONDS).readTimeout(5, TimeUnit.SECONDS).build() }
    private val memo = ConcurrentHashMap<String, Pair<Long, Map<String, Double>>>()

    /** 서버 응답 → "정류장a|정류장b" → 초 */
    fun parse(body: String?): Map<String, Double> {
        val root = runCatching { MiniJson.parse(body.orEmpty()) as? Map<*, *> }.getOrNull() ?: return emptyMap()
        val out = HashMap<String, Double>()
        (root["segs"] as? List<*>).orEmpty().forEach { s ->
            val l = s as? List<*> ?: return@forEach
            val a = l.getOrNull(0)?.toString() ?: return@forEach
            val b = l.getOrNull(1)?.toString() ?: return@forEach
            val sec = l.getOrNull(2)?.toString()?.toDoubleOrNull() ?: return@forEach
            if (sec > 0) out["$a|$b"] = sec
        }
        return out
    }

    /** 노선의 정류장 사이 실제 소요시간. 못 받으면 빈 지도 (그러면 거리 어림), 1시간 기억 */
    suspend fun fetch(routeId: String): Map<String, Double> {
        val now = System.currentTimeMillis()
        memo[routeId]?.let { (at, v) -> if (now - at < KEEP_MS) return v }
        val base = DataProxy.current?.url?.trimEnd('/') ?: return emptyMap()
        val got = withContext(Dispatchers.IO) {
            runCatching {
                val url = "$base/w/log/segs".toHttpUrl().newBuilder().addQueryParameter("route", routeId).build()
                client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) parse(r.body?.string()) else null }
            }.onFailure { Log.w("TagoMap", "정류장 사이 소요시간 $routeId 실패: ${it.message}") }.getOrNull()
        } ?: return emptyMap()
        memo[routeId] = now to got
        return got
    }
}
