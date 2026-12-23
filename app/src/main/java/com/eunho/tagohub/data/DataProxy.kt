package com.eunho.tagohub.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

/**
 * 공공데이터 중계 서버 (server/tago-proxy, Cloudflare Workers) 설정.
 * 앱은 키 없이 `{주소}/dg/{기관번호}/...` 로 묻고 [TOKEN_HEADER] 에 토큰을 붙이면, 서버가 공공데이터포털 키를 붙여 묻고 잠시 저장해 나눠 준다.
 * 주소나 토큰이 비어 있으면 [of] 가 null → 예전처럼 키로 직접 물음.
 */
data class DataProxy(val url: String, val token: String) {
    /** 이 기관(예: 1613000 = TAGO)의 기본 주소 */
    fun base(agency: String): String = "${url.trimEnd('/')}/dg/$agency/"

    /**
     * 키를 쓰는 기관 주소면 서버 주소로 바꿈: `https://apis.data.go.kr/1613000/...?serviceKey=TAGOHUB_TAGO_SERVICE_KEY`
     * → `{서버}/h/https/apis.data.go.kr/1613000/...?serviceKey=TAGOHUB_TAGO_SERVICE_KEY`. 키 자리표시는 서버가 진짜 키로 바꿈.
     * [HOSTS] 밖이거나 기본 포트가 아니면 null (그대로 감). 국가교통정보센터만 9443 포트 (서버가 다시 9443 으로 물음).
     */
    fun rewrite(original: HttpUrl): HttpUrl? {
        if (original.host !in HOSTS || original.port != (PORTS[original.host] ?: HttpUrl.defaultPort(original.scheme))) return null
        val b = url.trimEnd('/').toHttpUrl().newBuilder()
            .addPathSegment("h").addPathSegment(original.scheme).addPathSegment(original.host)
        original.encodedPathSegments.forEach { b.addEncodedPathSegment(it) }
        b.encodedQuery(original.encodedQuery)
        return b.build()
    }

    companion object {
        const val TOKEN_HEADER = "X-TagoHub-Token"

        /**
         * 서버로 돌리는 호스트 (server/tago-proxy/src/proxy.js 의 HOSTS 와 같게).
         * 국가교통정보센터·도시교통정보센터는 서버가 국내 중계를 거쳐 물음 (2026-12-24, 앱에 키를 넣지 않으려고).
         * 뺀 것: 울산 openapi.its.ulsan.kr(2026-11 응답 없음 → 울산 버스는 공공데이터포털 apis.data.go.kr/6310000/bis)
         */
        val HOSTS = setOf(
            "apis.data.go.kr", "openapi.kric.go.kr",
            "swopenapi.seoul.go.kr", "t-data.seoul.go.kr", "data.ex.co.kr",
            // 서울 버스: 빠져 있어서 자리표시 키("TAGOHUB_TAGO_SERVICE_KEY")가 그대로 가 HTTP 401 이 났음
            "ws.bus.go.kr",
            // 기상청 API허브(해양 관측), 한국전력 전력데이터 개방포털(전기차 충전소)
            "apihub.kma.go.kr", "bigdata.kepco.co.kr",
            "openapi.its.go.kr", "www.utic.go.kr", "tsihub.utic.go.kr",
        )

        /** 기본 포트가 아닌 호스트 */
        private val PORTS = mapOf("openapi.its.go.kr" to 9443)

        /** 키가 서버에만 있는지 (앱에는 자리표시만) */
        fun onServer(key: String): Boolean = key.startsWith("TAGOHUB_")

        /** 지도 범위 끝을 0.01도(약 1km) 바깥으로 넓혀 맞춤: 보고 있는 자리를 뭉뚱그리고, 서버가 같은 답을 나눠 쓰게 */
        fun floorCell(v: Double): String = String.format(java.util.Locale.US, "%.2f", kotlin.math.floor(v * 100) / 100)
        fun ceilCell(v: Double): String = String.format(java.util.Locale.US, "%.2f", kotlin.math.ceil(v * 100) / 100)

        /** 앱 설정의 서버 (local.properties 의 TAGO_PROXY_URL·TAGO_PROXY_TOKEN). 없으면 null */
        val current: DataProxy? by lazy { of(com.eunho.tagohub.BuildConfig.TAGO_PROXY_URL, com.eunho.tagohub.BuildConfig.TAGO_PROXY_TOKEN) }

        fun of(url: String?, token: String?): DataProxy? {
            val u = url?.trim().orEmpty()
            val t = token?.trim().orEmpty()
            return if (u.startsWith("https://") && t.isNotEmpty()) DataProxy(u, t) else null
        }
    }
}
