package com.eunho.tagohub.data

/**
 * 노선 목록(정류장 줄)에 보여 줄 실시간 도착 문구.
 * 정류장의 도착정보 화면과 같은 말로 보이게, 그 정류장의 도착정보가 있으면 그것을 그대로 쓰고,
 * 없으면 버스 위치로 "몇 정류장 전"을 세고 걸리는 시간을 어림한다(노선 거리 기준이라 막히면 틀림).
 */
object RouteLive {
    /**
     * [stopIndex] 번째 정류장에 가장 가까이 오는 버스(그 정류장 앞쪽, 같은 방향)까지의 정류장 수. 정차 중이면 0, 오는 버스가 없으면 null.
     * [at] 은 각 버스가 있는 정류장의 목록 안 번호 ([passed] 와 같은 이름).
     */
    fun stopsAway(stopIndex: Int, at: List<Int>, left: List<Int> = emptyList()): Int? =
        allAway(stopIndex, at, left).firstOrNull()

    /**
     * 이 정류장을 이미 지나간 버스가 있는지. 있으면 도착정보(API)가 아직 "N정류장 전"으로 와도
     * "지나감"으로 보여 준다 (이미 지났는데 도착 전으로 남아 있던 문제).
     */
    fun passed(stopIndex: Int, at: List<Int>, left: List<Int>): Boolean =
        at.any { it > stopIndex } || left.any { it >= stopIndex }

    /** 버스 위치 API 는 마지막으로 지난 정류장만 알려 줘서, 정류장을 떠난 뒤에도 같은 정류장으로 잡힘: GPS 로 본 버스 위치 */
    class Positions(
        /** 정류장에 서 있는(떠나지 않은) 버스가 있는 정류장 번호 */
        val at: List<Int>,
        /** 그 정류장을 이미 떠나 다음 정류장으로 가는 중인 버스의 정류장 번호 */
        val left: List<Int>,
    )

    /** 고른 정류장까지: 몇 정류장 전인지와 걸리는 초. [waiting] 은 기점을 고른 채 거기서 기다리는 버스.
     *  [departSec] 은 기점에 서 있는 버스가 출발할 때까지 남은 초 (모르거나 이미 달리면 null) */
    data class Approach(val stops: Int, val sec: Double, val waiting: Boolean = false, val departSec: Double? = null)

    /**
     * 배치도 위치 [fraction](3.0 = 3번째 정류장, 3.5 = 3~4번째 사이)에 있는 버스가 [focus] 번째 정류장까지 몇 정류장·몇 초 남았는지.
     * [segSec] 는 k 번째 → k+1 번째 정류장 사이 걸리는 초 (배치도 버스를 움직이는 것과 같은 값). 이미 지나간 버스는 null.
     */
    fun approach(fraction: Float, focus: Int, segSec: (Int) -> Double): Approach? {
        if (fraction > focus + 0.001f) return null
        // 기점에 서 있는 버스는 출발 시각을 기다리는 중: 기점을 고르면 "도착"이 아니라 "출발 대기"
        if (focus == 0 && fraction < 0.001f) return Approach(0, 0.0, waiting = true)
        val i = kotlin.math.floor(fraction.toDouble()).toInt().coerceAtLeast(0)
        val t = (fraction - i).toDouble().coerceIn(0.0, 1.0)
        var sec = 0.0
        for (k in i until focus) sec += segSec(k)
        if (i < focus) sec -= t * segSec(i)
        return Approach(focus - i, sec.coerceAtLeast(0.0))
    }

    /** "3정류장 전 · 5분 후" / "1정류장 전 · 곧 도착" / "도착" / 기점에서 "출발 대기" */
    fun approachText(a: Approach, short: Boolean = false): String {
        if (a.waiting) return a.departSec?.let { OriginWait.departText(it.toInt()) } ?: "출발 대기"
        if (a.stops <= 0) return "도착"
        val min = (a.sec / 60).toInt()   // 정류장 화면(ArrivalText)처럼 내림: 올리면 같은 버스가 1분 다르게 보임 (2026-12-25)
        val time = if (a.sec < 60) "곧 도착" else if (short) "${min}분" else "${min}분 후"
        return "${a.stops}정류장 전 · $time"
    }

