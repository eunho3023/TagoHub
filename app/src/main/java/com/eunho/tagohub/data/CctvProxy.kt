package com.eunho.tagohub.data

import com.eunho.tagohub.BuildConfig
import java.net.URLEncoder

/**
 * CCTV 영상 주소를 집 PC 중계 서버(tools/cctv_proxy.py)를 거치도록 바꾼다.
 * 공공 영상 서버는 http://IP:포트 로 와서 그대로 쓰면 IP 가 노출되고 https 가 아니다.
 * local.properties 의 CCTV_PROXY_URL·CCTV_PROXY_KEY 가 없으면 원래 주소 그대로 (기존 동작).
 * 중계가 없을 때 국가교통정보센터 영상(cctvsec.ktict.co.kr)은 https 로 바꿔 엶 (웹 roadlayers.js 와 같음, 같은 영상이 https 로도 나옴, 2026-12-20)
 */
object CctvProxy {
    fun wrap(
        streamUrl: String,
        proxyUrl: String = BuildConfig.CCTV_PROXY_URL,
        key: String = BuildConfig.CCTV_PROXY_KEY,
    ): String {
        val base = proxyUrl.trim().trimEnd('/')
        if (base.isEmpty() || key.isBlank()) return https(streamUrl)
        fun enc(s: String) = URLEncoder.encode(s, Charsets.UTF_8.name())
        return "$base/p?u=${enc(streamUrl)}&k=${enc(key.trim())}"
    }

    /** https 로도 같은 영상을 주는 호스트 */
    private val HTTPS_HOSTS = setOf("cctvsec.ktict.co.kr")

    /** http://cctvsec.ktict.co.kr/… → https://cctvsec.ktict.co.kr/… (다른 주소는 그대로) */
    fun https(url: String): String {
        if (!url.startsWith("http://", ignoreCase = true)) return url
        val host = url.substring(7).substringBefore('/').substringBefore(':').substringBefore('?').lowercase()
        return if (host in HTTPS_HOSTS) "https://" + url.substring(7) else url
    }
}
