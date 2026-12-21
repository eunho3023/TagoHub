package com.eunho.tagohub.data

/**
 * 가까운 곳: 걷는 게 대중교통만큼 빠르면 대중교통 목록 위에 "걸어서 약 N분" 안내 (웹 transitwalk.js walkHint 와 같은 규칙).
 * 2026-12-21 전국 길찾기 점검에서 1km 남짓 구간은 버스보다 걷기가 빨랐음.
 */
object WalkHint {
    data class Hint(val text: String, val faster: Boolean)

    /** walkMin: 도보 분, transitMin: 가장 빠른 대중교통 분(경로 없으면 null). 걷기 40분 넘거나 대중교통이 3분 넘게 빠르면 null */
    fun of(walkMin: Int?, transitMin: Int?): Hint? {
        if (walkMin == null || walkMin > 40) return null
        if (transitMin == null) return Hint("걸어서 약 ${walkMin}분이면 가요", true)
        if (walkMin < transitMin) return Hint("걸어서 약 ${walkMin}분 · 대중교통(${transitMin}분)보다 빨라요", true)
        if (walkMin <= transitMin + 3) return Hint("걸어서 약 ${walkMin}분 · 대중교통과 비슷해요", false)
        return null
    }
}
