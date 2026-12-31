package com.eunho.tagohub.data

import kotlin.math.ceil
import kotlin.math.max

/**
 * 대중교통 경로 견주기: 무엇으로 맞춘 시간인지(실시간·시간표·배차 어림), 기다림에 따른 시간 범위, 줄 세우기.
 * 웹 site/js/transitpick.js 와 같은 규칙 (2026-12-22)
 */
object TransitPick {
    enum class Basis(val label: String, val help: String) {
        Live("실시간 반영", "지금 오는 버스·지하철의 실시간 도착으로 맞췄고, 새 도착 정보가 올 때마다 다시 계산해요."),
        Sched("시간표 기준", "기다리는 시간을 시간표로 맞췄어요. 실제 지연은 들어 있지 않아요."),
        Mix("일부 어림", "실시간이나 시간표를 아는 탈것만 맞췄고, 나머지 기다림은 배차 간격으로 어림했어요."),
        Guess("배차로 어림", "실제 출발 시각을 몰라 기다림을 배차 간격의 절반으로 어림했어요. 출발 시각이 아니에요."),
    }

    private fun known(p: TripPlan, i: Int) = p.legs[i].let { it.schedSec != null || it.live != null }

    fun basisOf(p: TripPlan): Basis {
        val ok = p.legs.indices.count { known(p, it) }
        return when {
            ok == 0 -> Basis.Guess
            ok < p.legs.size -> Basis.Mix
            p.legs.any { it.live != null && it.live.depart == null } -> Basis.Live
            else -> Basis.Sched
        }
    }

    /**
     * 어림한 기다림 때문에 달라질 수 있는 시간 (빠르면, 늦으면) 분. 어림이 없거나 3분도 차이 나지 않으면 null.
     * 배차를 모르면 어림한 만큼 더 기다릴 수 있다고 봄. 길 막힘은 들어 있지 않음
     */
    fun rangeOf(p: TripPlan): Pair<Int, Int>? {
        var lo = p.minutes * 60; var hi = lo
        p.legs.forEachIndexed { i, l ->
            if (known(p, i)) return@forEachIndexed
            val w = l.waitSec ?: return null
            lo -= w
            hi += if (l.headSec > 0) max(0, l.headSec - w) else w
        }
        val a = max(1, ceil(lo / 60.0).toInt()); val b = ceil(hi / 60.0).toInt()
        return if (b - a < 3) null else a to b
    }

    fun rangeText(p: TripPlan): String? = rangeOf(p)?.let { (a, b) -> "$a~${b}분" }

    private fun kstDay(ms: Long) = Math.floorDiv(ms + 9 * 3_600_000L, 86_400_000L)
    /** 오늘 떠나고 기차를 타는 경로인지: 오늘 직접 고친 지연이 걸림 (웹 transitpick.js trainToday 와 같음) */
    fun trainToday(p: TripPlan, nowMs: Long = System.currentTimeMillis()): Boolean = p.legs.any { it.train } && kstDay(p.leaveAt ?: p.t0 ?: nowMs) == kstDay(nowMs)
    /** 이 경로가 타는 열차 번호들 ("KTX 101" → "101") */
    fun trainNos(p: TripPlan): List<String> = p.legs.filter { it.train }.map { it.routeNo.substringAfterLast(' ') }
    /** 고친 지연 {번호: {역: 분}} 이 달라진 열차 번호들 */
    fun changedLates(a: Map<String, Map<String, Int>>, b: Map<String, Map<String, Int>>): Set<String> = (a.keys + b.keys).filter { a[it] != b[it] }.toSet()

    enum class Sort(val label: String, val desc: String) {
        Fast("최단시간", "가장 빨리 도착하는 순서"),
        LessWalk("최소도보", "걷는 시간이 짧은 순서"),
        LessTransfer("최소환승", "갈아타는 횟수가 적은 순서"),
        Cheap("최저요금", "요금이 싼 순서 (어른 교통카드·기차 일반실, 어림)"),
    }

    private fun by(sort: Sort): (TripPlan) -> Int = when (sort) {
        Sort.Fast -> { _ -> 0 }
        Sort.LessWalk -> { p -> p.walkMinutes }
        Sort.LessTransfer -> { p -> p.legs.size }
        Sort.Cheap -> { p -> TrainFare.cost(p).all ?: Int.MAX_VALUE }   // 요금을 모르면 맨 뒤
    }

    /** 줄 세우기. 같으면 빠른 것 먼저 */
    fun sorted(plans: List<TripPlan>, sort: Sort): List<TripPlan> = plans.sortedWith(compareBy(by(sort)).thenBy { it.minutes })

    /** 견줘서 가장 나은 점. 모두 같은 것은 붙이지 않음 (예: 다 환승 1번). 요금을 모르는 경로가 있으면 가장 싸다고 하지 않음 */
    fun bestTags(plans: List<TripPlan>): List<List<String>> {
        val out = plans.map { ArrayList<String>() }
        if (plans.size < 2) return out
        val kinds = listOf<Pair<(TripPlan) -> Int, String>>({ p: TripPlan -> p.minutes } to "가장 빨라요", by(Sort.LessTransfer) to "환승이 가장 적어요",
            by(Sort.LessWalk) to "가장 적게 걸어요", by(Sort.Cheap) to "가장 싸요")
        for ((f, label) in kinds) {
            val v = plans.map(f); val best = v.min()
            if (v.any { it == Int.MAX_VALUE } || v.all { it == best }) continue
            v.forEachIndexed { i, x -> if (x == best) out[i] += label }
        }
        return out
    }
}
