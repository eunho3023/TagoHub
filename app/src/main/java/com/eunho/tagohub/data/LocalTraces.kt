package com.eunho.tagohub.data

import android.content.Context
import android.util.Log

/**
 * 계정에 올리지 않고 이 휴대폰에만 남는 기록: 방문 장소, 최근 목적지, 지난 주행, 나의 이동 지도, 최근 조회한 기차·고속버스 구간,
 * 마지막 홈 도착 카드(가까운 정류장), 마지막으로 보던 지도 자리, 막차·출근 알림, 사용 통계 번호.
 * 「내 데이터 삭제」가 계정 것만 비우고 이것들을 남겨 두었음 (2026-12-30)
 */
object LocalTraces {
    /** 통째로 비우는 저장 파일 (화면에 들고 있는 것은 [clear] 에서 따로) */
    val FILES = listOf("recent_routes", "map_view")

    fun clear(context: Context) {
        val app = context.applicationContext
        fun step(what: String, run: () -> Unit) { runCatching(run).onFailure { Log.w("LocalTraces", "$what 지우기 실패", it) } }
        step("방문 장소") { VisitLog.clear() }
        step("최근 목적지") { RecentDestinations.clear() }
        step("주행 기록") { DriveLog.clear() }
        step("이동 기록") { MyTrips.clear() }
        step("홈 카드") { com.eunho.tagohub.ui.home.forgetLiveCard(app) }
        step("알림") { com.eunho.tagohub.reminder.ReminderScheduler.clearAll(app) }
        for (f in FILES) step(f) { app.getSharedPreferences(f, Context.MODE_PRIVATE).edit().clear().apply() }
        step("사용 통계 번호") { com.google.firebase.analytics.FirebaseAnalytics.getInstance(app).resetAnalyticsData() }
    }
}
