package com.eunho.tagohub.data

import java.util.Locale

/**
 * 도로 사고·공사·돌발의 때: 연도까지 쓰고, 끝난 것은 지도에서 뺌 (2026-12-23 사용자 "년도도 써주고 시간이 끝났으면 지워줘").
 * 웹 site/js/eventtime.js 와 같은 규칙. 자료마다 "20261223140300"·"2026-12-23 14:03" 처럼 달라서 숫자만 읽음 (한국 시각, 시각이 없으면 날짜만)
 */
object EventTime {
    private const val DAY_MS = 86_400_000L
    private val FORM = Regex("""^(\d{4})\D*(\d{2})\D*(\d{2})(?:\D*(\d{2})\D*(\d{2}))?""")
    private fun parts(s: String?): List<Int?>? = FORM.find(s?.trim().orEmpty())?.groupValues?.drop(1)?.map { it.toIntOrNull() }

    /** 글자 → ms (못 읽으면 null). 날짜만 있으면 [end] 일 때 그날 끝 */
    fun ms(s: String?, end: Boolean = false): Long? {
        val p = parts(s) ?: return null
        val day = runCatching { java.time.LocalDate.of(p[0]!!, p[1]!!, p[2]!!) }.getOrNull() ?: return null
        val at = day.toEpochDay() * DAY_MS - 9 * 3_600_000L
        val h = p[3] ?: return if (end) at + DAY_MS else at
        return at + (h * 60 + (p[4] ?: 0)) * 60_000L
    }

    /** 지금 보여 줄 것인지: 끝나는 때가 지났으면 뺌. 끝나는 때가 없는 사고·돌발은 하루까지 (공사·통제·재난은 여러 날이라 그대로) */
    fun on(kind: String?, from: String?, to: String?, now: Long = System.currentTimeMillis()): Boolean {
        ms(to, end = true)?.let { return it > now }
        val start = ms(from) ?: return true
        return !(Regex("사고|돌발|고장").containsMatchIn(kind.orEmpty()) && now - start > DAY_MS)
    }

    /** 두 기관이 같은 일을 따로 알려 준 것인지: 시작한 날이 같고 80m 안 (종류는 부르는 쪽에서, 웹 dropCopies 와 같음) */
    fun same(fromA: String?, latA: Double, lngA: Double, fromB: String?, latB: Double, lngB: Double): Boolean {
        val a = parts(fromA)?.take(3) ?: return false
        return a == parts(fromB)?.take(3) && kotlin.math.hypot((latA - latB) * 111_000, (lngA - lngB) * 88_000) < 80
    }

    /** 시작한 때와 자리 */
    data class Spot(val from: String?, val lat: Double, val lng: Double)

    /**
     * 한국도로공사 돌발·서울시 돌발([x])이 공사·사고·통제([events])에도 있는지: 시작한 때가 분까지 같고 150m 안 (웹 eventtime.js copyOf 와 같음, 2026-12-31).
     * 시각을 모르면 같다고 하지 않음
     */
    fun copyOf(x: Spot, events: List<Spot>): Boolean {
        val at = minute(x.from) ?: return false
        return events.any { kotlin.math.hypot((x.lat - it.lat) * 111_000, (x.lng - it.lng) * 88_000) < 150 && minute(it.from) == at }
    }
    private fun minute(s: String?): Long? = if (parts(s)?.get(3) == null) null else ms(s)

    private fun text(s: String): String {
        val p = parts(s) ?: return s
        val day = String.format(Locale.ROOT, "%04d.%02d.%02d", p[0], p[1], p[2])
        return if (p[3] == null) day else day + String.format(Locale.ROOT, " %02d:%02d", p[3], p[4] ?: 0)
    }

    /** "2026.12.23 14:03부터 2026.12.24 18:00까지" (없는 쪽은 뺌, 둘 다 없으면 null) */
    fun period(from: String?, to: String?): String? =
        listOfNotNull(from?.takeIf { it.isNotBlank() }?.let { text(it) + "부터" }, to?.takeIf { it.isNotBlank() }?.let { text(it) + "까지" }).joinToString(" ").ifEmpty { null }
}
