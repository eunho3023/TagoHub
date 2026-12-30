package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot

/**
 * 자동차 길 위의 사고·공사·통제 (2026-12-30, 웹 site/js/onway.js 와 같은 방법).
 * 전국 목록을 받아 휴대폰 안에서 견줌: 경로는 서버로 보내지 않음.
 * 자료에 방향이 없어 반대쪽 차로 것이 섞일 수 있고, "전면통제"도 지하차도만인 경우가 있어 길을 바꾸지 않고 알리기만 함.
 */
object OnWay {
    class Event(val kind: String, val detail: String, val road: String, val msg: String, val from: String?, val to: String?, val lat: Double, val lng: Double) {
        val label get() = if (kind == "교통사고") "사고" else if (kind == "기타돌발") "돌발" else kind.ifBlank { "돌발" }
        /** 못 지나갈 수도 있는 것 */
        val mayBlock get() = BLOCK.containsMatchIn("$detail $msg")
        fun text(at: Int) = listOfNotNull(NavText.short(at.toDouble()) + " 지점", road, msg, EventTime.period(from, to)).filter { it.isNotBlank() }.joinToString(" · ")
    }
    /** [at] 출발부터 m */
    class Hit(val event: Event, val at: Int)

    private val BLOCK = Regex("""전면\s*(통제|차단)|폐쇄|통행\s*금지|전체차로""")
    private const val NEAR_M = 40.0
    private const val KY = 111_000.0
    private const val TTL_MS = 3 * 60_000L
    @Volatile private var cache: Pair<Long, List<Event>>? = null

    internal fun parse(text: String): List<Event> =
        ((MiniJson.parse(text) as? Map<*, *>)?.get("items") as? List<*>).orEmpty().mapNotNull { row ->
            val m = row as? Map<*, *> ?: return@mapNotNull null
            fun s(k: String) = m[k]?.toString()?.takeIf { it != "null" }.orEmpty()
            val lat = s("lat").toDoubleOrNull() ?: return@mapNotNull null
            val lng = s("lng").toDoubleOrNull() ?: return@mapNotNull null
            Event(s("kind"), s("detail"), s("road"), s("msg"), s("from").ifBlank { null }, s("to").ifBlank { null }, lat, lng)
        }

    /** 지금 전국 목록 (못 받으면 빈 목록) */
    suspend fun events(): List<Event> {
        cache?.takeIf { System.currentTimeMillis() - it.first < TTL_MS }?.let { return it.second }
        val text = RoadFlow.get("w/its/event") ?: return emptyList()
        return withContext(Dispatchers.Default) { runCatching { parse(text) }.getOrNull().orEmpty() }.also { if (it.isNotEmpty()) cache = System.currentTimeMillis() to it }
    }

    /** [r] 에 가는 길의 일을 붙임. 늦거나 실패하면 그대로 */
    suspend fun attach(r: DriveRoute): DriveRoute = try {
        withTimeoutOrNull(5000) { events() }?.let { l -> withContext(Dispatchers.Default) { r.copy(events = on(r.parts, l)) } } ?: r
    } catch (e: CancellationException) { throw e } catch (e: Exception) { r }

    /** 자동차 길 [parts] 위에 있는 것을 가는 차례대로 */
    fun on(parts: List<DrivePart>, list: List<Event>, now: Long = System.currentTimeMillis()): List<Hit> {
        class Box(val p: DrivePart, val at: Double) {
            val s = p.pts.minOf { it.lat } - 0.0005; val n = p.pts.maxOf { it.lat } + 0.0005
            val w = p.pts.minOf { it.lng } - 0.0006; val e = p.pts.maxOf { it.lng } + 0.0006
        }
        var sum = 0.0
        val boxes = parts.mapNotNull { p -> val at = sum; sum += p.m; if (p.pts.isEmpty()) null else Box(p, at) }
        val out = LinkedHashMap<String, Hit>()
        for (x in list) {
            if (!EventTime.on(x.kind, x.from, x.to, now)) continue
            val highway = if (x.road.isBlank()) null else x.road.startsWith("고속도로")
            val kx = KY * cos(x.lat * PI / 180)
            var best = NEAR_M; var at = -1.0
            for (q in boxes) {
                if (x.lat < q.s || x.lat > q.n || x.lng < q.w || x.lng > q.e) continue
                // 고속도로 위 일은 고속도로를 달릴 때만, 아래 일반도로 일은 일반도로를 달릴 때만
                if (highway != null && highway != (q.p.rank <= 2) && !q.p.ramp) continue
                var gone = 0.0
                for ((a, b) in q.p.pts.zipWithNext()) {
                    val ax = (a.lng - x.lng) * kx; val ay = (a.lat - x.lat) * KY
                    val dx = (b.lng - a.lng) * kx; val dy = (b.lat - a.lat) * KY
                    val len = hypot(dx, dy)
                    val t = if (len > 0) (-(ax * dx + ay * dy) / (len * len)).coerceIn(0.0, 1.0) else 0.0
                    val d = hypot(ax + dx * t, ay + dy * t)
                    if (d <= best) { best = d; at = q.at + gone + len * t }
                    gone += len
                }
            }
            if (at < 0) continue
            val key = "${x.kind}|${x.road}|${x.msg.ifBlank { "${x.lat},${x.lng}" }}"
            if (out[key].let { it == null || it.at > at }) out[key] = Hit(x, at.toInt())
        }
        return out.values.sortedBy { it.at }
    }

    private val ORDER = listOf("통제", "사고", "재난", "돌발", "공사")
    /** "사고 1곳 · 공사 3곳" (급한 것부터) */
    fun count(l: List<Hit>): String = l.groupingBy { it.event.label }.eachCount().entries
        .sortedBy { (k, _) -> ORDER.indexOf(k).let { if (it < 0) ORDER.size else it } }.joinToString(" · ") { (k, v) -> "$k ${v}곳" }
}
