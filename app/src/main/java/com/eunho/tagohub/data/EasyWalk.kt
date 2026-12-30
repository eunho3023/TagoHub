package com.eunho.tagohub.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * 「육교 적게」: 걷는 길에서 육교를 피하고, 지하철은 엘리베이터 길을 펼쳐 보이고 고장 난 승강기를 알림 (2026-12-30).
 * 계단·경사 자료는 없어 휠체어 길이라고 하지 않음. 고른 값은 이 휴대폰에만. 웹 easywalk.js 와 같은 규칙
 */
object EasyWalk {
    const val NAME = "육교 적게"
    const val NOTE = "육교를 피하고 엘리베이터 길을 펼쳐 보여 드려요. 계단·턱·경사 자료는 없어서 실제 길과 다를 수 있어요."
    private const val PREFS = "easy_walk"
    val on = MutableStateFlow(false)
    @Volatile private var app: Context? = null

    fun init(context: Context) {
        app = context.applicationContext
        on.value = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("on", false)
    }

    fun set(v: Boolean) {
        on.value = v
        app?.getSharedPreferences(PREFS, Context.MODE_PRIVATE)?.edit()?.putBoolean("on", v)?.apply()
    }

    private val LINE = Regex("서울[1-8]호선(<.*)?")
    /** 승강기 현황이 있는 곳: 수도권 1~8호선. 노선 이름은 국가교통DB 것이라 "서울2호선" (끝에 "<하행>"이 붙기도 함) (다른 도시에도 같은 역·호선 이름이 있어 자리로 가림) */
    private fun covered(line: String, lat: Double?, lng: Double?) =
        LINE.matches(line) && lat != null && lng != null && lat > 37.2 && lat < 37.8 && lng > 126.6 && lng < 127.3

    /** 경로에서 타고 내리는 역 (겹치면 한 번) */
    fun stations(legs: List<TripLeg>): List<String> = legs.filter { it.subway && !it.train }.flatMap { l ->
        listOfNotNull(l.boardName.takeIf { covered(l.routeNo, l.boardLat, l.boardLng) }, l.alightName.takeIf { covered(l.routeNo, l.alightLat, l.alightLng) })
    }.map(SeoulTopis::liftKey).distinct()

    /** 지금 못 쓰는 엘리베이터·휠체어리프트를 알리는 글 (없으면 null) */
    fun broken(station: String, lifts: List<SeoulTopis.Lift>): String? {
        val bad = lifts.filter { (it.kind == "EV" || it.kind == "WL") && !it.ok }
        if (bad.isEmpty()) return null
        val where = bad.map { it.place }.filter { it.isNotBlank() }.distinct().take(3).joinToString(", ")
        return "${station}역 ${if (bad.any { it.kind == "EV" }) "엘리베이터" else "휠체어리프트"} ${bad.size}대를 지금 쓸 수 없어요" + if (where.isEmpty()) "" else " ($where)"
    }

    suspend fun brokenOn(legs: List<TripLeg>): List<String> = stations(legs).mapNotNull { broken(it, SeoulTopis.liftsAt(it)) }
}
