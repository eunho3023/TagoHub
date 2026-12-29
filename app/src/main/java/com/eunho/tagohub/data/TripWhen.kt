package com.eunho.tagohub.data

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.max
import kotlin.math.min

/**
 * 길찾기 출발·도착 시각: 고른 시각에 출발([Kind.Depart]) · 고른 시각까지 도착([Kind.Arrive]). 지금 출발은 null (2026-12-29 사용자).
 * 웹 site/js/tripwhen.js 와 같은 규칙. [at] 은 밀리초, 날짜와 글은 모두 한국 시각
 */
data class TripWhen(val kind: Kind, val at: Long) {
    enum class Kind(val label: String, val ask: String) { Depart("나중에 출발", "언제 출발하나요?"), Arrive("도착 시각", "언제까지 도착해야 하나요?") }

    /** 고른 시각이 1분 넘게 지났는지 */
    fun past(now: Long = System.currentTimeMillis()) = at < now - MIN

    /** 언제 나가 언제 닿는지. late: 지금 나가도 늦음 */
    data class Span(val leave: Long, val arrive: Long, val late: Boolean = false)

    /** 걸리는 시간(초)을 알 때 (자동차·도보·자전거) */
    fun span(sec: Int, now: Long = System.currentTimeMillis()): Span {
        if (kind == Kind.Depart) return Span(at, at + sec * 1000L)
        val leave = Math.floorDiv(at - sec * 1000L, MIN) * MIN
        return if (leave < now - MIN) Span(now, now + sec * 1000L, true) else Span(leave, leave + sec * 1000L)
    }

    /** 찾은 경로 하나와, 그 시간표의 날(0시) */
    class Found(val plan: TripPlan, val day: Long, val trains: TransitRouter.Timetable?)

    /**
     * 경로마다 떠날 때([TripPlan.leaveAt])를 고른 시각에 맞춤. 탈 차가 없거나 늦는 경로는 뺌.
     * 도착 시각이면 그때까지 닿는 가장 늦은 출발로, 기차 경로는 그 앞 기차도 두 편까지 (웹 places.js fitWhen 과 같음)
     */
    fun fit(list: List<Found>, times: (Found, TripLeg) -> List<Int>?, now: Long = System.currentTimeMillis()): List<TripPlan> {
        fun one(f: Found, till: Long): TripPlan? {
            val p = f.plan
            fun at(s: Long) = TransitLive.retime(p, daySec(s, f.day), { times(f, it) }, f.trains)
            if (kind == Kind.Depart) return at(this.at)?.copy(leaveAt = this.at)
            val still = p.legs.sumOf { it.waitSec ?: 0 }
            val s = latestStart({ x -> at(x)?.let { it.minutes * 60 } }, max(60, ((p.minutes * 60 - still) * 0.6).toInt()), till, f.day, now) ?: return null
            return at(s)?.copy(leaveAt = s)
        }
        val cost: (TripPlan) -> Long = if (kind == Kind.Depart) { p -> p.minutes * 60L + 300 * (p.legs.size - 1) } else { p -> (at - p.leaveAt!!) / 1000 + 300 * (p.legs.size - 1) }
        val ok = list.mapNotNull { f -> one(f, at)?.let { f to it } }.sortedBy { cost(it.second) }.toMutableList()
        if (kind == Kind.Arrive) ok.firstOrNull { (_, p) -> p.legs.any { it.train } }?.let { (f, p) ->
            var last = p
            repeat(2) { last = one(f, last.arriveAt!! - MIN) ?: return@let; ok += f to last }
        }
        return RailRouter.dropSame(ok.map { it.second }.sortedBy(cost), RailRouter::rideKey)
    }