    /**
     * 노선 화면 머리줄: 먼저 오는 버스가 그 정류장에 서 있으면 "효자현대아파트 도착 / 다음 24정류장 전 · 38분 후",
     * 기점에서 기다리면 "○○ 출발 대기 / …", 아니면 "○○까지 · 3정류장 전 · 4분 후 / 다음 …" (사용자 요청 2026-11-30: 정차 중인데 "까지"로 보였음)
     */
    fun headline(name: String, coming: List<Approach>, none: String? = null): String {
        if (coming.isEmpty()) return "${name}까지 · 오는 버스 없음" + (none?.let { " ($it)" } ?: "")
        val first = coming.first()
        val rest = coming.drop(1).joinToString("") { " / 다음 " + part(it) }
        return if (first.waiting || first.stops <= 0) "$name ${part(first)}$rest" else "${name}까지 · ${part(first)}$rest"
    }

    /**
     * "운행 중 1대"인데 "오는 버스 없음"일 때 그 까닭. [focus] 번째 정류장 기준, [elsewhere] 는 이 목록(방향)에 없는 버스 수
     * (사용자 신고 2026-12-24 "운행 중이라며 오는 버스가 없는데"). 버스가 없으면 null
     */
    fun noneWhy(motions: List<Motion>, nowMs: Long, focus: Int, elsewhere: Int): String? {
        val waiting = motions.count { atOrigin(it, nowMs) && focus > 0 }
        val passed = motions.count { it.fraction(nowMs) > focus + 0.001f }
        return listOfNotNull(
            waiting.takeIf { it > 0 }?.let { "기점에서 기다리는 버스 ${it}대" },
            passed.takeIf { it > 0 }?.let { "${it}대는 이미 지나감" },
            elsewhere.takeIf { it > 0 }?.let { "반대 방향 ${it}대" },
        ).joinToString(" · ").ifEmpty { null }
    }

    /** 머리줄에서는 아직 기점에 서 있는 버스임을 함께: "7정류장 전 · 15분 후 (기점에서 5분 후 출발)" (사용자 요청 2026-12-23) */
    private fun part(a: Approach): String = approachText(a) + if (a.waiting || a.departSec == null) "" else atOriginNote(a.departSec.toInt())
    private fun atOriginNote(sec: Int): String = " (기점에서 ${OriginWait.departText(sec)})"

    /** 정류장 화면의 도착 예정 정보를 이만큼(초) 넘게 못 새로 받았으면 노선 화면 머리줄에 쓰지 않음 (버스 위치 어림으로) */
    const val OFFICIAL_MAX_AGE_SEC = 120

    /**
     * 노선 화면 머리줄을 정류장 화면과 같은 도착 예정 정보(서울시·경기도·TAGO 도착 API 의 남은 초·정류장 수)로:
     * "신당동떡볶이타운.중구여성플라자까지 · 2정류장 전 · 2분 44초 / 다음 6정류장 전 · 11분" (사용자 요청 2026-11-30:
     * 정류장 화면은 2분 44초인데 노선 화면은 버스 위치로 어림해 4분으로 달랐음).
     * 위치로 어림한 값([BusArrival.estimated])·배차 어림([BusArrival.scheduled])·이미 지나간 버스는 빼고, 쓸 것이 없거나
     * 받은 지 [OFFICIAL_MAX_AGE_SEC] 가 넘었으면 null (그러면 [headline] 의 버스 위치 어림)
     */
    fun officialHeadline(name: String, arrivals: List<BusArrival>, elapsedSec: Int, positionStops: List<Int>? = null): String? {
        val parts = officialParts(arrivals, elapsedSec, positionStops) ?: return null
        val first = parts.first()
        val here = first == "도착" || first == "출발 대기" || Regex("^[^·(]* 출발$").matches(first)   // 기점에서 기다리는 버스
        val rest = parts.drop(1).joinToString("") { " / 다음 $it" }
        return if (here) "$name $first$rest" else "${name}까지 · $first$rest"
    }

