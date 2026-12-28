package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * 자동차 길의 고속도로 통행료 어림 (앱 파일 car_tolls.json, pipeline/build_tolls.mjs). 계산은 이 기기 안에서만 함.
 * 지난 요금소를 도로 링크로 알아내, 들어간 곳~나온 곳의 요금을 한국도로공사 표에서 찾음. 웹 cartoll.js 와 같은 규칙.
 * 표의 길과 우리 길의 거리가 다르면 지나친 나들목에서 나눠 거리가 맞는 요금끼리 잇고, 그래도 안 맞으면 모른다고 함(null).
 * 표에 없는 유료도로(도시 터널 등)는 따로 있다고만 알림([Fare.more])
 */
object CarToll {
    data class Fare(val won: Int, val more: Boolean)
    /** [more]: 표의 거리가 요금소 자리보다 더 긴 km. [cut]: 지나칠 때 요금을 나눠도 되는 곳 (민자도로 위가 아님). [edge]: 요금소가 아니라 민자도로가 시작하는 분기점 (나누는 데만 씀) */
    internal class Gate(val name: String, val open: Int, val more: Double, val cut: Boolean = false, val edge: Boolean = false)
    /** [on]·[off]: 요금소가 있는 연결로가 끝나는 곳·시작하는 곳. 표의 거리는 본선만 잰 것이라 들어간 연결로와 나온 연결로를 빼고 견줌 */
    internal class Pass(val gate: Int, val at: Double, val on: Double = at, val off: Double = at)
    /** [by]: 지나친 나들목 */
    internal class Run(val from: Double, var to: Double, val first: Int, var last: Int, val gates: MutableList<Pass> = ArrayList(), var by: List<Pass> = emptyList()) {
        /** 요금소 → 지나간 끝 자리 */
        val seen = HashMap<Int, Double>()
    }

    private const val C64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"
    /** 이보다 짧은 무료 틈은 같은 유료 구간 (분기점·나들목 링크) */
    private const val GAP_M = 3000.0
    /** 요금소 앞뒤 유료 구간이 이보다 길면 표에 없는 요금소가 더 있을 수 있음 */
    private const val EDGE_M = 15000.0
    /** 개방식 요금소와 옆 요금소 사이가 이보다 길어도 마찬가지 (수도권제1순환선 북쪽 민자 구간 등) */
    private const val BETWEEN_M = 25000.0
    /** 도로공사 구간의 기본요금: 한 번만 내므로, 나눠 더할 때마다 뺌 */
    private const val BASE_WON = 900
    /** 나눌 수 있는 가장 짧은 토막. 민자도로 경계에서 바로 옆 요금소까지는 더 짧아도 됨 */
    private const val PIECE_M = 4000.0
    private const val TAIL_M = 1000.0
    /** 요금소를 찾아 유료 구간 밖으로 더 보는 거리 (고속도로가 이어질 때만) */
    private const val BEYOND_M = 8000.0
    /** 유료 고속도로가 시내 도로로 바로 이어질 때, 끝에서 이만큼 안의 나들목을 마지막 요금소로 봄 (울산 등) */
    private const val LAST_M = 3000.0

    /** [join]: 나들목의 연결로가 본선에 붙는 곳(노드) */
    internal class Table(val gates: List<Gate>, val at: Map<String, List<Int>>, val join: Map<Long, List<Int>>, private val nobase: Set<String>, private val fare: String) {
        /** 그 요금에 도로공사 기본요금이 들어 있나 */
        fun base(i: Int, j: Int) = "${min(i, j)}-${max(i, j)}" !in nobase
        private fun num(o: Int) = C64.indexOf(fare[o]) * 64 + C64.indexOf(fare[o + 1])
        /** 두 요금소 사이 (원, km). 없으면 null */
        fun pair(i: Int, j: Int): Pair<Int, Int>? {
            val a = min(i, j); val b = max(i, j)
            if (a == b) return null
            val o = 4 * (a * gates.size - a * (a + 1) / 2 + (b - a - 1))
            val won = num(o) * 100
            return if (won > 0) won to num(o + 2) else null
        }
    }

