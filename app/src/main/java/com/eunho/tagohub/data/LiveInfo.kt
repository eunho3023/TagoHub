package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.cos
import kotlin.math.hypot

/**
 * 지하철 알림·인천공항(출국장 대기·주차·공항버스)·장애인콜택시 대기·여객선 내일 예보 (2026-12-27).
 * 중계 서버 /w/live/<이름> (server/tago-proxy/src/liveinfo.js)이 기관 응답을 정리해 줌. 웹 site/js/liveinfo.js 와 같은 규칙.
 * 있으면 좋은 안내라 못 받으면 조용히 null.
 */
object LiveInfo {
    data class Notice(val lines: List<String>, val title: String, val text: String, val at: Long, val done: Boolean, val by: String = "", /** 시간표에 없는 연장 열차가 다님 */ val late: Boolean = false) {
        /** "08:41" */
        val clock: String get() = Instant.ofEpochMilli(at).atZone(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm"))
    }

    data class Gate(val terminal: String, val gate: Int, val min: Int, val max: Int, val people: Int, val hours: String) {
        val wait: String get() = if (min == max) "${max}분" else "$min~${max}분"
    }

    data class Lot(val name: String, val free: Int)
    /** [at]: 잰 때 "T1"·"T2"(출국장)·"lots"(주차) → "08:30" (예전 서버 답에는 없음) */
    data class Icn(val gates: List<Gate>, val lots: List<Lot>, val at: Map<String, String> = emptyMap())

