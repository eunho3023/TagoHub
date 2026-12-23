package com.eunho.tagohub.data

import android.util.Log
import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.math.cos
import kotlin.math.hypot

/**
 * 공공기관 위치 자료 (타볼까 서버 /w/pub/..., server/tago-proxy/src/pubgeo.js)
 * - 장소 이름 검색: 브이월드(국토교통부)
 * - 주소 → 좌표, 좌표 → 주소·법정동: 브이월드
 * - 주변 주유소: 오피넷(한국석유공사), 주변 주차장: 앱 주차장 자료(공공데이터)
 * - 주변 편의점·카페·음식점·약국·병원: 소상공인시장진흥공단 상가(상권)정보 (2026-11-24부터, [STORE_CODES]. 은행은 상가정보에 없어 서버가 브이월드 장소로)
 * 검색어·좌표를 받는 곳이 바뀌어 개인정보 처리방침을 고쳐 [FROM_MS](2026-11-23 0시, 한국 시간)부터 씀 (처음 11-30 에서 앞당김).
 * 서버 주소가 없거나 실패하면 null.
 */
object PublicGeo {
    /** 2026-11-23T00:00:00+09:00 (웹 site/js/core.js PUB_FROM 과 같은 때) */
    const val FROM_MS = 1_795_359_600_000L

    fun on(now: Long = System.currentTimeMillis()): Boolean = now >= FROM_MS && DataProxy.current != null

    private val client by lazy { Http.builder().connectTimeout(5, TimeUnit.SECONDS).readTimeout(8, TimeUnit.SECONDS).build() }

    /** 꾹 누른 곳 이름·법정동 (좌표 → 주소), 도로명·지번·우편번호 */
    data class Where(val name: String?, val legal: String?, val road: String? = null, val parcel: String? = null, val zip: String? = null,
                     /** 이 도로명주소의 지번 모두 ("송천동2가 1035", …). 하나뿐이면 빈 목록 (2026-12-23) */
                     val lots: List<String> = emptyList()) {
        /**
         * 장소 카드 이름 아래 한 줄: 도로명 · (지번) 효자동2가 1325 · (우) 55065 (카카오·네이버 지도처럼, 2026-12-20 사용자).
         * 예전엔 도로명 줄과 지번 줄이 따로였음 → "주소하고 지번 같으면 하나로 합쳐서" (2026-12-20 사용자, 웹 site/js/addrline.js 와 같음).
         * 이름이 이미 주소면 다시 쓰지 않고, 지번이 도로명·이름과 같으면 한 번만. 지번을 같이 쓰면 도로명 끝 괄호(동)는 뺌. 보여 줄 게 없으면 null
         */
        fun detail(): String? {
            val sub = (road ?: parcel)?.takeIf { !sameAddr(it, name) }
            val ref = road ?: name ?: ""
            val lotRaw = parcel?.takeIf { !sameAddr(it, name) && !sameAddr(it, sub) }
            val shown = if (sub != null && lotRaw != null) roadOnly(sub) else sub
            return listOfNotNull(shown, lotRaw?.let { "(지번) " + shortLot(it, ref) }, zip?.let { "(우) $it" }).joinToString(" · ").ifEmpty { null }
        }
    }

    /** 도로명 끝 괄호(동·건물 이름)를 뺌: "홍산로 111 (효자동2가)" → "홍산로 111" */
    fun roadOnly(road: String): String = road.replace(Regex("\\s*\\([^()]*\\)\\s*$"), "").trim()
    private fun sameAddr(a: String?, b: String?) = a != null && b != null && roadOnly(a) == roadOnly(b)

    /** 지번 주소에서 도로명 주소와 같은 앞부분을 뺌 ("전북특별자치도 전주시 완산구 효자동2가 1325" → "효자동2가 1325") */
    fun shortLot(lot: String, ref: String): String {
        val a = lot.trim().split(Regex("\\s+")); val b = ref.trim().split(Regex("\\s+"))
        var i = 0
        while (i < a.size - 2 && i < b.size && a[i] == b[i]) i++
        return a.drop(i).joinToString(" ")
    }

