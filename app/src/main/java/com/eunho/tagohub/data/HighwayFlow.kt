package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * 고속도로 소통 (앱, 2026-12-21 사용자 "앱 고속도로도 웹처럼 해줘"). 웹 site/js/topis.js exflowLines 와 같은 자료·기준.
 *  - 링크 모양: 서버 data/files/ex_links.json (pipeline/build_ex_links.py, 고속국도·도시고속 본선, 다섯째 값은 같은 방향 도로공사 검지기)
 *  - 실시간: 서버 /w/ex/flow {t, s: {링크: 시속}(국가교통정보센터), v: {검지기: [등급, 시속, 구간]}(한국도로공사)}
 * 링크 시속이 있으면 70·40 기준, 없으면 붙여 둔 검지기의 도로공사 등급 (국가교통정보센터는 고속도로 본선의 42% 남짓만 줌).
 * 예전 앱은 도로공사 검지기 사이를 이은 선만 그렸음 (ExMapLayers.flowIn, 서버를 못 쓰면 그것으로)
 */
object HighwayFlow {
    private const val FREE = 70
    private const val SLOW = 40
    private const val KEEP_MS = 2 * 60_000L
    /** 선 자료가 길 가운데에서 이미 벌어진 m (pipeline/lane_side.py, 웹 flowSide(z, 3)) */
    private const val SIDE_HAVE_M = 3.0

    /** 시속 → 등급 (웹 speedGrade 와 같음). 0 자료 없음 */
    fun speedGrade(kmh: Int?): Int = when {
        kmh == null || kmh <= 0 -> 0
        kmh >= FREE -> 1
        kmh >= SLOW -> 2
        else -> 3
    }

    /** 링크 등급: 국가교통정보센터 시속 먼저, 없으면 검지기 도로공사 등급 (웹 highwayGrade) */
    fun gradeOf(l: RoadFlow.Link, speeds: Map<String, Int>, ex: Map<String, Int>): Int =
        speedGrade(speeds[l.id]).takeIf { it > 0 } ?: l.vds?.let { ex[it] } ?: 0

    /** [at] 국가교통정보센터, [exAt] 한국도로공사 측정 시각 (모르면 null: 받은 때로 봄) */
    class Now(val speeds: Map<String, Int>, val ex: Map<String, Int>, val exSpeed: Map<String, Int>, val at: Long? = null, val exAt: Long? = null) {
        /** 오래된 쪽을 뺀 것 (둘 다 오래됐으면 null, 웹 freshHighway). [got] 받은 때 */
        fun fresh(got: Long, now: Long): Now? {
            val s = speeds.isNotEmpty() && !FlowAge.isOld(at ?: got, now)
            val v = ex.isNotEmpty() && !FlowAge.isOld(exAt ?: got, now)
            if (!s && !v) return null
            return Now(if (s) speeds else emptyMap(), if (v) ex else emptyMap(), if (v) exSpeed else emptyMap(), if (s) at ?: got else null, if (v) exAt ?: got else null)
        }
    }

    /** 지금 보는 고속도로의 소통이 늦거나 못 받았는지 (지도 위 안내). 예전 방법으로 새 자료를 받으면 ItsRoadRepository 가 끔 */
    @Volatile var late = false

    /** /w/ex/flow 답 → 링크 시속·검지기 등급 */
    fun parseNow(text: String?): Now? {
        val o = runCatching { JSONObject(text ?: return null) }.getOrNull() ?: return null
        val s = o.optJSONObject("s")
        val v = o.optJSONObject("v")
        val speeds = s?.keys()?.asSequence()?.associateWith { s.optInt(it) }?.filterValues { it > 0 }.orEmpty()
        val ex = HashMap<String, Int>()
        val exSpeed = HashMap<String, Int>()
        v?.keys()?.forEach { k ->
            val a = v.optJSONArray(k) ?: return@forEach
            val g = a.optInt(0)
            if (g in 1..3) ex[k] = g
            if (!a.isNull(1)) a.optInt(1).takeIf { it > 0 }?.let { exSpeed[k] = it }
        }
        // s 가 없는 답은 t 가 도로공사 시각 (서버 exFlowWeb)
        val t = FlowAge.time(o.optString("t"))
        return if (speeds.isEmpty() && ex.isEmpty()) null else Now(speeds, ex, exSpeed, t, if (s != null) FlowAge.time(o.optString("vt")) else t)
    }

    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(70, TimeUnit.SECONDS).build() }
    @Volatile private var links: List<RoadFlow.Link>? = null
    @Volatile private var now: Pair<Long, Now>? = null

    private suspend fun get(path: String): String? = withContext(Dispatchers.IO) {
        val base = DataProxy.current?.url?.trimEnd('/') ?: return@withContext null
        val url = "$base/$path".toHttpUrlOrNull() ?: return@withContext null
        runCatching {
            client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.string() else null }
        }.getOrNull()
    }

    private suspend fun allLinks(): List<RoadFlow.Link> {
        links?.let { return it }
        val ls = withContext(Dispatchers.Default) { RoadFlow.parseLinks(get("data/files/ex_links.json")) }
        if (ls.isNotEmpty()) links = ls
        return ls
    }

    internal suspend fun current(): Now? {
        val t = System.currentTimeMillis()
        now?.takeIf { t - it.first < KEEP_MS }?.let { (got, n) -> n.fresh(got, t)?.let { return it } }
        parseNow(get("w/ex/flow"))?.let { now = System.currentTimeMillis() to it }
        // 새로 못 받으면 지난 것을 오래되기 전까지만
        return now?.let { (got, n) -> n.fresh(got, System.currentTimeMillis()) }
    }

    /** 지도 층: 화면 (남, 서, 북, 동) 에 걸친 고속도로 소통 선. 서버를 못 쓰면 빈 목록 (부르는 쪽이 예전 방법으로) */
    suspend fun features(s: Double, w: Double, n: Double, e: Double): List<ItsRoadFeature> {
        val ls = allLinks()
        if (ls.isEmpty()) return emptyList()
        val inBox = withContext(Dispatchers.Default) { ls.filter { l -> PathMath.touches(l.pts, s, w, n, e) } }
        val nw = current()
        late = nw == null && inBox.isNotEmpty()
        if (nw == null) return emptyList()
        val at = listOfNotNull(nw.at, nw.exAt).minOrNull()
        return withContext(Dispatchers.Default) {
            RoadFlow.segmentsBy(inBox, { l -> gradeOf(l, nw.speeds, nw.ex) }, 0).map { (g, pts, l) ->
                val mid = pts[pts.size / 2]
                val its = nw.speeds[l.id]
                val kmh = its ?: l.vds?.let { nw.exSpeed[it] }
                ItsRoadFeature(
                    "${ExMapLayers.FLOW}:$g:${l.id}", ExMapLayers.FLOW, "고속도로 소통",
                    listOfNotNull(kmh?.let { "$it km/h" }, when (g) { 1 -> "원활"; 2 -> "서행"; else -> "정체" },
                        if (its != null) "국가교통정보센터" else "한국도로공사").joinToString(" · "),
                    mid.lat, mid.lng,
                    path = pts,
                    sideHave = SIDE_HAVE_M,
                    at = at,
                )
            }
        }
    }
}
