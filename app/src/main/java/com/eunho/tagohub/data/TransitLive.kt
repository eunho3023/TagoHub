package com.eunho.tagohub.data

import kotlin.math.ceil
import kotlin.math.max

/**
 * 공공 자료 대중교통 길찾기의 기다림을 실시간 도착으로: 버스와 수도권 지하철, 갈아타는 것까지 (2026-12-30, 전에는 첫 버스만 2026-12-18. 웹 site/js/transitlive.js 와 같은 규칙).
 * 경로의 정류장·노선 ID 가 TAGO 와 같아서 타는 정류장 도착에서 그 노선을 바로 찾음.
 * 타는 곳에 닿은 뒤(30초 여유) 오는 첫 차를 타는 것으로 보고, 배차로 어림한 기다림을 실제 기다림으로 바꿈.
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
            // 한 정류장에 두 시군의 같은 번호가 섬 (701번 등 254곳): 시군을 둘 다 알면 같아야 함
            (TransitPlan.sameRouteNo(a.routeNo, leg.routeNo) &&
                Tsbis.cityOf(a.routeId).let { c -> val l = leg.liveRouteId?.let(Tsbis::cityOf); c == null || l == null || c == l })

    /** 도착 목록에서 이 구간의 노선만 (이른 순). 언제 떠날지 모르는 기점 버스는 뺌 */
    fun busLives(arrivals: List<BusArrival>, leg: TripLeg): List<LegLive> =
        arrivals.filter { it.arrSeconds != null && !it.departUnknown && matches(it, leg) }.sortedBy { it.arrSeconds }
            .map { LegLive(it.arrSeconds!!, it.prevStops, it.departInSec, it.departMin, it.towards?.takeIf { t -> t.isNotBlank() }) }

    /** 이보다 뒤에 탈 것은 지금 오는 차와 상관없어 실시간을 묻지 않음 (초) */
    const val AHEAD_S = 2400
    /** 지금부터 이 경로를 떠난 것으로 셈 (한 번만) */
    fun begin(p: TripPlan, nowMs: Long = System.currentTimeMillis()): TripPlan = if (p.t0 != null) p else p.copy(t0 = nowMs, now0 = TransitRouter.kstDaySec(nowMs))
    /** 실시간을 물을 구간 번호들 ([begin] 뒤) */
    fun askable(p: TripPlan, nowMs: Long = System.currentTimeMillis()): List<Int> {
        val t0 = p.t0 ?: return emptyList()
        var t = 0
        return p.legs.indices.filter { i ->
            val l = p.legs[i]; val reach = t + l.walkBeforeSec
            t = reach + (l.waitSec ?: 0) + l.rideSec
            l.liveStopId != null && !l.gone && !l.train && reach <= AHEAD_S + (nowMs - t0) / 1000
        }
    }
    /** 새로 받은 도착을 붙임. 탄 것으로 볼 차가 떠났으면 그대로 두고([TripLeg.gone]), 늦어진 것이면 새 시각으로 */
    fun withLives(leg: TripLeg, got: LegLives, stopNo: String? = null): TripLeg {
        val l = if (stopNo == null) leg else leg.copy(stopNo = stopNo)
        return if (l.live != null && got.at > l.live.dep && (got.list.firstOrNull()?.sec ?: Int.MAX_VALUE) >= 120) l.copy(gone = true) else l.copy(lives = got)
    }

    /** 실제 길로 찾은 걷기 하나 */
    class Walked(val points: List<LatLng>, val meters: Int, val seconds: Int, val exitOut: String? = null, val exitIn: String? = null, val tunnel: Int = 0)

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

    /** 갈아탈 두 정류장이 이 안(m)인데 멀리 도는 길이 나오면 인도·도로 선이나 터미널 안 길이 자료에서 끊긴 것: 어림한 걷기를 그대로 둠 (웹 transitwalk.js isBrokenWay 와 같음) */
    private const val SAME_M = 60
    fun isBrokenWay(p: TripPlan, slot: Int, meters: Int, far: Double) = slot in 1 until p.legs.size && far < SAME_M && isDetour(meters, far)

    /**
     * 걷기를 실제 길([walks], 걷는 선 차례, 못 찾은 것은 null)로 바꾸고 달라진 만큼 총 시간도 고침 (웹 transitwalk.js walkSteps 와 같음, 2026-12-22:
     * 목록은 걷기 4분인데 열면 21분 거리였음). 실시간·시간표를 맞추기 전에 부름
     */
    fun withWalks(p: TripPlan, walks: List<Walked?>): TripPlan {
        val fixed = p.fixedMinutes ?: return p
        val slots = walkSlots(p) ?: return p
        if (walks.size != slots.size || walks.all { it == null }) return p
        var delta = 0; var start = p.walkStartM; var transfer = p.transferWalkM; var end = p.walkEndM
        val legs = p.legs.toMutableList()
        slots.forEachIndexed { k, slot ->
            val w = walks[k] ?: return@forEachIndexed
            if (slot > 0) legs[slot - 1] = legs[slot - 1].copy(exitOut = w.exitOut)
            if (slot == legs.size) { delta += w.seconds - (end / WALK_MPS).toInt(); end = w.meters.toDouble(); return@forEachIndexed }
            val old = legs[slot].walkBeforeSec
            delta += w.seconds - old
            if (slot == 0) start = w.meters.toDouble() else transfer += w.meters - old * WALK_MPS
            legs[slot] = legs[slot].copy(walkBeforeSec = w.seconds, exitIn = w.exitIn)
        }
        return p.copy(legs = legs, walkStartM = start, transferWalkM = max(0.0, transfer), walkEndM = end,
            walkPaths = p.walkPaths!!.mapIndexed { k, old -> walks[k]?.points?.takeIf { it.size >= 2 } ?: old },
            walkTunnels = walks.sumOf { it?.tunnel ?: 0 }, fixedMinutes = 0, totalSec = null).timed((p.totalSec ?: (fixed * 60)) + delta)
    }
    private fun TripPlan.timed(sec: Int) = max(1, sec).let { copy(fixedMinutes = (it + 59) / 60, totalSec = it) }

    /**
     * 앞에서부터 따라가며 탈것마다 기다림을 다시 맞춤 (웹 transitroute.js retime 과 같음, 2026-12-22·2026-12-30).
     * 실시간([TripLeg.lives])에 탈 차가 있으면 그것, 없으면 [times] (구간 → 그 정류장 공식 시간표 시각, 하루 중 분; 없으면 null) 뒤 첫 차,
     * 지하철은 [trains] 역 시간표, 기차는 열차 시간표(앞이 늦으면 다음 열차로), 그것도 없으면 배차 어림.
     * [nowSec] 는 떠나는 때의 하루 중 초 (실시간이 있으면 [TripPlan.now0]). 바뀐 게 없으면 받은 그대로, 3시간 안에 탈 차가 없으면 null
     */
    fun retime(p: TripPlan, nowSec: Int, times: (TripLeg) -> List<Int>?, trains: TransitRouter.Timetable?): TripPlan? {
        val fixed = p.fixedMinutes ?: return p
        if (p.legs.any { it.waitSec == null }) return p
        var t = 0; var delta = 0
        fun ms(sec: Double) = p.t0!! + Math.round((sec - nowSec) * 1000)
        val legs = p.legs.mapIndexed { i, old ->
            t += old.walkBeforeSec + if (i > 0) TransitRouter.TRANSFER_EXTRA_S.toInt() else 0
            val at = nowSec + t
            fun done(l: TripLeg): TripLeg { delta += l.waitSec!! - old.waitSec!!; t += l.waitSec + l.rideSec; return l }
            if (old.train) {
                val (o, dep) = RailRouter.take(old.trainOptions, at, p.legs.getOrNull(i - 1)?.train == true) ?: return null
                val ride = o.arr - o.dep
                delta += ride - old.rideSec
                val now = old.copy(waitSec = dep - at, schedSec = Math.floorMod(dep, 86400), trainLate = o.late)
                return@mapIndexed done(if (o.label == old.routeNo) now.copy(rideSec = ride) else now.copy(routeId = "${TransitPlan.ID_PREFIX}RAIL:${o.label}", routeNo = o.label, rideSec = ride,
                    meters = o.meters.toDouble(), stops = o.stops.size - 1, path = o.path, pathNames = o.stops, trainDest = o.dest))
            }
            val est = old.estSec ?: old.waitSec!!
            val lives = old.lives?.takeIf { p.t0 != null }
            val off = lives?.let { nowSec + (it.at - p.t0!!) / 1000.0 } ?: 0.0
            if (lives != null) {
                // 실시간 도착 가운데 닿아서 탈 수 있는 첫 차 (30초 여유). 이미 떠난 것은 그대로
                if (old.gone && old.live != null) return@mapIndexed done(old.copy(waitSec = max(0, Math.round(nowSec + (old.live.dep - p.t0!!) / 1000.0 - at).toInt())))
                lives.list.firstOrNull { off + it.sec >= at - SLACK_S }?.let { a ->
                    val dep = off + a.sec
                    return@mapIndexed done(old.copy(waitSec = max(0, Math.round(dep - at).toInt()), schedSec = null, estSec = est, afterAt = null, live = a.copy(at = lives.at, dep = ms(dep), later = i > 0)))
                }
            }
            var leg = if (old.live != null || old.afterAt != null) old.copy(live = null, afterAt = null, waitSec = est) else old
            var end: String? = null
            val official = if (leg.subway) null else times(leg)?.takeIf { it.isNotEmpty() }
            val dep: Int? = if (leg.subway) {
                val a = leg.liveStopId; val z = leg.liveAlightId
                if (a == null || z == null) null else when (val d = TransitRouter.nextTrain(trains, a, z, at) { end = it }) { null -> return null; -1 -> null; else -> d }
            } else official?.let { l ->
                l.flatMap { m -> listOf(m * 60 - 86400, m * 60, m * 60 + 86400) }.filter { it >= at }.minOrNull()?.takeIf { it - at <= 3 * 3600 } ?: return null
            }
            // 지금 오는 버스는 모두 닿기 전에 지나감: 마지막 버스에서 배차만큼 뒤의 것으로 어림 (배차 절반보다 맞음)
            if (dep == null && !leg.subway && leg.headSec > 0 && lives != null && lives.list.isNotEmpty()) {
                val last = off + lives.list.last().sec
                val next = last + max(1.0, ceil((at - SLACK_S - last) / leg.headSec)) * leg.headSec
                leg = leg.copy(waitSec = max(0, Math.round(next - at).toInt()), estSec = est, afterAt = ms(next))
            }
            // 시간표를 모르면 배차 어림. 첫차 전이면 첫차까지, 막차가 지났으면 못 탐
            if (dep == null && leg.afterAt == null && leg.hours != null) {
                val (w, first) = TransitRouter.hoursWait(leg.hours.first, leg.hours.second, at.toDouble(), est.toDouble()) ?: return null
                val s = Math.round(w).toInt()
                leg = leg.copy(waitSec = s, schedSec = if (first) Math.floorMod(at + s, 86400) else null)
            }
            done(if (dep == null) leg else leg.copy(waitSec = dep - at, schedSec = Math.floorMod(dep, 86400), estSec = if (lives != null) est else leg.estSec, destId = end ?: leg.destId))
        }
        if (legs == p.legs) return p
        return p.copy(legs = legs).timed((p.totalSec ?: (fixed * 60)) + delta)
    }

    /** 타는 때와 내리는 때 (밀리초). 떠나는 때를 모르면 null */
    fun clocks(p: TripPlan): List<Pair<Long, Long>>? {
        var t = p.leaveAt ?: p.t0 ?: return null
        return p.legs.mapIndexed { i, l ->
            t += (l.walkBeforeSec + (if (i > 0) TransitRouter.TRANSFER_EXTRA_S.toInt() else 0) + (l.waitSec ?: 0)) * 1000L
            val a = t; t += l.rideSec * 1000L
            a to t
        }
    }

    /** 기차 시각: 계획 시각 뒤에 지연을 더한 때를 따로 (평소 = 최근 2주 평균, 오늘 = 직접 고친 것). 웹 transitlive.js trainText 와 같음 */
    fun trainText(dep: Int, arr: Int, late: RailRouter.Late?, clock: (Int) -> String): String {
        val plan = "${clock(Math.floorMod(dep - (late?.dep ?: 0) * 60, 86400))} 출발 → ${clock(Math.floorMod(arr - (late?.arr ?: 0) * 60, 86400))} 도착 (열차 시간표)"
        return plan + when {
            late == null -> ""
            !late.user -> " · 평소 ${late.arr}분 늦어 ${clock(arr)}쯤 도착"
            late.dep > 0 -> " · 오늘 ${late.dep}분 늦게 ${clock(dep)}쯤 출발, ${clock(arr)}쯤 도착"
            late.arr > 0 -> " · 오늘 ${late.arr}분 늦게 ${clock(arr)}쯤 도착"
            else -> " · 오늘 정시"
        }
    }
    /** 경로 아래 기차 안내 (웹 timeNote 의 기차 부분과 같음) */
    fun trainNote(p: TripPlan): String = (if (p.legs.any { it.trainLate?.user == true }) "기차는 한국철도공사 시간표에 오늘 지연을 더했어요"
        else if (p.legs.any { it.trainLate != null }) "기차는 한국철도공사 시간표에 최근 2주 평균 지연을 더했고, 오늘 지연은 다를 수 있어요"
        else "기차는 한국철도공사 시간표의 계획 시각이라 오늘 지연은 들어 있지 않아요") + ". 매진은 알 수 없으니 표는 코레일에서 따로 확인해 주세요."

    /** 배차가 이보다 뜸하면(초) 시간표를 확인하라고 덧붙임 */
    const val RARE_S = 2400
    /** 구간 기다림 문구: "14:20쯤 도착 (배차시간표)" · "08:42 출발 (시간표)" · "배차 약 8분". 모르면 null (웹 waitText 와 같음) */
    fun legWaitText(leg: TripLeg, nowMs: Long = System.currentTimeMillis()): String? {
        leg.live?.let { return liveText(leg, it, nowMs) }
        leg.schedSec?.let { s ->
            fun clock(s: Int) = "%02d:%02d".format(s / 3600 % 24, s / 60 % 60)
            val c = clock(s)
            if (leg.train) return trainText(s, s + leg.rideSec, leg.trainLate, ::clock)
            return if (leg.intercity) "${c}쯤 출발 (2025년 3월 평일 시간표)" else if (leg.subway) "$c 출발 (시간표)" else "${c}쯤 도착 (배차시간표)"
        }
        leg.afterAt?.let { return "지금 오는 버스는 닿기 전에 지나가요 · 그다음은 ${TripWhen.clock(it)}쯤 (실시간 + 배차 ${max(1, Math.round(leg.headSec / 60.0).toInt())}분 어림)" }
        if (leg.headSec <= 0) return null
        return "배차 약 ${max(1, Math.round(leg.headSec / 60.0).toInt())}분" + if (leg.headSec >= RARE_S) " · 드물게 다녀요, 시간표를 확인하세요" else ""
    }

    /** 고속·시외버스가 든 경로의 주의 글, 없으면 null. [off]: 타는 날이 토·일·공휴일 (웹 transitlive.js coachNote 와 같음) */
    fun coachNote(p: TripPlan, off: Boolean): String? = if (p.legs.none { it.intercity }) null else
        "고속·시외버스는 2025년 3월 평일 자료로 찾았어요. 지금은 없어지거나 시간이 바뀌었을 수 있으니" + (if (off) ", 쉬는 날인 만큼 더더욱" else "") + " 대중교통 › 고속·시외버스 시간표나 터미널에서 확인하고 가세요"

    /** 갈아타려고 이만큼(초) 넘게 기다리면 경로에 따로 알림 (웹 LONG_WAIT_S 와 같음) */
    const val LONG_WAIT_S = 1200
    /**
     * 갈아탈 때 오래 기다리는(시간표로 아는 것) 또는 놓치면 오래 기다릴 수 있는(배차가 뜸한 것) 경로 안내. 없으면 null.
     * 첫 탈것은 시간을 맞춰 나갈 수 있어 보지 않음 (웹 transitlive.js longWait 와 같음, 2026-12-22)
     */
    fun longWait(p: TripPlan): String? {
        val rides = p.legs.drop(1)
        rides.filter { (it.schedSec != null || it.live != null) && (it.waitSec ?: 0) >= LONG_WAIT_S }.maxByOrNull { it.waitSec ?: 0 }
            ?.let { return "${it.routeNo} 갈아탈 때 약 ${Math.round((it.waitSec ?: 0) / 60.0)}분 기다려요" }
        return rides.filter { it.schedSec == null && it.live == null && it.headSec >= RARE_S }.maxByOrNull { it.headSec }
            ?.let { "${it.routeNo} 배차가 약 ${Math.round(it.headSec / 60.0)}분이라, 갈아탈 때 놓치면 오래 기다릴 수 있어요" }
    }

    /** 여유가 이보다 짧고(초) 배차가 이보다 길면(초) 빠듯한 환승으로 알림 */
    private const val TIGHT_S = 120
    private const val TIGHT_HEAD_S = 600
    /** 시각을 아는 갈아타는 차인데 여유가 2분도 안 되고, 놓치면 10분 넘게 기다리는 것. 없으면 null (웹 transitlive.js tightWait 와 같음) */
    fun tightWait(p: TripPlan): String? =
        p.legs.drop(1).filter { !it.train && (it.schedSec != null || it.live != null) && (it.waitSec ?: Int.MAX_VALUE) < TIGHT_S && it.headSec >= TIGHT_HEAD_S }.maxByOrNull { it.headSec }
            ?.let { "${it.routeNo} 갈아탈 시간이 빠듯해요. 놓치면 다음 차까지 약 ${Math.round(it.headSec / 60.0)}분이에요" }

    /** 받은 뒤 이만큼(초) 지나면 "n분 전 자료"를 붙임 (웹 transitlive.js STALE_SEC 과 같음) */
    const val STALE_S = 120

    /**
     * 실시간 문구: "3분 뒤 도착 · 2정거장 전 (실시간)", 갈아탈 차는 몇 시에 오는지도 (웹 transitlive.js waitText 와 같음).
     * 받은 뒤 지난 만큼 줄이고, 2분 넘게 지났으면 몇 분 전 자료인지 함께
     */
    private fun liveText(leg: TripLeg, l: LegLive, nowMs: Long): String {
        if (leg.gone) return "${TripWhen.clock(l.dep)}에 떠났어요 (실시간)"
        val gone = max(0L, (nowMs - l.at) / 1000).toInt(); val m = Math.floorDiv(l.sec - gone, 60)
        val soon = (if (l.guess && m >= 1) "약 " else "") + if (m < 1) "곧 도착" else "${m}분 뒤 도착"
        val head = if (l.later) "${TripWhen.clock(l.dep)}쯤 오는 ${if (leg.subway) "열차" else "버스"} · $soon" else soon
        if (l.depart != null) return "$head · 기점에서 ${OriginWait.departWhen(l.depart - gone, l.due)}"
        if (gone > STALE_S) return "$head (${gone / 60}분 전 실시간 자료)"
        return head + (l.prev?.takeIf { it > 0 }?.let { " · $it${if (leg.subway) "역" else "정거장"} 전" }.orEmpty()) + (if (l.express) " · 급행" else "") + (if (l.last) " · 막차" else "") +
            if (l.guess) " (실시간 열차 위치로 어림)" else " (실시간)"
    }
}
