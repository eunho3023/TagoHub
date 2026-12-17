package com.eunho.tagohub.data

import android.content.Context

/** 앱 안 서울·인천 노선 모양 (assets/bus_route_shapes.tsv 서울시 TBIS 경유노드, bus_route_shapes_ic.tsv 인천). 지역 API 를 부르지 않고 바로 그린다 */
object RouteShapes {
    private const val FILE = "bus_route_shapes.tsv"
    @Volatile private var cache: Map<String, List<LatLng>>? = null

    /** 줄: 노선ID \t 첫 점(위도,경도) \t 이어지는 점들의 변화량(1e-5도, 위도 경도 쌍) */
    fun parse(text: String): Map<String, List<LatLng>> {
        val out = HashMap<String, List<LatLng>>()
        for (line in text.lineSequence()) {
            val c = line.split('\t')
            if (c.size < 3) continue
            val first = c[1].split(',').mapNotNull { it.toDoubleOrNull() }
            val d = c[2].split(',').mapNotNull { it.toIntOrNull() }
            if (first.size != 2) continue
            var la = Math.round(first[0] * 1e5)
            var ln = Math.round(first[1] * 1e5)
            val pts = ArrayList<LatLng>(d.size / 2 + 1)
            pts.add(LatLng(la / 1e5, ln / 1e5))
            var i = 0
            while (i + 1 < d.size) {
                la += d[i]; ln += d[i + 1]
                pts.add(LatLng(la / 1e5, ln / 1e5))
                i += 2
            }
            if (pts.size >= 2) out[c[0]] = pts
        }
        return out
    }

    /** 앱 노선 id(SEB+노선ID) → 모양. 없으면 null */
    fun seoul(context: Context, routeId: String): List<LatLng>? {
        val all = cache ?: synchronized(this) {
            cache ?: runCatching { parse(context.assets.open(FILE).bufferedReader().readText()) }.getOrDefault(emptyMap()).also { cache = it }
        }
        return all[routeId.removePrefix("SEB")]
    }

    /**
     * 공공 자료로 만든 지역 노선 모양 (2026-12-01). 줄 첫 칸이 앱 id:
     * 인천 assets/bus_route_shapes_ic.tsv (인천 BIS 링크 + 국가교통정보센터 표준노드링크 도로 모양),
     * 대구 assets/bus_route_shapes_dg.tsv (대구 버스 도로를 먼저 고른 표준노드링크 도로로 정류장 사이를 이음)
     */
    private val REGION_FILES = mapOf("ICB" to "bus_route_shapes_ic.tsv", "DGB" to "bus_route_shapes_dg.tsv")
    private val regionCache = java.util.concurrent.ConcurrentHashMap<String, Map<String, List<LatLng>>>()

    /** 공공 자료 노선 모양이 있는 지역의 노선 (인천·대구) */
    fun isRegionFile(routeId: String) = REGION_FILES.keys.any { routeId.startsWith(it) }

    fun regionFile(context: Context, routeId: String): List<LatLng>? {
        val (prefix, file) = REGION_FILES.entries.firstOrNull { routeId.startsWith(it.key) } ?: return null
        val all = regionCache.getOrPut(prefix) {
            runCatching { parse(context.assets.open(file).bufferedReader().readText()) }.getOrDefault(emptyMap())
        }
        return all[routeId]
    }
}

/** 노선 배치도: 정류장을 칸에 놓는 위치. 서울시 배치 좌표가 있는 노선은 그대로, 없으면 지그재그로 자동 배치 */
object RouteDiagram {
    data class Cell(val nodeId: String, val x: Float, val y: Float)

    private const val FILE = "bus_route_layouts.tsv"
    @Volatile private var official: Map<String, Map<String, Pair<Int, Int>>>? = null

    /** 줄: 노선ID \t 노드ID:x:y,… */
    fun parseOfficial(text: String): Map<String, Map<String, Pair<Int, Int>>> {
        val out = HashMap<String, Map<String, Pair<Int, Int>>>()
        for (line in text.lineSequence()) {
            val c = line.split('\t')
            if (c.size < 2) continue
            val m = LinkedHashMap<String, Pair<Int, Int>>()
            for (e in c[1].split(',')) {
                val p = e.split(':')
                if (p.size != 3) continue
                val x = p[1].toIntOrNull() ?: continue
                val y = p[2].toIntOrNull() ?: continue
                m[p[0]] = x to y
            }
            if (m.isNotEmpty()) out[c[0]] = m
        }
        return out
    }

