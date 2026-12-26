package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * 자동차 길의 고속도로 통행료 어림 (앱 파일 car_tolls.json, pipeline/build_tolls.mjs). 계산은 이 기기 안에서만 함.
 * 지난 요금소를 도로 링크로 알아내, 들어간 곳~나온 곳의 요금을 한국도로공사 표에서 찾음. 웹 cartoll.js 와 같은 규칙.
 * 표의 길과 우리 길의 거리가 다르면(민자로 돌아가는 등) 모른다고 하고(null), 표에 없는 유료도로(도시 터널 등)는 따로 있다고만 알림([Fare.more])
 */
object CarToll {
    data class Fare(val won: Int, val more: Boolean)
    /** [more]: 표의 거리가 요금소 자리보다 더 긴 km */
    internal class Gate(val name: String, val open: Int, val more: Double)
    internal class Pass(val gate: Int, val at: Double)
    internal class Run(val from: Double, var to: Double, val gates: MutableList<Pass> = ArrayList())

    private const val C64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"
    /** 이보다 짧은 무료 틈은 같은 유료 구간 (분기점·나들목 링크) */
    private const val GAP_M = 3000.0
    /** 요금소 앞뒤 유료 구간이 이보다 길면 표에 없는 요금소가 더 있을 수 있음 */
    private const val EDGE_M = 15000.0
    /** 개방식 요금소와 옆 요금소 사이가 이보다 길어도 마찬가지 (수도권제1순환선 북쪽 민자 구간 등) */
    private const val BETWEEN_M = 25000.0

    internal class Table(val gates: List<Gate>, val at: Map<String, List<Int>>, private val fare: String) {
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
        rows.forEachIndexed { i, r -> r[2].toString().split(" ").forEach { at.getOrPut(it) { ArrayList() }.add(i) } }
        Table(rows.map { Gate(it[0].toString(), it[1].toString().toDouble().toInt(), it.getOrNull(3)?.toString()?.toDoubleOrNull() ?: 0.0) }, at, d["fare"].toString())
    }.getOrNull()

    internal fun runs(t: Table, parts: List<DrivePart>): List<Run> {
        val out = ArrayList<Run>()
        var at = 0.0
        for (p in parts) {
            if (p.toll) {
                var run = out.lastOrNull()
                if (run == null || at - run.to > GAP_M) { run = Run(at, at); out += run }
                run.to = at + p.m
                for (i in t.at["${p.a}-${p.b}"].orEmpty()) if (run.gates.none { it.gate == i }) run.gates += Pass(i, at + p.m / 2)
            }
            at += p.m
        }
        return out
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
                val rest = best[j + 1] ?: continue
                if ((k + 1..j).any { t.gates[g[it].gate].open > 0 }) continue
                val f = t.pair(g[k].gate, g[j].gate) ?: continue
                val ours = (g[j].at - g[k].at) / 1000 + x.more + t.gates[g[j].gate].more
                if (abs(f.second - ours) <= 1.5 + 0.02 * f.second) { best[k] = f.first + rest; break }
            }
        }
        return best[0]
    }

    /** 요금을 모르는 구간이 있거나 아는 요금이 없으면 null */
    internal fun fare(t: Table, parts: List<DrivePart>): Fare? {
        var won = 0; var more = false
        for (r in runs(t, parts)) {
            won += runFare(t, r) ?: return null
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
