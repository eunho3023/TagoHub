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
 * 노선 화면 정류장마다 첫차·막차를 실제로 지난 시각에 맞춤 (2026-12-23 사용자). 서버 /w/log/edges 가 최근 2주의 그날 첫·마지막 통과를 줌.
 * 웹 site/js/routerows.js realTimes, busdata.js edgesOf 와 같은 규칙
 */
object RouteEdges {
    const val MIN_DAYS = 3
    const val WINDOW = 20.0
    private const val KEEP_MS = 60 * 60 * 1000L
    private val client by lazy { Http.builder().connectTimeout(4, TimeUnit.SECONDS).readTimeout(5, TimeUnit.SECONDS).build() }
    private val memo = ConcurrentHashMap<String, Pair<Long, Map<String, List<Day>>>>()

    /** 운행일(1970-01-01 부터 날 수), 그날 첫·마지막 통과 (0시부터 분) */
    data class Day(val day: Long, val first: Int, val last: Int)

    fun parse(body: String?): Map<String, List<Day>> {
        val root = runCatching { MiniJson.parse(body.orEmpty()) as? Map<*, *> }.getOrNull() ?: return emptyMap()
        return (root["nodes"] as? Map<*, *>).orEmpty().entries.associate { (k, v) ->
            k.toString() to (v as? List<*>).orEmpty().mapNotNull { x ->
                val l = (x as? List<*>)?.map { it?.toString()?.toDoubleOrNull() } ?: return@mapNotNull null
                Day(l.getOrNull(0)?.toLong() ?: return@mapNotNull null, l.getOrNull(1)?.toInt() ?: return@mapNotNull null, l.getOrNull(2)?.toInt() ?: return@mapNotNull null)
            }
        }
    }

    suspend fun fetch(routeId: String): Map<String, List<Day>> {
        val now = System.currentTimeMillis()
        memo[routeId]?.let { (at, v) -> if (now - at < KEEP_MS) return v }
        val base = DataProxy.current?.url?.trimEnd('/') ?: return emptyMap()
        val got = withContext(Dispatchers.IO) {
            runCatching {
                val url = "$base/w/log/edges".toHttpUrl().newBuilder().addQueryParameter("route", routeId).build()
                client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) parse(r.body?.string()) else null }
            }.onFailure { Log.w("TagoMap", "첫차·막차 실제 시각 $routeId 실패: ${it.message}") }.getOrNull()
        } ?: return emptyMap()
        memo[routeId] = now to got
        return got
    }

    /** [day] 와 같은 종류의 요일(평일·토·일)만 */
    fun same(days: List<Day>?, day: DayKind): List<Day> = days.orEmpty().filter { DayKind.of(LocalDate.ofEpochDay(it.day)) == day }

    private fun middle(xs: List<Int>): Double = xs.sorted().let { a -> val h = a.size / 2; if (a.size % 2 == 1) a[h].toDouble() else (a[h - 1] + a[h]) / 2.0 }

    /** 어림한 시각(정류장 순서대로, 0번은 기점)을 실제 기록에 맞춤: 어림에서 배차 간격 절반(5~20분) 안인 날이 사흘 넘으면 그 가운데 값, 기록이 없는 정류장은 앞뒤 차이를 이어서 */
    fun realTimes(pred: List<Double>, real: List<List<Int>>, interval: Int? = null): List<Double> {
        val win = if (interval != null && interval > 0) (interval / 2.0).coerceIn(5.0, WINDOW) else WINDOW
        val known = mutableListOf(0 to 0.0)
        for (j in 1 until pred.size) {
            val xs = real.getOrNull(j).orEmpty().filter { abs(it - pred[j]) <= win }
            if (xs.size >= MIN_DAYS) known += j to (middle(xs) - pred[j])
        }
        if (known.size == 1) return pred
        val out = ArrayList<Double>(pred.size)
        var k = 0
        for (j in pred.indices) {
            while (k + 1 < known.size && known[k + 1].first <= j) k++
            val (a, da) = known[k]
            val b = known.getOrNull(k + 1)
            var t = pred[j] + if (b != null) da + (b.second - da) * (j - a) / (b.first - a) else da
            if (j > 0 && pred[j] >= pred[j - 1]) t = maxOf(t, out[j - 1])
            out += t
        }
        return out
    }

    /** 순번 → (첫차, 막차) 어림을 실제 기록에 맞춤 */
    fun adjust(times: Map<Int, Pair<Int, Int>>, stops: List<Pair<Int, String>>, edges: Map<String, List<Day>>, day: DayKind, interval: Int?): Map<Int, Pair<Int, Int>> {
        val rows = stops.filter { times.containsKey(it.first) }
        if (rows.isEmpty() || edges.isEmpty()) return times
        val days = rows.map { same(edges[it.second], day) }
        val first = realTimes(rows.map { times.getValue(it.first).first.toDouble() }, days.map { d -> d.map { it.first } }, interval)
        val last = realTimes(rows.map { times.getValue(it.first).second.toDouble() }, days.map { d -> d.map { it.last } }, interval)
        return times + rows.indices.associate { i -> rows[i].first to (Math.round(first[i]).toInt() to Math.round(last[i]).toInt()) }
    }
}
