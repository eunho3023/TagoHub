package com.eunho.tagohub.data

import android.content.Context

/**
 * 거의 안 바뀌는 API 응답을 넣어 둔 앱 파일 읽기 (지하철 시간표·휴게소·항공 소요시간·울산 교차로).
 * 매주 새로 만든 것이 노선 DB 의 files 표에 있으면(데이터 갱신이 넣음, 앱이 DB 와 같이 받음) 그것, 없으면 앱 안 파일(assets).
 * 앱 시작 때 [init]. 둘 다 없으면 null → 부르는 쪽이 예전처럼 API
 */
object AssetText {
    @Volatile private var app: Context? = null
    fun init(context: Context) { if (app == null) app = context.applicationContext }

    fun read(name: String): String? =
        StopDb.peek()?.let { db -> runCatching { db.file(name) }.getOrNull() }
            ?: asset(name)

    /**
     * 기차·항공·지하철 시간표처럼 저장소에서 고치는 파일: 앱 안 것이 더 나중에 고친 것이면(앱을 새로 깐 직후) 앱 안 것.
     * 여기로 읽는 파일은 app/build.gradle.kts 의 timesAt 목록에도 넣음 (양산선 개통 날 지하철 시간표가 지난주 자료로 읽혀 빠졌음, 2026-12-31)
     */
    fun readNewer(name: String): String? {
        val db = StopDb.peek()?.let { d -> runCatching { d.version() }.getOrNull() }
        return if (newer(db, com.eunho.tagohub.BuildConfig.TIMES_AT)) read(name) else asset(name)
    }

    /** DB 버전("202612272139")이 앱 안 파일을 고친 때([built], 같은 꼴) 뒤인지 */
    internal fun newer(db: String?, built: String): Boolean = db != null && db.take(12).padEnd(12, '0') > built

    /** 앱 안 파일만 (DB 의 것을 읽지 못했을 때 되돌아갈 곳) */
    fun asset(name: String): String? =
        app?.let { c -> runCatching { c.assets.open(name).bufferedReader(Charsets.UTF_8).use { it.readText() } }.getOrNull() }

    /** 지금 [read] 가 어느 판을 주는지 (DB 판이 바뀌면 다시 읽으려고): "db:버전" 또는 "asset" */
    fun stamp(name: String): String =
        StopDb.peek()?.let { db -> runCatching { if (db.hasFile(name)) "db:" + db.version() else null }.getOrNull() } ?: "asset"
}