    /**
     * [officialHeadline] 의 버스별 글귀 ("2정류장 전 · 2분 30초", "도착", "출발 대기"), 먼저 오는 순으로 2대까지. 쓸 것이 없으면 null.
     * 노선 목록의 고른 정류장 줄도 이것을 써서 머리줄과 같은 말로 보이게 (사용자 신고 2026-12-17: 머리줄은 2정류장 전 · 2분 30초인데
     * 정류장 줄은 버스 위치 어림으로 1정류장 전 · 2분 후였음)
     */
    fun officialParts(arrivals: List<BusArrival>, elapsedSec: Int, positionStops: List<Int>? = null): List<String>? {
        if (elapsedSec > OFFICIAL_MAX_AGE_SEC) return null
        // 정류장 수에 비해 말이 안 되게 짧은 시간(금산 940 "20정류장 전 · 곧 도착")은 머리줄에 안 씀 → 버스 위치 어림으로
        val live = arrivals.filter { !it.estimated && !it.scheduled && it.arrSeconds != null && !PassedBus.passed(it, elapsedSec) && !ArrivalText.implausible(it) }
            .sortedBy { it.arrSeconds }.take(2)
        if (live.isEmpty()) return null
        // 도착정보가 센 정류장 수가 지금 버스 위치와 1정류장 넘게 다르면(API 가 늦게 갱신됨) 쓰지 않음:
        // 배치도 버스는 4정류장 전인데 머리줄만 "7정류장 전 · 2분 10초"였음 (사용자 신고 2026-12-04, 전주 530)
        if (positionStops != null && !useApiAtFocus(live[0].prevStops, positionStops)) return null
        fun part(a: BusArrival): String {
            val sec = (a.arrSeconds!! - elapsedSec).coerceAtLeast(0)
            if (a.waiting) return a.departInSec?.let { OriginWait.departText(it - elapsedSec) } ?: "출발 대기"
            // 기점에 아직 서 있는 버스를 달리는 버스처럼 "7정류장 전 · 15분"으로 보이지 않게 (전주 385, 사용자 신고 2026-12-23)
            val leaves = a.departInSec?.takeIf { a.departing }
            if (a.departing && leaves == null) return listOfNotNull("기점 출발 전", a.prevStops?.takeIf { it > 0 }?.let { "${it}정류장 전" }).joinToString(" · ")
            if (a.prevStops == 0 && sec <= 30) return "도착"
            return listOfNotNull(a.prevStops?.takeIf { it > 0 }?.let { "${it}정류장 전" }, ArrivalText.time(sec)).joinToString(" · ") + (leaves?.let { atOriginNote(it - elapsedSec) } ?: "")
        }
        return live.map(::part)
    }

    /** 정류장 화면의 도착 예정: 고른 정류장에 [stops] 정류장 전 버스가 [sec] 초 뒤 */
    data class Due(val stops: Int, val sec: Double)

    /** [officialParts] 와 같은 조건의 첫 버스. 달리는 버스가 아니면 null */
    fun officialDue(arrivals: List<BusArrival>, elapsedSec: Int, positionStops: List<Int>? = null): Due? {
        if (elapsedSec > OFFICIAL_MAX_AGE_SEC) return null
        val a = arrivals.filter { !it.estimated && !it.scheduled && it.arrSeconds != null && !PassedBus.passed(it, elapsedSec) && !ArrivalText.implausible(it) }.minByOrNull { it.arrSeconds!! } ?: return null
        val n = a.prevStops ?: return null
        if (a.waiting || a.departing || n <= 0 || (positionStops != null && !useApiAtFocus(n, positionStops))) return null
        return Due(n, (a.arrSeconds!! - elapsedSec).coerceAtLeast(0).toDouble())
    }