    internal fun parse(text: String?): Table? = runCatching {
        val d = MiniJson.parse(text ?: return null) as Map<*, *>
        val rows = (d["gates"] as List<*>).map { it as List<*> }
        val at = HashMap<String, MutableList<Int>>()
        val join = HashMap<Long, MutableList<Int>>()
        fun nodes(r: List<*>) = r.getOrNull(4)?.toString()?.split(" ")?.mapNotNull { it.toLongOrNull() }.orEmpty()
        rows.forEachIndexed { i, r ->
            r[2].toString().split(" ").forEach { at.getOrPut(it) { ArrayList() }.add(i) }
            nodes(r).forEach { join.getOrPut(it) { ArrayList() }.add(i) }
        }
        Table(rows.map {
            val own = it.getOrNull(5)?.toString()?.toDoubleOrNull()?.toInt() ?: 0
            Gate(it[0].toString(), it[1].toString().toDouble().toInt(), it.getOrNull(3)?.toString()?.toDoubleOrNull() ?: 0.0, nodes(it).isNotEmpty() && own != 1, own == 2)
        }, at, join, d["nobase"]?.toString().orEmpty().split(" ").toSet(), d["fare"].toString())
    }.getOrNull()

    internal fun runs(t: Table, parts: List<DrivePart>): List<Run> {
        val out = ArrayList<Run>()
        val n = parts.size
        val on = DoubleArray(n); val off = DoubleArray(n)
        fun ramp(k: Int) = parts.getOrNull(k)?.ramp == true
        var at = 0.0
        for (k in 0 until n) { off[k] = if (ramp(k) && ramp(k - 1)) off[k - 1] else at; at += parts[k].m }
        for (k in n - 1 downTo 0) { on[k] = if (ramp(k) && ramp(k + 1)) on[k + 1] else at; at -= parts[k].m }
        var street = -1.0   // 마지막으로 일반 도로를 달린 자리
        at = 0.0
        parts.forEachIndexed { k, p ->
            if (!p.toll && !p.ramp) street = at
            if (p.toll) {
                var run = out.lastOrNull()
                if (run == null || at - run.to > GAP_M) { run = Run(at, at, k, k); out += run }
                run.to = at + p.m
                run.last = k
                val mid = at + p.m / 2
                val here = t.at["${p.a}-${p.b}"].orEmpty()
                // 일반 도로로 나왔다가 같은 요금소를 다시 지나면 나갔다가 다시 들어온 것: 요금도 두 번이라 구간을 나눔
                val from = run
                if (here.any { i -> from.seen[i]?.let { street >= it } == true }) {
                    run.to = at
                    run.last = k - 1
                    run = Run(at, at + p.m, k, k)
                    out += run
                }
                for (i in here) run.seen[i] = at + p.m
                for (i in here) if (run.gates.none { it.gate == i })
                    run.gates += Pass(i, mid, if (p.ramp) on[k] else mid, if (p.ramp) off[k] else mid)
            }
            at += p.m
        }
        for (r in out) ends(t, parts, r)
        return out
    }

