package com.eunho.tagohub.data

import java.time.LocalDateTime

// ── 기차·고속·시외·항공 공통 운행편 ─────────────────────────
data class Trip(
    /** 열차등급 / 버스등급 / 항공사 */
    val kind: String,
    /** 열차번호·편명. 버스는 없음 */
    val number: String?,
    val depName: String,
    val arrName: String,
    val dep: LocalDateTime?,
    val arr: LocalDateTime?,
    /** (라벨, 요금). 0원은 "정보 없음"으로 보고 제외 */
    val prices: List<Pair<String, Int>>,
    /** 기차: 조회한 출발·도착역 ID (정차역·환승 찾기에 씀) */
    val depId: String? = null,
    val arrId: String? = null,
    /** 고속·시외 평일 기준 시간표(CoachWeekday)처럼 국토교통부 자료가 아닐 때 요금 칸 대신 보여 줄 말. 있으면 도착은 "약" */
    val note: String? = null,
    /** 목록 맨 위에 한 번 보여 줄 안내 (평일 기준 시간표인 까닭과 주의) */
    val banner: String? = null,
    /** 국토교통부 시간표를 받지 못해(0편이 아니라) 대신 보여 주는 것. 다시 받아 볼 것 */
    val missed: Boolean = false,
    /** 여객선: 도착이 항로 표준 시간으로 어림한 시각. 도착·걸리는 시간에 "약" */
    val about: Boolean = false,
    /** 기차: 그날 임시로 다니는 열차 ([TrainTimetable.extraNos]) */
    val extra: Boolean = false,
    /** 항공: 출발은 바뀐 시각인데 도착은 시간표 시각 그대로 */
    val planArr: Boolean = false,
)

// ── 고속버스 실시간 도착 ───────────────────────────────────
data class ExpArrival(
    val depName: String,
    val arrName: String,
    val depMinute: Int?,
    val arrPredict: LocalDateTime?,
    val remainText: String,
    val remainMinutes: Int?,
    val arrived: Boolean,
    val grade: String?,
    val corp: String?,
    val location: String?,
)
