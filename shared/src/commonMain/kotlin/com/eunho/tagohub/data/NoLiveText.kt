package com.eunho.tagohub.data

/**
 * 실시간 도착이 없는 노선 줄에 "정보없음" 대신 보여 줄 글 (첫차·막차·배차 = 기점 출발 시각 기준). 웹 busdata.js noLive 와 같은 규칙.
 *  - 운행 시간 밖: "운행 종료" / "첫차 06:10 · 8시간 20분 후" (막차 뒤면 "내일 첫차")
 *  - 운행 중, 배차를 알면: "다음 출발 14:30" / "25분 후 · 기점"
 *  - 운행 중, 배차를 모르면: "막차 20:10" / "1시간 5분 후 · 기점" (첫차 전이면 "첫차 …")
 *  - 막차가 떠난 뒤 90분 안: 이 정류장에 오는 버스가 없으니 "운행 종료" / "내일 첫차 06:10 · …" (예전엔 "막차 출발함", 사용자 요청 2026-12-17)
 * 첫차·막차를 모르면 null (그때만 "정보없음").
 * 운행 시간은 [com.eunho.tagohub.ui.bus] outsideService 와 같게: 첫차 30분 전부터 막차 출발 뒤 90분까지.
 */
object NoLiveText {
    data class Text(val main: String, val sub: String?, val ended: Boolean)

    private fun min(t: String?): Int? = t?.let { Regex("(\\d{1,2}):(\\d{2})").find(it) }?.let { it.groupValues[1].toInt() * 60 + it.groupValues[2].toInt() }
    private fun clock(m: Int): String { val x = ((m % 1440) + 1440) % 1440; return "${(x / 60).toString().padStart(2, '0')}:${(x % 60).toString().padStart(2, '0')}" }

    /** 분 → "곧" / "25분" / "1시간" / "8시간 20분" */
    fun duration(m: Int): String = when {
        m <= 0 -> "곧"
        m < 60 -> "${m}분"
        m % 60 == 0 -> "${m / 60}시간"
        else -> "${m / 60}시간 ${m % 60}분"
    }

    private fun after(m: Int) = if (m <= 0) "곧" else "${duration(m)} 후"

    /** 하루 한 번만 다니는 노선인지 (첫차와 막차가 같은 시각) */
    fun onceADay(first: String?, last: String?): Boolean { val f = min(first); return f != null && f == min(last) }

    fun describe(first: String?, last: String?, interval: Int?, nowMin: Int): Text? {
        val f = min(first) ?: return null
        var l = min(last) ?: return null
        var n = nowMin
        if (l < f) { l += 1440; if (n < f) n += 1440 }   // 자정 넘어 막차
        val fc = clock(f)
        // 하루 한 번만 다니는 갈래 노선(첫차 = 막차, 전주 165 효자로전북도청→전주동물원 06:00 등): "첫차 06:00 · 막차 06:00" 대신
        if (f == l) {
            if (n <= f) return Text("하루 1번 $fc", "${after(f - n)} · 기점", false)
            return Text("운행 종료", "내일 $fc · 하루 1번 · ${after(f + 1440 - n)}", n > l + 90)
        }
        if (n < f - 30) return Text("운행 종료", "첫차 $fc · ${after(f - n)}", true)
        if (n > l + 90) return Text("운행 종료", "내일 첫차 $fc · ${after(f + 1440 - n)}", true)
        if (n > l) return Text("운행 종료", "내일 첫차 $fc · ${after(f + 1440 - n)}", false)
        if (n < f) return Text("첫차 $fc", "${after(f - n)} · 기점", false)
        val gap = interval?.takeIf { it > 0 }
        if (gap != null) {
            val k = (n - f + gap - 1) / gap
            val t = f + k * gap
            if (t <= l) return Text("다음 출발 약 ${clock(t)}", "${after(t - n)} · 기점", false)
        }
        return Text("막차 ${clock(l)}", "${after(l - n)} · 기점", false)
    }

