@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.eunho.tagohub.ui.subway

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.material3.VerticalDivider
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.isSpecified
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.animation.togetherWith
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoTime
import com.eunho.tagohub.data.ExitInfo
import com.eunho.tagohub.data.KricRouteStation
import com.eunho.tagohub.data.StationIndex
import com.eunho.tagohub.data.KricTrainStop
import com.eunho.tagohub.data.SeoulLines
import com.eunho.tagohub.data.SubwayArrival
import com.eunho.tagohub.data.SubwayDeparture
import com.eunho.tagohub.data.SubwayStation
import com.eunho.tagohub.ui.common.AnimatedValueText
import com.eunho.tagohub.ui.common.LineBadge
import com.eunho.tagohub.ui.common.ChoiceTabs
import com.eunho.tagohub.ui.common.LoadView
import com.eunho.tagohub.ui.common.MessageBox
import com.eunho.tagohub.ui.common.lineBadgeLabel
import com.eunho.tagohub.ui.common.Pill
import com.eunho.tagohub.ui.common.Tnum
import com.eunho.tagohub.ui.theme.BoardColor
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.theme.subwayLineColor
import java.time.Duration
import java.time.LocalDateTime
import java.time.LocalTime
import java.util.Locale

private fun LocalTime.hhmm() = TagoTime.clockText(hour * 60 + minute)

/** 역 상세: 실시간 도착 / 시간표 / 출구정보. 부모가 높이를 정해준다. 글자는 앱 기본보다 조금(8%) 작게 해서 긴 역·방면 이름이 다 보이게 한다. */
@Composable
fun StationDetailPanel(
    d: StationDetail,
    c: StationDetailController,
    onClose: () -> Unit,
    refreshKey: Int = 0,
    onArrivalClick: ((SubwayArrival) -> Unit)? = null,
    onUseStation: ((Boolean) -> Unit)? = null,
    /** 같은 자리에 기차역이 있으면 그 역 이름 (기차 시간표로 바로 가는 버튼을 보임) */
    railStationName: String? = null,
    onRailJump: ((Boolean) -> Unit)? = null,
    /** 노선 띠의 이전·다음 역 이름을 누르면 그 역으로 */
    onStationName: ((String) -> Unit)? = null,
    /** 노선 띠의 이전·다음 역을 찾는 방법: (노선, 노선 역 목록, 이 역 코드) → 이전·이 역·다음. 없으면 목록 번호순 */
    neighborResolver: ((String, List<KricRouteStation>, String?) -> StationIndex.Around?)? = null,
    /** ★ 자주 가는 곳에 넣기 */
    favorite: Boolean = false,
    onFavorite: (() -> Unit)? = null,
    /** 있으면 머리에 새로고침 단추 (지도 화면: 도착 정보와 지도 열차 위치를 바로 다시 받음) */
    onRefresh: (() -> Unit)? = null,
) {
    val base = MaterialTheme.typography
    val smaller = remember(base) { base.scaled(0.92f) }
    MaterialTheme(colorScheme = MaterialTheme.colorScheme, shapes = MaterialTheme.shapes, typography = smaller) {
        StationDetailBody(d, c, onClose, refreshKey, onArrivalClick, onUseStation, railStationName, onRailJump, onStationName, neighborResolver, favorite, onFavorite, onRefresh)
    }
}

private fun TextStyle.scaled(f: Float): TextStyle = copy(
    fontSize = if (fontSize.isSpecified) fontSize * f else fontSize,
    lineHeight = if (lineHeight.isSpecified) lineHeight * f else lineHeight,
)

private fun Typography.scaled(f: Float): Typography = copy(
    headlineMedium = headlineMedium.scaled(f),
    headlineSmall = headlineSmall.scaled(f),
    titleLarge = titleLarge.scaled(f),
    titleMedium = titleMedium.scaled(f),
    titleSmall = titleSmall.scaled(f),
    bodyLarge = bodyLarge.scaled(f),
    bodyMedium = bodyMedium.scaled(f),
    bodySmall = bodySmall.scaled(f),
    labelLarge = labelLarge.scaled(f),
    labelMedium = labelMedium.scaled(f),
    labelSmall = labelSmall.scaled(f),
)