    /** 지나친 나들목([Run.by])을 찾고, 요금소 링크를 못 알아본 첫 나들목·마지막 나들목을 연결로가 본선에 붙는 곳으로 알아냄 */
    private fun ends(t: Table, parts: List<DrivePart>, run: Run) {
        fun ramp(k: Int) = parts.getOrNull(k)?.ramp == true
        val seen = LinkedHashMap<Int, MutableList<Double>>()
        val main = ArrayList<Pair<Int, Double>>()
        var at = run.from
        for (k in run.first..run.last) {
            val p = parts[k]
            if (!p.ramp && p.toll) main += k to at
            if (!p.ramp || !ramp(k - 1)) t.join[p.a].orEmpty().forEach { seen.getOrPut(it) { ArrayList() }.add(at) }
            at += p.m
        }
        run.by = seen.map { (i, x) -> Pass(i, x.average()) }.sortedBy { it.at }
        if (main.isEmpty()) return
        val (k0, s0) = main.first()
        val (k1, s1) = main.last()
        val end = s1 + parts[k1].m
        val g = run.gates
        fun put(i: Int, x: Double, front: Boolean) { if (g.none { it.gate == i }) g.add(if (front) 0 else g.size, Pass(i, x)) }
        // 분기점부터 요금소까지는 요금소 없이 타고 내릴 수 있어 무료로 표시된 곳이 있음: 고속도로로 이어지면 그 요금소도 봄
        fun beyond(k: Int, step: Int, from: Double) {
            var far = 0.0
            var q = k + step
            while (q in parts.indices && !parts[q].toll && far < BEYOND_M && (parts[q].ramp || "고속도로" in parts[q].name)) {
                val p = parts[q]
                val got = t.join[if (step > 0) p.b else p.a].orEmpty().filter { !t.gates[it].edge && t.gates[it].open == 0 }
                far += p.m
                if (got.size == 1 && !p.ramp && ramp(q + step) && g.none { it.gate == got[0] }) return put(got[0], from + step * far, step < 0)
                q += step
            }
        }
        if (g.none { it.at <= s0 } && !parts[k0].ramp) beyond(run.first, -1, run.from)
        if (g.none { it.at >= end } && !parts[k1].ramp) beyond(run.last, 1, run.to)
        fun only(node: Long) = t.join[node].orEmpty().filter { !t.gates[it].edge }.singleOrNull()
        if (g.none { it.at <= s0 }) only(parts[k0].a)?.let { put(it, s0, true) }
        if (g.none { it.at >= end }) only(parts[k1].b)?.let { put(it, end, false) }
        fun last(x: Double, front: Boolean) {
            if (g.any { abs(it.at - x) <= LAST_M }) return
            val got = run.by.filter { b -> abs(b.at - x) <= LAST_M && !t.gates[b.gate].edge && t.gates[b.gate].open == 0 && g.none { it.gate == b.gate } }
            (if (front) got.firstOrNull() else got.lastOrNull())?.let { put(it.gate, it.at, front) }
        }
        fun street(k: Int) = parts.getOrNull(k)?.let { !it.ramp && !it.toll } == true
        if (street(k0 - 1) && g.none { it.at <= s0 }) last(s0, true)
        if (street(k1 + 1) && g.none { it.at >= end }) last(end, false)
    }

    private fun same(km: Double, ours: Double) = abs(km - ours) <= 1.5 + 0.02 * km

    private class Cut(val n: Int, val won: Int, val km: Double, val base: Boolean)

    /** 들어간 곳 [a] ~ 나온 곳 [b] 의 요금. 표의 거리가 다르면 지나친 나들목에서 가장 적게 나눠, 토막마다 그리고 모두 더한 거리가 맞는 것 */
    private fun between(t: Table, a: Pass, b: Pass, by: List<Pass>): Int? {
        val from = a.on - 1000 * t.gates[a.gate].more
        val to = b.off + 1000 * t.gates[b.gate].more
        val all = (to - from) / 1000
        // 표가 연결로까지 잰 곳도 있어, 본선만 잰 거리와 요금소 사이 거리 가운데 어느 쪽에 맞아도 됨
        val wide = all + (a.on - a.at + b.at - b.off) / 1000
        t.pair(a.gate, b.gate)?.let { val km = it.second.toDouble(); if (same(km, all) || same(km, wide)) return it.first }
        val p = listOf(Pass(a.gate, from)) + by.filter { t.gates[it.gate].cut && it.gate != a.gate && it.gate != b.gate && it.at > a.on && it.at < b.off } + Pass(b.gate, to)
        val z = p.lastIndex
        val best = arrayOfNulls<Cut>(p.size)
        best[0] = Cut(0, 0, 0.0, false)
        for (j in 1..z) for (k in 0 until j) {
            val c = best[k] ?: continue
            val d = p[j].at - p[k].at
            if (d < (if (t.gates[p[k].gate].edge || t.gates[p[j].gate].edge) TAIL_M else PIECE_M) || (k == 0 && j == z)) continue
            val f = t.pair(p[k].gate, p[j].gate) ?: continue
            if (!same(f.second.toDouble(), d / 1000)) continue
            val base = t.base(p[k].gate, p[j].gate)
            val got = Cut(c.n + 1, c.won + f.first - (if (base && c.base) BASE_WON else 0), c.km + f.second, base || c.base)
            fun miss(o: Cut) = abs(o.km - (p[j].at - from) / 1000)
            val x = best[j]
            if (x == null || got.n < x.n || (got.n == x.n && miss(got) < miss(x))) best[j] = got
        }
        return best[z]?.takeIf { same(it.km, all) }?.won
    }

