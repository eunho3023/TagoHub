package com.eunho.tagohub.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Request
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.TimeUnit

/**
 * 간선 열차 오늘 지연 (웹 site/js/trainlate.js 와 같음): 최근 2주 평균(서버 /w/ov/train/delays) 위에
 * 운영자가 고친 것(서버 /w/edits 의 late, 모든 사용자에게 오늘 하루) → 이 기기에서 고친 것(오늘 하루) 차례로 덮음.
 * 개발자 로그인이면 고친 값이 서버에 저장돼 웹·앱 모두에게 보이고, 아니면 이 기기에만 남음 (사용자 결정 2026-12-26).
 * 고치기([put]·[clear])는 화면 스레드에서만 부름
 */
object TrainLate {
    private const val PREFS = "train_late"
    private const val SEND_MS = 900L
    private const val AVG_KEEP_MS = 6 * 3_600_000L
    private const val AVG_RETRY_MS = 60_000L
    const val MAX_LATE = 600

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var prefs: SharedPreferences? = null
    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build() }

    @Volatile private var avg: Map<String, Map<String, Int>> = emptyMap()
    @Volatile private var avgAt = 0L
    /** 평균을 낸 기간 ("20261217" to "20261230", 모르면 null) */
    @Volatile private var avgSpan: Pair<String?, String?> = null to null
    @Volatile private var avgJob: Job? = null
    /** 이 기기에서 고친 것 (날짜, {번호: {역: 분}}) */
    @Volatile private var local: Pair<String, Map<String, Map<String, Int>>> = "" to emptyMap()
    /** 운영자가 고쳐 아직 저장 중인 것 (null 이면 지우기) */
    @Volatile private var pending: Pair<String, Map<String, Map<String, Int>?>> = "" to emptyMap()
    private var sendJob: Job? = null

    /** 지연이 바뀌면 올라감 */
    val version = MutableStateFlow(0L)
    /** 저장하지 못한 이유 */
    val error = MutableStateFlow<String?>(null)

    fun today(): String = LocalDate.now(ZoneId.of("Asia/Seoul")).toString()

    fun init(context: Context) {
        if (prefs != null) return
        val p = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs = p
        local = parseLocal(p.getString("d", null), p.getString("m", null))
        scope.launch { MapEdits.lateVersion.collect { if (it > 0) version.value++ } }
    }

    private fun parseLocal(d: String?, m: String?): Pair<String, Map<String, Map<String, Int>>> =
        if (d == null || m == null) "" to emptyMap() else d to runCatching { parseMap(JSONObject(m)) }.getOrDefault(emptyMap())

    /** {번호: {역: 분}} */
    fun parseMap(o: JSONObject?): Map<String, Map<String, Int>> {
        val out = HashMap<String, Map<String, Int>>()
        o?.keys()?.forEach { no -> o.optJSONObject(no)?.let { p -> out[no] = p.keys().asSequence().associateWith { p.optInt(it) } } }
        return out
    }

    /** 운영자가 고친 것 위에 이 기기에서 고친 것, 그 위에 저장 중인 것 */
    fun merge(shared: Map<String, Map<String, Int>>, mine: Map<String, Map<String, Int>>, sending: Map<String, Map<String, Int>?>): Map<String, Map<String, Int>> =
        HashMap(shared).apply { putAll(mine); for ((no, p) in sending) if (p == null) remove(no) else put(no, p) }

    private fun mine(day: String) = local.takeIf { it.first == day }?.second.orEmpty()
    private fun sending(day: String) = pending.takeIf { it.first == day }?.second.orEmpty()
    private fun all(day: String) = merge(MapEdits.latesOf(day), mine(day), sending(day))

    /** 오늘 직접 고친 지연 전부 (평균은 빼고) */
    fun edits(): Map<String, Map<String, Int>> = all(today())

    private var applied: List<Any>? = null

    /** 바뀐 것이 있으면(날짜가 바뀐 것도) [rail] 에 지연을 다시 더함. 화면 스레드 밖에서 */
    fun applyTo(rail: RailTrains) = synchronized(this) {
        val a = avg
        val e = all(today())
        val key = listOf(rail, a, e)
        if (applied?.let { it[0] === rail && it[1] === a && it[2] == e } != true) {
            rail.setDelays(a, e)
            applied = key
        }
    }

    /** 길찾기에 쓸 지연 (평균, 직접 고친 것). 고친 것은 오늘 하루만이라 [date] 가 오늘일 때만. 평균을 받는 중이면 4초까지 기다림 */
    suspend fun forTrip(date: LocalDate): Pair<Map<String, Map<String, Int>>, Map<String, Map<String, Int>>> {
        loadAvg()
        if (avg.isEmpty()) withTimeoutOrNull(4000) { avgJob?.join() }
        val d = date.toString()
        return avg to if (d == today()) all(d) else emptyMap()
    }

    /** 최근 2주 평균을 받음 (6시간마다, 못 받으면 1분 뒤 다시). 받기 전에는 계획 시각 그대로 */
    fun loadAvg() {
        val now = System.currentTimeMillis()
        if (avgJob?.isActive == true || now - avgAt < (if (avg.isEmpty()) AVG_RETRY_MS else AVG_KEEP_MS)) return
        val base = DataProxy.current?.url?.trimEnd('/') ?: return
        avgAt = now
        avgJob = scope.launch {
            val got = withContext(Dispatchers.IO) {
                runCatching {
                    client.newCall(Request.Builder().url("$base/w/ov/train/delays").build()).execute().use { r ->
                        if (r.isSuccessful) JSONObject(r.body.string()).let { o -> parseMap(o.optJSONObject("trains")).also { if (it.isNotEmpty()) avgSpan = o.optString("from") to o.optString("to") } } else emptyMap()
                    }
                }.getOrDefault(emptyMap())
            }
            if (got.isNotEmpty()) { avg = got; version.value++ }
        }
    }

    /** 평균 지연을 부를 이름과 기록 기간 */
    fun avgLabel(): RailTrains.Companion.AvgLabel = RailTrains.avgLabel(avgSpan.first, avgSpan.second, LocalDate.now(ZoneId.of("Asia/Seoul")))

    enum class From { All, Me }

    /** 누가 고친 지연인지 (고치지 않았으면 null) */
    fun from(no: String): From? {
        val d = today()
        val s = sending(d)
        return when {
            no in s -> if (s[no] != null) From.All else null
            no in mine(d) -> From.Me
            no in MapEdits.latesOf(d) -> From.All
            else -> null
        }
    }

    /** 되돌릴 수 있는지 (운영자가 고친 것은 운영자만) */
    fun canReset(no: String): Boolean = if (MapEdits.admin.value) no in all(today()) else no in mine(today())

    /** 열차 [no] 를 역 [name] 부터 [min] 분 늦게. 그 역을 함께 지나는 중련 열차도 같이 */
    fun put(rail: RailTrains, no: String, name: String, min: Int) = change(rail.matesAt(no, name) + no) { it.orEmpty() + (name to min.coerceIn(0, MAX_LATE)) }

    /** 고친 지연을 지우고 평균(없으면 계획)으로, 함께 달리는 열차도 같이 */
    fun clear(rail: RailTrains, no: String) = change(rail.matesAt(no) + no) { null }

    private fun change(nos: Set<String>, edit: (Map<String, Int>?) -> Map<String, Int>?) {
        val d = today()
        val now = all(d)
        val next = nos.associateWith { edit(now[it]) }
        val m = HashMap(mine(d))
        error.value = null
        if (MapEdits.admin.value) {
            pending = d to sending(d) + next
            nos.forEach(m::remove)
            sendLater()
        } else for ((no, p) in next) if (p == null) m.remove(no) else m[no] = p
        local = d to m
        prefs?.edit()?.putString("d", d)?.putString("m", JSONObject(m as Map<*, *>).toString())?.apply()
        version.value++
    }

    /** 잇달아 누르면 마지막 값만 서버로. 실패하면 이유를 보이고 고치기 전으로 */
    private fun sendLater() {
        if (sendJob?.isActive == true) return
        sendJob = scope.launch {
            while (true) {
                var (d, m) = pending
                if (m.isEmpty()) break
                // 누르는 동안은 기다림
                while (true) { delay(SEND_MS); if (pending.second === m) break; d = pending.first; m = pending.second }
                val failed = MapEdits.saveLates(d, m)
                // 보내는 사이 또 고친 열차는 남겨 다시 보냄
                pending = pending.first to pending.second.filter { (no, p) -> no !in m || m[no] !== p }
                // 실패했어도 그 열차를 모두 다시 보낼 것이면 이유를 보이지 않음 (다시 보내 저장되면 옛 이유가 남지 않게)
                if (failed != null && m.keys.any { it !in pending.second }) error.value = failed
                version.value++
            }
        }
    }
}