@Composable
private fun StationDetailBody(
    d: StationDetail,
    c: StationDetailController,
    onClose: () -> Unit,
    refreshKey: Int = 0,
    onArrivalClick: ((SubwayArrival) -> Unit)? = null,
    onUseStation: ((Boolean) -> Unit)? = null,
    /** 같은 자리에 기차역이 있으면 그 역 이름 (기차 시간표로 바로 가는 버튼을 보임) */
    railStationName: String? = null,
    onRailJump: ((Boolean) -> Unit)? = null,
    onStationName: ((String) -> Unit)? = null,
    neighborResolver: ((String, List<KricRouteStation>, String?) -> StationIndex.Around?)? = null,
    favorite: Boolean = false,
    onFavorite: (() -> Unit)? = null,
    /** 있으면 머리에 새로고침 단추 (지도 화면: 도착 정보와 지도 열차 위치를 바로 다시 받음) */
    onRefresh: (() -> Unit)? = null,
) {
    val tab by d.tab.collectAsStateWithLifecycle()
    val infoTab by d.infoTab.collectAsStateWithLifecycle()
    // 상위 탭 6개: 실시간 · 시간표 · 출구 · 편의시설 · 노선도 · 혼잡도 (2단 탭을 1단으로 펼친 결과)
    val section = when (tab) {
        StationTab.Live -> 0
        StationTab.Timetable -> 1
        else -> 2 + infoTab.ordinal
    }
    val lines = d.group.displayLines
    val color = subwayLineColor(lines.first())
    val stationName = d.group.name.let { if (it.endsWith("역")) it else "${it}역" }
    val operatorLabel = stationOperatorLabel(d.group.stations.firstOrNull()?.operator.orEmpty())

    LaunchedEffect(d, refreshKey) { c.runArrivals(d) }

    val selectedLine by d.line.collectAsStateWithLifecycle()
    val tagoOptions = (d.tagoLines.collectAsStateWithLifecycle().value as? Load.Ok)?.value.orEmpty()
    val route by d.kricRoute.collectAsStateWithLifecycle()
    val codes by d.kricCodes.collectAsStateWithLifecycle()
    // 이전·다음 역(노선 띠에 표시)을 알려면 노선 역 목록이 필요함 — 노선이 정해지면 한 번 받아 둠
    LaunchedEffect(selectedLine?.id) {
        if (selectedLine != null && d.kricRoute.value is Load.Idle) c.loadKricRoute(d)
    }
    val neighbors = remember(route, codes, selectedLine?.routeName) {
        (route as? Load.Ok)?.value?.let { list ->
            // 갈림길(지선)이 있는 노선은 번호순으로 줄 세우면 엉뚱한 역이 이웃이 되므로 위치로 찾음
            neighborResolver?.invoke(selectedLine?.routeName ?: lines.first(), list, codes?.stationCode)?.let { Triple(it.prev, it.cur, it.next) }
                ?: list.sortedBy { it.stationOrder }.let { all ->
                    val i = all.indexOfFirst { it.stationCode == codes?.stationCode }
                    if (i >= 0) Triple(all.getOrNull(i - 1)?.stationName, all[i].stationName, all.getOrNull(i + 1)?.stationName) else null
                }
        }
    }
    val stripColor = subwayLineColor(selectedLine?.routeName ?: lines.first())

    com.eunho.tagohub.ui.common.RoomyColumn(Modifier.fillMaxSize()) {
        // 머리: 큰 역 이름 + 호선 알약(환승역은 여러 개), 오른쪽에 회색 원 안의 닫기
        Row(Modifier.padding(start = 20.dp, end = 12.dp, top = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(stationName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold, maxLines = 2)
                if (operatorLabel.isNotBlank()) {
                    Text(operatorLabel, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Spacer(Modifier.width(10.dp))
            onRefresh?.let { com.eunho.tagohub.ui.map.RefreshButton(it) }
            if (onFavorite != null) com.eunho.tagohub.ui.common.FavoriteStar(favorite, onFavorite)
            Surface(onClick = onClose, shape = CircleShape, color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.size(48.dp)) {
                Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
            }
        }
        // 호선 알약: 한 줄로 옆으로 밀어 봄 (환승역은 여러 개). 여러 노선이 서는 역이면 누르는 노선으로 넘어가고, 고른 노선은 또렷하게
        Row(
            Modifier.fillMaxWidth().horizontalScroll(androidx.compose.foundation.rememberScrollState()).padding(horizontal = 20.dp, vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            lines.forEach { name ->
                val option = tagoOptions.firstOrNull { com.eunho.tagohub.data.StationName.sameLine(it.routeName, name) }
                val chosen = selectedLine?.let { com.eunho.tagohub.data.StationName.sameLine(it.routeName, name) } == true
                val dim = lines.size > 1 && selectedLine != null && !chosen
                Text(
                    name,
                    Modifier
                        .background(subwayLineColor(name).copy(alpha = if (dim) 0.55f else 1f), CircleShape)
                        .then(if (chosen && lines.size > 1) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, CircleShape) else Modifier)
                        .then(if (option != null && !chosen) Modifier.clickable { c.selectLine(d, option) } else Modifier)
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.ExtraBold,
                    maxLines = 1,
                )
            }
        }
        // 노선 띠: 이전 역 ‹  [ 이 역 ]  › 다음 역
        neighbors?.let { (prev, cur, next) ->
            val big = com.eunho.tagohub.ui.common.isBigText()
            val sides: @Composable () -> Unit = {
                Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(prev?.let { "‹ " + it } ?: "", Modifier.weight(1f).heightIn(min = 48.dp).then(if (prev != null && onStationName != null) Modifier.clickable { onStationName(prev) } else Modifier).wrapContentHeight(Alignment.CenterVertically), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (big) Spacer(Modifier.width(12.dp)) else Spacer(Modifier.weight(1.1f))
                    Text(next?.let { it + " ›" } ?: "", Modifier.weight(1f).heightIn(min = 48.dp).then(if (next != null && onStationName != null) Modifier.clickable { onStationName(next) } else Modifier).wrapContentHeight(Alignment.CenterVertically), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End)
                }
            }
            val here: @Composable () -> Unit = {
                Surface(
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surface,
                    border = androidx.compose.foundation.BorderStroke(3.dp, stripColor),
                ) {
                    Row(Modifier.heightIn(min = 44.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                        LineBadge(lineBadgeLabel(selectedLine?.routeName ?: lines.first()), stripColor, size = 26.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(cur, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.ExtraBold, maxLines = 2)
                    }
                }
            }
            // 큰 글씨면 이 역 이름이 옆 역 이름을 가렸음 (2026-12-22) → 이 역은 위, 이전·다음 역은 아래 띠에
            if (big) Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                here()
                Box(Modifier.fillMaxWidth().background(stripColor, RoundedCornerShape(16.dp))) { sides() }
            } else Box(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
                    .heightIn(min = 44.dp)
                    .background(stripColor, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                sides()
                here()
            }
        }
        // 상위 탭: 역 정보 안에 숨겨 두었던 출구·편의시설·노선도·혼잡도를 1단으로 펼친다 (시안 06)
        // 실시간이 없는 노선의 첫 탭은 시간표를 보여 주므로 이름도 그렇게
        val shownDay by d.dayType.collectAsStateWithLifecycle()
        com.eunho.tagohub.ui.common.UnderlineTabs(
            labels = listOf(if (d.realtime) "실시간" else if (shownDay == DayType.today()) "오늘 시간표" else "${shownDay.label} 시간표", "시간표", "출구", "편의시설", "노선도", "혼잡도"),
            selectedIndex = section,
            onSelect = { i ->
                when (i) {
                    0 -> c.setTab(d, StationTab.Live)
                    1 -> c.setTab(d, StationTab.Timetable)
                    else -> {
                        // 2단 탭은 없앴지만 데이터 로딩은 기존 역 정보 탭을 그대로 쓴다
                        c.setTab(d, StationTab.Info)
                        c.setInfoTab(d, StationInfoTab.entries[i - 2])
                    }
                }
            },
            modifier = Modifier.padding(top = 2.dp),
        )
        // 탭을 바꾸면 내용이 8dp 옆으로 밀리며 교차 페이드 (220ms). 기기 설정이 애니메이션을 끄면 바로 바뀜
        val reduce = com.eunho.tagohub.ui.common.rememberReduceMotion()
        val shift = with(androidx.compose.ui.platform.LocalDensity.current) { 8.dp.roundToPx() }
        androidx.compose.animation.AnimatedContent(
            targetState = section,
            modifier = Modifier.weight(1f),
            transitionSpec = {
                if (reduce) androidx.compose.animation.ContentTransform(androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(0)), androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(0)))
                else {
                    val dir = if (targetState >= initialState) 1 else -1
                    (androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(220)) + androidx.compose.animation.slideInHorizontally(androidx.compose.animation.core.tween(220)) { dir * shift }) togetherWith
                        (androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(120)) + androidx.compose.animation.slideOutHorizontally(androidx.compose.animation.core.tween(220)) { -dir * shift })
                }
            },
            label = "station-tab",
        ) { current ->
            when (current) {
                0 -> LiveTab(d, c, onArrivalClick)
                1 -> TimetableTab(d, c)
                2 -> ExitsTab(d, c)
                3 -> FacilitiesTab(d)
                4 -> RouteTab(d, c)
                else -> CongestionTab(d)
            }
        }
        // 아래: 파란 [출발][도착] 알약 (이 역을 길찾기 출발지·도착지로)
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // 같은 자리에 기차역이 있으면 기차 시간표로 바로 가기 (왼쪽, 연한 알약)
            if (railStationName != null && onRailJump != null) {
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(true to "기차 출발", false to "기차 도착").forEach { (asOrigin, label) ->
                        Surface(
                            onClick = { onRailJump(asOrigin) },
                            shape = CircleShape,
                            color = MaterialTheme.colorScheme.primaryContainer,
                            contentColor = MaterialTheme.colorScheme.primary,
                        ) {
                            Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                                com.eunho.tagohub.ui.common.FitText(label, fontWeight = FontWeight.ExtraBold, maxSizeSp = 16f, minSizeSp = 10f)
                            }
                        }
                    }
                }
            }
            androidx.compose.material3.OutlinedButton(onClick = { onUseStation?.invoke(true) }, enabled = onUseStation != null, shape = CircleShape, modifier = Modifier.heightIn(min = 48.dp)) {
                com.eunho.tagohub.ui.common.FitText("여기서 출발", fontWeight = FontWeight.ExtraBold, maxSizeSp = 16f, minSizeSp = 10f)
            }
            Button(onClick = { onUseStation?.invoke(false) }, enabled = onUseStation != null, shape = CircleShape, modifier = Modifier.heightIn(min = 48.dp)) {
                com.eunho.tagohub.ui.common.FitText("여기로 도착", fontWeight = FontWeight.ExtraBold, maxSizeSp = 16f, minSizeSp = 10f)
            }
        }
    }
}

