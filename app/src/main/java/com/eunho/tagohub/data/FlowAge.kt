package com.eunho.tagohub.data

/**
 * 오래된 도로 소통 지우기 (2026-12-22 사용자 "오래된 교통정보 지우기", 웹 site/js/exflow.js flowTime·flowFresh 와 같게).
 * 새 자료를 못 받으면 예전 색이 시간 제한 없이 남아, 풀린 길이 막힌 것처럼 보였음
 */
object FlowAge {
    /** 측정한 지 이보다 오래된 소통은 그리지 않음 (평소 3~8분 늦게 옴) */
    const val OLD_MS = 20 * 60_000L

    /** 측정 시각 "202612220925"(한국 시각) → ms. 모양이 다르면 null */
    fun time(t: String?): Long? {
        val d = t?.takeIf { it.length >= 12 && it.take(12).all(Char::isDigit) } ?: return null
        return runCatching {
            java.time.LocalDateTime.of(d.substring(0, 4).toInt(), d.substring(4, 6).toInt(), d.substring(6, 8).toInt(), d.substring(8, 10).toInt(), d.substring(10, 12).toInt())
                .toInstant(java.time.ZoneOffset.ofHours(9)).toEpochMilli()
        }.getOrNull()
    }

    /** 자료에 적힌 시각: 없으면 null (받은 때로 봄), 있는데 못 읽으면 0 (오래된 것). 제공처가 모양을 바꾼 채 멈추면 옛 정체가 끝없이 지금 것으로 보임 (2026-12-25) */
    fun read(t: String?): Long? = if (t.isNullOrBlank() || t == "null") null else time(t) ?: 0L

    /** 측정한 지 [OLD_MS] 가 지났거나 10분 넘게 미래면 쓰지 않음 (웹 flowFresh) */
    fun isOld(at: Long, now: Long = System.currentTimeMillis()): Boolean = now - at >= OLD_MS || at - now > 10 * 60_000L

    /** 도로공사 줄의 측정 시각 (없거나 못 읽으면 null) */
    fun rowTime(r: Map<String, String>): Long? = time(r["stdDate"].orEmpty() + r["stdHour"].orEmpty())

    /** 멈춘 검지기의 옛 속도 빼기: 가장 새 줄보다 20분 넘게 뒤처졌거나 시각이 없는 줄 (서버 exFlowCompact 와 같음). 시각이 하나도 없으면 그대로 */
    fun dropBehind(rows: List<Map<String, String>>, now: Long = System.currentTimeMillis()): List<Map<String, String>> {
        val newest = rows.mapNotNull(::rowTime).filter { it - now <= 10 * 60_000L }.maxOrNull() ?: return rows
        return rows.filter { r -> rowTime(r)?.let { it - now <= 10 * 60_000L && newest - it <= OLD_MS } ?: false }
    }
}
