package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.IOException
import java.time.LocalDate
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * 지도 재난·통제 레이어 (웹 site/js/topis.js·warn.js 와 같은 자료·말, 2026-12-22 웹과 앱 맞추기):
 * 댐 방류·하천 수위(한강홍수통제소, 서버 10분 저장), 기상특보(기상청, 서버 5분 저장), 여객선 통제(한국해양교통안전공단).
 * 전국을 한 번에 받음. 못 받으면 IOException. 점 색은 id 의 둘째 칸 ("dam:2:1001210")
 */
object AlertLayers {
    const val DAM = "dam"
    const val RIVER = "river"
    const val WARN = "warn"
    const val FERRY = "ferry"
    val LAYERS = setOf(DAM, RIVER, WARN, FERRY)
    /** 전국 [남, 서, 북, 동] */
    val KOREA = doubleArrayOf(31.0, 123.5, 39.5, 132.5)

    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build() }

    private suspend fun get(path: String): String = withContext(Dispatchers.IO) {
        val base = DataProxy.current?.url?.trimEnd('/') ?: throw IOException("서버 주소가 없어요")
        client.newCall(Request.Builder().url("$base/w/$path").build()).execute().use { r ->
            if (!r.isSuccessful) throw IOException("HTTP ${r.code}")
            r.body?.string().orEmpty()
        }
    }

    suspend fun features(layer: String): List<ItsRoadFeature> = when (layer) {
        DAM -> dams(get("dam")).ifEmpty { throw IOException("댐 자료가 비었어요") }
        RIVER -> rivers(get("river")).ifEmpty { throw IOException("하천 수위 자료가 비었어요") }
        WARN -> warns(get("dg/1360000/WthrWrnInfoService/getPwnStatus")) ?: throw IOException("기상특보를 읽지 못했어요")
        FERRY -> ferries(FerryClient.sailingsOf(LocalDate.now()), withContext(Dispatchers.IO) { FerryClient.ports() })
        else -> emptyList()
    }

    private fun items(text: String): List<Map<*, *>> =
        (((runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *>)?.get("items")) as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }
    private fun Map<*, *>.s(k: String) = this[k]?.toString()?.trim()?.takeIf { it.isNotEmpty() && it != "null" }
    private fun Map<*, *>.d(k: String) = s(k)?.toDoubleOrNull()

    private fun m3(v: Double) = if (v >= 100) String.format(Locale.US, "%,d", Math.round(v)) else String.format(Locale.US, "%.1f", v).removeSuffix(".0")

    /** 잰 때 "2026-12-31 14:40" → "14:40 기준". 반나절 넘게 지났으면 날짜도 (어제 값을 오늘 것처럼 보이지 않게, 웹 topis.js damAt 과 같음) */
    fun damAt(at: String?, now: Long = System.currentTimeMillis()): String? = at?.takeIf { it.length > 11 }?.let { t ->
        (if (now - (EventTime.ms(t) ?: now) > 12 * 3_600_000L) t.drop(5) else t.drop(11)) + " 기준"
    }

    /** 등급: 2 초당 100㎥ 이상, 1 방류 중, 0 멈춤·모름 */
    fun dams(text: String): List<ItsRoadFeature> = items(text).mapNotNull { x ->
        val lat = x.d("lat") ?: return@mapNotNull null; val lng = x.d("lng") ?: return@mapNotNull null
        val out = x.d("outflow")
        val now = if (out == null) "방류량 모름" else if (out >= 1) "방류 중 · 초당 ${m3(out)}㎥" else "방류 안 함"
        ItsRoadFeature(
            "$DAM:${if (out == null || out < 1) 0 else if (out >= 100) 2 else 1}:${x.s("id")}", DAM, x.s("name") ?: "댐",
            listOfNotNull(
                now + (x.d("inflow")?.let { " · 유입 초당 ${m3(it)}㎥" } ?: ""),
                x.d("level")?.let { String.format(Locale.US, "저수위 %.2fm", it) },
                listOfNotNull(damAt(x.s("at")), x.s("agency")).joinToString(" · ").ifEmpty { null },
            ).joinToString("\n"), lat, lng,
        )
    }

    private val STAGES = listOf("보통", "관심", "주의", "경보", "심각")

    /** 등급: 0 보통 … 4 심각 */
    fun rivers(text: String): List<ItsRoadFeature> = items(text).mapNotNull { x ->
        val lat = x.d("lat") ?: return@mapNotNull null; val lng = x.d("lng") ?: return@mapNotNull null
        val wl = x.d("wl") ?: return@mapNotNull null
        val stage = x.d("stage")?.toInt()?.coerceIn(0, 4)
        val ref = listOf("관심" to "att", "주의" to "wrn", "경보" to "alm", "심각" to "srs").mapNotNull { (n, k) -> x.d(k)?.takeIf { it > 0 }?.let { "$n ${x.s(k)?.removeSuffix(".0")}" } }.joinToString(" · ")
        ItsRoadFeature(
            "$RIVER:${stage ?: 0}:${x.s("id")}", RIVER, x.s("name") ?: "하천",
            listOfNotNull(
                String.format(Locale.US, "수위 %.2fm", wl) + if (stage != null && ref.isNotEmpty()) " · ${STAGES[stage]}" else "",
                if (ref.isEmpty()) "기준 수위 없음" else "기준 수위(m) $ref", x.s("at")?.let { "$it 기준" },
            ).joinToString("\n"), lat, lng,
        )
    }

    // ── 기상특보 (웹 warn.js 와 같음) ──
    private class Zone(val key: String, val name: String, val lat: Double, val lng: Double, starts: String) { val starts = starts.split('|') }
    private val SEA = listOf(
        Zone("sea-wc", "서해중부 바다", 36.75, 125.55, "서해중부"), Zone("sea-ws", "서해남부 바다", 35.1, 125.35, "서해남부"),
        Zone("sea-sw", "남해서부 바다", 34.05, 126.05, "남해서부"), Zone("sea-se", "남해동부 바다", 34.55, 128.65, "남해동부"),
        Zone("sea-ec", "동해중부 바다", 37.95, 129.55, "동해중부"), Zone("sea-es", "동해남부 바다", 36.3, 129.75, "동해남부"),
        Zone("sea-jj", "제주도 바다", 32.95, 126.45, "제주도"),
    )
    private val SEA_ALL = mapOf("서해전해상" to listOf("sea-wc", "sea-ws"), "남해전해상" to listOf("sea-sw", "sea-se"), "동해전해상" to listOf("sea-ec", "sea-es"))
    private val LAND = listOf(
        Zone("seoul", "서울", 37.56, 126.98, "서울"), Zone("incheon", "인천", 37.46, 126.7, "인천"), Zone("w5", "서해5도", 37.85, 124.85, "서해5도"),
        Zone("gyeonggi", "경기도", 37.42, 127.35, "경기"), Zone("gangwon", "강원도", 37.75, 128.3, "강원"),
        Zone("chungbuk", "충청북도", 36.8, 127.7, "충청북도|충북"), Zone("chungnam", "충청남도", 36.55, 126.85, "충청남도|충남"),
        Zone("daejeon", "대전", 36.35, 127.38, "대전"), Zone("sejong", "세종", 36.48, 127.29, "세종"),
        Zone("jeonbuk", "전북", 35.72, 127.15, "전북|전라북도"), Zone("jeonnam", "전남·광주", 34.9, 126.9, "전남|전라남도|광주"),
        Zone("gyeongbuk", "경상북도", 36.35, 128.75, "경상북도|경북"), Zone("gyeongnam", "경상남도", 35.35, 128.25, "경상남도|경남"),
        Zone("daegu", "대구", 35.87, 128.6, "대구"), Zone("ulsan", "울산", 35.54, 129.31, "울산"), Zone("busan", "부산", 35.18, 129.07, "부산"),
        Zone("jeju", "제주도", 33.38, 126.55, "제주"), Zone("ulleung", "울릉도·독도", 37.5, 130.87, "울릉도"),
    )
    private val ZONES = (SEA + LAND).associateBy { it.key }

    fun zoneKeys(name: String): List<String> {
        val n = name.replace(Regex("\\s+"), "")
        val sea = "바다" in n || "해상" in n
        if (sea) SEA_ALL.entries.firstOrNull { n.startsWith(it.key) }?.let { return it.value }
        return listOfNotNull((if (sea) SEA else LAND).firstOrNull { z -> z.starts.any(n::startsWith) }?.key)
    }

    /** "강원도(삼척산지, 고성산지), 울릉도.독도" → 괄호 밖 쉼표로만 나눔 */
    fun splitAreas(s: String): List<Pair<String, String>> {
        val out = ArrayList<String>(); var depth = 0; val cur = StringBuilder()
        for (ch in s) {
            if (ch == '(') depth++
            if (ch == ')') depth = maxOf(0, depth - 1)
            if (ch == ',' && depth == 0) { out += cur.toString(); cur.clear() } else cur.append(ch)
        }
        out += cur.toString()
        return out.map { it.trim() }.filter { it.isNotEmpty() }.map { x ->
            Regex("^([^(]+)\\((.*)\\)$").find(x)?.let { it.groupValues[1].trim() to it.groupValues[2].trim() } ?: (x to "")
        }
    }

    private class Line(val kind: String, val at: String?, var sub: String)
    private class Got { var level = 0; val now = ArrayList<Line>(); val pre = ArrayList<Line>() }

    /** getPwnStatus 응답 → 구역마다 점 (등급 2 경보, 1 주의보, 0 예비특보만). 못 읽으면 null, 특보가 없으면 빈 목록 */
    fun warns(text: String): List<ItsRoadFeature>? {
        val root = runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *> ?: return null
        val raw = (((root["response"] as? Map<*, *>)?.get("body") as? Map<*, *>)?.get("items") as? Map<*, *>)?.get("item")
        val item = (if (raw is List<*>) raw.firstOrNull() else raw) as? Map<*, *> ?: return null
        val zones = LinkedHashMap<String, Got>()
        fun add(list: MutableList<Line>, kind: String, at: String?, sub: String) {
            val o = list.firstOrNull { it.kind == kind && it.at == at }
            if (o == null) list += Line(kind, at, sub)
            else if (sub.isNotEmpty() && sub !in o.sub.split(", ")) o.sub = if (o.sub.isEmpty()) sub else o.sub + ", " + sub
        }
        fun place(areas: String, f: (Got, String) -> Unit) = splitAreas(areas).forEach { (name, sub) ->
            val keys = zoneKeys(name)
            keys.forEach { k -> f(zones.getOrPut(k) { Got() }, sub.ifEmpty { if (keys.size > 1 || "바다" in name || "해상" in name) name else "" }) }
        }
        for (line in item["t6"]?.toString().orEmpty().lines()) {
            val m = Regex("^\\s*o\\s*([^:]+?)\\s*:\\s*(.+)$").find(line) ?: continue
            val kind = m.groupValues[1].replace(Regex("\\s+"), "")
            place(m.groupValues[2]) { z, sub -> add(z.now, kind, null, sub); z.level = maxOf(z.level, if (kind.endsWith("경보")) 2 else 1) }
        }
        var pre: String? = null
        for (line in item["t7"]?.toString().orEmpty().lines()) {
            val h = Regex("^\\s*\\(\\d+\\)\\s*(.+?)\\s*$").find(line)
            if (h != null) { pre = h.groupValues[1].replace(Regex("\\s+"), " "); continue }
            val m = Regex("^\\s*o\\s*(.+?)\\s+:\\s*(.+)$").find(line) ?: continue
            val kind = pre ?: continue
            place(m.groupValues[2]) { z, sub -> add(z.pre, kind, m.groupValues[1].trim(), sub) }
        }
        val at = Regex("^\\d{4}(\\d{2})(\\d{2})(\\d{2})(\\d{2})").find(item["tmFc"]?.toString().orEmpty())?.groupValues?.let { "${it[1]}-${it[2]} ${it[3]}:${it[4]} 발표" }
        return zones.map { (k, g) ->
            val z = ZONES.getValue(k)
            val now = g.now.map { it.kind + if (it.sub.isEmpty()) "" else " · ${it.sub}" }.ifEmpty { listOf("지금 발효 중인 특보 없음") }
            val soon = g.pre.map { "예비 ${it.kind.replace(Regex("\\s*예비특보$"), "")} · ${it.at}" + if (it.sub.isEmpty()) "" else " · ${it.sub}" }
            ItsRoadFeature("$WARN:${g.level}:$k", WARN, "${z.name} 기상특보", (now + soon + listOfNotNull(at)).joinToString("\n"), z.lat, z.lng)
        }
    }

    /** 오늘 출항편이 있는 항구마다. 등급 2 통제 있음, 1 운항 안 함만, 0 모두 정상 */
    fun ferries(sailings: List<Ferry.Sailing>, ports: List<Ferry.Port>): List<ItsRoadFeature> {
        val by = ports.associateBy { it.code }
        return sailings.groupBy { it.from }.mapNotNull { (code, all) ->
            val p = by[code] ?: return@mapNotNull null
            val lat = p.lat ?: return@mapNotNull null; val lng = p.lng ?: return@mapNotNull null
            if (lat <= 32 || lng <= 124) return@mapNotNull null
            val stop = all.filter { it.kind == "통제" || it.kind == "비운" }.sortedWith(compareBy({ it.kind != "통제" }, { it.time }))
            val ctrl = stop.count { it.kind == "통제" }
            val head = if (stop.isEmpty()) "오늘 ${all.size}편 모두 정상 운항" else "오늘 ${all.size}편 중 " +
                listOfNotNull(if (ctrl > 0) "통제 ${ctrl}편" else null, if (stop.size > ctrl) "운항 안 함 ${stop.size - ctrl}편" else null).joinToString(" · ")
            val rows = stop.take(5).map { "${it.time.take(2)}:${it.time.drop(2)} → ${it.toName}" + (Ferry.status(it)?.let { s -> " · $s" } ?: "") }
            val more = if (stop.size > 5) listOf("외 ${stop.size - 5}편 (여객선 화면에서 보기)") else emptyList()
            ItsRoadFeature("$FERRY:${if (ctrl > 0) 2 else if (stop.isNotEmpty()) 1 else 0}:$code", FERRY, if (p.name.endsWith("항")) p.name else p.name + "항", (listOf(head) + rows + more).joinToString("\n"), lat, lng)
        }
    }

    /** 점 색 (웹과 같음) */
    fun color(layer: String, grade: String?): Long = when (layer) {
        DAM -> when (grade) { "2" -> 0xFF1D4ED8; "1" -> 0xFF3B82F6; else -> 0xFF94A3B8 }
        RIVER -> when (grade) { "4" -> 0xFF7C3AED; "3" -> 0xFFDC2626; "2" -> 0xFFF97316; "1" -> 0xFFEAB308; else -> 0xFF60A5FA }
        WARN -> when (grade) { "2" -> 0xFFDC2626; "1" -> 0xFFF59E0B; else -> 0xFF64748B }
        else -> when (grade) { "2" -> 0xFFDC2626; "1" -> 0xFFF59E0B; else -> 0xFF16A34A }
    }
    fun label(layer: String): String = when (layer) { DAM -> "댐"; RIVER -> "수위"; WARN -> "특보"; else -> "배" }
}

