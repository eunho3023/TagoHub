package com.eunho.tagohub.data

/**
 * 버스 도착 문구 (TAGO 버스도착정보: arrtime 초, arrprevstationcnt 남은 정류장 수, vehicletp 차량유형).
 * 시간은 항상 초까지 (elapsedSec 만큼 줄여서 매초 줄어듦): "12분 05초 · 3정류장 전 · 저상"
 */
object ArrivalText {
    fun time(sec: Int?): String = when {
        sec == null -> "정보없음"
        sec <= 30 -> "곧 도착"
        sec < 60 -> "${sec}초"
        sec < 180 -> "${sec / 60}분 ${(sec % 60).toString().padStart(2, '0')}초"   // 3분 넘게 남으면 초는 보여주지 않음
        else -> "${sec / 60}분"
    }

    /** 한 정류장에 이 초보다 덜 걸린다는 도착 시간은 믿지 않음 (가장 빠른 도심 구간도 정류장 사이 30초 넘음) */
    const val MIN_SEC_PER_STOP = 20

    /**
     * 남은 정류장 수에 비해 말이 안 되게 짧은 도착 시간: 금산 940 "31정류장 전 · 43초", "20정류장 전 · 곧 도착"
     * (TAGO 가 지난 예측을 그대로 줌, 2026-12-08). 이러면 시간은 버리고 정류장 수만 씀 (웹 busdata.js implausibleTime 과 같음)
     */
    fun implausible(a: BusArrival): Boolean {
        val sec = a.arrSeconds ?: return false
        val n = a.prevStops ?: return false
        return !a.waiting && !a.departing && n >= 3 && sec < n * MIN_SEC_PER_STOP
    }

    fun line(a: BusArrival, elapsedSec: Int = 0): String {
        a.hold?.let { return it }
        if (implausible(a)) return line(a.copy(arrSeconds = null), elapsedSec).replace("정보없음 · ", "")
        val sec = a.leftSec(elapsedSec)?.coerceAtLeast(0)
        // 언제쯤 떠나는지 시각도 (사용자 요청 2026-12-24)
        val due = a.departMin?.takeIf { a.departInSec != null }?.let { OriginWait.clock(it) + " 예정" }
        if (a.waiting) return listOfNotNull(a.departInSec?.let { OriginWait.departText(it - elapsedSec) } ?: "출발 대기", due, a.vehicleType?.takeIf { it.contains("저상") }?.let { "저상" }, a.crowd).joinToString(" · ")
        if (a.departing) {
            // 출발 시각을 알면 "12분 후 출발", 모르면 "기점 출발 전" (2026-12-01 사용자: 기점 출발 시간 보고 몇 분 후 출발이라고)
            val head = a.departInSec?.let { OriginWait.departText(it - elapsedSec) } ?: "기점 출발 전"
            return listOfNotNull(head, due, a.prevStops?.takeIf { it > 0 }?.let { "${it}정류장 전" }, a.vehicleType?.takeIf { it.contains("저상") }?.let { "저상" }, a.crowd).joinToString(" · ")
        }
        // 이번 정류장이면(0정류장 전) 이미 와 있는 것: "곧 도착 · 이번 정류장" 대신 한 마디로
        if (a.prevStops == 0 && (sec == null || sec <= 30)) {
            return listOfNotNull("정류장 도착", a.vehicleType?.takeIf { it.contains("저상") }?.let { "저상" }, a.crowd).joinToString(" · ")
        }
        // 예상 시간이 다 줄었는데 아직 두 정류장 넘게 남음(전주 "곧 도착 (2개 전)", 2026-12-01 영상): "곧 도착" 대신 "잠시 후"
        val late = sec != null && sec <= 30 && (a.prevStops ?: 0) >= 2
        return listOfNotNull(
            if (late) "잠시 후" else if (a.estimated && sec != null && sec > 30) "약 ${((sec + 30) / 60).coerceAtLeast(1)}분" else time(sec),
            a.prevStops?.let { if (it <= 0) "이번 정류장" else "${it}정류장 전" } ?: if (a.scheduled) (if (a.fromLog) "지난 기록 기준" else "배차 기준") else null,
            a.vehicleType?.takeIf { it.contains("저상") }?.let { "저상" },
            a.crowd,
        ).joinToString(" · ")
    }

    /**
     * 길찾기 단계의 도착 한 줄: 기점에 서 있는 버스도 이 정류장에 올 때까지 남은 시간을 먼저 ("12분 · 기점에서 11:40쯤 출발 (7분 후) · 저상").
     * 출발도 안 한 61번이 "5분 · 4정류장 전"으로 보였음 (사용자 신고 2026-12-24)
     */
    fun tripLine(a: BusArrival): String {
        val leaves = a.departInSec
        if (!a.departing || leaves == null || a.arrSeconds == null) return line(a)
        return listOfNotNull(time(a.arrSeconds), "기점에서 " + OriginWait.departWhen(leaves, a.departMin), a.vehicleType?.takeIf { it.contains("저상") }?.let { "저상" }).joinToString(" · ")
    }
}

