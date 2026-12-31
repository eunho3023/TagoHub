package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.math.floor
import kotlin.math.hypot

/**
 * 편의시설 (공공데이터포털 표준데이터: 공중화장실·전동휠체어 급속충전기·졸음쉼터·교통약자 이동지원센터·환승센터). 웹 site/js/amenity.js 와 같은 자료.
 * 서버 정적 파일 amenity/<종류>/<칸>.json (pipeline/build_amenities.mjs, 위도·경도 0.2도 칸, 적은 종류는 all.json 하나) 중 화면에 걸친 칸만 받고, 받은 칸은 기억.
 * 한 곳 = [이름, 위도, 경도, 첫째 줄, 둘째 줄]
 */
object Amenity {
    data class Kind(val key: String, val label: String, val color: Int)

    /** 지도 층 id → 종류 (글자·색은 웹과 같음) */
    val KINDS = linkedMapOf(
        "amenity_toilet" to Kind("toilet", "화", 0xFF00838F.toInt()),
        "amenity_wheel" to Kind("wheel", "휠", 0xFF6A1B9A.toInt()),
        "amenity_drowsy" to Kind("drowsy", "졸", 0xFFEF6C00.toInt()),
        "amenity_mobility" to Kind("mobility", "약", 0xFFAD1457.toInt()),
        // 관광지 + 박물관·미술관 (표준데이터, 2026-12-30): 지도 위 「관광지」 단추로만
        "amenity_sight" to Kind("sight", "관", 0xFFAD1457.toInt()),
        "amenity_transfer" to Kind("transfer", "환", 0xFF1565C0.toInt()),
        "amenity_repair" to Kind("repair", "정", 0xFF5D4037.toInt()),
        "amenity_buslane" to Kind("buslane", "전", 0xFF0277BD.toInt()),
        "amenity_oneway" to Kind("oneway", "일", 0xFFC62828.toInt()),
        "amenity_crosswalk" to Kind("crosswalk", "횡", 0xFF455A64.toInt()),
        // 기업은행 지점: 기업은행_영업점 정보조회 + 브이월드 좌표 (pipeline/build_ibk_branches.py, 2026-12-02)
        "amenity_ibk" to Kind("ibk", "기", 0xFF0B5BAB.toInt()),
    )
    /**
     * 지도 층에서 빼고 지도에서 고른 곳 카드에만 보이는 종류 (2026-12-20 사용자 "휠체어나 정비소도 주소에 보여주고 레이어 지워줘", 웹 amenity.js CARD_KINDS 와 같음).
     * 예전에 켜 둔 저장값도 LAYERS 에 없어서 그려지지 않음
     */
    // 화장실·기업은행도 (2026-12-24 사용자). 주차장은 [cardNear] 가 Parking 자료로 함께
    val CARD = setOf("amenity_toilet", "amenity_ibk", "amenity_wheel", "amenity_repair", "amenity_drowsy", "amenity_mobility", "amenity_transfer", "amenity_sight")
    /** 지도 층에서 뺀 종류 (카드에만 보임). 졸음쉼터·이동지원센터·환승센터도 (2026-12-23 사용자) */
    val CARD_ONLY = CARD
    val CARD_NAMES = mapOf(Parking.LAYER to "주차장", "amenity_toilet" to "화장실", "amenity_ibk" to "은행", "amenity_wheel" to "전동휠체어 충전", "amenity_repair" to "자동차 정비",
        "amenity_drowsy" to "졸음쉼터", "amenity_mobility" to "교통약자 이동지원센터", "amenity_transfer" to "환승센터", "amenity_sight" to "관광·문화")
    /** 터가 넓은 곳은 조금 더 멀리까지 (m, 2026-12-23 사용자, 웹 amenity.js CARD_FAR) */
    val CARD_FAR = mapOf(Parking.LAYER to 80, "amenity_toilet" to 100, "amenity_drowsy" to 250, "amenity_mobility" to 100, "amenity_transfer" to 200, "amenity_sight" to 120)
    const val CARD_NEAR_M = 60
    const val CARD_PER_KIND = 3
    val LAYERS: Set<String> get() = KINDS.keys - CARD_ONLY

    /** 카드에 보이는 둘레 한 곳: 종류(층 id)·이름·설명(충전기는 자리, 정비소는 전화)·거리 m */
    data class Near(val layer: String, val name: String, val desc: String, val m: Int)