    companion object {
        private val ZONE: ZoneId = ZoneId.of("Asia/Seoul")
        private const val MIN = 60_000L
        private const val DAY = 86_400_000L
        /** 고를 수 있는 가장 먼 날 */
        const val MAX_DAYS = 30
        private const val LOOK_BACK = 5 * 3_600_000L
        private const val STEP = 10

        fun date(ms: Long): LocalDate = Instant.ofEpochMilli(ms).atZone(ZONE).toLocalDate()
        fun ms(date: LocalDate, minute: Int): Long = date.atStartOfDay(ZONE).toInstant().toEpochMilli() + minute * MIN
        fun dayStart(ms: Long): Long = ms(date(ms), 0)
        fun daySec(ms: Long, day: Long = dayStart(ms)): Int = ((ms - day) / 1000).toInt()

        /** 고를 수 없는 까닭 (고를 수 있으면 null) */
        fun error(at: Long, now: Long = System.currentTimeMillis()): String? = when {
            at < now - MIN -> "이미 지난 시각이에요. 지금보다 뒤로 골라 주세요"
            at > now + MAX_DAYS * DAY -> "${MAX_DAYS}일 안의 시각만 고를 수 있어요"
            else -> null
        }

        fun clock(ms: Long): String = daySec(ms).let { "%02d:%02d".format(it / 3600, it / 60 % 60) }
        /** 오늘 · 내일 · 모레 · 1월 3일(토) */
        fun dayText(date: LocalDate, today: LocalDate): String = when (val n = date.toEpochDay() - today.toEpochDay()) {
            0L -> "오늘"; 1L -> "내일"; 2L -> "모레"
            else -> "${date.monthValue}월 ${date.dayOfMonth}일(${"월화수목금토일"[date.dayOfWeek.value - 1]})"
        }
        private fun dayText(ms: Long, now: Long) = dayText(date(ms), date(now))

        /** 단추 글: "지금 출발" · "오늘 14:30 출발" · "내일 09:00까지 도착" */
        fun text(w: TripWhen?, now: Long = System.currentTimeMillis()): String =
            if (w == null) "지금 출발" else "${dayText(w.at, now)} ${clock(w.at)}" + if (w.kind == Kind.Arrive) "까지 도착" else " 출발"

        /** "08:12 출발 → 08:57 도착" (어림이면 "쯤", 날이 다르면 날짜도) */
        fun spanText(leave: Long, arrive: Long, rough: Boolean, now: Long = System.currentTimeMillis()): String =
            (if (date(leave) == date(now)) "" else dayText(leave, now) + " ") + clock(leave) + " 출발 → " +
                (if (date(leave) == date(arrive)) "" else dayText(arrive, now) + " ") + clock(arrive) + (if (rough) "쯤" else "") + " 도착"

        /** 지금 도로 속도를 써도 되는 때인지: 30분 안에 떠날 때만. [sec]: 걸리는 시간 (도착 시각이면 그만큼 앞서 떠남) */
        fun nearNow(w: TripWhen?, sec: Int = 0, now: Long = System.currentTimeMillis()): Boolean =
            w == null || w.at - (if (w.kind == Kind.Arrive) sec * 1000L else 0L) - now <= 30 * MIN

        /** 도착 시각으로 찾을 때 처음 어림하는 걸리는 시간(초) */
        fun guessSec(km: Double): Int = (1500 + min(km, 30.0) / 15 * 3600 + max(0.0, km - 30) / 60 * 3600).toInt()

        /**
         * [target] 까지 닿으려면 가장 늦게 언제 떠나면 되는지 (밀리초, 분 단위). 없으면 null.
         * total: 떠나는 때 → 걸리는 초 (탈 차가 없으면 null), minSec: 아무리 빨라도 걸리는 초.
         * 늦게 떠나면 늦게 닿으므로 10분씩 앞으로 훑다가, 되는 때를 찾으면 그 뒤 10분을 1분씩 봄
         */
        fun latestStart(total: (Long) -> Int?, minSec: Int, target: Long, day: Long, now: Long = System.currentTimeMillis()): Long? {
            val hi = Math.floorDiv(min(target - minSec * 1000L, day + DAY - MIN), MIN) * MIN
            val lo = maxOf(day, Math.floorDiv(now, MIN) * MIN, hi - LOOK_BACK)
            if (hi < lo) return null
            fun ok(s: Long) = total(s)?.let { s + it * 1000L <= target } == true
            var s = hi
            while (true) {
                if (ok(s)) { for (k in STEP - 1 downTo 1) if (s + k * MIN <= hi && ok(s + k * MIN)) return s + k * MIN; return s }
                if (s == lo) return null
                s = max(lo, s - STEP * MIN)
            }
        }
    }
}
