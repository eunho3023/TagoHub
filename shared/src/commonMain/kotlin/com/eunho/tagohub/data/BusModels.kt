package com.eunho.tagohub.data

// 버스·정류장 공통 모델 (폰·웹·PC 공용). 날짜·시각이 들어간 모델은 아직 앱의 Models.kt 에
/** 역·터미널·공항·도시처럼 "고르는 대상" 공통 모델 */
data class Place(val id: String, val name: String, val sub: String? = null)

/** 등급·차종·항공사처럼 시간표 필터로 쓰는 코드 */
data class Grade(val id: String, val name: String)

data class City(val code: String, val name: String)

// ── 시내버스 ──────────────────────────────────────────────
data class BusStop(
    val cityCode: String,
    val nodeId: String,
    val name: String,
    val nodeNo: String?,
    val lat: Double?,
    val lng: Double?,
)

data class BusRoute(
    val routeId: String,
    val routeNo: String,
    val routeType: String?,
    val startName: String?,
    val endName: String?,
    val firstTime: String?,
    val lastTime: String?,
    val interval: Int?,
    val intervalSat: Int?,
    val intervalSun: Int?,
    /** 이 노선의 TAGO 도시코드 (전국 검색 결과에서 노선을 열 때 사용) */
    val cityCode: String = "",
    /** 운수회사 (서울시·경기 노선 정보에만 있음). 모르면 null */
    val company: String? = null,
)

/** 운수회사 이름 다듬기: 서울시 API 는 "동아운수 02-123-4567"처럼 전화번호를 붙여 줌 */
object BusCompany {
    private val phone = Regex("""\(?0\d{1,3}\)?[-.\s]?\d{3,4}[-.\s]?\d{4}""")

    fun clean(raw: String?): String? = raw?.replace(phone, "")?.replace(Regex("""\s+"""), " ")?.trim()?.ifBlank { null }
}

data class BusArrival(
    val routeId: String,
    val routeNo: String,
    val routeType: String?,
    val vehicleType: String?,
    val prevStops: Int?,
    val arrSeconds: Int?,
    /** 버스가 지금 있는 정류장 (전주시 API) */
    val atStop: String? = null,
    /** 방면 (전주시 API brtVianame 의 종점) */
    val towards: String? = null,
    /** 도착 예측 API 가 아니라 버스 위치로 어림한 값 (그러면 "약 5분"으로 표시) */
    val estimated: Boolean = false,
    /** 위치로 어림한 경우, 이 정류장 앞쪽에 달리는 모든 버스의 정류장 수(가까운 순). 도착정보의 버스가 그중 어느 것인지 가려내는 데 씀 */
    val behind: List<Int> = emptyList(),
    /** 버스 위치에도 안 보여서 배차 간격으로 어림한 다음 차 ("약 N분 · 배차 기준") */
    val scheduled: Boolean = false,
    /** [scheduled] 인데 배차 간격이 아니라 지난 운행 기록으로 어림함 ("지난 기록 기준") */
    val fromLog: Boolean = false,
    /** 차 안 혼잡·빈자리 ("여유", "혼잡", "빈자리 22", "만차"). 서울·경기 도착 API 만 줌 ([Crowd]) */
    val crowd: String? = null,
    /** 기점에 서서 출발 시각을 기다리는 버스 (도착정보는 "0정류장 전"으로 줌, [OriginWait]) */
    val waiting: Boolean = false,
    /**
     * 이 정류장이 아닌 노선 기점에 아직 서 있는 버스 (전주시 API: 버스가 있는 정류장이 기점인데 "5정류장 전 · 312초"처럼 줌).
     * 출발 시각을 모르는 채 바로 출발할 것처럼 센 값이라 시간은 보이지 않고 "기점 출발 전"으로 ([OriginWait.markDeparting])
     */
    val departing: Boolean = false,
    /** [departing] 버스의 다음 기점 출발까지 남은 초 (받은 때 기준, 노선 출발 시각표로). 모르면 null → "기점 출발 전" */
    val departInSec: Int? = null,
    /** [departInSec] 의 출발 시각(하루 중 분). 그 시각이 지났는데 아직 서 있으면 늦는 중 ("곧 출발 (13:12 예정)") */
    val departMin: Int? = null,
    /** 전주시가 준 소요 시간 그대로(초). [arrSeconds] 는 처음 본 때부터 줄여 세는 값이라, 기점에서 기다리는 버스는 이것에 출발까지 남은 초를 더함 */
    val rideSec: Int? = null,
    /** 이어 센 줄의 하한(초): 화면에서도 이 아래로는 안 줄임 (RepeatClock). 0 이면 시간만 보고 지나간 것으로 빼지 않음 */
    val floorSec: Int? = null,
    /** 회차지·기점에서 기다려 시간이 없는 버스의 상태 ("회차 대기", "출발 대기"). 서울 도착 API 만 줌. [arrSeconds]·[prevStops] 는 null */
    val hold: String? = null,
) {
    /** 받은 지 [elapsedSec] 초 뒤의 남은 초 (웹 busdata.js leftSec 과 같음) */
    fun leftSec(elapsedSec: Int): Int? = arrSeconds?.minus(elapsedSec)?.let { s -> floorSec?.takeIf { it > 0 }?.let { maxOf(it, s) } ?: s }

    /** 기점에 서 있는데 언제 떠날지 모름: [arrSeconds] 는 바로 떠날 때의 값이라 기다림·알림에 쓰면 안 됨 */
    val departUnknown: Boolean get() = departing && departInSec == null
}

data class RouteStop(
    val nodeId: String,
    val name: String,
    val nodeNo: String?,
    val ord: Int,
    val upDown: String?,
    val lat: Double?,
    val lng: Double?,
)

data class BusLocation(
    val nodeId: String?,
    val nodeName: String?,
    val ord: Int?,
    val vehicleNo: String?,
    val lat: Double?,
    val lng: Double?,
    /** 저상버스 여부 (전주시 API busLow). 모르면 null */
    val lowFloor: Boolean? = null,
    /** 상태 (경기 stateCd: 0 교차로통과, 1 정류소 도착, 2 정류소 출발). 모르면 null */
    val state: Int? = null,
    /** 이 위치 자료의 시각(epoch ms, 서울 dataTm). 모르면 null — 지도에서 늦은 만큼 앞으로 당겨 그릴 때 씀 */
    val dataAtMs: Long? = null,
    /** 차 안 혼잡 ("여유", "보통", "혼잡", "매우혼잡", "만차"). 서울 버스 위치 API 만 줌 ([Crowd.seoul]) */
    val crowd: String? = null,
)

data class BusSearch(
    val stops: List<BusStop>,
    val routes: List<BusRoute>,
    val warning: String? = null,
    /** 내 주변 검색일 때 기준 좌표 */
    val origin: Pair<Double, Double>? = null,
)

