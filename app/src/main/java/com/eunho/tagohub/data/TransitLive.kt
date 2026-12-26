package com.eunho.tagohub.data

import kotlin.math.ceil
import kotlin.math.max

/**
 * 공공 자료 대중교통 길찾기의 첫 버스 기다림을 실시간 도착으로 (2026-12-18, 웹 site/js/transitlive.js 와 같은 규칙).
 * 경로의 정류장·노선 ID 가 TAGO 와 같아서 타는 정류장 도착에서 그 노선을 바로 찾음.
 * 걸어서 정류장에 닿은 뒤(30초 여유) 오는 첫 버스를 타는 것으로 보고, 배차로 어림한 기다림을 실제 기다림으로 바꿈.
 */
object TransitLive {
    private const val WALK_MPS = TransitRouter.WALK_MPS
    private const val SLACK_S = 30

    /** 인천은 바뀐 ID(ICB3·ICB4)를 옛 ID(ICB1·ICB2)로 */
    private fun bare(id: String): String =
        if (id.length >= 5 && id.startsWith("ICB")) when (id[3]) { '3' -> "ICB1" + id.substring(4); '4' -> "ICB2" + id.substring(4); else -> id } else id

    /** 도착 한 줄이 이 구간 노선인지: 노선 ID 가 같거나 번호가 같음 */
    fun matches(a: BusArrival, leg: TripLeg): Boolean =
        (leg.liveRouteId != null && a.routeId.isNotEmpty() && bare(a.routeId) == bare(leg.liveRouteId)) ||
            TransitPlan.sameRouteNo(a.routeNo, leg.routeNo)

    /** 실시간으로 고칠 수 있는 경로인지 (공공 자료, 첫 구간이 버스, 아직 안 고침) */
    fun eligible(p: TripPlan): Boolean {
        val leg = p.legs.firstOrNull() ?: return false
        return !leg.station && leg.liveStopId != null && p.estWaitSec != null && p.fixedMinutes != null && p.firstWaitSec == null
    }

    /**
     * 도착 목록으로 고친 경로. 못 고치면 null.
     * 고친 뒤: firstWaitSec = 첫 버스가 정류장에 오기까지(지금부터), fixedMinutes = 어림 기다림과 정류장까지 걷기를 뺀 나머지
     * → minutes(= fixedMinutes + firstWaitSec) 는 걷기 + 실제 기다림 + 타는 시간
     */
    fun apply(p: TripPlan, arrivals: List<BusArrival>, nowMs: Long = System.currentTimeMillis()): TripPlan? {
        if (!eligible(p)) return null
        val leg = p.legs.first()
        val reach = (p.walkStartM / WALK_MPS).toInt()
        val next = arrivals.filter { it.arrSeconds != null && !it.departUnknown && matches(it, leg) }
            .sortedBy { it.arrSeconds }
            .firstOrNull { it.arrSeconds!! >= reach - SLACK_S } ?: return null
        val arr = max(next.arrSeconds!!, reach)
        val rest = p.fixedMinutes!! * 60 - p.estWaitSec!! - reach
        return p.copy(fixedMinutes = max(1, ceil(rest / 60.0).toInt()), firstWaitSec = arr, firstWaitAt = nowMs, firstAtOrigin = next.departInSec != null, firstDepartMin = next.departMin, estWaitSec = null)
    }

    /** 실제 길로 찾은 걷기 하나 */
    class Walked(val points: List<LatLng>, val meters: Int, val seconds: Int)

    /** 바깥 길이 직선의 이 배를 넘고 이만큼(m) 넘게 돌면, 역·건물 안 통로가 자료에 없어서일 수 있다고 알림 (웹 transitwalk.js 와 같음) */
    private const val DETOUR_X = 3
    private const val DETOUR_M = 400
    /** 이 안(m)의 지하철역이 멀리 돌아야 하는 것으로 나오면 출구·지하 통로가 없는 자료로 보고 어림한 걷기를 그대로 씀 */
    private const val PASSAGE_M = 500
    fun isDetour(meters: Int, far: Double) = meters > far * DETOUR_X && meters - far > DETOUR_M

    /** 걷는 선([TripPlan.walkPaths])마다 어느 탈것 앞인지 (탈것 번호, 마지막에 내려 걷는 것은 탈것 수). 선과 수가 안 맞으면 null */
    fun walkSlots(p: TripPlan): List<Int>? {
        val slots = p.legs.indices.filter { p.legs[it].walkBeforeSec > 0 } + if (p.walkEndM > 0) listOf(p.legs.size) else emptyList()
        return slots.takeIf { it.size == p.walkPaths?.size }
    }

