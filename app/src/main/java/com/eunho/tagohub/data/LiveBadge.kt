package com.eunho.tagohub.data

/**
 * 실시간 도착을 언제 받았는지: "실시간 · 20초 전", 2분 넘게 새로 못 받았으면 "연결 지연 · 3분 전"
 * (웹 site/js/databadge.js liveKind·agoText·HELP 와 같은 규칙·같은 말)
 */
object LiveBadge {
    /** 받은 지 이만큼(초) 넘으면 연결 지연 */
    const val STALE_S = 120

    fun late(at: Long, now: Long): Boolean = now - at > STALE_S * 1000L

    fun text(at: Long, now: Long, late: Boolean = late(at, now)): String = (if (late) "연결 지연" else "실시간") + " · " + ago(at, now)

    /** 눌렀을 때 보이는 뜻 풀이 */
    fun help(late: Boolean): String =
        if (late) "새로 받지 못해서 전에 받은 값을 보여 주고 있어요. 지금과 다를 수 있어요."
        else "기관이 방금 보내 준 실제 값이에요."

    private fun ago(at: Long, now: Long): String {
        val s = Math.round(maxOf(0L, now - at) / 1000.0)
        return if (s < 10) "방금" else if (s < 60) "${s}초 전" else if (s < 3600) "${s / 60}분 전" else "${s / 3600}시간 전"
    }
}

/** 「틀린 정보 알리기」를 누른 곳: 앱 제보 창을 열면서 무엇에 대한 것인지 첫 줄에 적어 둠 (null 이면 안 엶) */
object ReportAbout {
    val open = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)

    /** 웹 정류장 화면(bus.js)과 같은 첫 줄 */
    fun stop(name: String, no: String?, id: String): String = "정류장 $name${no?.let { " $it" } ?: ""} · $id"

    fun firstLine(about: String): String = "[${about.take(120)}]\n"
}
