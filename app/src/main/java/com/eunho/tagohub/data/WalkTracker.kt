package com.eunho.tagohub.data

import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt

/** 한 번 갱신한 결과: [leftM] 남은 거리, [next] 다음에 할 일 한 줄, [speak] 지금 말할 것(없으면 null), [urgent] 앞 말을 끊고 말할지 */
data class WalkUpdate(val leftM: Double, val next: String, val speak: String?, val urgent: Boolean, val off: Boolean, val finished: Boolean)

/**
 * 도보 음성 안내: 걷는 선([path])을 따라가는 것을 GPS 위치로 지켜보다가 꺾는 곳 앞과 그 자리에서 한 번씩 알려 준다.
 * 꺾는 곳은 화면의 「가는 길 N단계」와 같은 [SubRide.walkGuide]. 위치는 휴대폰 안에서만 씀.
 */
class WalkTracker(private val path: List<LatLng>, private val destName: String) {
    private val kx = 111_320.0 * cos(Math.toRadians(path.firstOrNull()?.lat ?: 37.5))
    private val cum = DoubleArray(path.size).also { for (i in 1 until path.size) it[i] = it[i - 1] + dist(path[i - 1], path[i]) }
    val total: Double = cum.lastOrNull() ?: 0.0

    private class At(val m: Double, val turn: String, val after: Int, var told: Int = 0)
    /** 꺾는 곳: 길 처음부터의 거리와 방향, 꺾은 뒤 갈 거리 */
    private val turns: List<At> = SubRide.walkGuide(path).let { g ->
        var m = 0.0
        g.mapIndexedNotNull { i, t -> val at = m; m += t.m; if (i == 0 || t.turn == null) null else At(at, t.turn, t.m) }
    }

    private var progress = 0.0
    private var started = false
    private var offCount = 0
    private var off = false
    private var done = false

    private fun dist(a: LatLng, b: LatLng) = hypot((a.lat - b.lat) * 110_540.0, (a.lng - b.lng) * kx)

    /** 선에서 가장 가까운 자리 (처음부터의 거리, 떨어진 거리). [from]~[to] m 사이만 봄: 같은 길을 되돌아오는 경로에서 건너뛰지 않게 */
    private fun snap(p: LatLng, from: Double, to: Double): Pair<Double, Double>? {
        var best: Pair<Double, Double>? = null
        for (i in 1 until path.size) {
            if (cum[i] < from || cum[i - 1] > to) continue
            val a = path[i - 1]; val b = path[i]
            val dx = (b.lng - a.lng) * kx; val dy = (b.lat - a.lat) * 110_540.0; val l2 = dx * dx + dy * dy
            val px = (p.lng - a.lng) * kx; val py = (p.lat - a.lat) * 110_540.0
            val t = if (l2 == 0.0) 0.0 else ((px * dx + py * dy) / l2).coerceIn(0.0, 1.0)
            val d = hypot(px - dx * t, py - dy * t)
            if (best == null || d < best.second) best = cum[i - 1] + (cum[i] - cum[i - 1]) * t to d
        }
        return best
    }

    fun start(): String = "${say(total)} 도보 안내를 시작할게요. 횡단보도와 신호는 알려 드리지 못하니 주위를 살피며 걸으세요."

    fun update(lat: Double, lng: Double, accuracyM: Double = 0.0): WalkUpdate {
        if (path.size < 2) return WalkUpdate(0.0, "", null, false, false, true)
        // 오차가 큰 위치로는 꺾으라고 하지 않음 (높은 건물 사이·실내)
        if (accuracyM > MAX_ACCURACY_M) return WalkUpdate(total - progress, nextText(), null, false, off, done)
        val p = LatLng(lat, lng)
        val near = if (started && !off) snap(p, progress - BACK_M, progress + AHEAD_M) else snap(p, 0.0, total)
        val limit = max(OFF_M, accuracyM + 20)
        if (near == null || near.second > limit) {
            if (!off && ++offCount >= OFF_TIMES) {
                off = true
                return WalkUpdate(total - progress, OFF_TEXT, if (started) "길에서 벗어난 것 같아요. 지도를 확인해 주세요." else "출발지에서 떨어져 있어요. 표시된 길로 가 주세요.", true, true, false)
            }
            return WalkUpdate(total - progress, if (off) OFF_TEXT else nextText(), null, false, off, done)
        }
        val back = off
        offCount = 0; off = false; started = true
        // 앞뒤로 떨리는 위치에 되돌아가지 않게: 길을 벗어났다 돌아온 때만 뒤로 감
        progress = if (back) near.first else max(progress, near.first)
        val left = total - progress
        if (!done && left <= ARRIVE_M) {
            done = true
            return WalkUpdate(left, "도착", "$destName 근처예요. 도보 안내를 마칠게요.", true, false, true)
        }
        // 지나간 꺾는 곳은 말하지 않음
        turns.forEach { if (it.m < progress - PASSED_M) it.told = 2 }
        val t = turns.firstOrNull { it.told < 2 }
        val ahead = t?.let { it.m - progress }
        val speak = when {
            t == null || ahead == null -> null
            ahead <= NOW_M -> { t.told = 2; "${t.turn}으로 꺾으세요." + if (t.after >= 30) " 그다음 ${say(t.after.toDouble())} 걸어요." else "" }
            ahead <= SOON_M && t.told == 0 -> { t.told = 1; "${say(ahead)} 앞에서 ${t.turn}으로 꺾어요." }
            else -> null
        }
        return WalkUpdate(left, nextText(), speak ?: if (back) "다시 길로 들어왔어요." else null, ahead != null && ahead <= NOW_M && speak != null, false, done)
    }

    private fun nextText(): String {
        val t = turns.firstOrNull { it.told < 2 && it.m >= progress - PASSED_M }
        return if (t == null) "${destName}까지 ${SubRide.distText(total - progress)}" else "${SubRide.distText(max(10.0, t.m - progress))} 앞 ${t.turn}"
    }

    companion object {
        const val MAX_ACCURACY_M = 40.0
        private const val BACK_M = 40.0
        private const val AHEAD_M = 150.0
        private const val OFF_M = 40.0
        /** 이만큼 이어서 벗어나야 알림 (한 번 튄 위치는 넘김) */
        private const val OFF_TIMES = 4
        private const val ARRIVE_M = 20.0
        private const val SOON_M = 40.0
        private const val NOW_M = 13.0
        private const val PASSED_M = 12.0
        const val OFF_TEXT = "길에서 벗어났어요"

        /** 말로 읽는 거리: "30미터", "1.2킬로미터" */
        fun say(m: Double): String = if (m >= 1000) "%.1f킬로미터".format(m / 1000).replace(".0킬", "킬") else "${max(1, (m / 10).roundToInt()) * 10}미터"
    }
}