    /** 지도에서 아이콘을 눌렀다고 볼 거리(m): 22dp, 3km 까지. 배율을 모르면(99) 0 */
    fun tapSlack(lat: Double, zoom: Double): Double =
        if (zoom > 30) 0.0 else minOf(3000.0, 22 * 156543.03 * kotlin.math.cos(Math.toRadians(lat)) / Math.pow(2.0, zoom))

    /** [list] (층 id, 곳) 중 (lat, lng) 에서 [maxM] 안, 종류마다 가까운 [per] 곳 (가까운 순) */
    fun nearOf(list: List<Pair<String, Place>>, lat: Double, lng: Double, maxM: Int = CARD_NEAR_M, per: Int = CARD_PER_KIND): List<Near> {
        val cos = kotlin.math.cos(Math.toRadians(lat))
        val count = HashMap<String, Int>()
        return list.map { (layer, p) -> Triple(layer, p, kotlin.math.round(hypot((p.lat - lat) * 110540, (p.lng - lng) * 111320 * cos)).toInt()) }
            .filter { it.third <= maxOf(maxM, CARD_FAR[it.first] ?: 0) }.sortedBy { it.third }
            .filter { (layer) -> count.merge(layer, 1, Int::plus)!! <= per }
            .map { (layer, p, m) ->
                // 두 줄을 이어서 (정비소 첫 줄은 주소라 뺌, 웹 amenity.js cardDesc 와 같음). 이름이 또 들어 있으면 뺌 ("대전광역시청 · 동시 2대" → "동시 2대")
                val raw = (if (layer == "amenity_repair") p.lines.drop(1) else p.lines).joinToString(" · ")
                Near(layer, p.name, raw.split(" · ").filter { it.isNotBlank() && it != p.name }.joinToString(" · "), m)
            }
    }

    /** 지도에서 고른 곳 둘레의 카드 종류 (전동휠체어 충전기·정비소) */
    suspend fun cardNear(lat: Double, lng: Double): List<Near> = coroutineScope {
        val d = maxOf(CARD_NEAR_M, CARD_FAR.values.max()) / 110540.0
        val got = CARD.map { layer -> async { runCatching { places(layer, lat - d, lng - d * 1.3, lat + d, lng + d * 1.3) }.getOrDefault(emptyList()).map { layer to it } } }.awaitAll().flatten()
        val lots = runCatching { Parking.features(lat - d, lng - d * 1.3, lat + d, lng + d * 1.3) }.getOrDefault(emptyList())
            .map { Parking.LAYER to Place(it.id, it.title, it.lat, it.lng, listOf(it.details)) }
        nearOf(got + lots, lat, lng)
    }

    /** 한 종류에서 한 번에 보여 줄 수 (화면 가운데에서 가까운 것부터) */
    private const val MAX = 150
    private const val MAX_TILES = 12

    data class Place(val id: String, val name: String, val lat: Double, val lng: Double, val lines: List<String>)

    /** 화면 범위에 걸친 칸 이름들, 가운데 칸부터 */
    fun tilesIn(s: Double, w: Double, n: Double, e: Double): List<String> {
        val cla = (s + n) / 2 * 5
        val clo = (w + e) / 2 * 5
        val out = ArrayList<Pair<String, Double>>()
        for (a in floor(s * 5).toInt()..floor(n * 5).toInt()) for (o in floor(w * 5).toInt()..floor(e * 5).toInt()) {
            out += "${a}_$o" to hypot(a + 0.5 - cla, o + 0.5 - clo)
        }
        return out.sortedBy { it.second }.map { it.first }
    }

    /** 칸 자료 읽기 (MiniJson: 단위 테스트에서도 돌게) */
    fun parseTile(layer: String, tile: String, body: String?): List<Place> {
        val root = body?.let { runCatching { com.eunho.tagohub.core.MiniJson.parse(it) }.getOrNull() } as? List<*> ?: return emptyList()
        return root.mapIndexedNotNull { i, v ->
            val a = v as? List<*> ?: return@mapIndexedNotNull null
            val s = { k: Int -> a.getOrNull(k)?.toString().orEmpty() }
            val lat = s(1).toDoubleOrNull() ?: return@mapIndexedNotNull null
            val lng = s(2).toDoubleOrNull() ?: return@mapIndexedNotNull null
            Place("$tile:$i", s(0).ifBlank { "편의시설" }, lat, lng, listOf(s(3), s(4)).filter { it.isNotBlank() })
        }
    }

