package com.eunho.tagohub.ui.home

import com.eunho.tagohub.data.BusArrival

/** 정류장에 서는 노선 하나: 번호·종류와 가장 빨리 오는 버스의 남은 시간 (모르면 null) */
data class RouteEta(val routeNo: String, val routeType: String?, val text: String?, val seconds: Int?)

/** 홈 화면의 글 만들기 (순수 함수라 테스트할 수 있음) */
object HomeText {

    /** 정류장에 도착 정보가 있는 노선을 하나씩, 가장 빨리 오는 순으로 (도착 시각을 모르는 노선은 뒤에) */
    fun routeEtas(arrivals: List<BusArrival>): List<RouteEta> =
        arrivals.groupBy { Triple(it.routeNo, it.routeType, com.eunho.tagohub.data.Tsbis.cityOf(it.routeId)) }.map { (k, list) ->
            val sec = list.mapNotNull { it.arrSeconds }.minOrNull()
            RouteEta(k.first, k.second, sec?.let(::shortEta) ?: list.firstNotNullOfOrNull { it.hold }, sec)
        }.sortedWith(compareBy({ it.seconds ?: Int.MAX_VALUE }, { it.routeNo }))

    /**
     * 저장해 둔 도착을 지난 시간만큼 당겨서: elapsed 초가 지났으면 남은 시간에서 빼고, 이미 지나갔을 버스는 뺌.
     * elapsed 가 null 이면(너무 오래됨) 시간은 지우고 노선만 남김. 시간을 모르던 노선은 그대로
     */
    fun aged(routes: List<RouteEta>, elapsed: Int?): List<RouteEta> =
        if (elapsed == null) routes.map { it.copy(text = null, seconds = null) }
        else routes.mapNotNull { r ->
            val s = r.seconds ?: return@mapNotNull r
            val left = s - elapsed
            if (left <= 0) null else r.copy(text = shortEta(left), seconds = left)
        }.sortedWith(compareBy({ it.seconds ?: Int.MAX_VALUE }, { it.routeNo }))

    /**
     * 즐겨찾기 정류장 줄 아래 한마디 (글, 오류인지). [count]: 받은 노선 수(아직 못 받았으면 null), [missed]: 이번에 못 받음.
     * [rest]: 운행이 끝났거나 첫차 전이면 그 글 ([com.eunho.tagohub.data.NoLiveText.stopRest]).
     * 버스가 안 오는 것과 정보를 못 받은 것을 다르게 알림 (웹 home.js 와 같음, 2026-12-22)
     */
    fun favoriteNote(count: Int?, missed: Boolean, rest: String? = null): Pair<String, Boolean>? = when {
        missed && (count ?: 0) > 0 -> "새로 받지 못해 조금 전 정보예요" to true
        missed -> "도착 정보를 받지 못했어요" to true
        count == null -> "확인하는 중" to false
        count == 0 -> (rest ?: "지금 오는 버스 없음") to false
        else -> null
    }

    /** 연동 상태 (제목, 설명) */
    fun syncLine(signedIn: Boolean, s: com.eunho.tagohub.data.CloudSync.State, now: Long): Pair<String, String> {
        if (!signedIn) return "연동 안 함" to "이 휴대폰에만 저장돼요. 로그인하면 웹·다른 휴대폰과 같게 맞춰요"
        val min = (now - s.at) / 60_000
        val last = when {
            s.at <= 0 -> "아직 맞춘 적이 없어요"
            min < 1 -> "마지막 연동 방금"
            min < 60 -> "마지막 연동 ${min}분 전"
            min < 1440 -> "마지막 연동 ${min / 60}시간 전"
            else -> "마지막 연동 ${min / 1440}일 전"
        }
        return when {
            s.busy -> "연동 중" to last
            s.failed -> "연동하지 못했어요" to "인터넷 연결을 확인해 주세요 · $last"
            else -> "연동 켜짐" to last
        }
    }

    /** 30초 이하는 "곧", 그 밖은 올림한 분 ("1분", "3분") — 홈 화면은 짧게 */
    fun shortEta(seconds: Int): String = if (seconds <= 30) "곧" else "${(seconds + 59) / 60}분"
}
