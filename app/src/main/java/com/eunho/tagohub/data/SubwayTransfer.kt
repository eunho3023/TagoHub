package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

/**
 * 지하철 갈아타기 안내: 빨리 갈아타는 칸·문과 엘리베이터 길 (앱 파일 subway_transfer.json, pipeline/build_transfer.py).
 * 국토교통부 철도역 빠른 환승 정보·환승 이동경로 정보. 웹 subwaytransfer.js 와 같은 규칙
 */
object SubwayTransfer {
    data class Guide(val doors: List<String>, val lift: List<String>)
    internal class Row(val prev: List<String>, val line: String, val next: List<String>, val items: List<String>)
    internal class Table(val door: Map<String, List<Row>>, val lift: Map<String, List<Row>>)

    private val ALIAS = mapOf("이수" to "총신대입구", "불암산" to "당고개")
    private val DROP = Regex("\\([^)]*\\)|\\s")

    fun name(s: String): String {
        val t = s.replace(DROP, "")
        val u = if (t == "서울역") "서울" else if (t.length > 2) t.removeSuffix("역") else t
        return ALIAS[u] ?: u
    }

    internal fun parse(text: String?): Table? {
        val root = runCatching { MiniJson.parse(text ?: return null) }.getOrNull() as? Map<*, *> ?: return null
        fun strs(v: Any?) = (v as? List<*>).orEmpty().map { it.toString() }
        fun part(k: String) = (root[k] as? Map<*, *>).orEmpty().entries.associate { (key, rows) ->
            key.toString() to (rows as? List<*>).orEmpty().mapNotNull { r ->
                (r as? List<*>)?.takeIf { it.size >= 4 }?.let { Row(strs(it[0]), it[1].toString(), strs(it[2]), strs(it[3])) }
            }
        }
        return Table(part("door"), part("lift"))
    }

    internal fun find(t: Table, line: String, stops: List<String>, nextLine: String, nextStops: List<String>): Guide? {
        if (stops.size < 2 || nextStops.size < 2) return null
        val key = line + "|" + name(stops.last())
        val prev = name(stops[stops.size - 2])
        val next = name(nextStops[1])
        fun hit(m: Map<String, List<Row>>) = m[key].orEmpty().firstOrNull { it.line == nextLine && prev in it.prev && (it.next.isEmpty() || next in it.next) }?.items.orEmpty()
        return Guide(hit(t.door), hit(t.lift)).takeIf { it.doors.isNotEmpty() || it.lift.isNotEmpty() }
    }

    /** ["6-1"] → "6번째 칸 1번 문(6-1)" */
    fun doorText(doors: List<String>): String =
        doors.joinToString(" 또는 ") { d -> d.split("-").let { "${it[0]}번째 칸 ${it.getOrElse(1) { "" }}번 문($d)" } }

    private var stamp: String? = null
    private var table: Table? = null

    /** 지하철 구간 a 에서 내려 지하철 구간 b 를 탈 때. 자료가 없으면 null */
    @Synchronized
    fun of(a: TripLeg, b: TripLeg?): Guide? {
        if (!a.subway || b == null || !b.subway) return null
        val s = AssetText.stamp(FILE)
        if (s != stamp) { table = parse(AssetText.read(FILE)); stamp = s }
        return table?.let { find(it, a.routeNo, a.pathNames, b.routeNo, b.pathNames) }
    }

    private const val FILE = "subway_transfer.json"
}