    /** "14:05 받음 · 한국공항공사" (한국 시각, 웹 airlive.js gotText 와 같음) */
    fun gotText(ms: Long, source: String): String =
        Instant.ofEpochMilli(ms).atZone(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm")) + " 받음 · " + source

    /** [t1]·[t2]: 터미널에서 떠나는 시각 "0540" (평일, 주말) */
    data class AirBus(
        val area: String, val name: String, val fare: Int?, val grade: String, val company: String, val route: String,
        val t1: List<List<String>>, val t2: List<List<String>>, val at1: String, val at2: String,
    )

    data class Taxi(val name: String, val lat: Double, val lng: Double, val tel: String, val wait: Int, val at: String) {
        val text: String get() = "지금 대기 ${wait}건 ($at 기준)"
    }

    data class FerryStop(val port: String, val time: String, val ship: String, val why: String)
    data class FerryForecast(val day: String, val list: List<FerryStop>)

    val AREAS = listOf("서울", "경기", "인천", "강원", "충청", "전라", "경상")

    private fun Any?.str() = this?.toString()?.trim().orEmpty()
    private fun Any?.dbl() = this?.toString()?.trim()?.toDoubleOrNull()
    private fun Any?.int() = dbl()?.toInt()
    private fun root(text: String?) = text?.let { runCatching { MiniJson.parse(it) }.getOrNull() } as? Map<*, *>
    private fun rows(v: Any?) = (v as? List<*>).orEmpty().mapNotNull { it as? Map<*, *> }

    fun parseNotices(text: String?): List<Notice>? = root(text)?.let { r ->
        rows(r["list"]).map { m -> Notice((m["lines"] as? List<*>).orEmpty().map { it.str() }, m["title"].str(), m["text"].str(), m["at"].dbl()?.toLong() ?: 0L, m["done"].str() == "true", m["by"].str(), m["late"].str() == "true") }
    }

    fun parseIcn(text: String?): Icn? = root(text)?.let { r ->
        Icn(
            rows(r["gates"]).mapNotNull { m -> Gate(m["t"].str(), m["gate"].int() ?: return@mapNotNull null, m["min"].int() ?: 0, m["max"].int() ?: 0, m["people"].int() ?: 0, m["hours"].str()) },
            rows(r["lots"]).map { m -> Lot(m["name"].str(), m["free"].int() ?: 0) },
            (r["at"] as? Map<*, *>)?.entries?.associate { (k, v) -> k.str() to v.str() }?.filterValues { it.isNotEmpty() } ?: emptyMap(),
        )
    }

    fun parseBuses(text: String?): List<AirBus>? = root(text)?.let { r ->
        fun times(v: Any?) = (v as? List<*>).orEmpty().map { d -> (d as? List<*>).orEmpty().map { it.str() } }.let { if (it.size == 2) it else listOf(emptyList(), emptyList()) }
        rows(r["list"]).map { m ->
            AirBus(m["area"].str(), m["name"].str(), m["fare"].int(), m["cls"].str(), m["co"].str(), m["route"].str(), times(m["t1"]), times(m["t2"]), m["p1"].str(), m["p2"].str())
        }
    }

    fun parseTaxis(text: String?): List<Taxi>? = root(text)?.let { r ->
        rows(r["list"]).mapNotNull { m -> Taxi(m["name"].str(), m["lat"].dbl() ?: return@mapNotNull null, m["lng"].dbl() ?: return@mapNotNull null, m["tel"].str(), m["wait"].int() ?: return@mapNotNull null, m["at"].str()) }
    }

    fun parseFerry(text: String?): FerryForecast? = root(text)?.let { r ->
        FerryForecast(r["day"].str(), rows(r["list"]).map { m -> FerryStop(m["port"].str(), m["time"].str(), m["ship"].str(), m["why"].str()) })
    }

    private fun lineKey(s: String) = s.replace(Regex("\\s"), "").removePrefix("수도권")

    /** [lines] 노선의 지하철 알림 (노선 이름이 그대로 같은 것만) */
    fun noticesOf(list: List<Notice>, lines: List<String>): List<Notice> {
        val want = lines.map(::lineKey).toSet()
        return list.filter { n -> n.lines.any { lineKey(it) in want } }
    }

    /** 이동지원센터 카드에 붙일 센터: 500m 안에서 [text] 의 전화가 같은 곳 먼저, 그다음 가까운 곳 */
    fun taxiOf(list: List<Taxi>, lat: Double, lng: Double, text: String): Taxi? {
        val c = cos(Math.toRadians(lat))
        val digits = text.filter { it.isDigit() }
        return list.map { it to hypot((it.lat - lat) * 110540, (it.lng - lng) * 111320 * c) }.filter { it.second <= 500 }
            .minWithOrNull(compareBy({ if (it.first.tel.isNotEmpty() && it.first.tel in digits) 0 else 1 }, { it.second }))?.first
    }

    /** 통제 예보 얹기: 그날의 아직 "정상"인 편만 */
    fun withForecast(list: List<Ferry.Sailing>, day: String, fc: FerryForecast?): List<Ferry.Sailing> {
        if (fc == null || fc.day != day || fc.list.isEmpty()) return list
        val by = fc.list.associateBy { Triple(it.port, it.time, it.ship) }
        return list.map { s ->
            val x = if (s.kind == "통제" || s.kind == "비운") null else by[Triple(s.fromName, s.time, s.ship)]
            if (x == null) s else s.copy(forecast = "통제 예보" + if (x.why.isEmpty()) "" else "(${x.why})")
        }
    }

    private fun hm(t: String) = t.take(2) + ":" + t.drop(2)

    /** [nowMin](분) 뒤에 떠나는 공항버스 시각. 새벽 3시 앞 버스는 밤에 보면 그날 밤 버스 (23:50 에 00:10) */
    fun nextBuses(times: List<String>, nowMin: Int, n: Int = 3): List<String> =
        times.map { t -> t to ((t.take(2).toIntOrNull() ?: 0) * 60 + (t.drop(2).toIntOrNull() ?: 0)).let { if (it < 180 && nowMin >= 180) it + 1440 else it } }
            .filter { it.second >= nowMin }.sortedBy { it.second }.take(n).map { hm(it.first) }

    fun allBuses(times: List<String>): String = times.joinToString(" · ", transform = ::hm)

    fun won(v: Int): String = String.format(Locale.KOREA, "%,d원", v)

    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build() }
    private val memo = HashMap<String, Pair<Long, String>>()

    /** 서버 답 (1분 기억). 못 받으면 null */
    private suspend fun get(name: String): String? = withContext(Dispatchers.IO) {
        synchronized(memo) { memo[name]?.takeIf { System.currentTimeMillis() - it.first < 60_000 }?.let { return@withContext it.second } }
        val base = DataProxy.current?.url?.trimEnd('/') ?: return@withContext null
        val url = "$base/w/live/$name".toHttpUrlOrNull() ?: return@withContext null
        val body = runCatching { client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.string() else null } }.getOrNull()
        if (body != null) synchronized(memo) { memo[name] = System.currentTimeMillis() to body }
        body
    }

    suspend fun notices(): List<Notice> = parseNotices(get("metro")).orEmpty()
    suspend fun icn(): Icn? = parseIcn(get("icn"))
    suspend fun buses(): List<AirBus>? = parseBuses(get("icnbus"))
    suspend fun taxis(): List<Taxi> = parseTaxis(get("calltaxi")).orEmpty()
    suspend fun ferry(): FerryForecast? = parseFerry(get("ferry"))

    /** 주말 시간표를 쓰는 날인지 (토·일·공휴일) */
    fun weekend(date: LocalDate): Boolean = Holidays.scheduleDay(date).value >= 6
}