    /**
     * 버스 위치로 어림한 [a](어떤 정류장까지)를 정류장 화면의 도착 예정에 맞춤: 같은 버스의 고른 정류장까지 어림이 [focus] 초인데 도착 예정은 [due] 초일 때.
     * 고른 정류장 앞은 비례로, 뒤는 같은 차이로 옮김 (2026-12-25 전주 420: 고른 정류장은 59초인데 바로 앞 정류장이 2분이었음, 웹 routerows.js busEtas 와 같음)
     */
    fun fitDue(a: Approach, before: Boolean, focus: Double, due: Double): Approach =
        if (focus <= 0) a else a.copy(sec = if (before) a.sec * due / focus else (a.sec + due - focus).coerceAtLeast(due))

    /** 이 정류장 반경 안은 정차 중으로 봄 */
    const val AT_STOP_M = 60.0

    /**
     * 버스가 [here] 정류장을 떠나 [next] 로 가는 중인가: 경기 상태값(정류소 출발)이거나, GPS 가 [here] 에서 [AT_STOP_M] 넘게 떨어져
     * [next] 쪽으로 가는 선분 위(정류장 사이 거리의 1.2배 안)에 있을 때. 좌표를 모르면 false.
     */
    fun departed(bus: BusLocation, here: RouteStop, next: RouteStop?): Boolean = departedAlong(bus, here, next) != null

    /**
     * [departed] 이면 [here]→[next] 사이 어디쯤인지(0 = here, 1 = next)를, 아니면 null.
     * GPS 가 없이 상태값(정류소 출발)만 있으면 막 출발한 것으로 보고 0.3.
     */
    fun departedAlong(bus: BusLocation, here: RouteStop, next: RouteStop?): Double? {
        if (bus.state == 2) return JUST_LEFT
        if (bus.state == 1) return null
        val bLat = bus.lat ?: return null
        val bLng = bus.lng ?: return null
        val hLat = here.lat ?: return null
        val hLng = here.lng ?: return null
        val nLat = next?.lat ?: return null
        val nLng = next.lng ?: return null
        if (com.eunho.tagohub.core.Geo.meters(hLat, hLng, bLat, bLng) <= AT_STOP_M) return null
        // 정류장 사이 선분에 내린 그림자(0 = here, 1 = next): 평면으로 근사해도 이 거리에서는 충분함
        val cos = Math.cos(Math.toRadians(hLat))
        val sx = (nLng - hLng) * cos
        val sy = nLat - hLat
        val len2 = sx * sx + sy * sy
        if (len2 == 0.0) return null
        val t = ((bLng - hLng) * cos * sx + (bLat - hLat) * sy) / len2
        return if (t > 0.0 && t <= 1.2) t else null
    }

    /** 막 출발했다고만 아는 버스를 정류장 사이 어디에 그릴지 */
    private const val JUST_LEFT = 0.3

    /** 정류장 목록(노선 상세)에서 버스를 그릴 자리: 정류장에 서 있는 버스와, 그 정류장을 떠나 다음 정류장으로 가는 중인 버스 */
    class Placement(
        /** 정류장 번호 → 그 정류장에 서 있는 버스 */
        val at: Map<Int, List<BusLocation>>,
        /** 정류장 번호 → 그 정류장을 떠나 다음 정류장으로 가는 중인 버스 */
        val between: Map<Int, List<BusLocation>>,
        /** 배치도용: 정류장 번호 + 정류장 사이 비율(떠난 버스는 0.15~0.85) */
        val fractions: List<Float>,
    )