    /** 지하철끼리 갈아타는 걷기는 역 안 통로라 바깥 길로 바꾸지 않음. 기차역과 지하철역은 아주 가까울 때만 (웹 transitwalk.js inStation 과 같음) */
    private const val STATION_HALL_M = 300.0
    fun inStation(p: TripPlan, slot: Int): Boolean {
        val a = p.legs.getOrNull(slot - 1) ?: return false
        val b = p.legs.getOrNull(slot) ?: return false
        if (!a.station || !b.station) return false
        if (a.subway && b.subway) return true
        return TransitRouter.meters(a.alightLat ?: return true, a.alightLng ?: return true, b.boardLat ?: return true, b.boardLng ?: return true) <= STATION_HALL_M
    }

    /** 이 걷기는 어림을 그대로 둘지: 가까운 지하철역인데 바깥 길로는 멀리 돌아야 함 */
    fun isPassage(p: TripPlan, slot: Int, meters: Int, far: Double) =
        far <= PASSAGE_M && isDetour(meters, far) && (p.legs.getOrNull(slot - 1)?.station == true || p.legs.getOrNull(slot)?.station == true)

    /**
     * 걷기를 실제 길([walks], 걷는 선 차례, 못 찾은 것은 null)로 바꾸고 달라진 만큼 총 시간도 고침 (웹 transitwalk.js walkSteps 와 같음, 2026-12-22:
     * 목록은 걷기 4분인데 열면 21분 거리였음). 실시간·시간표를 맞추기 전에 부름
     */
    fun withWalks(p: TripPlan, walks: List<Walked?>): TripPlan {
        val fixed = p.fixedMinutes ?: return p
        val slots = walkSlots(p) ?: return p
        if (walks.size != slots.size || walks.all { it == null } || p.firstWaitSec != null) return p
        var delta = 0; var start = p.walkStartM; var transfer = p.transferWalkM; var end = p.walkEndM
        val legs = p.legs.toMutableList()
        slots.forEachIndexed { k, slot ->
            val w = walks[k] ?: return@forEachIndexed
            if (slot == legs.size) { delta += w.seconds - (end / WALK_MPS).toInt(); end = w.meters.toDouble(); return@forEachIndexed }
            val old = legs[slot].walkBeforeSec
            delta += w.seconds - old
            if (slot == 0) start = w.meters.toDouble() else transfer += w.meters - old * WALK_MPS
            legs[slot] = legs[slot].copy(walkBeforeSec = w.seconds)
        }
        return p.copy(legs = legs, walkStartM = start, transferWalkM = max(0.0, transfer), walkEndM = end,
            walkPaths = p.walkPaths!!.mapIndexed { k, old -> walks[k]?.points?.takeIf { it.size >= 2 } ?: old },
            fixedMinutes = max(1, ceil((fixed * 60 + delta) / 60.0).toInt()))
    }

    /**
     * 앞에서부터 따라가며 탈것마다 기다림을 시간표로 다시 맞춤 (웹 transitroute.js retime 과 같음, 2026-12-22).
     * [times] (구간 → 그 정류장 공식 시간표 시각, 하루 중 분; 없으면 null) 가 있는 버스는 그 뒤 첫 차, 지하철은 [trains] 역 시간표, 기차는 열차 시간표(앞이 늦으면 다음 열차로).
     * 첫 버스를 실시간으로 맞췄으면 그것은 그대로. 바뀐 게 없으면 받은 그대로, 3시간 안에 탈 차가 없으면 null
     */
    fun retime(p: TripPlan, nowSec: Int, times: (TripLeg) -> List<Int>?, trains: TransitRouter.Timetable?): TripPlan? {
        val fixed = p.fixedMinutes ?: return p
        if (p.legs.any { it.waitSec == null }) return p
        var t = 0; var delta = 0; var firstWait = p.estWaitSec
        val legs = p.legs.mapIndexed { i, leg ->
            if (i == 0 && p.firstWaitSec != null) { t = p.firstWaitSec + leg.rideSec; return@mapIndexed leg }
            t += leg.walkBeforeSec + if (i > 0) TransitRouter.TRANSFER_EXTRA_S.toInt() else 0
            val at = nowSec + t
            if (leg.train) {
                val (o, dep) = RailRouter.take(leg.trainOptions, at, p.legs.getOrNull(i - 1)?.train == true) ?: return null
                val ride = o.arr - o.dep; val wait = dep - at
                delta += wait - leg.waitSec!! + ride - leg.rideSec
                if (i == 0) firstWait = wait
                t += wait + ride
                val now = leg.copy(waitSec = wait, schedSec = Math.floorMod(dep, 86400))
                return@mapIndexed if (o.label == leg.routeNo) now else now.copy(routeId = "${TransitPlan.ID_PREFIX}RAIL:${o.label}", routeNo = o.label, rideSec = ride,
                    meters = o.meters.toDouble(), stops = o.stops.size - 1, path = o.path, pathNames = o.stops, trainDest = o.dest)
            }
            val dep: Int? = if (leg.subway) {
                val a = leg.liveStopId; val z = leg.liveAlightId
                if (a == null || z == null) null else when (val d = TransitRouter.nextTrain(trains, a, z, at)) { null -> return null; -1 -> null; else -> d }
            } else times(leg)?.takeIf { it.isNotEmpty() }?.let { l ->
                l.flatMap { m -> listOf(m * 60 - 86400, m * 60, m * 60 + 86400) }.filter { it >= at }.minOrNull()?.takeIf { it - at <= 3 * 3600 } ?: return null
            }
            val wait = if (dep != null) dep - at else leg.waitSec!!
            delta += wait - leg.waitSec!!
            if (i == 0) firstWait = wait
            t += wait + leg.rideSec
            if (dep == null) leg else leg.copy(waitSec = wait, schedSec = Math.floorMod(dep, 86400))
        }
        if (legs == p.legs) return p
        return p.copy(legs = legs, fixedMinutes = max(1, ceil((fixed * 60 + delta) / 60.0).toInt()), estWaitSec = firstWait)
    }

