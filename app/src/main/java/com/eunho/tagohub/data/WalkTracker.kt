package com.eunho.tagohub.data

import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** 한 번 갱신한 결과: [leftM] 남은 거리, [next] 다음에 할 일 한 줄, [speak] 지금 말할 것(없으면 null), [urgent] 앞 말을 끊고 말할지 */
data class WalkUpdate(val leftM: Double, val next: String, val speak: String?, val urgent: Boolean, val off: Boolean, val finished: Boolean)

/**
 * 도보 음성 안내: 걷는 선([path])을 따라가는 것을 GPS 위치로 지켜보다가 꺾는 곳 앞과 그 자리에서 한 번씩 알려 준다.
 * 꺾는 곳은 화면의 「가는 길 N단계」와 같은 [SubRide.turnPoints]. 위치는 휴대폰 안에서만 씀.
 */
class WalkTracker(private val path: List<LatLng>, private val destName: String) {
    private val kx = 111_320.0 * cos(Math.toRadians(path.firstOrNull()?.lat ?: 37.5))
    private val cum = DoubleArray(path.size).also { for (i in 1 until path.size) it[i] = it[i - 1] + dist(path[i - 1], path[i]) }
    val total: Double = cum.lastOrNull() ?: 0.0

    private class At(val m: Double, val turn: String, val after: Int, var told: Int = 0)
    /** 꺾는 곳: 길 처음부터의 거리와 방향, 꺾은 뒤 갈 거리 */
    private val turns: List<At> = SubRide.turnPoints(path).let { g ->
        g.mapIndexedNotNull { i, t -> t.turn?.let { At(t.s, it, ((g.getOrNull(i + 1)?.s ?: total) - t.s).roundToInt()) } }
    }

    private var progress = 0.0
    private var started = false
    private var offCount = 0
    private var off = false
    private var done = false
    /** 길로 돌아왔다고 볼 만한 위치가 이어진 수 */
    private var backCount = 0
    /** 가까운 앞뒤가 아니라 먼 앞쪽에 있다고 볼 만한 위치가 이어진 수 */
    private var jumpCount = 0

    private fun dist(a: LatLng, b: LatLng) = hypot((a.lat - b.lat) * 110_540.0, (a.lng - b.lng) * kx)

    /**
     * 선에서 가장 가까운 자리 (처음부터의 거리, 떨어진 거리). [from]~[to] m 사이만 보고, 있던 자리([progress])에서 멀수록 [fwd]·[back] 만큼 덜 고름:
     * 되돌아오는 길이나 나란한 골목에서 오차 때문에 건너뛰지 않게. 돌아가는 쪽이 더 무거워야 같은 길을 되돌아올 때 앞으로 감
     */
    private fun snap(p: LatLng, from: Double, to: Double, fwd: Double, back: Double, cap: Double = Double.MAX_VALUE): Pair<Double, Double>? {
        var best: Pair<Double, Double>? = null; var score = Double.MAX_VALUE
        for (i in 1 until path.size) {
            if (cum[i] < from || cum[i - 1] > to || cum[i] == cum[i - 1]) continue
            val a = path[i - 1]; val b = path[i]; val len = cum[i] - cum[i - 1]
            val dx = (b.lng - a.lng) * kx; val dy = (b.lat - a.lat) * 110_540.0
            val px = (p.lng - a.lng) * kx; val py = (p.lat - a.lat) * 110_540.0
            val t = ((px * dx + py * dy) / (dx * dx + dy * dy)).coerceIn(((from - cum[i - 1]) / len).coerceIn(0.0, 1.0), ((to - cum[i - 1]) / len).coerceIn(0.0, 1.0))
            val d = hypot(px - dx * t, py - dy * t); val s = cum[i - 1] + len * t
            val c = d + min(cap, max(0.0, s - progress - 5) * fwd + max(0.0, progress - s) * back)
            if (c < score) { score = c; best = s to d }
        }
        return best
    }

    /** 처음 위치: 길의 앞부분에 있으면 그곳 (돌아서 제자리로 오는 길의 끝으로 보지 않게), 아니면 길 전체에서 */
    private fun first(p: LatLng, limit: Double) =
        snap(p, 0.0, AHEAD_M, 0.1, 0.0)?.takeIf { it.second <= limit } ?: snap(p, 0.0, total, 0.1, 0.1, 15.0)

    fun start(): String = "${say(total)} 도보 안내를 시작할게요. 횡단보도와 신호는 알려 드리지 못하니 주위를 살피며 걸으세요."