    /**
     * 배치도에서 시간에 따라 움직이는 버스 하나.
     * GPS 가 있으면 [fixed] 위치에 그대로 두고, GPS 없이 정류장 순번만 오는 버스는
     * [sinceMs] 에 이 정류장에 처음 보인 뒤 [travelSec] 동안 다음 정류장으로 간다.
     */
    class Motion(
        /** 출발 정류장 번호 (목록 안 index) */
        val from: Int,
        private val fixed: Float?,
        private val sinceMs: Long,
        private val travelSec: Double,
        /** 이 위치를 받은(만든) 시각: 위치가 고정인 버스도 남은 시간은 이때부터 줄어든다 */
        val seenMs: Long = System.currentTimeMillis(),
    ) {
        /** 시간에 따라 움직이는 버스인지 (정류장에 서 있거나 GPS 위치가 고정이면 false) */
        val animated: Boolean get() = fixed == null

        /**
         * [nowMs] 에 배치도에서 그릴 위치: 3.0 = 3번째 정류장, 3.5 = 3~4번째 사이.
         * 시간으로만 어림하는 버스는 다음 정류장에 [TIMED_MAX] 까지만 다가간다: 정말 닿았는지는 다음 위치 자료가 알려 줄 때까지
         * 모르므로 "도착"이 아니라 "1정류장 전 · 곧 도착"으로 둔다 (사용자 신고 2026-12-04: 어림만으로 "도착"이 떴다가
         * 다시 열면 앞 정류장으로 돌아가 "도착 예정"으로 보였음).
         */
        fun fraction(nowMs: Long): Float =
            fixed ?: (from + progress(sinceMs, nowMs, travelSec).coerceAtMost(TIMED_MAX).toFloat())
    }

    /** 시간으로만 움직이는 버스가 다음 정류장 쪽으로 갈 수 있는 끝 (1.0 이면 어림만으로 "도착"이 됨) */
    const val TIMED_MAX = 0.95

    /**
     * [m] 버스가 [focus] 번째 정류장까지 [nowMs] 에 몇 정류장·몇 초 남았는지.
     * 위치가 고정인 버스(GPS·정류장에 서 있음)는 위치 자료가 바뀌지 않는 동안에도 받은 뒤 지난 시간만큼 남은 시간을 줄인다
     * (사용자 신고 2026-12-04: 새로고침을 눌러야만 남은 시간이 바뀜). 정류장 수는 위치 자료대로 둔다.
     */
    fun approachAt(m: Motion, nowMs: Long, focus: Int, segSec: (Int) -> Double, originWait: ((Motion) -> Double?)? = null): Approach? {
        val a = approach(m.fraction(nowMs), focus, segSec) ?: return null
        // 기점(첫 정류장)에 서 있는 버스는 출발할 때까지 남은 초를 더함, 모르면 뺌 (첫차 출발 전인데 다음 정류장에 "1정류장 전 · 2분 후"로
        // 보였음, 사용자 보고 2026-12-21 전주 386번. 웹 routerows.js 와 같음). [originWait] 를 안 주면 예전처럼
        if (originWait != null && atOrigin(m, nowMs)) {
            val w = originWait(m) ?: return if (a.waiting) a else null
            return a.copy(sec = a.sec + w, departSec = w)
        }
        if (m.animated || a.waiting || a.stops <= 0) return a
        val age = ((nowMs - m.seenMs) / 1000.0).coerceAtLeast(0.0)
        return a.copy(sec = (a.sec - age).coerceAtLeast(0.0))
    }

    private fun atOrigin(m: Motion, nowMs: Long) = !m.animated && m.from == 0 && m.fraction(nowMs) < 0.001f

    /** 기점에 여러 대가 서 있을 때 [m] 이 몇 번째인지 (0부터): 둘째 버스는 그다음 출발 시각으로 */
    fun originRank(m: Motion, all: List<Motion>, nowMs: Long): Int = all.filter { atOrigin(it, nowMs) }.indexOfFirst { it === m }.coerceAtLeast(0)