    /** 한 줄에 [perRow] 정류장씩, 줄마다 방향을 바꿔 이어 붙임(ㄹ자). 좌표는 칸 번호(0부터) */
    fun snake(nodeIds: List<String>, perRow: Int = 4): List<Cell> =
        nodeIds.mapIndexed { i, id ->
            val row = i / perRow
            val col = i % perRow
            Cell(id, (if (row % 2 == 0) col else perRow - 1 - col).toFloat(), row.toFloat())
        }

    /**
     * 손으로 고친 배치도([MapEdits.layout], 칸·줄 번호)로 놓기. 노선 정류장이 그 뒤 바뀌었으면
     * 고친 칸이 없는 정류장은 맨 아래 줄 다음부터 ㄹ자로 이어 놓음 (정류장 수와 칸 수가 늘 같게).
     * 고친 칸이 정류장 절반도 안 덮으면(노선이 크게 바뀜) null → 원래 배치
     */
    fun fromEdit(nodeIds: List<String>, edit: Map<String, Pair<Int, Int>>, perRow: Int = 4): List<Cell>? {
        if (nodeIds.isEmpty() || nodeIds.count { it in edit } * 2 < nodeIds.size) return null
        val maxY = nodeIds.mapNotNull { edit[it]?.second }.maxOrNull() ?: 0
        var extra = 0
        return nodeIds.map { id ->
            val p = edit[id]
            if (p != null) Cell(id, p.first.coerceIn(0, perRow - 1).toFloat(), p.second.toFloat())
            else {
                val row = extra / perRow
                val col = extra % perRow
                extra++
                Cell(id, (if (row % 2 == 0) col else perRow - 1 - col).toFloat(), (maxY + 1 + row).toFloat())
            }
        }
    }

    /** 배치도 칸 → 고침으로 저장할 (정류장 id, 칸, 줄). 칸은 가장 가까운 정수로 */
    fun toEdit(cells: List<Cell>): List<Triple<String, Int, Int>> =
        cells.map { Triple(it.nodeId, Math.round(it.x), Math.round(it.y)) }

    /**
     * 손으로 고친 배치([edited])가 있으면 그것, 서울시 배치가 정류장 80% 이상을 덮으면 그것을 (0~1 칸 단위로 맞춰) 쓰고, 아니면 지그재그
     */
    fun layout(routeId: String, nodeIds: List<String>, officialLayouts: Map<String, Map<String, Pair<Int, Int>>>, perRow: Int = 4, edited: Map<String, Pair<Int, Int>>? = null): List<Cell> {
        edited?.let { e -> fromEdit(nodeIds, e, perRow)?.let { return it } }
        val off = officialLayouts[routeId.removePrefix("SEB")]
        val ids = nodeIds.map { it.removePrefix("SEB") }
        if (off != null && ids.isNotEmpty() && ids.count { it in off } >= ids.size * 0.8) {
            val have = nodeIds.mapIndexedNotNull { i, id -> off[ids[i]]?.let { Cell(id, it.first.toFloat(), it.second.toFloat()) } }
            val minX = have.minOf { it.x }
            val minY = have.minOf { it.y }
            // 가로가 perRow-1 칸이 되게 같은 비율로 줄임 (세로도 같은 비율)
            val k = (perRow - 1) / (have.maxOf { it.x } - minX).coerceAtLeast(1f)
            return have.map { Cell(it.nodeId, (it.x - minX) * k, (it.y - minY) * k) }
        }
        return snake(nodeIds, perRow)
    }

    fun official(context: Context): Map<String, Map<String, Pair<Int, Int>>> =
        official ?: synchronized(this) {
            official ?: runCatching { parseOfficial(context.assets.open(FILE).bufferedReader().readText()) }.getOrDefault(emptyMap()).also { official = it }
        }
}
