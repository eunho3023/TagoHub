package com.eunho.tagohub.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * 앱이 만든 노선 모양을 모두가 같이 씀 (중계 서버 /appshape, server/tago-proxy/src/appshape.js).
 * 폰이 노선 선을 만들면(카카오 경로·지역 공식 모양) 서버에 올리고, 다른 폰과 웹 버전은 그 모양을 받아 그림 → 앱과 웹의 노선 선이 같음.
 * 서버에는 처음 올린 것 하나만 남음 (틀어진 선은 지도 고치기 [MapEdits] 로 고침).
 */
object AppShapes {
    private val client: OkHttpClient by lazy { Http.builder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build() }

    private fun url(routeId: String): String? = DataProxy.current?.let { "${it.url.trimEnd('/')}/appshape/${TagoIds.legacy(routeId)}" }

    /** 서버에 있는 앱 모양 (없거나 못 받으면 null) */
    suspend fun fetch(routeId: String): List<LatLng>? {
        val u = url(routeId) ?: return null
        val token = DataProxy.current?.token ?: return null
        return withContext(Dispatchers.IO) {
            runCatching {
                client.newCall(Request.Builder().url(u).header(DataProxy.TOKEN_HEADER, token).build()).execute().use { r ->
                    if (!r.isSuccessful) null else JSONObject(r.body.string()).optString("poly").takeIf { it.isNotEmpty() }?.let { Polyline.decode(it, 5) }
                }
            }.getOrNull()?.takeIf { it.size >= 2 }
        }
    }

    /**
     * 길찾기 버스 구간에 쓰는 노선 전체 선 (웹 busdata.js shape 와 같은 차례): 손으로 고친 것 → 폰에 저장된 것 → 서버 자료 조각 → 서버 /w/shape.
     * 못 받으면 null
     */
    suspend fun ride(routeId: String, no: String): List<LatLng>? {
        MapEdits.busShape(routeId)?.let { return it }
        withContext(Dispatchers.IO) { StaticCache.shape(routeId) }?.takeIf { it.size >= 2 }?.let { return it }
        publicShape(routeId)?.let { return it }
        val base = DataProxy.current?.url?.trimEnd('/') ?: return null
        return withContext(Dispatchers.IO) {
            runCatching {
                val u = "$base/w/shape/${TagoIds.legacy(routeId)}?v=12&no=${java.net.URLEncoder.encode(no, "UTF-8")}"
                client.newCall(Request.Builder().url(u).build()).execute().use { r ->
                    if (!r.isSuccessful) null else JSONObject(r.body.string()).optString("poly").takeIf { it.isNotEmpty() }?.let { Polyline.decode(it, 5) }
                }
            }.getOrNull()?.takeIf { it.size >= 2 }
        }
    }

    /** 이 폰이 만든 모양을 서버에 올림 (이미 있으면 서버가 그대로 둠). 실패해도 그만 */
    suspend fun upload(routeId: String, pts: List<LatLng>) {
        if (pts.size < 2) return
        val u = url(routeId) ?: return
        val token = DataProxy.current?.token ?: return
        val body = JSONObject().put("poly", encode(pts)).toString()
        withContext(Dispatchers.IO) {
            runCatching {
                client.newCall(Request.Builder().url(u).header(DataProxy.TOKEN_HEADER, token).put(body.toRequestBody("application/json".toMediaType())).build()).execute().close()
            }
        }
    }

    /**
     * 서버 자료 조각(data/shapes/{묶음}.json)의 공공 자료 노선 길 (2026-12-01, 웹과 같은 선):
     * 국가교통정보센터 표준노드링크로 정류장 사이를 이은 전국 노선 길 (pipeline/build_national_shapes.py, 자료 새로고침 때마다).
     * 서울·경기는 공식 경로 API 가 따로 있어 묻지 않음. 전주는 전주시 공식 그림에서 풍남문 회전교차로처럼 도로 밖을 가로지르는
     * 구간만 도로로 고친 선이 조각에 있으면 그것 (없으면 null → 공식 그림 그대로, 2026-12-08). 없거나 못 받으면 null
     */
    suspend fun publicShape(routeId: String): List<LatLng>? {
        if (routeId.startsWith("SEB") || routeId.startsWith("GGB")) return null
        val base = DataProxy.current?.url?.trimEnd('/') ?: return null
        val id = TagoIds.legacy(routeId)
        val b = bucket(id)
        val shapes = buckets[b] ?: withContext(Dispatchers.IO) {
            runCatching {
                client.newCall(Request.Builder().url("$base/data/shapes/$b.json").build()).execute().use { r ->
                    if (!r.isSuccessful) null else JSONObject(r.body.string())
                }
            }.getOrNull()
        }?.also { buckets[b] = it } ?: return null
        return shapes.optString(id).takeIf { it.isNotEmpty() }?.let { Polyline.decode(it, 5) }?.takeIf { it.size >= 2 }
    }
    private val buckets = java.util.concurrent.ConcurrentHashMap<Int, JSONObject>()

    /** 자료 조각 묶음 번호 (pipeline/build_web_data.py bucket, 웹 busdata.js 와 같음: FNV-1a 32비트 % 1024) */
    fun bucket(id: String): Int {
        var h = 0x811c9dc5L
        for (b in id.toByteArray(Charsets.UTF_8)) {
            h = h xor (b.toLong() and 0xff)
            h = (h * 0x01000193L) and 0xffffffffL
        }
        return (h % 1024).toInt()
    }

    /** 점 → 폴리라인 글자 (정밀도 5, 웹·서버와 같음) */
    fun encode(pts: List<LatLng>): String {
        val sb = StringBuilder()
        var pl = 0L
        var pg = 0L
        fun num(v: Long) {
            var n = if (v < 0) (-2 * v - 1) else 2 * v
            while (n >= 0x20) { sb.append(((0x20 or (n and 0x1f).toInt()) + 63).toChar()); n = n shr 5 }
            sb.append((n + 63).toInt().toChar())
        }
        for (p in pts) {
            val a = Math.round(p.lat * 1e5)
            val b = Math.round(p.lng * 1e5)
            num(a - pl); num(b - pg)
            pl = a; pg = b
        }
        return sb.toString()
    }
}
