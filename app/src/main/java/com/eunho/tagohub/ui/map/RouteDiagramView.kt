package com.eunho.tagohub.ui.map

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.data.MapEdits
import kotlinx.coroutines.launch
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.eunho.tagohub.data.RouteDiagram
import com.eunho.tagohub.data.RouteLive
import com.eunho.tagohub.data.RouteStop
import kotlinx.coroutines.delay

/** 노선 배치도: 정류장을 줄 세워 한눈에 보는 그림 (서울시 배치 좌표가 있는 노선은 그대로, 나머지는 ㄹ자). 정류장을 누르면 그 정류장으로 */
@Composable
fun RouteDiagramView(
    routeId: String,
    stops: List<RouteStop>,
    color: Color,
    /** 버스 위치: GPS 는 고정, GPS 없는 버스는 시간에 따라 정류장 사이를 움직인다 */
    busMotions: List<RouteLive.Motion>,
    focusedNodeId: String?,
    onStop: (RouteStop) -> Unit,
    modifier: Modifier = Modifier,
    /** k 번째 → k+1 번째 정류장 사이 걸리는 초: 고른 정류장으로 오는 버스 옆에 "몇 정류장 전 · 몇 분" (null 이면 안 씀) */
    segSec: ((Int) -> Double)? = null,
) {
    val context = LocalContext.current
    val editOn by MapEdits.editing.collectAsStateWithLifecycle()   // 설정에서 지도 고치기를 시작했을 때만
    val editVer by MapEdits.version.collectAsStateWithLifecycle()
    val cells = remember(routeId, stops, editVer) {
        RouteDiagram.layout(routeId, stops.map { it.nodeId }, RouteDiagram.official(context), PER_ROW, MapEdits.layout(routeId))
    }
    // 고치는 중인 칸 (null 이면 고치지 않는 중), 옮기려고 고른 정류장 번호
    var draft by remember(routeId, stops) { mutableStateOf<List<RouteDiagram.Cell>?>(null) }
    var sel by remember(routeId, stops) { mutableStateOf<Int?>(null) }
    var msg by remember(routeId) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(editOn) { if (!editOn) { draft = null; sel = null } }
    val save: (List<RouteDiagram.Cell>?) -> Unit = { next ->
        busy = true
        scope.launch {
            val err = MapEdits.saveLayout(routeId, next?.let { RouteDiagram.toEdit(it) })
            busy = false
            if (err == null) { draft = null; sel = null; msg = if (next == null) "원래 배치도로 돌렸어요" else "배치도를 저장했어요" } else msg = err
        }
    }
    Column(modifier) {
        if (editOn) LayoutEditBar(
            draft = draft,
            selectedName = sel?.let { stops.getOrNull(it)?.name },
            edited = MapEdits.layout(routeId) != null,
            busy = busy,
            msg = msg,
            onStart = { draft = cells.map { RouteDiagram.Cell(it.nodeId, Math.round(it.x).toFloat(), Math.round(it.y).toFloat()) }; sel = null; msg = null },
            onSnake = { draft = RouteDiagram.snake(stops.map { it.nodeId }, PER_ROW); sel = null },
            onCancel = { draft = null; sel = null; msg = null },
            onSave = { draft?.let(save) },
            onReset = { save(null) },
        )
        DiagramCanvas(
            stops, draft ?: cells, color, busMotions, focusedNodeId, onStop, Modifier.fillMaxWidth().weight(1f), segSec,
            editing = draft != null,
            selected = sel,
            onEditTap = { hit, col, row ->
                val d = draft ?: return@DiagramCanvas
                val s = sel
                when {
                    s == null -> sel = hit                                    // 옮길 정류장 고르기
                    hit == s -> sel = null                                    // 같은 정류장 다시 누르면 고르기 취소
                    else -> {
                        // 고른 정류장을 누른 칸으로. 그 칸에 다른 정류장이 있으면 서로 자리 바꿈
                        val from = d[s]
                        draft = d.mapIndexed { i, c ->
                            when {
                                i == s -> RouteDiagram.Cell(c.nodeId, col.toFloat(), row.toFloat())
                                c.x == col.toFloat() && c.y == row.toFloat() -> RouteDiagram.Cell(c.nodeId, from.x, from.y)
                                else -> c
                            }
                        }
                        sel = null
                    }
                }
            },
        )
    }
}