    fun update(lat: Double, lng: Double, accuracyM: Double = 0.0): WalkUpdate {
        if (path.size < 2) return WalkUpdate(0.0, "", null, false, false, true)
        // 오차가 큰 위치로는 꺾으라고 하지 않음 (높은 건물 사이·실내)
        if (accuracyM > MAX_ACCURACY_M) return WalkUpdate(total - progress, if (off) OFF_TEXT else nextText(), null, false, off, done)
        val p = LatLng(lat, lng)
        val out = max(OFF_M, accuracyM + 20)
        // 벗어났다가 돌아온 것은 더 가까워야 인정 (길에서 40m 쯤 떨어져 나란히 걸을 때 두 말이 번갈아 나오지 않게)
        val limit = if (off) min(out - 10, max(BACK_IN_M, accuracyM + 10)) else out
        var near = when {
            !started -> first(p, limit)
            off -> snap(p, 0.0, total, 0.1, 0.1, 15.0)
            else -> snap(p, progress - BACK_M, progress + STEP_M, 0.25, 0.35)
        }
        // 가까운 앞뒤에서 멀면 앞쪽을 봄 (위치가 한참 끊겼거나 질러간 때). 이어서 그래야 건너뜀
        if (started && !off && (near == null || near.second > NEAR_M)) {
            val far = snap(p, progress, progress + AHEAD_M, 0.0, 0.0)
            if (far != null && far.second <= NEAR_M && far.second < (near?.second ?: Double.MAX_VALUE) - 5) { if (++jumpCount >= OFF_TIMES) { near = far; jumpCount = 0 } } else jumpCount = 0
        } else jumpCount = 0
        if (near == null || near.second > limit) {
            backCount = 0
            if (!off && ++offCount >= OFF_TIMES) {
                off = true
                return WalkUpdate(total - progress, OFF_TEXT, if (started) "길에서 벗어난 것 같아요. 지도를 확인해 주세요." else "출발지에서 떨어져 있어요. 표시된 길로 가 주세요.", true, true, false)
            }
            return WalkUpdate(total - progress, if (off) OFF_TEXT else nextText(), null, false, off, done)
        }
        if (off && ++backCount < BACK_TIMES) return WalkUpdate(total - progress, OFF_TEXT, null, false, true, done)
        val back = off
        offCount = 0; backCount = 0; off = false; started = true
        // 앞뒤로 떨리는 위치에 되돌아가지 않게: 길을 벗어났다 돌아온 때만 뒤로 감. 그때는 놓친 모퉁이도 다시 알림
        progress = if (back) near.first else max(progress, near.first)
        if (back) turns.forEach { if (it.m >= progress - PASSED_M) it.told = 0 }
        val left = total - progress
        if (!done && left <= ARRIVE_M) {
            done = true
            return WalkUpdate(left, "도착", "$destName 근처예요. 도보 안내를 마칠게요.", true, false, true)
        }
        // 지나간 꺾는 곳은 말하지 않음
        turns.forEach { if (it.m < progress - PASSED_M) it.told = 2 }
        val i = turns.indexOfFirst { it.told < 2 }
        val t = turns.getOrNull(i)
        val ahead = t?.let { it.m - progress }
        val speak = when {
            t == null || ahead == null -> null
            ahead <= NOW_M -> {
                t.told = 2
                // 바로 이어서 또 꺾으면 한 번에 말함 (앞 말이 끊기지 않게)
                val then = turns.getOrNull(i + 1)?.takeIf { it.m - t.m < CLOSE_M }
                if (then != null) { then.told = 2; "${t.turn}으로 꺾고 바로 ${then.turn}으로 꺾으세요." }
                else "${t.turn}으로 꺾으세요." + if (t.after >= 30) " 그다음 ${say(t.after.toDouble())} 걸어요." else ""
            }
            ahead <= SOON_M && t.told == 0 -> { t.told = 1; "${say(ahead)} 앞에서 ${t.turn}으로 꺾어요." }
            else -> null
        }
        return WalkUpdate(left, nextText(), if (back) "다시 길로 들어왔어요." + (speak?.let { " $it" } ?: "") else speak, ahead != null && ahead <= NOW_M && speak != null, false, done)
    }

    /** 화면·알림 한 줄. 꺾으라고 말한 뒤에도 그 모퉁이를 지날 때까지는 그것을 보여줌 */
    private fun nextText(): String {
        val t = turns.firstOrNull { it.m >= progress - 3 }
        return when {
            t == null -> "${destName}까지 ${SubRide.distText(total - progress)}"
            t.m - progress <= NOW_M -> "지금 ${t.turn}으로"
            else -> "${SubRide.distText(max(10.0, t.m - progress))} 앞 ${t.turn}"
        }
    }

    companion object {
        const val MAX_ACCURACY_M = 40.0
        private const val BACK_M = 40.0
        private const val AHEAD_M = 150.0
        /** 위치 한 번에 나아갈 수 있는 거리, 그 안에서 이보다 멀어지면 더 앞쪽도 봄 */
        private const val STEP_M = 30.0
        private const val NEAR_M = 25.0
        private const val OFF_M = 40.0
        /** 이만큼 이어서 벗어나야 알림 (한 번 튄 위치는 넘김) */
        private const val OFF_TIMES = 4
        /** 다시 길로 들어왔다고 보는 거리와 이어진 횟수 */
        private const val BACK_IN_M = 25.0
        private const val BACK_TIMES = 2
        private const val ARRIVE_M = 20.0
        private const val SOON_M = 40.0
        private const val NOW_M = 13.0
        private const val PASSED_M = 12.0
        /** 이 안에 또 꺾으면 한 번에 말함 */
        private const val CLOSE_M = 25.0
        const val OFF_TEXT = "길에서 벗어났어요"

        /** 말로 읽는 거리: "30미터", "1.2킬로미터" */
        fun say(m: Double): String = if (m >= 1000) "%.1f킬로미터".format(m / 1000).replace(".0킬", "킬") else "${max(1, (m / 10).roundToInt()) * 10}미터"
    }
}