    /** 첫 구간이 기차·시외버스면 갈아탈 버스는 한참 뒤라, 지금 도착 정보를 보여 주지 않음 */
    fun farRide(p: TripPlan) = p.legs.firstOrNull()?.let { it.train || it.intercity } == true

    /** 배차가 이보다 뜸하면(초) 시간표를 확인하라고 덧붙임 */
    const val RARE_S = 2400
    /** 구간 기다림 문구: "14:20쯤 도착 (배차시간표)" · "08:42 출발 (시간표)" · "배차 약 8분". 모르면 null (웹 waitText 와 같음) */
    fun legWaitText(leg: TripLeg): String? {
        leg.schedSec?.let { s ->
            fun clock(s: Int) = "%02d:%02d".format(s / 3600 % 24, s / 60 % 60)
            val c = clock(s)
            if (leg.train) return "$c 출발 → ${clock(s + leg.rideSec)} 도착 (열차 시간표)"
            return if (leg.subway) "$c 출발 (시간표)" else "${c}쯤 도착 (배차시간표)"
        }
        if (leg.headSec <= 0) return null
        return "배차 약 ${max(1, Math.round(leg.headSec / 60.0).toInt())}분" + if (leg.headSec >= RARE_S) " · 드물게 다녀요, 시간표를 확인하세요" else ""
    }

    /** 갈아타려고 이만큼(초) 넘게 기다리면 경로에 따로 알림 (웹 LONG_WAIT_S 와 같음) */
    const val LONG_WAIT_S = 1200
    /**
     * 갈아탈 때 오래 기다리는(시간표로 아는 것) 또는 놓치면 오래 기다릴 수 있는(배차가 뜸한 것) 경로 안내. 없으면 null.
     * 첫 탈것은 시간을 맞춰 나갈 수 있어 보지 않음 (웹 transitlive.js longWait 와 같음, 2026-12-22)
     */
    fun longWait(p: TripPlan): String? {
        val rides = p.legs.drop(1)
        rides.filter { it.schedSec != null && (it.waitSec ?: 0) >= LONG_WAIT_S }.maxByOrNull { it.waitSec ?: 0 }
            ?.let { return "${it.routeNo} 갈아탈 때 약 ${Math.round((it.waitSec ?: 0) / 60.0)}분 기다려요" }
        return rides.filter { it.schedSec == null && it.headSec >= RARE_S }.maxByOrNull { it.headSec }
            ?.let { "${it.routeNo} 배차가 약 ${Math.round(it.headSec / 60.0)}분이라, 갈아탈 때 놓치면 오래 기다릴 수 있어요" }
    }

    /** 받은 뒤 이만큼(초) 지나면 "n분 전 자료"를 붙임 (웹 transitlive.js STALE_SEC 과 같음) */
    const val STALE_S = 120

    /**
     * 경로 카드의 첫 버스 문구 (2026-12-21 "몇 분 전 자료" 점검: 예전엔 받은 값 그대로 멈춰 있었음).
     * 받은 뒤 지난 만큼 줄이고, 2분 넘게 지났으면 "(n분 전 자료)"
     */
    fun firstWaitText(sec: Int, at: Long?, nowMs: Long = System.currentTimeMillis(), atOrigin: Boolean = false, departMin: Int? = null): String {
        val gone = if (at == null) 0L else max(0L, (nowMs - at) / 1000)
        val left = max(0L, sec - gone).toInt()
        return "첫 버스 " + com.eunho.tagohub.core.Fmt.arrival(left) + if (atOrigin) (departMin?.let { " (기점 ${OriginWait.clock(it)} 출발 예정)" } ?: " (기점 출발 전, 시간표)") else if (gone > STALE_S) " (${gone / 60}분 전 자료)" else ""
    }
}