    /** 지도 점: 누르면 이름과 두 줄 */
    fun feature(layer: String, p: Place) = ItsRoadFeature("$layer:${p.id}", layer, p.name, p.lines.joinToString(" · "), p.lat, p.lng)

    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build() }
    private val lock = Mutex()
    private val indexes = HashMap<String, List<String>>()
    private val refs = java.util.concurrent.ConcurrentHashMap<String, String>()
    /** 그 층 자료에 든 가장 늦은 날짜 "2026-10-30" (한 번 받은 뒤에) */
    fun refOf(layer: String): String? = KINDS[layer]?.key?.let { refs[it] }
    /** 고정 자료 안내: 언제까지 모은 자료인지 (웹 databadge.js refNote 와 같음) */
    fun refNote(ref: String?): String =
        if (ref != null && Regex("""\d{4}-\d{2}-\d{2}""").matches(ref)) "${ref.replace('-', '.')}까지 모은 자료예요. 그 뒤 없어졌거나 바뀌었을 수 있어요" else "그사이 없어졌거나 바뀌었을 수 있어요"
    private val tiles = HashMap<String, List<Place>>()

    private suspend fun get(path: String): String? = withContext(Dispatchers.IO) {
        val base = DataProxy.current?.url?.trimEnd('/') ?: return@withContext null
        runCatching {
            client.newCall(Request.Builder().url("$base/$path").build()).execute().use { r -> if (r.isSuccessful) r.body?.string() else null }
        }.getOrNull()
    }

    /** 둘레 1.5km 공중화장실 (지도 위 「화장실」 단추, 웹 chips.js pl:toilet), 가까운 순 */
    suspend fun toilets(lat: Double, lng: Double): List<Place2> = around("amenity_toilet", lat, lng, 1500)

    /** 둘레 10km 관광지·박물관·미술관 (지도 위 「관광지」 단추, 웹 chips.js pl:sight), 가까운 순 */
    suspend fun sights(lat: Double, lng: Double): List<Place2> = around("amenity_sight", lat, lng, SIGHT_M).take(45)
    const val SIGHT_M = 10_000

    private suspend fun around(layer: String, lat: Double, lng: Double, maxM: Int): List<Place2> {
        val d = maxM / 110540.0
        val cos = kotlin.math.cos(Math.toRadians(lat))
        return places(layer, lat - d, lng - d / cos, lat + d, lng + d / cos).map { p ->
            Place2(p.name, null, p.lat, p.lng, category = p.lines.joinToString(" · ").ifBlank { null },
                distance = hypot((p.lat - lat) * 110540, (p.lng - lng) * 111320 * cos).toInt())
        }.filter { (it.distance ?: 0) <= maxM }.sortedBy { it.distance }
    }

    /** 화면 범위의 한 종류 점 */
    suspend fun features(layer: String, s: Double, w: Double, n: Double, e: Double): List<ItsRoadFeature> {
        val cla = (s + n) / 2
        val clo = (w + e) / 2
        return places(layer, s, w, n, e).sortedBy { hypot(it.lat - cla, (it.lng - clo) * 0.8) }.take(MAX).map { feature(layer, it) }
    }

    /** 화면 범위의 한 종류 곳 (있는 칸만 받고, 받은 칸은 기억). 못 받아서 보여 줄 것이 없으면 IOException (정말 없는 것과 구분) */
    internal suspend fun places(layer: String, s: Double, w: Double, n: Double, e: Double): List<Place> = coroutineScope {
        val kind = KINDS[layer]?.key ?: return@coroutineScope emptyList()
        val have = lock.withLock {
            indexes[kind] ?: get("amenity/$kind/index.json")?.let { body ->
                val root = runCatching { com.eunho.tagohub.core.MiniJson.parse(body) }.getOrNull() as? Map<*, *>
                root?.get("ref")?.let { refs[kind] = it.toString() }
                (root?.get("tiles") as? List<*>)?.mapNotNull { it?.toString() }
            }?.also { indexes[kind] = it }
        } ?: throw java.io.IOException("편의시설 자료를 받지 못했어요")
        val want = if ("all" in have) listOf("all") else tilesIn(s, w, n, e).filter { it in have }.take(MAX_TILES)
        val parts: List<List<Place>?> = want.map { t ->
            async {
                val key = "$kind/$t"
                lock.withLock { tiles[key] } ?: get("amenity/$key.json")?.let { parseTile(layer, t, it) }?.also { got -> if (got.isNotEmpty()) lock.withLock { tiles[key] = got } }
            }
        }.awaitAll()
        val places = parts.filterNotNull().flatten().filter { it.lat in s..n && it.lng in w..e }
        if (places.isEmpty() && parts.any { it == null }) throw java.io.IOException("편의시설 자료를 받지 못했어요")
        places
    }
}