/**
 * 차 안 혼잡·빈자리 한 마디. 정보가 없으면 null (그러면 아무것도 안 보임).
 * 웹 busdata.js crowdSeoul·crowdGyeonggi 와 같은 규칙.
 */
object Crowd {
    /** 서울 getStationByUid: congestion 0 정보없음 3 여유 4 보통 5 혼잡 6 매우혼잡, isFullFlag 1 만차 */
    fun seoul(congestion: String?, full: String?): String? = when {
        full?.trim() == "1" -> "만차"
        else -> when (congestion?.trim()) { "3" -> "여유"; "4" -> "보통"; "5" -> "혼잡"; "6" -> "매우혼잡"; else -> null }
    }

    /**
     * 경기 getBusArrivalListv2: remainSeatCnt 빈자리(-1 정보없음, 좌석 없는 시내버스는 0), crowded 1 여유 2 보통 3 혼잡 4 매우혼잡.
     * 빈자리 수가 있으면(1 이상) 그쪽이 더 쓸모 있어 그것만 보임
     */
    fun gyeonggi(crowded: Int?, seats: Int?): String? = when {
        seats != null && seats > 0 -> "빈자리 $seats"
        else -> when (crowded) { 1 -> "여유"; 2 -> "보통"; 3 -> "혼잡"; 4 -> "매우혼잡"; else -> null }
    }
}

/** 정류장을 이미 지나간 버스를 목록에서 뺄지 */
object PassedBus {
    /** 남은 시간이 이만큼(초) 지나 0 아래로 내려가면 지나간 것으로 봄 */
    const val GRACE_SEC = 3

    /**
     * 도착 예정 시간이 다 줄었고(0초를 [GRACE_SEC] 넘김) 바로 앞 정류장이거나 이번 정류장 차례였던 버스는 지나간 것.
     * 멀리 있던 버스(정류장 수가 많음)는 예측이 틀렸을 수 있어서 서버가 다시 알려줄 때까지 둔다.
     */
    fun passed(a: BusArrival, elapsedSec: Int): Boolean {
        if (a.waiting || a.departing) return false   // 기점에서 출발을 기다리는 버스는 시간이 지나도 그대로 있음
        val sec = a.arrSeconds ?: return false
        if (a.floorSec == 0 && elapsedSec <= 30) return false   // 막 받은 목록에 아직 있으면 안 온 버스 (RepeatClock)
        return sec - elapsedSec < -GRACE_SEC && (a.prevStops == null || a.prevStops!! <= 1)
    }
}

/**
 * "정류장 도착"이 계속 남는 것 막기. 정류장 순번만 아는 지역 API(전주 등)는 버스가 다음 정류장에 닿을 때까지
 * 이 정류장에 와 있다(0정류장 전)고 알려 줘서, 버스가 떠난 뒤에도 몇 분씩 "정류장 도착"이 떠 있었다.
 * 노선마다 "도착"이 처음 보인 시각을 기억해 [HOLD_SEC] 가 지나면 그 버스는 떠난 것으로 보고 뺀다.
 */
object ArrivedHold {
    const val HOLD_SEC = 90

    /** [since] 는 노선 → "도착"이 처음 보인 시각(ms). 정류장 화면이 들고 있음 */
    fun filter(routeId: String, arrivals: List<BusArrival>, since: MutableMap<String, Long>, nowMs: Long): List<BusArrival> {
        val first = arrivals.firstOrNull()
        if (first == null || first.prevStops != 0 || first.waiting) {
            since.remove(routeId)
            return arrivals
        }
        val at = since.getOrPut(routeId) { nowMs }
        return if (nowMs - at > HOLD_SEC * 1000L) arrivals.drop(1) else arrivals
    }
}

/**
 * 기점에서 출발을 기다리는 버스. 도착정보 API 는 기점에 서 있는 버스를 "0정류장 전 · 곧 도착"으로 줘서,
 * 기점 정류장 화면에 출발도 안 한 버스가 "정류장 도착"으로 보였다. 정류장 이름이 노선 기점과 같으면 "출발 대기"로 표시.
 * 기점과 종점 이름이 같은 노선(회차)은 그 정류장에 닿는 버스일 수도 있어 그대로 둔다. 웹 busdata.js atOrigin 과 같은 규칙.
 */
object OriginWait {
    private val bracket = Regex("""\[[^\]]*]|\([^)]*\)""")
    private val space = Regex("""[\s.·]""")
    private val tail = Regex("(종점|기점|정류장|정류소|가상)$")