/** 실시간 레이어를 언제 받았는지 한 줄 (웹 databadge.js layerNote 와 같은 말) */
data class LayerGot(val at: Long? = null, val failed: Boolean = false) {
    /** [drop] (ms) 넘게 새로 못 받았으면 지도에서 뺐다고 (웹 databadge.js layerNote 와 같음) */
    fun note(now: Long = System.currentTimeMillis(), drop: Long? = null): String {
        val a = at ?: return if (failed) "받지 못했어요" else ""
        val s = maxOf(0, (now - a) / 1000)
        val ago = if (s < 60) "방금" else if (s < 3600) "${s / 60}분 전" else "${s / 3600}시간 전"
        if (failed && drop != null && now - a > drop) return "새로 받지 못해 지도에서 뺐어요 · $ago 자료"
        return if (failed) "연결 지연 · $ago" else "$ago 받음"
    }
    companion object {
        /**
         * 새로 못 받은 채 이만큼(ms) 지난 것은 지도에서 뺌 (지난 일을 지금 것처럼 보이지 않게). 빨리 바뀌는 돌발·정체·자전거·충전기는 30분,
         * 천천히 바뀌는 댐·수위·특보·여객선은 1시간 (웹 databadge.js dropMs 와 같은 값, 2026-12-31). 빼지 않는 레이어는 null
         */
        fun dropMs(id: String): Long? = when (id) {
            AlertLayers.DAM, AlertLayers.RIVER, AlertLayers.WARN, AlertLayers.FERRY -> 60 * 60_000L
            "ex_burst", "ex_congest", "its_events", "utic_incidents", SeoulTopis.ACC, SeoulTopis.BIKE, EvCharger.LAYER -> 30 * 60_000L
            else -> null
        }
        /** [got] 이 오래돼 지도에서 뺄 때가 됐는지 */
        fun old(id: String, got: LayerGot?, now: Long = System.currentTimeMillis()): Boolean {
            val drop = dropMs(id) ?: return false
            return now - (got?.at ?: return false) >= drop
        }
    }
}

