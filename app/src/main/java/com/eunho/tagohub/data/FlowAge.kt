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

    fun isOld(at: Long, now: Long = System.currentTimeMillis()): Boolean = now - at >= OLD_MS
}