    /**
     * 기점에서 다음 출발까지 남은 초. [deps] 는 오늘 기점 출발 시각(분), [firstOnly] 면 첫차 시각만 알아 첫차 전일 때만 셈.
     * 모르면 null (그 버스는 도착 계산에서 뺌).
     * 2분 안에 지난 출발은 지금 출발하는 것(0) — 정류장 화면 [OriginWait.nextDeparture] 와 같음. [skip] 은 [originRank], [ords] 는 버스들의 정류장 순번
     */
    fun originWaitSec(deps: List<Int>?, firstOnly: Boolean, nowSec: Int, skip: Int = 0, ords: List<Int>? = null): Double? {
        val list = deps?.takeIf { it.isNotEmpty() } ?: return null
        return OriginWait.nextDeparture(if (firstOnly) listOf(list.min()) else list, nowSec, skip, ords)?.toDouble()
    }

    /** 정류장 목록을 순번·정류장 ID 로 한 번만 찾도록 만든 색인 */
    private class Index(stops: List<RouteStop>) {
        val byOrd = HashMap<Int, Int>(stops.size)
        val byNode = HashMap<String, Int>(stops.size)

        init {
            stops.forEachIndexed { i, s ->
                if (!byOrd.containsKey(s.ord)) byOrd[s.ord] = i
                if (!byNode.containsKey(s.nodeId)) byNode[s.nodeId] = i
            }
        }

        fun of(bus: BusLocation): Int {
            val ord = bus.ord
            if (ord != null) return byOrd[ord] ?: -1
            val node = bus.nodeId ?: return -1
            return byNode[node] ?: -1
        }
    }

    /** 정류장에 닿은 버스가 문을 열고 닫는 데 걸리는 시간(초). 순번만 아는 버스는 이만큼 지나면 떠난 것으로 봄 */
    const val DWELL_SEC = 25

    /**
     * GPS 가 없는 버스(전주·경기처럼 정류장 순번만 주거나, TAGO 일부 지역처럼 정류장 좌표를 주는 API)인지.
     * 이런 버스는 다음 정류장에 닿을 때까지 계속 같은 정류장으로 알려 와서, 시간으로 어림하지 않으면 "정류장 도착"으로 멈춰 보인다.
     */
    fun noGps(bus: BusLocation, here: RouteStop): Boolean {
        val lat = bus.lat ?: return true
        val lng = bus.lng ?: return true
        val sLat = here.lat ?: return false
        val sLng = here.lng ?: return false
        return com.eunho.tagohub.core.Geo.meters(sLat, sLng, lat, lng) < SAME_POINT_M
    }

    /** 이 거리 안이면 버스 좌표가 정류장 좌표 그대로인 것 (실제 GPS 가 아님) */
    private const val SAME_POINT_M = 5.0

    /**
     * 순번만 아는 버스가 [sinceMs] 에 이 정류장에서 처음 보였고 지금이 [nowMs] 일 때, 정류장을 떠나 다음 정류장 쪽으로 간 비율(0~0.9).
     * 머문 시간이 [DWELL_SEC] 이하면 아직 정류장에 있는 것이라 null. [travelSec] 은 다음 정류장까지 평소 걸리는 초(모르면 60초로 봄).
     */
    fun timedAlong(sinceMs: Long?, nowMs: Long, travelSec: Double?): Double? {
        val since = sinceMs ?: return null
        val gone = (nowMs - since) / 1000.0 - DWELL_SEC
        if (gone <= 0) return null
        val t = travelSec?.takeIf { it.isFinite() && it > 0 } ?: 60.0
        return (gone / t).coerceIn(0.05, 0.9)
    }

    /**
     * 지도에서 GPS 없는 버스가 정류장 [sinceMs] 에 처음 보인 뒤 [travelSec] 동안 다음 정류장까지 간 비율(0~1).
     * [timedAlong] 은 목록에서 "떠났는지"만 보려고 0.9 에서 멈추지만, 지도는 다음 정류장에 닿을 때까지
     * 이어서 움직여야 해서 1 까지 간다 (닿으면 API 가 다음 순번을 줄 때까지 그 자리에 기다린다).
     */
    fun progress(sinceMs: Long?, nowMs: Long, travelSec: Double?): Double {
        val since = sinceMs ?: return 0.0
        val gone = (nowMs - since) / 1000.0 - DWELL_SEC
        if (gone <= 0) return 0.0
        val t = travelSec?.takeIf { it.isFinite() && it > 0 } ?: 60.0
        return (gone / t).coerceIn(0.0, 1.0)
    }