    private suspend fun get(path: String, vararg q: Pair<String, String?>): Map<*, *>? = withContext(Dispatchers.IO) {
        val base = DataProxy.current?.url?.trimEnd('/') ?: return@withContext null
        val url = "$base/w/pub/$path".toHttpUrl().newBuilder().apply { q.forEach { (k, v) -> if (v != null) addQueryParameter(k, v) } }.build()
        runCatching {
            client.newCall(Request.Builder().url(url).build()).execute().use { r ->
                if (!r.isSuccessful) { Log.w("TagoMap", "공공 위치 자료 $path ${r.code}"); null }
                else MiniJson.parse(r.body?.string().orEmpty()) as? Map<*, *>
            }
        }.onFailure { Log.w("TagoMap", "공공 위치 자료 $path 실패: ${it.message}") }.getOrNull()
    }

    private fun Any?.str(): String? = this?.toString()?.trim()?.takeIf { it.isNotEmpty() && it != "null" }
    private fun Any?.dbl(): Double? = this?.toString()?.toDoubleOrNull()

    /** 서버 장소 목록 → [Place2] */
    fun parsePlaces(root: Map<*, *>?, key: String = "places"): List<Place2> =
        (root?.get(key) as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }.mapNotNull { m ->
            val name = m["name"].str() ?: return@mapNotNull null
            val lat = m["lat"].dbl() ?: return@mapNotNull null
            val lng = m["lng"].dbl() ?: return@mapNotNull null
            Place2(name, m["address"].str(), lat, lng, category = m["category"].str(), distance = m["dist"].dbl()?.toInt(),
                bldg = m["bldg"].str()?.takeIf { b -> b.length in 10..30 && b.all(Char::isDigit) }, building = m["building"].str())
        }

    /** 정류장 주변 상권 (상가정보 주요상권, 서버 /w/pub/zone): inside=false 면 200m 안 가까운 상권 */
    data class Zone(val name: String, val inside: Boolean) {
        val label: String get() = name + if (inside) " 상권" else " 상권 근처"
    }

    /** 같은 건물 가게 한 곳 */
    data class Shop(val name: String, val category: String?, val floor: String?) {
        val label: String get() = (floor?.let { "${it}층 " } ?: "") + name + (category?.let { " ($it)" } ?: "")
    }

    fun parseZone(root: Map<*, *>?): Zone? = root?.get("name").str()?.let { Zone(it, root?.get("inside") == true || root?.get("inside")?.toString() == "true") }

    fun parseShops(root: Map<*, *>?): List<Shop> =
        (root?.get("places") as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }.mapNotNull { m ->
            Shop(m["name"].str() ?: return@mapNotNull null, m["category"].str(), m["floor"].str())
        }