/** 지도 점을 눌렀을 때 보이는 제공 기관 */
object LayerSource {
    fun of(f: ItsRoadFeature): String = when {
        f.layer == AlertLayers.DAM || f.layer == AlertLayers.RIVER -> "한강홍수통제소"
        f.layer == AlertLayers.WARN -> "기상청"
        f.layer == AlertLayers.FERRY -> "한국해양교통안전공단"
        f.layer == SeoulTopis.ACC || f.layer == SeoulTopis.FLOW -> "서울시 교통정보(TOPIS)"
        // id "seoul_bike:<대수>:<대여소>": 서울 밖은 "지역코드:번호", 실시간 대수 없는 곳은 "std:순번"
        f.layer == SeoulTopis.BIKE -> f.id.split(":", limit = 3).getOrNull(2).orEmpty().let { if (it.startsWith("std:")) "전국자전거대여소표준데이터" else if (':' in it) "한국지역정보개발원" else "서울시 따릉이" }
        f.layer == EvCharger.LAYER -> "한국환경공단·한국전력공사"
        f.layer == Parking.LAYER -> if (f.id.startsWith("${Parking.LAYER}:live:")) "한국교통안전공단" else "전국주차장정보표준데이터"
        f.layer == "amenity_ibk" -> "중소기업은행"
        f.layer in Amenity.KINDS -> "공공데이터포털 표준데이터"
        f.layer.startsWith("ex_") -> "한국도로공사"
        else -> "국토교통부 국가교통정보센터"
    }
}