    /** 유료 구간 하나의 요금. 표에 있는 요금소를 안 지나면 0, 지나는데 요금을 모르면 null */
    internal fun runFare(t: Table, run: Run): Int? {
        val g = run.gates
        // best[k] = k 번째 요금소부터 끝까지. 개방식은 혼자, 폐쇄식은 들어간 곳~나온 곳 (사이의 폐쇄식 요금소는 지나친 것)
        val best = arrayOfNulls<Int>(g.size + 1)
        best[g.size] = 0
        for (k in g.indices.reversed()) {
            val x = t.gates[g[k].gate]
            if (x.open > 0) { best[k] = best[k + 1]?.plus(x.open); continue }
            for (j in g.lastIndex downTo k + 1) {
                // 두 짝 사이에 요금을 모르는 유료 구간이 길게 남으면 안 됨
                if (j < g.lastIndex && t.gates[g[j + 1].gate].open == 0 && g[j + 1].at - g[j].at > EDGE_M) continue
                val rest = best[j + 1] ?: continue
                if ((k + 1..j).any { t.gates[g[it].gate].open > 0 }) continue
                val f = between(t, g[k], g[j], run.by) ?: continue
                best[k] = f + rest
                break
            }
        }
        return best[0]
    }

    /** 들어가거나 나온 요금소를 모르나: 폐쇄식 요금소 바깥으로 유료 구간이 길거나, 길이 고속도로 위(휴게소 등)에서 시작하거나([head]) 끝남([tail]) */
    private fun inside(t: Table, r: Run, head: Boolean, tail: Boolean): Boolean {
        val a = r.gates.firstOrNull() ?: return false
        val z = r.gates.last()
        fun far(g: Pass, m: Double, cut: Boolean) = t.gates[g.gate].open == 0 && m > (if (cut) LAST_M else EDGE_M)
        return far(a, a.at - r.from, head) || far(z, r.to - z.at, tail)
    }

    /** 요금을 모르는 구간이 있거나 아는 요금이 없으면 null */
    internal fun fare(t: Table, parts: List<DrivePart>): Fare? {
        var won = 0; var more = false
        for (r in runs(t, parts)) {
            won += runFare(t, r) ?: return null
            if (inside(t, r, r.first == 0, r.last == parts.lastIndex)) return null
            if (r.gates.isEmpty() || r.gates.first().at - r.from > EDGE_M || r.to - r.gates.last().at > EDGE_M ||
                r.gates.zipWithNext().any { (a, b) -> b.at - a.at > BETWEEN_M && (t.gates[a.gate].open > 0 || t.gates[b.gate].open > 0) }) more = true
        }
        return if (won > 0) Fare(won, more) else null
    }

    private var stamp: String? = null
    private var table: Table? = null

    @Synchronized
    private fun load(): Table? {
        val s = AssetText.stamp(FILE)
        if (s != stamp) { table = parse(AssetText.read(FILE)); stamp = s }
        return table
    }

    /** 구간(경유지)마다 셈해 더함. 유료도로를 지나는데 모르는 구간이 있으면 null */
    fun of(legs: List<DriveRoute>): Fare? {
        if (legs.none { it.tollRoad == true } || legs.any { it.tollRoad == null }) return null
        val t = load() ?: return null
        val got = legs.filter { it.tollRoad == true }.map { fare(t, it.parts) ?: return null }
        return Fare(got.sumOf { it.won }, got.any { it.more })
    }

    fun text(f: Fare): String = "통행료 약 ${"%,d".format(f.won)}원" + if (f.more) " + 다른 유료도로" else ""

    fun note(f: Fare): String = "통행료는 한국도로공사 요금표의 승용차(1종) 정상 요금이에요. 경차·전기차·출퇴근·주말 할인과 할증은 넣지 않아 실제와 다를 수 있어요." +
        if (f.more) " 터널·다리처럼 요금표에 없는 유료도로 요금은 따로 내요." else ""

    private const val FILE = "car_tolls.json"
}