    /** 괄호 안·띄어쓰기·끝의 종점/기점 표시를 뺀 이름 */
    fun norm(s: String?): String = (s ?: "").replace(bracket, "").replace(space, "").replace(tail, "")

    fun atOrigin(stopName: String?, startName: String?, endName: String?): Boolean {
        val s = norm(stopName)
        val a = norm(startName)
        return s.isNotEmpty() && s == a && a != norm(endName)
    }

    fun mark(stopName: String?, startName: String?, endName: String?, arrivals: List<BusArrival>): List<BusArrival> =
        markDeparting(startName, if (!atOrigin(stopName, startName, endName)) arrivals
        else arrivals.map { if (it.prevStops == 0 && !it.estimated && !it.scheduled) it.copy(waiting = true) else it })

    /**
     * 버스가 지금 있는 정류장([BusArrival.atStop], 전주시 API)이 노선 기점이고 이 정류장보다 앞이면 아직 출발 전.
     * 전주시 API 는 기점에 서 있는 버스도 "5정류장 전 · 312초"처럼 바로 출발할 것처럼 줘서, 출발 전인데 몇 분 뒤 온다고 보였음 (2026-12-01 3001·2001)
     */
    /** 남은 초 → "곧 출발" / "12분 후 출발" / "1시간 5분 후 출발" */
    fun departText(sec: Int): String {
        if (sec <= 30) return "곧 출발"
        val m = (sec + 59) / 60
        return if (m < 60) "${m}분 후 출발" else "${m / 60}시간${if (m % 60 > 0) " ${m % 60}분" else ""} 후 출발"
    }

    /** 하루 중 분 → "13:12" */
    fun clock(min: Int): String = "${(min / 60 % 24).toString().padStart(2, '0')}:${(min % 60).toString().padStart(2, '0')}"

    /** 기점에서 언제 떠나는지: "13:12쯤 출발 (7분 후)", 때가 됐거나 지났는데 아직 서 있으면 "곧 출발 (13:12 예정)" (웹 transitlive.js departWhen) */
    fun departWhen(sec: Int, due: Int?): String = when {
        due == null -> departText(sec)
        sec <= 30 -> "곧 출발 (${clock(due)} 예정)"
        else -> "${clock(due)}쯤 출발 (${departText(sec).removeSuffix(" 출발")})"
    }

    /** 늦게 떠나는 버스를 기다려 보는 시간(초): 전주 기록 364번에서 5분 넘게 늦은 것은 0.3% (2026-12-24) */
    private const val LATE_SEC = 300

    /** 지난 출발 시각([age]초 전)의 버스가 이미 떠났는지: 그 사이 갈 만한 곳(기점 다음 정류장부터)에 이 노선 버스가 있음 */
    private fun hasLeft(ords: List<Int>, age: Int): Boolean = ords.any { it >= 2 && it <= 3 + age / 30.0 }

    /**
     * 기점에 선 버스가 떠날 시각(하루 중 분): 출발 시각 목록에서 지금([nowSec], 하루 중 초) 다음 것. 없으면 null (웹 busdata.js departMinute 와 같음).
     * [skip]: 기점에 여러 대가 서 있으면 앞에 선 버스 수만큼 건너뜀.
     * [ords]: 지금 이 노선 버스들의 정류장 순번(기점 1) → 막 지난 출발 시각의 버스가 떠났으면 다음 시각, 5분 안이고 아직 안 떠났으면 그 시각(늦는 중).
     * 위치를 모르면(null) 2분 안에 지난 출발까지
     */
    fun departMinute(startMinutes: List<Int>, nowSec: Int, skip: Int = 0, ords: List<Int>? = null): Int? =
        startMinutes.sorted().filter {
            val age = nowSec - it * 60
            age <= 0 || (if (ords != null) age <= LATE_SEC && !hasLeft(ords, age) else age <= 120)
        }.getOrNull(skip)

    /** [departMinute] 까지 남은 초. 이미 지난 시각이면 0 (곧 출발) */
    fun nextDeparture(startMinutes: List<Int>, nowSec: Int, skip: Int = 0, ords: List<Int>? = null): Int? =
        departMinute(startMinutes, nowSec, skip, ords)?.let { (it * 60 - nowSec).coerceAtLeast(0) }

    /** 막 지난 출발 시각이 있어 버스가 떠났는지 위치로 봐야 하는지 */
    fun needsLeftCheck(startMinutes: List<Int>, nowSec: Int): Boolean = startMinutes.any { nowSec - it * 60 in 1..LATE_SEC }

    fun markDeparting(startName: String?, arrivals: List<BusArrival>): List<BusArrival> {
        val a = norm(startName)
        if (a.isEmpty()) return arrivals
        return arrivals.map { x ->
            if (!x.waiting && !x.estimated && !x.scheduled && (x.prevStops ?: 0) > 0 && norm(x.atStop) == a) x.copy(departing = true) else x
        }
    }
}
