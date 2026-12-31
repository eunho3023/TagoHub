package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.util.concurrent.TimeUnit

/**
 * 새로 개통했는데 브이월드 배경 지도 그림에 아직 없는 길 (2026-12-25 사용자 "어제 광주강진고속도로가 개통했는데 우리한테는 안 떠").
 * 서버 new_roads.json (pipeline/build_new_roads.py, 국토교통부 표준노드링크)을 받아 배경 바로 위에 그림. 웹 newroads.js 와 같은 파일이라,
 * 다음에 다른 길이 열리거나 브이월드 그림에 나오면 앱을 새로 내지 않고 파일만 바꾸면 됨
 */
object NewRoads {
    /** 새로 개통한 도시철도 (new_rails.json, pipeline/build_new_rails.py): 배경 그림에 아직 없는 노선 색 선과 역 이름 */
    data class Rail(val name: String, val color: Int, val main: List<List<LatLng>>, val stations: List<Ic>)
    data class Ic(val name: String, val at: LatLng)
    data class Road(val name: String, val no: String, /** 일반국도 (배경 지도처럼 옅고 조금 가늘게) */ val national: Boolean, val main: List<List<LatLng>>, val ramp: List<List<LatLng>>, val ics: List<Ic>)

    const val RAMP_ZOOM = 13.0
    const val NAME_ZOOM = 11.0
    const val STATION_ZOOM = 13.0

    /** 확대 단계 → 본선 굵기 dp (웹 newroads.js mainWidth 와 같음) */
    fun mainWidth(z: Double): Float = when {
        z < 8.5 -> 1.5f
        z < 10.5 -> 2.5f
        z < 12.5 -> 3.5f
        z < 14.5 -> 5f
        z < 16.5 -> 8f
        else -> 12f
    }

    /** 확대 단계 → 도시철도 선 굵기 dp (웹 newroads.js railWidth 와 같음) */
    fun railWidth(z: Double): Float = when {
        z < 9.5 -> 1.5f
        z < 11.5 -> 2.5f
        z < 14.5 -> 3.5f
        else -> 5f
    }

    private fun list(v: Any?) = (v as? List<*>).orEmpty()
    private fun lines(v: Any?) = list(v).map { Polyline.decode(it as String, 5) }.filter { it.size > 1 }
    private fun spots(v: Any?) = list(v).map { m ->
        val (name, lat, lng) = m as List<*>
        Ic(name as String, LatLng(lat.toString().toDouble(), lng.toString().toDouble()))
    }

    fun parseRails(text: String?): List<Rail> = runCatching {
        list((MiniJson.parse(text ?: return emptyList()) as? Map<*, *>)?.get("rails")).map { e ->
            val r = e as Map<*, *>
            val rgb = r["color"].toString().removePrefix("#").toIntOrNull(16) ?: 0x4B5563
            Rail(r["name"].toString(), rgb or (0xFF shl 24), lines(r["main"]), spots(r["st"]))
        }
    }.getOrDefault(emptyList())

    fun parse(text: String?): List<Road> = runCatching {
        list((MiniJson.parse(text ?: return emptyList()) as? Map<*, *>)?.get("roads")).map { e ->
            val r = e as Map<*, *>
            Road(r["name"].toString(), r["no"].toString(), (r["kind"] as? Number)?.toInt() == 103, lines(r["main"]), lines(r["ramp"]), spots(r["ic"]))
        }
    }.getOrDefault(emptyList())

    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build() }
    @Volatile private var got: List<Road>? = null
    @Volatile private var gotRails: List<Rail>? = null

    private suspend fun fetch(file: String): String? = withContext(Dispatchers.IO) {
        val url = DataProxy.current?.url?.trimEnd('/')?.let { "$it/$file" }?.toHttpUrlOrNull() ?: return@withContext null
        runCatching {
            client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.string() else null }
        }.getOrNull()
    }

    /** 못 받으면 null (다음에 다시) */
    suspend fun load(): List<Road>? = got ?: fetch("new_roads.json")?.let { parse(it).also { r -> got = r } }
    suspend fun loadRails(): List<Rail>? = gotRails ?: fetch("new_rails.json")?.let { parseRails(it).also { r -> gotRails = r } }
}
