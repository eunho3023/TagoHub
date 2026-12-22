package com.eunho.tagohub.data

import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * 앱 전체가 함께 쓰는 HTTP 클라이언트의 뿌리. 각 데이터 코드가 자기 클라이언트를 따로 만들던 것(20곳)을
 * `Http.builder()` 로 바꿔서, 연결 풀·스레드를 같이 쓰게 한다 → 같은 서버(타볼까 서버·공공데이터포털)로 가는 요청이
 * 이미 맺은 연결(TLS)을 다시 쓰고, 스레드·메모리를 덜 쓴다. 제한 시간·헤더 같은 설정은 쓰는 쪽에서 그대로 덧붙인다.
 */
object Http {
    private val base: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(16, 5, TimeUnit.MINUTES))
        // 공공데이터 중계 서버를 쓰면: 키를 쓰는 기관 요청을 서버로 돌리고 앱 토큰을 붙임 (키 자리표시는 서버가 바꿔 넣음)
        .addInterceptor { chain ->
            val req = chain.request()
            val proxy = DataProxy.current
            val to = proxy?.rewrite(req.url)
            if (proxy == null || to == null) chain.proceed(req)
            else chain.proceed(req.newBuilder().url(to).header(DataProxy.TOKEN_HEADER, proxy.token).build())
        }
        .dispatcher(Dispatcher().apply {
            maxRequests = 64
            maxRequestsPerHost = 12   // 기본 5: 한 서버로 가는 요청이 여럿 겹치면 줄 서서 기다리던 것을 완화
        })
        .build()

    /** 공유 연결 풀·스레드를 쓰는 새 빌더 */
    fun builder(): OkHttpClient.Builder = base.newBuilder()
}

/** 경로·질의 값(null 은 뺌)으로 GET 해서 본문 글자를 돌려주는 함수 (각 API 의 ...ApiHttp 가 씀) */
typealias HttpGetter = suspend (path: String, query: List<Pair<String, String?>>) -> String

/**
 * [base] 주소 아래로 묻는 [HttpGetter]. 통신은 Ktor 로 하되 엔진은 [client] (그 API 의 제한 시간·헤더·키 인터셉터, 공유 연결 풀)를 그대로 씀.
 * 2xx 가 아니면 [HttpStatusException].
 */
fun httpGetter(base: String, client: OkHttpClient): HttpGetter {
    val ktor = HttpClient(OkHttp) { engine { preconfigured = client } }
    return { path, query -> ktor.getText(base, path, query) }
}