    /**
     * 버스가 [i] 번째 정류장을 떠나 간 비율: GPS·상태값으로 알 수 있으면 그것, GPS 가 없으면 [timed] 로 어림.
     * 첫 정류장(기점, 출발을 기다리며 오래 서 있음)과 마지막 정류장은 어림하지 않는다.
     */
    private fun along(b: BusLocation, stops: List<RouteStop>, i: Int, timed: (BusLocation, Int) -> Double?): Double? {
        departedAlong(b, stops[i], stops.getOrNull(i + 1))?.let { return it }
        if (b.state == 1 || i == 0 || i >= stops.lastIndex || !noGps(b, stops[i])) return null
        return timed(b, i)
    }

    fun placement(
        buses: List<BusLocation>, stops: List<RouteStop>,
        /** 자리를 정확히 아는 버스([Ride])가 정류장을 떠나 간 비율. 모르는 버스는 null */
        exact: (BusLocation) -> Double? = { null },
        timed: (BusLocation, Int) -> Double? = { _, _ -> null },
    ): Placement {
        val at = HashMap<Int, MutableList<BusLocation>>()
        val between = HashMap<Int, MutableList<BusLocation>>()
        val fractions = ArrayList<Float>()
        val index = Index(stops)
        for (b in buses) {
            val i = index.of(b)
            if (i < 0) continue
            val e = exact(b)
            val t = if (e != null) e.takeIf { it > 0 } else along(b, stops, i, timed)
            if (t != null) {
                between.getOrPut(i) { ArrayList() } += b
                fractions += i + t.coerceIn(0.15, 0.85).toFloat()
            } else {
                at.getOrPut(i) { ArrayList() } += b
                fractions += i.toFloat()
            }
        }
        return Placement(at, between, fractions)
    }

    /** [buses] 각각이 [stops] 목록 안 어느 정류장에 있는지, 그리고 그 정류장을 떠났는지 */
    fun positions(buses: List<BusLocation>, stops: List<RouteStop>, timed: (BusLocation, Int) -> Double? = { _, _ -> null }): Positions {
        val at = ArrayList<Int>()
        val left = ArrayList<Int>()
        val index = Index(stops)
        for (b in buses) {
            val i = index.of(b)
            if (i < 0) continue
            if (along(b, stops, i, timed) != null) left += i else at += i
        }
        return Positions(at, left)
    }

    /**
     * 배치도용 버스 위치. GPS 가 없는 버스는 [since] (그 정류장에 처음 보인 시각)와
     * [travelSec] (다음 정류장까지 평소 걸리는 초)로 정류장 사이를 움직인다.
     */
    fun motions(
        buses: List<BusLocation>,
        stops: List<RouteStop>,
        since: (BusLocation, Int) -> Long?,
        travelSec: (Int, Int) -> Double?,
        exact: (BusLocation) -> Double? = { null },
    ): List<Motion> {
        val index = Index(stops)
        return buses.mapNotNull { b ->
            val i = index.of(b)
            if (i < 0) return@mapNotNull null
            val here = stops[i]
            exact(b)?.let { return@mapNotNull Motion(i, (i + it).toFloat().coerceAtMost(stops.lastIndex.toFloat()), 0, 0.0) }
            departedAlong(b, here, stops.getOrNull(i + 1))?.let { d ->
                val f = (i + d).toFloat().coerceIn(i.toFloat(), (i + 1).toFloat())
                return@mapNotNull Motion(i, f, 0, 0.0)
            }
            if (b.state == 1 || i == 0 || i >= stops.lastIndex || !noGps(b, here)) {
                return@mapNotNull Motion(i, i.toFloat(), 0, 0.0)
            }
            val start = since(b, i) ?: return@mapNotNull Motion(i, i.toFloat(), 0, 0.0)
            Motion(i, null, start, travelSec(i, i + 1) ?: 60.0)
        }
    }