private fun stationOperatorLabel(operator: String): String = when {
    operator.contains("대전") -> "대전 지하철"
    operator.contains("부산") -> "부산 지하철"
    operator.contains("대구") -> "대구 지하철"
    operator.contains("광주") -> "광주 지하철"
    operator.contains("인천") -> "인천 지하철"
    operator.contains("서울") -> "서울 지하철"
    operator.contains("코레일") || operator.contains("한국철도") -> "수도권 전철"
    else -> operator
}

@Composable
private fun FacilitiesTab(d: StationDetail) {
    val facilities by d.facilities.collectAsStateWithLifecycle()
    // 서울교통공사 역이면 승강기 실시간 가동 현황 (멈춘 것만 위에 따로)
    val lifts by androidx.compose.runtime.produceState(emptyList<com.eunho.tagohub.data.SeoulTopis.Lift>(), d.group.name) {
        value = runCatching { com.eunho.tagohub.data.SeoulTopis.liftsAt(d.group.name) }.getOrDefault(emptyList())
    }
    val fastExit by androidx.compose.runtime.produceState(emptyList<com.eunho.tagohub.data.FastExit.Group>(), d.group.name) {
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { com.eunho.tagohub.data.FastExit.at(d.group.name) }.getOrDefault(emptyList()) }
    }
    if (facilities.isEmpty() && lifts.isEmpty() && fastExit.isEmpty()) {
        MessageBox("등록된 역 편의정보가 없어요.")
        return
    }
    Column(Modifier.fillMaxSize()) {
        StationInfoCard(d)
        LazyColumn(Modifier.weight(1f)) {
            if (lifts.isNotEmpty()) {
                val stopped = lifts.filter { !it.ok }
                item(key = "lift-head") {
                    Text(
                        "승강기 실시간",
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = subwayLineColor(d.group.displayLines.first()),
                    )
                }
                item(key = "lift-sum") {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text(
                            if (stopped.isEmpty()) "${lifts.size}대 모두 운행 중" else "${lifts.size}대 중 ${stopped.size}대 보수 중",
                            style = MaterialTheme.typography.bodyMedium,
                            color = if (stopped.isEmpty()) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error,
                        )
                        Text("서울교통공사 · 5분마다 갱신", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
                items(stopped, key = { "lift-" + it.kind + it.place + it.section }) { l ->
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text("${l.kindName} · 보수 중", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.error)
                        Text(listOf(l.place, l.section).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.bodyMedium)
                    }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
            if (fastExit.isNotEmpty()) {
                item(key = "fast-head") {
                    Text(
                        "빠른 하차",
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = subwayLineColor(d.group.displayLines.first()),
                    )
                }
                items(fastExit, key = { "fast-" + it.title }) { g ->
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text(g.title, style = MaterialTheme.typography.labelMedium)
                        Text(g.text, style = MaterialTheme.typography.bodyMedium)
                    }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
            facilities.groupBy { it.category }.forEach { (category, records) ->
                item(key = "facility-$category") {
                    Text(
                        category,
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = subwayLineColor(d.group.displayLines.first()),
                    )
                }
                items(records) { record ->
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text("${record.station} · ${record.line}", style = MaterialTheme.typography.labelMedium)
                        Text(record.detail, style = MaterialTheme.typography.bodyMedium)
                    }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}

// ───────────────────────── 실시간 도착 ─────────────────────────

/** 지하철 알림 상자 (끝난 알림은 회색 테두리) */
@Composable
private fun MetroAlert(n: com.eunho.tagohub.data.LiveInfo.Notice) {
    val cs = MaterialTheme.colorScheme
    androidx.compose.material3.OutlinedCard(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, if (n.done) cs.outlineVariant else cs.error),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            Text(n.title, style = MaterialTheme.typography.titleSmall)
            Text(n.text, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
            Text(n.by.ifBlank { "${n.clock} 서울교통공사 알림" }, style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant)
        }
    }
}

@Composable
private fun LiveTab(d: StationDetail, c: StationDetailController, onArrivalClick: ((SubwayArrival) -> Unit)?) {
    val state by d.arrivals.collectAsStateWithLifecycle()
    val updated by d.arrivalsAt.collectAsStateWithLifecycle()
    val made by d.arrivalsMade.collectAsStateWithLifecycle()
    val failed by d.arrivalsFailed.collectAsStateWithLifecycle()
    val day by d.dayType.collectAsStateWithLifecycle()
    val upDown by d.upDown.collectAsStateWithLifecycle()
    val schedule by d.schedule.collectAsStateWithLifecycle()
    val selectedLine by d.line.collectAsStateWithLifecycle()
    val lines by d.tagoLines.collectAsStateWithLifecycle()
    val availableLines = (lines as? Load.Ok)?.value.orEmpty()
    val color = subwayLineColor(selectedLine?.routeName ?: d.group.displayLines.first())

    // 서울교통공사가 낸 이 역 노선의 지금 알림 (무정차·지연, 2026-12-27)
    val alerts by androidx.compose.runtime.produceState<List<com.eunho.tagohub.data.LiveInfo.Notice>>(emptyList(), d.group) {
        value = emptyList()   // 앞 역의 알림이 남지 않게
        if (d.realtime) value = com.eunho.tagohub.data.LiveInfo.noticesOf(com.eunho.tagohub.data.LiveInfo.notices(), d.group.displayLines)
    }
    Column(Modifier.fillMaxSize()) {
        // 여럿이면 이 안에서 밀어 봄 (도착 목록 자리를 다 차지하지 않게)
        if (alerts.isNotEmpty()) Column(Modifier.heightIn(max = 130.dp).verticalScroll(androidx.compose.foundation.rememberScrollState())) { alerts.forEach { MetroAlert(it) } }
        if (!d.realtime) {
            Text(
                "실시간 도착은 서울시가 자료를 주는 수도권 노선만 있어요. 이 역은 ${if (day == DayType.today()) "오늘" else day.label} 시간표로 보여 드려요",
                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (availableLines.size > 1) {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(availableLines) { option ->
                        FilterChip(
                            selected = selectedLine?.id == option.id,
                            onClick = { c.selectLine(d, option) },
                            label = { Text(option.routeName) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = subwayLineColor(option.routeName),
                                selectedLabelColor = Color.White,
                            ),
                        )
                    }
                }
            }
            SingleChoiceSegmentedButtonRow(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)
            ) {
                listOf("U" to "상행", "D" to "하행").forEachIndexed { i, (code, label) ->
                    SegmentedButton(
                        selected = upDown == code,
                        onClick = { c.setUpDown(d, code) },
                        shape = SegmentedButtonDefaults.itemShape(i, 2),
                    ) { Text(label) }
                }
            }
            LoadView(
                schedule,
                onRetry = { c.loadSchedule(d) },
                isEmpty = { it.isEmpty() },
                emptyText = "이 방향의 시간표가 없어요.",
            ) { departures ->
                TimetableBoard(departures, color, live = day == DayType.today())
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "도착·출발 정보",
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
                com.eunho.tagohub.ui.map.StopLiveBadge(made ?: updated, failed, got = updated)
            }
            // 오는 열차가 없으면 고른 노선·방향 시간표로 첫차 전인지 막차 뒤인지
            val none = (schedule as? Load.Ok)?.value?.map { it.serviceMinute }?.takeIf { it.isNotEmpty() && day == DayType.today() }?.let { m ->
                val n = LocalTime.now().let { it.hour * 60 + it.minute }.let { if (it < 180) it + 1440 else it }
                fun clock(x: Int) = "%02d:%02d".format(x / 60 % 24, x % 60)
                if (n < m.min()) "아직 첫차 전이에요. 첫차는 ${clock(m.min())}이에요." else if (n > m.max()) if (alerts.any { it.late }) "시간표의 열차는 끝났어요. 오늘은 막차를 늦춘 구간이 있으니 역 안내를 확인하세요." else "오늘 운행이 끝났어요. 막차는 ${clock(m.max())}였어요." else null
            }
            LoadView(state, isEmpty = { it.isEmpty() }, emptyText = none ?: "현재 도착·출발 예정인 열차가 없어요.") { list ->
                val now by produceState(LocalDateTime.now()) {
                    while (true) {
                        delay(1000)
                        value = LocalDateTime.now()
                    }
                }
                LazyColumn(Modifier.fillMaxSize()) {
                    list.groupBy { it.lineId }.forEach { (lineId, rows) ->
                        val name = SeoulLines.byId[lineId]?.apiName ?: lineId
                        item(key = "h$lineId") {
                            Row(Modifier.padding(start = 16.dp, top = 10.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                                LineBadge(lineBadgeLabel(name), subwayLineColor(name), size = 26.dp)
                                Spacer(Modifier.width(8.dp))
                                Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Black)
                            }
                        }
                        rows.groupBy { it.upDown.ifBlank { "방향 정보 없음" } }.forEach { (direction, directionRows) ->
                            item(key = "d$lineId$direction") {
                                // 방면 이름을 누르면 그 방향 열차가 어디쯤 오는지 노선 위에 점으로 보여 줌
                                var open by remember { mutableStateOf(false) }
                                Column(Modifier.fillMaxWidth().clickable { open = !open }) {
                                    Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            direction,
                                            Modifier.weight(1f),
                                            style = MaterialTheme.typography.labelLarge,
                                            color = subwayLineColor(name),
                                        )
                                        Text(if (open) "열차 위치 접기 ▴" else "열차 위치 ▾", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                    if (open) TrainTrack(directionRows, now, d.group.displayLines.firstOrNull().orEmpty(), subwayLineColor(name))
                                }
                            }
                            items(directionRows) { a ->
                                ArrivalRow(a, now, onClick = onArrivalClick?.let { cb -> { cb(a) } })
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StationInfoCard(d: StationDetail) {
    val facilities by d.facilities.collectAsStateWithLifecycle()
    val address = facilities.firstOrNull { it.category == "주소" }?.detail
    val structure = facilities.firstOrNull { it.category == "역 구조" }?.detail
    var expanded by remember(d) { mutableStateOf(false) }
    if (address == null && structure == null) return
    Surface(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Column {
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("역 기본정보", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Text(
                    if (expanded) "접기  ⌃" else "주소·구조 보기  ⌄",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            if (expanded) {
                Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    address?.let { Text("주소 · $it", style = MaterialTheme.typography.bodySmall) }
                    structure?.let {
                        Text("역 구조 · $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

/** barvlDt 는 수신 시각 기준이므로 경과 시간을 뺀다. 0 이면 안내 문구 사용 */
private fun arrivalMain(a: SubwayArrival, now: LocalDateTime): String {
    val sec = a.seconds?.takeIf { it > 0 } ?: return com.eunho.tagohub.data.SubwayText.main(a)
    val elapsed = a.received?.let { Duration.between(it, now).seconds.coerceIn(0, 600) } ?: 0
    val left = (sec - elapsed).coerceAtLeast(0)
    return if (left < 60) "곧 도착" else "${(left + 59) / 60}분 후"
}

/**
 * 이 역에 닿는 방향의 노선: 이 역까지 오는 역(기점 쪽이 앞, 마지막이 이 역) 이름을 구함. (호선 id, 행선지) → 역 이름들.
 * 없으면 열차 위치를 "현재 역 → 이번 역" 한 줄로만 보여 줌.
 */
val LocalTrainPath = androidx.compose.runtime.staticCompositionLocalOf<((String, String?) -> List<String>)?> { null }

/** 이 역으로 오는 열차들의 현재 위치를 노선 위에: 역 이름을 위에서 아래로(마지막이 이번 역), 열차가 있는 역에 열차 칩 */
@Composable
private fun TrainTrack(rows: List<SubwayArrival>, now: LocalDateTime, here: String, color: Color) {
    val variant = MaterialTheme.colorScheme.onSurfaceVariant
    val resolver = LocalTrainPath.current
    val lineId = rows.firstOrNull()?.lineId.orEmpty()
    val dest = rows.firstNotNullOfOrNull { it.dest }
    val names = remember(lineId, dest, here) { resolver?.invoke(lineId, dest).orEmpty() }
    val shown = rows.take(4)
    val norms = remember(names) { names.map { com.eunho.tagohub.data.StationName.norm(it) } }
    fun indexOf(a: SubwayArrival): Int {
        val c = a.current?.let { com.eunho.tagohub.data.StationName.norm(it) }?.takeIf { it.isNotEmpty() } ?: return -1
        return norms.indexOf(c).takeIf { it >= 0 } ?: norms.indexOfFirst { it.contains(c) || c.contains(it) }
    }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        if (names.size >= 2) {
            names.forEachIndexed { i, name ->
                val last = i == names.lastIndex
                val trains = shown.filter { indexOf(it) == i }
                Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
                    // 노선 띠: 위아래로 이어진 선 + 역 점
                    Box(Modifier.width(26.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
                        Column(Modifier.fillMaxHeight()) {
                            Box(Modifier.width(5.dp).weight(1f).align(Alignment.CenterHorizontally).background(if (i == 0) Color.Transparent else color))
                            Box(Modifier.width(5.dp).weight(1f).align(Alignment.CenterHorizontally).background(if (last) Color.Transparent else color))
                        }
                        if (last) Box(Modifier.size(18.dp).background(MaterialTheme.colorScheme.surface, androidx.compose.foundation.shape.CircleShape).border(4.dp, color, androidx.compose.foundation.shape.CircleShape))
                        else Box(Modifier.size(11.dp).background(MaterialTheme.colorScheme.surface, androidx.compose.foundation.shape.CircleShape).border(3.dp, color, androidx.compose.foundation.shape.CircleShape))
                    }
                    Text(
                        name,
                        Modifier.weight(1f).padding(start = 10.dp, top = 9.dp, bottom = 9.dp),
                        fontSize = if (last) 15.sp else 14.sp,
                        fontWeight = if (last || trains.isNotEmpty()) FontWeight.ExtraBold else FontWeight.Medium,
                        color = if (last || trains.isNotEmpty()) MaterialTheme.colorScheme.onSurface else variant,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        trains.forEach { a ->
                            Text(
                                "🚇 ${a.dest?.let { "${it}행" } ?: ""} · ${arrivalMain(a, now)}".replace("  ", " "),
                                fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
            // 이 구간 밖(더 먼 곳)에서 오는 열차
            val outside = shown.filter { indexOf(it) < 0 }
            if (outside.isNotEmpty()) {
                Text(
                    outside.joinToString("   ") { a -> "${a.current ?: "위치 확인 중"} · ${arrivalMain(a, now)}" },
                    Modifier.padding(top = 6.dp), fontSize = 12.sp, color = variant, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            return@Column
        }
        // 노선 순서를 모를 때: 열차마다 "현재 역 ●━━ 이번 역"
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            rows.take(3).forEach { a ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.width(76.dp)) {
                        Text(a.current ?: "위치 확인 중", fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(a.dest?.let { "${it}행" } ?: a.lineText, fontSize = 12.sp, color = variant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Box(Modifier.size(12.dp).background(color, androidx.compose.foundation.shape.CircleShape))
                    Box(Modifier.weight(1f).height(4.dp).background(color.copy(alpha = 0.45f)))
                    Box(Modifier.size(16.dp).background(MaterialTheme.colorScheme.surface, androidx.compose.foundation.shape.CircleShape).border(4.dp, color, androidx.compose.foundation.shape.CircleShape))
                    Column(Modifier.width(64.dp), horizontalAlignment = Alignment.End) {
                        Text(here.ifBlank { "이번 역" }, fontSize = 12.sp, color = variant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(arrivalMain(a, now), fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = color)
                    }
                }
            }
        }
    }
}

@Composable
private fun ArrivalRow(a: SubwayArrival, now: LocalDateTime, onClick: (() -> Unit)? = null) {
    val variant = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 호선 원형 배지 (노선도처럼)
        val lineName = SeoulLines.byId[a.lineId]?.apiName
        if (lineName != null) {
            LineBadge(lineBadgeLabel(lineName), subwayLineColor(lineName), size = 36.dp)
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(
                a.lineText.ifBlank { a.dest?.let { "${it}행" } ?: "" } + if (onClick != null) "  ›" else "",
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Bold,
            )
            val sub = listOfNotNull(
                a.upDown.ifBlank { null },
                a.message.takeIf { (a.seconds ?: 0) > 0 && it.isNotBlank() },
                a.current?.let { "현재 $it" },
            ).joinToString("   ")
            if (sub.isNotEmpty()) {
                Text(sub, style = MaterialTheme.typography.bodySmall, color = variant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.End) {
            val main = arrivalMain(a, now)
            AnimatedValueText(main, label = "subway-arrival") { value ->
                Text(
                    value,
                    style = MaterialTheme.typography.titleLarge.merge(Tnum),
                    fontWeight = FontWeight.Black,
                    // 도착 시간은 빨간 글씨 (정류소·지하철 도착 목록 공통)
                    color = if (LocalDarkTheme.current) Color(0xFFFF8A80) else Color(0xFFD7262E),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (a.express) Pill("급행", Color(0xFFD7262E), filled = false)
                if (a.last) Pill("막차", ModeColor.Subway, filled = false)
            }
        }
    }
}

// ───────────────────────── 노선 선택 (시간표·출구 공용) ─────────────────────────

/** 환승역이면 TAGO 노선별 역 ID 가 달라 노선을 골라야 한다. 노선이 하나면 칩을 숨긴다. */
@Composable
private fun LinePicker(d: StationDetail, c: StationDetailController, content: @Composable (SubwayStation) -> Unit) {
    val lines by d.tagoLines.collectAsStateWithLifecycle()
    val selected by d.line.collectAsStateWithLifecycle()
    LoadView(
        lines,
        isEmpty = { it.isEmpty() },
        emptyText = "TAGO 지하철 정보에서 이 역을 찾지 못했어요.",
    ) { list ->
        Column(Modifier.fillMaxSize()) {
            if (list.size > 1) {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(list) { s ->
                        val lc = subwayLineColor(s.routeName)
                        FilterChip(
                            selected = selected?.id == s.id,
                            onClick = { c.selectLine(d, s) },
                            label = { Text(s.routeName) },
                            colors = FilterChipDefaults.filterChipColors(selectedContainerColor = lc, selectedLabelColor = Color.White),
                        )
                    }
                }
            }
            selected?.let { content(it) }
        }
    }
}

// ───────────────────────── 시간표 ─────────────────────────

@Composable
private fun TimetableTab(d: StationDetail, c: StationDetailController) {
    LinePicker(d, c) { line ->
        val day by d.dayType.collectAsStateWithLifecycle()
        val upDown by d.upDown.collectAsStateWithLifecycle()
        val source by d.timetableSource.collectAsStateWithLifecycle()
        val schedule by d.schedule.collectAsStateWithLifecycle()
        val kricSchedule by d.kricTimetable.collectAsStateWithLifecycle()
        val kricStops by d.kricStops.collectAsStateWithLifecycle()
        val noSaturday by d.noSaturday.collectAsStateWithLifecycle()
        val lineColor = subwayLineColor(line.routeName)
        Column(Modifier.fillMaxSize()) {
            SingleChoiceSegmentedButtonRow(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
            ) {
                listOf(SubwayTimetableSource.Tago to "역별 시간표", SubwayTimetableSource.Kric to "열차별 시간표")
                    .forEachIndexed { i, (option, label) ->
                        SegmentedButton(
                            selected = source == option,
                            onClick = { c.setTimetableSource(d, option) },
                            shape = SegmentedButtonDefaults.itemShape(i, 2),
                        ) { Text(label) }
                    }
            }
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                // 토요일 시간표가 따로 없는 역(서울 등): "평일 / 토요일·휴일" 둘 (열차별 시간표는 그대로 셋)
                val shown = if (noSaturday && source == SubwayTimetableSource.Tago) listOf(DayType.Weekday, DayType.Sunday) else DayType.entries
                items(shown) { t ->
                    val merged = noSaturday && source == SubwayTimetableSource.Tago && t == DayType.Sunday
                    FilterChip(
                        selected = t == day || (merged && day == DayType.Saturday),
                        onClick = { c.setDay(d, t) },
                        label = { Text(if (merged) "토요일·휴일" else t.label) },
                    )
                }
            }
            if (source == SubwayTimetableSource.Tago) {
                SingleChoiceSegmentedButtonRow(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp)
                ) {
                    listOf("U" to "상행", "D" to "하행").forEachIndexed { i, (code, label) ->
                        SegmentedButton(
                            selected = upDown == code,
                            onClick = { c.setUpDown(d, code) },
                            shape = SegmentedButtonDefaults.itemShape(i, 2),
                        ) { Text(label) }
                    }
                }
            }
            if (source == SubwayTimetableSource.Tago) {
                LoadView(
                    schedule,
                    onRetry = { c.loadSchedule(d) },
                    isEmpty = { it.isEmpty() },
                    emptyText = "이 조건의 시간표가 없어요. 종착역이면 반대 방향을 확인하세요.",
                ) { list ->
                    // 토요일·휴일을 하나로 보이는 역이면 토요일에 "토요일·휴일"을 골라도 오늘 시간표
                    val weekend = setOf(DayType.Saturday, DayType.Sunday)
                    val today = DayType.today()
                    TimetableBoard(list, lineColor, live = day == today || (noSaturday && day in weekend && today in weekend))
                }
            } else {
                LoadView(
                    kricSchedule,
                    onRetry = { c.loadKricTimetable(d) },
                    isEmpty = { it.isEmpty() },
                    emptyText = "이 역의 열차별 운행시각 정보가 없어요.",
                ) { list -> KricTimetableBoard(list, lineColor, kricStops) { trainNo -> c.toggleKricStops(d, trainNo) } }
            }
        }
    }
}

@Composable
private fun KricTimetableBoard(
    list: List<KricTrainStop>,
    lineColor: Color,
    stops: Map<String, Load<List<com.eunho.tagohub.data.KricStopTime>>> = emptyMap(),
    onToggleStops: (String) -> Unit = {},
) {
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Row(
                Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("열차번호", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = lineColor)
                Text("도착", Modifier.width(64.dp), textAlign = TextAlign.End, style = MaterialTheme.typography.labelLarge)
                Text("출발", Modifier.width(64.dp), textAlign = TextAlign.End, style = MaterialTheme.typography.labelLarge)
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
        items(list, key = { "${it.trainNo}_${it.arrivalTime}_${it.departureTime}" }) { stop ->
            Row(
                Modifier.padding(horizontal = 16.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    stop.trainNo.ifBlank { "열차" },
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Medium,
                )
                Text(
                    stop.arrivalTime?.let(TagoTime::clockText).orEmpty().ifBlank { "—" },
                    Modifier.width(64.dp),
                    textAlign = TextAlign.End,
                    style = MaterialTheme.typography.bodyLarge.merge(Tnum),
                )
                Text(
                    stop.departureTime?.let(TagoTime::clockText).orEmpty().ifBlank { "—" },
                    Modifier.width(64.dp),
                    textAlign = TextAlign.End,
                    style = MaterialTheme.typography.bodyLarge.merge(Tnum),
                )
            }
            // 정차역 보기: 이 열차가 서는 역을 시각과 함께 (역마다 따로인 KRIC 시각표를 모아 만들어 처음 한 번은 몇 초 걸림)
            if (stop.trainNo.isNotBlank()) {
                val open = stops[stop.trainNo]
                androidx.compose.material3.TextButton(onClick = { onToggleStops(stop.trainNo) }, Modifier.padding(horizontal = 8.dp)) {
                    Text(if (open == null) "정차역 보기" else "정차역 닫기", color = lineColor, fontWeight = FontWeight.Bold)
                }
                when (open) {
                    null, is Load.Idle -> Unit
                    is Load.Loading -> Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        androidx.compose.material3.CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("이 열차의 정차역을 찾는 중…", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    is Load.Fail -> Text(open.message, Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    is Load.Ok -> Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) {
                        open.value.forEach { s ->
                            Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(s.stationName, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    (s.departureTime ?: s.arrivalTime)?.let(TagoTime::clockText).orEmpty().ifBlank { "—" },
                                    style = MaterialTheme.typography.bodyMedium.merge(Tnum),
                                )
                            }
                        }
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

@Composable
private fun RouteTab(d: StationDetail, c: StationDetailController) {
    LinePicker(d, c) { line ->
        val route by d.kricRoute.collectAsStateWithLifecycle()
        val codes by d.kricCodes.collectAsStateWithLifecycle()
        val selectedStationCode = remember(line, codes) { codes?.stationCode }
        LaunchedEffect(line.id) {
            if (d.kricRoute.value !is Load.Ok) c.loadKricRoute(d)
        }
        LoadView(
            route,
            onRetry = { c.loadKricRoute(d) },
            isEmpty = { it.isEmpty() },
            emptyText = "이 노선의 역 정보가 없어요.",
        ) { stations ->
            LazyColumn(Modifier.fillMaxSize()) {
                items(stations, key = { "${it.stationOrder}_${it.stationCode}" }) { station ->
                    KricRouteRow(station, station.stationCode == selectedStationCode)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}

@Composable
private fun KricRouteRow(station: KricRouteStation, selected: Boolean) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (selected) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            station.stationOrder.toString(),
            Modifier.width(40.dp),
            style = MaterialTheme.typography.bodyMedium.merge(Tnum),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            station.stationName.ifBlank { "역명 정보 없음" },
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
        )
    }
}

/** 역 시간표 게시판: 시(時) 열 + 분 목록. 행선지마다 색이 다르다. */
@Composable
private fun TimetableBoard(list: List<SubwayDeparture>, lineColor: Color, live: Boolean) {
    val destinations = remember(list) {
        list.groupingBy { it.endStationName }.eachCount().entries.sortedByDescending { it.value }.map { it.key }
    }
    val palette = listOf(lineColor, Color(0xFF5A6474), Color(0xFFB4462E), Color(0xFF2F7D5B), Color(0xFF7A4FB5), Color(0xFFB08A1E))
    val destColor = remember(destinations, lineColor) {
        destinations.withIndex().associate { (i, n) -> n to palette[i % palette.size] }
    }
    val nowService = remember(list) { LocalTime.now().let { TagoTime.serviceMinute(it.hour * 60 + it.minute) } }
    val next = remember(list, live) { if (live) list.firstOrNull { it.serviceMinute >= nowService } else null }
    val hours = remember(list) { list.groupBy { it.serviceMinute / 60 }.toSortedMap().toList() }
    val listState = rememberLazyListState()

    LaunchedEffect(list, live) {
        val n = next ?: return@LaunchedEffect
        val idx = hours.indexOfFirst { it.first == n.serviceMinute / 60 }
        if (idx > 0) listState.scrollToItem(idx)
    }

    LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
        item {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                if (next != null) {
                    val wait = next.serviceMinute - nowService
                    Text(
                        "다음 열차 ${TagoTime.clockText(next.serviceMinute % 1440)} ${next.endStationName}행, " +
                            if (wait <= 0) "곧 출발" else "${Fmt.minutes(wait)} 후",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = lineColor,
                    )
                    Spacer(Modifier.height(6.dp))
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    destinations.forEach { dest ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                Modifier
                                    .size(10.dp)
                                    .clip(CircleShape)
                                    .background(destColor[dest] ?: lineColor)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text("${dest}행", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
        items(hours) { (hour, deps) ->
            Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                Text(
                    String.format(Locale.ROOT, "%02d", hour % 24),
                    modifier = Modifier.width(44.dp),
                    style = MaterialTheme.typography.headlineSmall.merge(Tnum),
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                FlowRow(
                    Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    deps.forEach { dep ->
                        val isNext = dep == next
                        val col = destColor[dep.endStationName] ?: lineColor
                        Text(
                            String.format(Locale.ROOT, "%02d", dep.serviceMinute % 60) + if (dep.arrivalOnly) "착" else "",
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(if (isNext) col else Color.Transparent)
                                .padding(horizontal = 6.dp, vertical = 3.dp),
                            style = MaterialTheme.typography.titleMedium.merge(Tnum),
                            fontWeight = if (isNext) FontWeight.Bold else FontWeight.Medium,
                            color = if (isNext) Color.White else col,
                        )
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

// ───────────────────────── 출구정보 ─────────────────────────

@Composable
private fun ExitsTab(d: StationDetail, c: StationDetailController) {
    LinePicker(d, c) { line ->
        val exits by d.exits.collectAsStateWithLifecycle()
        LaunchedEffect(line.id) { if (d.exits.value is Load.Idle) c.loadExits(d) }
        val color = subwayLineColor(line.routeName)
        LoadView(exits, onRetry = { c.loadExits(d) }, isEmpty = { it.isEmpty() }, emptyText = "출구 정보가 없어요.") { list ->
            LazyColumn(Modifier.fillMaxSize()) {
                items(list) { e ->
                    ExitRow(e, color)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}

@Composable
private fun ExitRow(e: ExitInfo, color: Color) {
    Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
        Box(
            Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(color),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                e.exitNo,
                color = Color.White,
                style = MaterialTheme.typography.titleMedium.merge(Tnum),
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                maxLines = 1,
            )
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            if (e.facilities.isNotEmpty()) Text(e.facilities.joinToString(", "), style = MaterialTheme.typography.bodyMedium)
            if (e.buses.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    e.buses.forEach { Pill(it, ModeColor.Bus, filled = false) }
                }
            }
        }
    }
}