/** 지도 고치기 중 배치도 위 막대: 고치기 시작 → 정류장 누르고 칸 누르기 → 저장 */
@Composable
private fun LayoutEditBar(
    draft: List<RouteDiagram.Cell>?,
    selectedName: String?,
    edited: Boolean,
    busy: Boolean,
    msg: String?,
    onStart: () -> Unit,
    onSnake: () -> Unit,
    onCancel: () -> Unit,
    onSave: () -> Unit,
    onReset: () -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.secondaryContainer).padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        val hint = when {
            draft == null -> if (edited) "배치도 고치기 · 손으로 고친 배치예요" else "배치도 고치기"
            selectedName == null -> "옮길 정류장을 누르세요"
            else -> "$selectedName → 놓을 칸을 누르세요 (다른 정류장이 있으면 서로 바뀌어요)"
        }
        Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSecondaryContainer, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (draft == null) {
                TextButton(onClick = onStart, enabled = !busy) { Text("고치기") }
                if (edited) TextButton(onClick = onReset, enabled = !busy) { Text("원래대로") }
            } else {
                TextButton(onClick = onSnake, enabled = !busy) { Text("ㄹ자로") }
                TextButton(onClick = onCancel, enabled = !busy) { Text("취소") }
                Spacer(Modifier.weight(1f))
                Button(onClick = onSave, enabled = !busy) { Text(if (busy) "저장 중…" else "저장") }
            }
        }
        if (msg != null) Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSecondaryContainer)
    }
}

private const val PER_ROW = 4