    /**
     * 정류장에 서는 노선 모두의 (첫차, 막차)로 지금 다닐 때가 아닌지: "운행 종료 · 내일 첫차 05:40" / "첫차 전 · 첫차 05:40".
     * 한 노선이라도 다닐 때이거나 첫차·막차를 모르면 null (그때는 "오는 버스 없음"). 웹 busdata.js stopRest 와 같은 규칙 (2026-12-30)
     */
    fun stopRest(times: List<Pair<String?, String?>>, nowMin: Int): String? {
        var wait = Int.MAX_VALUE; var at = 0; var before = false
        for ((first, last) in times) {
            val f = min(first) ?: return null
            val l0 = min(last) ?: return null
            val l = if (l0 < f) l0 + 1440 else l0
            // 어제 떠난 막차가 자정 넘어 아직 다님
            if (nowMin in (f - 30)..(l + 90) || nowMin + 1440 <= l + 90) return null
            val w = if (nowMin < f) f - nowMin else f + 1440 - nowMin
            if (w < wait) { wait = w; at = f; before = nowMin < f }
        }
        if (wait == Int.MAX_VALUE) return null
        return if (before && nowMin >= 180) "첫차 전 · 첫차 ${clock(at)}" else "운행 종료 · ${if (before) "" else "내일 "}첫차 ${clock(at)}"
    }

    /**
     * 이 정류장 시간표([times] 분)로 다음 시각: "시간표 12:08" / "2분 후 · 예상" (웹 busdata.js nextPlanned 와 같은 규칙).
     * 전주 26번(하루 6번)이 12시에 "막차 18:35"로만 나와 하루 두 번뿐인 것처럼 보였음 (사용자 신고 2026-12-23).
     * 공식 출발 시각이 아니면([official] false) 세 번 넘게 계산될 때만. 오늘 남은 것이 없으면 null → [describe].
     * [passedMin]: 방금 이 정류장을 지나간 실시간 버스의 시각(분). 그 버스의 시간표 시각이 조금 뒤로 남아 있으면 건너뜀 (2026-12-25 전주 420)
     */
    fun planned(times: List<Int>?, official: Boolean, nowMin: Int, passedMin: Int? = null): Text? {
        if (times == null || (!official && times.size < 3)) return null
        val left = times.filter { it >= nowMin }.distinct().sorted()
        val gap = if (left.size > 1) left[1] - left[0] else 60
        val gone = passedMin != null && nowMin >= passedMin && left.isNotEmpty() && left[0] - passedMin <= minOf(10.0, gap / 2.0)
        val at = left.getOrNull(if (gone) 1 else 0) ?: return null
        return Text("시간표 ${clock(at)}", "${after(at - nowMin)} · 예상", false)
    }

    /**
     * 오는 버스가 첫차·막차인지 (웹 busdata.js tripTag 와 같은 규칙). [index]: 오는 차 중 몇 번째(0부터), [count]: 오는 차 수.
     *  - 첫차: 맨 앞 차이고, 지금이 첫차 출발 1시간 전 ~ 첫차 뒤 배차 간격(모르면 10분) 안: 아직 두 번째 차가 떠나지 않았으니 오는 차는 첫차
     *  - 막차: 막차가 기점을 떠난 뒤(4시간 안) 오는 차가 하나뿐이면 그 차가 막차
     * 하루 한 번만 다니는 노선이나 첫차·막차를 모르면 null.
     */
    fun tripTag(first: String?, last: String?, interval: Int?, nowMin: Int, index: Int, count: Int): String? {
        val f = min(first) ?: return null
        var l = min(last) ?: return null
        if (f == l || index < 0 || index >= count) return null
        val gap = interval?.takeIf { it in 3..180 } ?: 10
        if (index == 0 && nowMin >= f - 60 && nowMin < f + gap) return "첫차"
        var n = nowMin
        if (l < f) { l += 1440; if (n < f) n += 1440 }
        if (count == 1 && n >= l && n <= l + 240) return "막차"
        return null
    }
}
