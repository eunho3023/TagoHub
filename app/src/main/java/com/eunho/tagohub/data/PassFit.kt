package com.eunho.tagohub.data

import android.util.Log
import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import java.time.LocalDate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * 기점에서 이 정류장까지 걸리는 분(거리·구간 어림)을 실제 통과 기록에 맞춤 (2026-12-25 전주 420: 어림 21분, 실제 16분이라 버스가 간 뒤에도 "4분 후").
 * 웹 site/js/routerows.js fitOffset 과 같은 규칙
 */
object PassFit {
    const val DAYS = 28
    const val MIN_N = 8
    const val WINDOW = 12.0
    private const val KEEP_MS = 60 * 60 * 1000L
    private val client by lazy { Http.builder().connectTimeout(3, TimeUnit.SECONDS).readTimeout(4, TimeUnit.SECONDS).build() }
    private val memo = ConcurrentHashMap<String, Pair<Long, Map<String, List<Long>>>>()

    private fun middle(xs: List<Int>): Double = xs.sorted().let { a -> val h = a.size / 2; if (a.size % 2 == 1) a[h].toDouble() else (a[h - 1] + a[h]) / 2.0 }

    /** [deps]: 요일마다 기점 출발 분, [minutes]: 통과 기록(1970년부터 분). 같은 종류 요일의 기록이 모자라면(공휴일) 모든 요일 것으로, 그래도 모자라거나 기점 바로 옆이면 [off] 그대로 */
    fun fit(off: Double, deps: Map<DayKind, List<Int>>, minutes: List<Long>?, day: DayKind): Double {
        if (off < 3 || minutes.isNullOrEmpty()) return off
        // 앞뒤 차를 잘못 집지 않게 배차 간격의 절반까지만
        val plan = deps.filterValues { it.size > 1 }.mapValues { (_, v) -> v.sorted().let { a -> a to minOf(WINDOW, middle(a.zipWithNext { x, y -> y - x }) / 2) } }
        val all = minutes.mapNotNull { m ->
            val k = m + 540; val d = Math.floorDiv(k - 180, 1440L); val t = (k - d * 1440).toInt()   // 운행일은 03시에 바뀜
            val kind = DayKind.of(LocalDate.ofEpochDay(d)); val (a, win) = plan[kind] ?: return@mapNotNull null
            a.map { t - it }.filter { abs(it - off) <= win }.minByOrNull { abs(it - off) }?.let { kind to it }
        }
        val same = all.filter { it.first == day }
        return if (same.size >= MIN_N) middle(same.map { it.second }) else if (all.size >= MIN_N) middle(all.map { it.second }) else off
    }

    fun parse(body: String?): Map<String, List<Long>> {
        val root = runCatching { MiniJson.parse(body.orEmpty()) as? Map<*, *> }.getOrNull() ?: return emptyMap()
        return (root["routes"] as? Map<*, *>).orEmpty().entries.associate { (k, v) -> k.toString() to (v as? List<*>).orEmpty().mapNotNull { it?.toString()?.toDoubleOrNull()?.toLong() } }
    }

    /** 이 정류장의 노선별 최근 통과 기록. 같은 정류장의 노선을 한 번에 묻고 1시간 기억, 못 받으면 빈 지도 */
    suspend fun fetch(nodeId: String, routeIds: Collection<String>): Map<String, List<Long>> {
        val ids = routeIds.distinct().sorted().take(60)
        if (ids.isEmpty()) return emptyMap()
        val key = nodeId + "|" + ids.joinToString(",")
        val now = System.currentTimeMillis()
        memo[key]?.let { (at, v) -> if (now - at < KEEP_MS) return v }
        val base = DataProxy.current?.url?.trimEnd('/') ?: return emptyMap()
        val got = withContext(Dispatchers.IO) {
            runCatching {
                val url = "$base/w/log/stop".toHttpUrl().newBuilder().addQueryParameter("node", nodeId)
                    .apply { ids.forEach { addQueryParameter("route", it) } }.addQueryParameter("days", DAYS.toString()).build()
                client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) parse(r.body?.string()) else null }
            }.onFailure { Log.w("TagoMap", "통과 기록 $nodeId 실패: ${it.message}") }.getOrNull()
        } ?: return emptyMap()
        memo[key] = now to got
        return got
    }
}