@Composable
private fun DiagramCanvas(
    stops: List<RouteStop>,
    cells: List<RouteDiagram.Cell>,
    color: Color,
    busMotions: List<RouteLive.Motion>,
    focusedNodeId: String?,
    onStop: (RouteStop) -> Unit,
    modifier: Modifier,
    segSec: ((Int) -> Double)?,
    /** 배치도 고치는 중: 누르면 정류장 열기 대신 [onEditTap] (누른 정류장 번호 또는 null, 칸, 줄) */
    editing: Boolean = false,
    selected: Int? = null,
    onEditTap: (Int?, Int, Int) -> Unit = { _, _, _ -> },
) {
    val measurer = rememberTextMeasurer()
    val focusIdx = stops.indexOfFirst { it.nodeId == focusedNodeId }
    val line = MaterialTheme.colorScheme.outlineVariant
    val ink = MaterialTheme.colorScheme.onSurface
    val pickColor = MaterialTheme.colorScheme.primary
    // 고치는 중에는 아래로 한 줄 더 (정류장을 새 줄로 옮길 수 있게)
    val rows = ((cells.maxOfOrNull { it.y } ?: 0f).toInt() + 1) + (if (editing) 1 else 0)
    val rowH = 92.dp
    // 배치도만 30fps 로 다시 그린다 (화면 전체 재구성 없이 Canvas draw 만 무효화)
    val now = remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(busMotions, focusIdx) {
        if (busMotions.any { it.animated }) {
            while (true) {
                delay(33)
                now.longValue = System.currentTimeMillis()
            }
        } else if (focusIdx >= 0 && segSec != null) {
            // 버스가 멈춰 그려져도 남은 분은 줄어들게 1초마다
            while (true) {
                delay(1000)
                now.longValue = System.currentTimeMillis()
            }
        }
    }
    Box(modifier.verticalScroll(rememberScrollState())) {
        val pos = { w: Float, c: RouteDiagram.Cell, rh: Float ->
            val colW = w / PER_ROW
            Offset(colW * (c.x + 0.5f).coerceAtMost(PER_ROW - 0.5f), rh * (c.y + 0.5f))
        }
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(rowH * (rows + 1) * 1f)
                .pointerInput(cells, editing, selected) {
                    detectTapGestures { tap ->
                        val rh = rowH.toPx()
                        val w = size.width.toFloat()
                        val near = cells.withIndex().minByOrNull { (_, c) -> (pos(w, c, rh) - tap).getDistance() }
                            ?.takeIf { (pos(w, it.value, rh) - tap).getDistance() < rh * 0.45f }
                        if (editing) {
                            val col = (tap.x / (w / PER_ROW)).toInt().coerceIn(0, PER_ROW - 1)
                            val row = (tap.y / rh).toInt().coerceAtLeast(0)
                            // 정류장을 고른 뒤에는 그 칸을 누른 것으로 (칸 가운데 정류장을 눌러도 자리 바꾸기)
                            onEditTap(near?.index, col, row)
                        } else if (near != null) stops.getOrNull(near.index)?.let(onStop)
                    }
                },
        ) {
            val rh = rowH.toPx()
            val w = size.width
            val pts = cells.map { pos(w, it, rh) }
            // 고치는 중: 놓을 수 있는 칸 자리에 옅은 점
            if (editing) {
                val colW = w / PER_ROW
                for (r in 0 until rows) for (c in 0 until PER_ROW) {
                    drawCircle(line, radius = 3.dp.toPx(), center = Offset(colW * (c + 0.5f), rh * (r + 0.5f)))
                }
            }
            if (pts.size >= 2) {
                val path = Path().apply { moveTo(pts[0].x, pts[0].y); pts.drop(1).forEach { lineTo(it.x, it.y) } }
                drawPath(path, line, style = Stroke(width = 6.dp.toPx(), cap = StrokeCap.Round))
                drawPath(path, color.copy(alpha = 0.55f), style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round))
            }
            val colW = w / PER_ROW
            pts.forEachIndexed { i, p ->
                val s = stops.getOrNull(i) ?: return@forEachIndexed
                val focused = s.nodeId == focusedNodeId
                if (editing && i == selected) {
                    // 옮기려고 고른 정류장
                    drawCircle(pickColor.copy(alpha = 0.25f), radius = 18.dp.toPx(), center = p)
                    drawCircle(Color.White, radius = 11.dp.toPx(), center = p)
                    drawCircle(pickColor, radius = 9.dp.toPx(), center = p)
                } else {
                    drawCircle(Color.White, radius = if (focused) 11.dp.toPx() else 8.dp.toPx(), center = p)
                    drawCircle(if (focused) Color(0xFFE53935) else color, radius = if (focused) 9.dp.toPx() else 6.dp.toPx(), center = p)
                }
                val label = measurer.measure(
                    s.name,
                    TextStyle(fontSize = 11.sp, color = ink),
                    overflow = TextOverflow.Ellipsis,
                    maxLines = 2,
                    constraints = Constraints(maxWidth = (colW * 0.9f).toInt()),
                )
                drawText(label, topLeft = Offset(p.x - label.size.width / 2f, p.y + 12.dp.toPx()))
            }
            // 가는 방향: 정류장 사이 가운데에 작은 화살표 (한 줄 안에서만)
            for (i in 0 until pts.size - 1) {
                val a = pts[i]
                val b = pts[i + 1]
                if (kotlin.math.abs(a.y - b.y) > 1f || a.x == b.x) continue
                val dir = if (b.x > a.x) 1f else -1f
                val m = Offset((a.x + b.x) / 2f, a.y)
                val r = 4.dp.toPx()
                val arrow = Path().apply { moveTo(m.x + dir * r, m.y); lineTo(m.x - dir * r * 0.6f, m.y - r); lineTo(m.x - dir * r * 0.6f, m.y + r); close() }
                drawPath(arrow, color)
            }
            // 기점·종점 표시
            if (pts.size >= 2) {
                listOf(0 to "기점", pts.lastIndex to "종점").forEach { (i, text) ->
                    val t = measurer.measure(text, TextStyle(fontSize = 10.sp, color = color, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
                    drawText(t, topLeft = Offset(pts[i].x - t.size.width / 2f, pts[i].y - 24.dp.toPx()))
                }
            }
            // 버스: 정류장 위, 또는 떠난 버스는 정류장 사이 (노란 원)
            if (pts.isNotEmpty()) {
                busMotions.forEach { m ->
                    val f = m.fraction(now.longValue)
                    val i = kotlin.math.floor(f).toInt().coerceIn(0, pts.lastIndex)
                    val t = (f - i).coerceIn(0f, 1f)
                    val from = pts[i]
                    val to = pts.getOrNull(i + 1) ?: from
                    // 줄이 바뀌는 곳(다른 줄로 건너뜀)은 사이에 그리면 엉뚱한 곳이라 출발 정류장 쪽에 그림
                    val at = if (kotlin.math.abs(from.y - to.y) > 1f) from else Offset(from.x + (to.x - from.x) * t, from.y)
                    drawCircle(Color.White, radius = 9.dp.toPx(), center = at)
                    drawCircle(Color(0xFFFFB300), radius = 7.dp.toPx(), center = at)
                    // 고른 정류장으로 오는 버스: 위에 "3정류장 전 · 5분"
                    if (focusIdx >= 0 && segSec != null) {
                        RouteLive.approachAt(m, now.longValue, focusIdx, segSec)?.let { a ->
                            val t = measurer.measure(
                                RouteLive.approachText(a, short = true),
                                TextStyle(fontSize = 10.sp, color = Color.White, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold),
                            )
                            val pad = 3.dp.toPx()
                            val tl = Offset(
                                (at.x - t.size.width / 2f).coerceIn(0f, (size.width - t.size.width).coerceAtLeast(0f)),
                                at.y - 12.dp.toPx() - t.size.height - pad,
                            )
                            drawRoundRect(
                                Color(0xFF263238),
                                topLeft = Offset(tl.x - pad, tl.y - pad / 2),
                                size = androidx.compose.ui.geometry.Size(t.size.width + pad * 2, t.size.height + pad),
                                cornerRadius = androidx.compose.ui.geometry.CornerRadius(6.dp.toPx()),
                            )
                            drawText(t, topLeft = tl)
                        }
                    }
                }
            }
        }
    }
}
