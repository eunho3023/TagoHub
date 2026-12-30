package com.eunho.tagohub.widget

import com.eunho.tagohub.data.ArrivalText
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.Favorite

/** 홈 화면 위젯에 보일 글 (순수 함수라 테스트할 수 있음) */
object WidgetText {
    const val MAX_STOPS = 3
    const val MAX_ARRIVALS = 2

    /** 위젯에 올릴 즐겨찾기 정류장: 정류장 종류만, 저장된 순서대로 앞에서 [MAX_STOPS] 개 */
    fun pickStops(favorites: List<Favorite>): List<Favorite> =
        favorites.filter { it.kind == Favorite.Kind.Stop }.take(MAX_STOPS)

    /**
     * "123번  14:23쯤 · 2정류장 전" 줄 두 개 (곧 도착하는 순). 위젯은 30분에 한 번만 새로 그려지므로 "3분 뒤" 대신 시각으로
     * (2026-12-30: 전에는 "3분"이 30분 내내 남아 있었음). [nowSec] 은 받은 때(하루 중 초)
     */
    fun arrivalLines(arrivals: List<BusArrival>, nowSec: Int): String {
        if (arrivals.isEmpty()) return if (nowSec in 1800..18000) "지금은 운행 시간이 아닐 수 있어요" else "오는 버스 없음"
        return arrivals
            .sortedBy { it.arrSeconds ?: Int.MAX_VALUE }
            .take(MAX_ARRIVALS)
            .joinToString("\n") { a -> "${a.routeNo}번  ${line(a, nowSec)}" }
    }

    private fun line(a: BusArrival, nowSec: Int): String {
        val sec = a.arrSeconds
        // 출발 대기·시간을 모르는 것은 그대로
        if (sec == null || a.waiting || a.departing || ArrivalText.implausible(a)) return ArrivalText.line(a)
        val m = (nowSec + sec) / 60 % 1440
        return "%02d:%02d쯤".format(m / 60, m % 60) + (a.prevStops?.takeIf { it > 0 }?.let { " · ${it}정류장 전" } ?: "")
    }

    fun failed(): String = "불러오지 못했어요"
}
