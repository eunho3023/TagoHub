package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * 새로 개통했는데 브이월드 배경 지도 그림에 아직 없는 길 (2026-12-25 사용자 "어제 광주강진고속도로가 개통했는데 우리한테는 안 떠").
 * 서버 new_roads.json (pipeline/build_new_roads.py, 국토교통부 표준노드링크)을 받아 배경 바로 위에 그림. 웹 newroads.js 와 같은 파일이라,
 * 다음에 다른 길이 열리거나 브이월드 그림에 나오면 앱을 새로 내지 않고 파일만 바꾸면 됨
 */
object NewRoads {
    data class Ic(val name: String, val at: LatLng)
    data class Road(val name: String, val no: String, val main: List<List<LatLng>>, val ramp: List<List<LatLng>>, val ics: List<Ic>)

    const val RAMP_ZOOM = 13.0
    const val NAME_ZOOM = 11.0

    /** 확대 단계 → 본선 굵기 dp (웹 newroads.js mainWidth 와 같음) */
    fun mainWidth(z: Double): Float = when {
        z < 8.5 -> 1.5f
        z < 10.5 -> 2.5f
        z < 12.5 -> 3.5f
        z < 14.5 -> 5f
        z < 16.5 -> 8f
        else -> 12f
    }

    fun parse(text: String?): List<Road> = runCatching {
        val rs = JSONObject(text ?: return emptyList()).getJSONArray("roads")
        fun lines(a: JSONArray?) = (0 until (a?.length() ?: 0)).map { Polyline.decode(a!!.getString(it), 5) }.filter { it.size > 1 }
        (0 until rs.length()).map { i ->
            val r = rs.getJSONObject(i)
            val ic = r.optJSONArray("ic")
            Road(r.optString("name"), r.optString("no"), lines(r.optJSONArray("main")), lines(r.optJSONArray("ramp")),
                (0 until (ic?.length() ?: 0)).map { k -> ic!!.getJSONArray(k).let { Ic(it.getString(0), LatLng(it.getDouble(1), it.getDouble(2))) } })
        }
    }.getOrDefault(emptyList())

    private val client by lazy { Http.builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build() }
    @Volatile private var got: List<Road>? = null

    /** 못 받으면 null (다음에 다시) */
    suspend fun load(): List<Road>? = got ?: withContext(Dispatchers.IO) {
        val url = DataProxy.current?.url?.trimEnd('/')?.let { "$it/new_roads.json" }?.toHttpUrlOrNull() ?: return@withContext null
        val text = runCatching {
            client.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.string() else null }
        }.getOrNull() ?: return@withContext null
        parse(text).also { got = it }
    }
}