    /** 위치상 가장 가까운 버스가 도착정보의 첫 버스보다 이만큼(정류장) 이상 더 가까우면 무조건 도착정보에 빠진 버스로 봄 */
    const val NEARER_GAP = 3

    /** 정류장 [stopIndex] 앞쪽에 달리는 모든 버스까지의 정류장 수 (가까운 순). 0 = 이미 와 있음 */
    fun allAway(stopIndex: Int, at: List<Int>, left: List<Int> = emptyList()): List<Int> =
        (at.filter { it in 0..stopIndex } + left.filter { it in 0 until stopIndex }).map { stopIndex - it }.sorted()

    /**
     * 버스 위치([aways], 가까운 순)와 도착정보([apiPrevStops] 정류장 전) 중 어느 쪽을 보일지: 위치가 더 믿을 만한 경우 true.
     * 도착 예측 API 는 일부 버스만 주기도 하고 위치보다 늦게 갱신돼서:
     *  - 이미 와 있거나(0), API 값이 없거나, 3정류장 이상 더 가까운 버스가 보이면 위치를 따른다.
     *  - 그보다 가까운 버스가 있어도(1~2정류장) API 의 버스와 같은 거리에 따로 버스가 또 보이면, API 의 버스는 그 버스이고
     *    더 가까운 버스는 API 가 빠뜨린 것이라 위치를 따른다 (2번 노선: API 5정류장 전, 위치엔 3정류장 전과 5정류장 전 버스가 있음).
     *  - 위치에 그런 버스가 없으면 같은 버스를 두 자료가 약간 다르게 센 것이라 도착정보를 그대로 둔다.
     */
    fun preferPosition(apiPrevStops: Int?, aways: List<Int>): Boolean {
        val nearest = aways.minOrNull() ?: return false
        if (apiPrevStops == null || nearest == 0 || nearest <= apiPrevStops - NEARER_GAP) return true
        return nearest < apiPrevStops && aways.any { it != nearest && kotlin.math.abs(it - apiPrevStops) <= 1 }
    }

    /**
     * 노선 목록에서 고른 정류장에 그 정류장의 도착정보(API)를 그대로 보일지. 위아래 정류장은 버스 위치로 세므로,
     * 도착정보가 센 정류장 수가 위치로 센 가장 가까운 버스와 1정류장 넘게 다르면(다른 버스이거나 API 가 늦음) 위치를 따라
     * 앞뒤 정류장과 말이 맞게 한다 (전주: 앞 정류장은 "1정류장 전 · 1분 28초"인데 고른 정류장만 "29분 · 4정류장 전").
     */
    fun useApiAtFocus(apiPrevStops: Int?, aways: List<Int>): Boolean {
        val nearest = aways.minOrNull() ?: return true
        if (preferPosition(apiPrevStops, aways)) return false
        return apiPrevStops != null && kotlin.math.abs(apiPrevStops - nearest) <= 1
    }

    fun text(stopsAway: Int, minutes: Int?): String = when {
        stopsAway <= 0 -> "정류장 도착"
        minutes != null -> "${stopsAway}정류장 전 · 약 ${minutes.coerceAtLeast(1)}분"
        else -> "${stopsAway}정류장 전"
    }

    /** 노선 상세의 위치 기반 근사 도착 시간: 초마다 줄어드는 것을 보여 주되 30초 이내면 '곧 도착'으로 단순화한다. */
    fun countdownText(stopsAway: Int, seconds: Int?): String {
        if (stopsAway <= 0) return "정류장 도착"
        val eta = when {
            seconds == null -> null
            seconds <= 30 -> "곧 도착"
            seconds < 60 -> "약 ${seconds}초"
            else -> "약 ${seconds / 60}분 %02d초".format(java.util.Locale.ROOT, seconds % 60)
        }
        return listOfNotNull("${stopsAway}정류장 전", eta).joinToString(" · ")
    }
}