    private val zoneMemo = java.util.concurrent.ConcurrentHashMap<String, Zone>()
    private val noZone = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<String, Boolean>())
    private val shopMemo = java.util.concurrent.ConcurrentHashMap<String, List<Shop>>()

    /** 정류장 주변 상권 (없거나 못 물으면 null). 정류장마다 한 번만 물음 */
    suspend fun zone(lat: Double, lng: Double): Zone? {
        if (!on()) return null
        val k = "%.4f,%.4f".format(java.util.Locale.ROOT, lat, lng)
        zoneMemo[k]?.let { return it }
        if (k in noZone) return null
        val root = get("zone", "lat" to "%.5f".format(java.util.Locale.ROOT, lat), "lng" to "%.5f".format(java.util.Locale.ROOT, lng)) ?: return null
        if (zoneMemo.size > 300) { zoneMemo.clear(); noZone.clear() }
        return parseZone(root)?.also { zoneMemo[k] = it } ?: run { noZone += k; null }
    }

    /** 같은 건물 가게 (층 낮은 순). 건물마다 한 번만 물음 */
    suspend fun building(key: String): List<Shop> {
        if (!on()) return emptyList()
        shopMemo[key]?.let { return it }
        val root = get("building", "key" to key) ?: return emptyList()
        if (shopMemo.size > 200) shopMemo.clear()
        return parseShops(root).also { shopMemo[key] = it }
    }

    /** 누른 자리의 건물 (건물관리번호·이름·도로명)과 그 안 가게 */
    data class Here(val key: String, val building: String?, val address: String?, val shops: List<Shop>)

    fun parseHere(root: Map<*, *>?): Here? {
        if (root == null || root["none"] == true || root["none"]?.toString() == "true") return null
        val key = root["key"].str()?.takeIf { it.length in 10..30 && it.all(Char::isDigit) } ?: return null
        return Here(key, root["building"].str(), root["address"].str(), parseShops(root))
    }

    private val hereMemo = java.util.concurrent.ConcurrentHashMap<String, Here>()
    private val noHere = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<String, Boolean>())

    /**
     * 누른 자리의 건물과 그 안 가게 (서버 /w/pub/here: 브이월드 도로명주소 건물 → 상가정보 건물 목록, 2026-12-16).
     * 건물 밖이거나 못 물으면 null
     */
    suspend fun here(lat: Double, lng: Double): Here? {
        if (!on()) return null
        val la = "%.5f".format(java.util.Locale.ROOT, lat)
        val lo = "%.5f".format(java.util.Locale.ROOT, lng)
        val k = "$la,$lo"
        hereMemo[k]?.let { return it }
        if (k in noHere) return null
        val root = get("here", "lat" to la, "lng" to lo) ?: return null
        if (hereMemo.size > 100) { hereMemo.clear(); noHere.clear() }
        return parseHere(root)?.also { hereMemo[k] = it; shopMemo[it.key] = it.shops } ?: run { noHere += k; null }
    }

    /** 지도 "건물 가게" 층의 건물 하나 (가게 수 · 이름 셋) */
    data class Bldg(val key: String, val name: String?, val address: String?, val lat: Double, val lng: Double, val count: Int, val top: List<String>)

    fun parseBldgs(root: Map<*, *>?): List<Bldg> =
        (root?.get("places") as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }.mapNotNull { m ->
            val key = m["bldg"].str()?.takeIf { it.length in 10..30 && it.all(Char::isDigit) } ?: return@mapNotNull null
            Bldg(key, m["name"].str(), m["address"].str(), m["lat"].dbl() ?: return@mapNotNull null, m["lng"].dbl() ?: return@mapNotNull null,
                m["count"].dbl()?.toInt() ?: 0, (m["top"] as? List<*>).orEmpty().mapNotNull { it.str() })
        }

    private val bldgsMemo = java.util.concurrent.ConcurrentHashMap<String, List<Bldg>>()

    /** 0.002도 칸 하나의 건물들 (서버 /w/pub/bldgs, 칸 가운데에서 160m). 못 물으면 빈 목록, 칸마다 한 번 */
    suspend fun buildings(cellLat: Double, cellLng: Double): List<Bldg> {
        if (!on()) return emptyList()
        val la = "%.3f".format(java.util.Locale.ROOT, cellLat)
        val lo = "%.3f".format(java.util.Locale.ROOT, cellLng)
        bldgsMemo["$la,$lo"]?.let { return it }
        val root = get("bldgs", "lat" to la, "lng" to lo) ?: return emptyList()
        if (bldgsMemo.size > 200) bldgsMemo.clear()
        return parseBldgs(root).also { bldgsMemo["$la,$lo"] = it }
    }

    /** 상가정보로 찾는 분류 단추 (은행은 서버가 브이월드 장소로): 편의점·카페·음식점·약국·병원·은행 */
    val STORE_CODES = setOf("CS2", "CE7", "FD6", "PM9", "HP8", "BK9")

    /** 주변 상가 1.5km 안 가까운 45곳, [all] 이면 300m 안 모두 (분류 단추 목록, 웹과 같음. null: 서버에 못 물음) */
    suspend fun stores(code: String, lat: Double, lng: Double, all: Boolean = false): List<Place2>? =
        get("store", "cat" to code, "n" to (if (all) "all" else "45"), "lat" to "%.5f".format(java.util.Locale.ROOT, lat), "lng" to "%.5f".format(java.util.Locale.ROOT, lng))
            ?.let { parsePlaces(it) }

    /**
     * 내 주변·지도 가운데 둘레 가게: 정확한 자리 대신 약 1km 칸으로 물음 (웹 site/js/stores.js cellStores 와 같음).
     * 칸 가운데에서 45곳이 안 차면 둘레 1.5km 가 다 온 것이고, 차면(도심) 칸을 아홉으로 나눠 자리마다 300m 안을 모두 받음 (3곳씩). 거리는 기기 안에서
     */
    suspend fun storesRough(code: String, lat: Double, lng: Double): List<Place2>? {
        val c = RoughSpot.km(lat, lng)
        val first = stores(code, c.lat, c.lng) ?: return null
        val rest = if (first.size < 45 || code == "BK9") emptyList() else RoughSpot.cellSpots(c).chunked(3).flatMap { part ->
            coroutineScope { part.map { p -> async { stores(code, p.lat, p.lng, all = true).orEmpty() } }.awaitAll() }.flatten()
        }
        return RoughSpot.nearest(first + rest, lat, lng).take(45)
    }

    /** 내 주변·지도 가운데 둘레 주유소 1.5km: 약 1km 칸 둘레를 넉넉히(2.5km) 받아 기기 안에서 거름 */
    suspend fun gasRough(lat: Double, lng: Double): List<Place2>? {
        val c = RoughSpot.km(lat, lng)
        return gas(c.lat, c.lng, 2500)?.let { l -> RoughSpot.nearest(l, lat, lng).filter { (it.distance ?: 0) <= 1500 } }
    }

    /** 주유소 목록 → [Place2] (분류 칸에 상표·휘발유 값) */
    fun parseGas(root: Map<*, *>?): List<Place2> =
        (root?.get("stations") as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }.mapNotNull { m ->
            val name = m["name"].str() ?: return@mapNotNull null
            val lat = m["lat"].dbl() ?: return@mapNotNull null
            val lng = m["lng"].dbl() ?: return@mapNotNull null
            val price = m["price"].dbl()?.toInt()?.let { "휘발유 %,d원".format(java.util.Locale.ROOT, it) }
            Place2(name, null, lat, lng, category = listOfNotNull(m["brand"].str(), price).joinToString(" · ").ifEmpty { null },
                distance = m["dist"].dbl()?.toInt())
        }

    /** 장소 이름 검색 (null: 서버에 못 물음) */
    suspend fun places(q: String, near: LatLng?, r: Double? = null): List<Place2>? {
        // 자리는 약 1km(범위 검색은 약 100m) 로 뭉뚱그려 보냄. 거리 계산과 차례는 부른 쪽이 기기 안에서 ([RoughSpot])
        val at = near?.let { if (r == null) RoughSpot.km(it.lat, it.lng) else RoughSpot.block(it.lat, it.lng) }
        val root = get("place", "q" to q, "x" to at?.lng?.toString(), "y" to at?.lat?.toString(),
            // r(km): 지도 가운데 둘레 그 반경 안만 (「현 지도에서 검색」, 서버가 0.5~20 으로 자름)
            "r" to r?.let { "%.1f".format(java.util.Locale.ROOT, (it + 0.1).coerceAtMost(20.0)) })
        val list = root?.let { parsePlaces(it) }
        // 서버가 브이월드에 못 물었거나(vwerr) 서버에 못 닿았는데 빈 결과 = "없다"가 아니라 "지금 못 찾았다" (2026-12-20)
        placesDown = root == null || (root["vwerr"] != null && list.isNullOrEmpty())
        return list
    }

    /** 방금 한 장소 검색이 "없음"이 아니라 "못 찾음"이었는지 (검색 화면이 다른 문구를 보이려고) */
    @Volatile var placesDown = false

    /** AI 장소 검색 결과: 찾은 곳, 검색어와 설명, ai=false 면 AI 없이 꾸밈말만 빼고 찾음, 실패면 error (busy·fail) */
    data class AiPlaces(val places: List<Place2>, val queries: List<String>, val explain: String?, val error: String? = null, val ai: Boolean = true,
        /** 가까운 곳을 찾는 말이었는지 (그러면 기기 안에서 다시 가까운 순으로) */
        val near: Boolean = false)

    private val aiClient by lazy { Http.builder().connectTimeout(5, TimeUnit.SECONDS).readTimeout(25, TimeUnit.SECONDS).build() }

    /**
     * AI 장소 검색 (서버 /w/ai/place, server/tago-proxy/src/aisearch.js, 2026-12-17 사용자 요청):
     * "조용한 카페"처럼 말로 쓰면 서버가 Cloudflare Workers AI(무료량 안에서)로 검색어를 만들고 공공 장소 검색으로 찾음. 누를 때만 물음
     */
    suspend fun aiPlaces(q: String, near: LatLng?): AiPlaces = withContext(Dispatchers.IO) {
        val base = DataProxy.current?.url?.trimEnd('/') ?: return@withContext AiPlaces(emptyList(), emptyList(), null, "fail")
        val url = "$base/w/ai/place".toHttpUrl().newBuilder().addQueryParameter("q", q).apply {
            near?.let { RoughSpot.km(it.lat, it.lng) }?.let { addQueryParameter("x", it.lng.toString()); addQueryParameter("y", it.lat.toString()) }
        }.build()
        runCatching {
            aiClient.newCall(Request.Builder().url(url).build()).execute().use { r ->
                val root = MiniJson.parse(r.body?.string().orEmpty()) as? Map<*, *>
                if (!r.isSuccessful) {
                    val e = root?.get("error").str()
                    AiPlaces(emptyList(), emptyList(), null, if (r.code == 429 || e == "busy") "busy" else "fail")
                } else AiPlaces(parsePlaces(root), (root?.get("queries") as? List<*>).orEmpty().mapNotNull { it.str() }, root?.get("explain").str(),
                    ai = root?.get("ai") != false, near = root?.get("near") == true)
            }
        }.onFailure { Log.w("TagoMap", "AI 장소 검색 실패: ${it.message}") }.getOrElse { AiPlaces(emptyList(), emptyList(), null, "fail") }
    }

    /** 주소 → 좌표 (null: 서버에 못 물음) */
    suspend fun addresses(q: String): List<Place2>? = get("address", "q" to q)?.let { parsePlaces(it) }

    /** 좌표 → 이름·법정동 (null: 서버에 못 물음) */
    suspend fun where(lat: Double, lng: Double): Where? = get("where", "lat" to "%.6f".format(java.util.Locale.ROOT, lat), "lng" to "%.6f".format(java.util.Locale.ROOT, lng))
        ?.let { Where(it["name"].str(), it["legal"].str()?.takeIf { c -> c.length == 10 && c.all(Char::isDigit) },
            it["road"].str(), it["parcel"].str(), it["zip"].str()?.takeIf { z -> z.length == 5 && z.all(Char::isDigit) },
            (it["lots"] as? List<*>).orEmpty().mapNotNull { l -> l.str() }.takeIf { l -> l.size > 1 }.orEmpty()) }

    /** 주변 주유소 1.5km 가까운 순 (null: 서버에 못 물음) */
    suspend fun gas(lat: Double, lng: Double, r: Int = 1500): List<Place2>? =
        get("gas", "lat" to "%.5f".format(java.util.Locale.ROOT, lat), "lng" to "%.5f".format(java.util.Locale.ROOT, lng), "r" to r.toString())?.let(::parseGas)

    /** 주변 주차장 1.5km (앱 주차장 자료: 공공데이터 표준데이터·한국교통안전공단), 가까운 순 */
    suspend fun parking(lat: Double, lng: Double): List<Place2> {
        val dLat = 1500 / 111_000.0
        val dLng = 1500 / (111_000.0 * cos(Math.toRadians(lat)))
        return Parking.features(lat - dLat, lng - dLng, lat + dLat, lng + dLng).map { f ->
            val d = hypot((f.lat - lat) * 111_000, (f.lng - lng) * 111_000 * cos(Math.toRadians(lat))).toInt()
            Place2(f.title, null, f.lat, f.lng, category = f.details.ifBlank { null }, distance = d)
        }.filter { (it.distance ?: 0) <= 1500 }.sortedBy { it.distance }
    }
}
