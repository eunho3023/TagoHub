package com.eunho.tagohub.ui.home

import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DirectionsSubway
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.ui.bus.RouteListRow
import com.eunho.tagohub.ui.common.riseIn
import com.eunho.tagohub.ui.bus.StopListRow
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.ui.map.MapViewModel

/** "350m" · "1.2km" */
private fun meterText(m: Int?): String? = m?.let { if (it >= 1000) "%.1fkm".format(it / 1000.0) else "${it}m" }

/**
 * 검색 결과 보기 (카카오맵·네이버 지도처럼, 웹 홈 검색과 같음): 지도 아래 칸에 장소·노선·정류장 탭.
 * 내 위치(다른 도시를 보고 있으면 지도 가운데)에서 가까운 순, 거리는 내 위치에서. 장소 탭은 「현 지도에서 다시 찾기」. 지도에는 고른 탭의 핀
 */
@Composable
fun SearchResultSheet(vm: MapViewModel, maxHeight: Dp) {
    val view by vm.searchView.collectAsStateWithLifecycle()
    val v = view ?: return
    val tab by vm.searchTab.collectAsStateWithLifecycle()
    // by 로 받지 않음: 목록(LazyColumn)이 다시 찾느라 비운 값(null)을 화면보다 먼저 읽어, 「지도 중심」을 누르면 앱이 꺼졌음 (2026-12-28)
    val places = vm.searchPlacesFound.collectAsStateWithLifecycle().value
    val bus by vm.busResult.collectAsStateWithLifecycle()
    val progress by vm.busProgress.collectAsStateWithLifecycle()
    val names by vm.cityNames.collectAsStateWithLifecycle()
    val routes = (bus as? Load.Ok)?.value?.routes.orEmpty()
    val stops = remember(bus, v) { vm.searchStopRows() }
    val busDone = bus is Load.Ok || bus is Load.Fail

    // 처음 탭: 적은 번호의 노선이 있으면 노선, 장소가 있으면 장소, 없으면 정류장, 그것도 없으면 노선 (웹과 같음). 장소를 다 받은 뒤 한 번만 고름
    val finding = progress != null && routes.isEmpty()
    LaunchedEffect(v.q, places == null, busDone, finding) {
        if (places != null && busDone && !finding && vm.firstSearchTab()) {
            val pick = when {
                // 적은 번호의 노선이 있으면 노선부터 (웹 home.js 와 같음)
                routes.firstOrNull()?.let { com.eunho.tagohub.data.RouteQuery.split(v.q, names).exact(it.routeNo) } == true -> 1
                places.isNotEmpty() -> 0
                stops.isNotEmpty() -> 2
                routes.isNotEmpty() -> 1
                else -> 0
            }
            if (pick != vm.searchTab.value) vm.pickSearchTab(pick)
        }
    }
    // 정류장 결과가 늦게 오거나 바뀌면 지도 점도 다시
    LaunchedEffect(stops) { if (vm.searchTab.value == 2) vm.pushSearchMarks() }

    Surface(
        Modifier.fillMaxWidth().height(maxHeight * 0.45f),
        shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 8.dp,
    ) {
        Column(Modifier.navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("「${v.q}」 검색 결과", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                IconButton(onClick = { vm.closeSearch() }) { Icon(Icons.Filled.Close, contentDescription = "검색 결과 닫기") }
            }
            // 탭: 장소 · 노선 · 정류장 (개수)
            Row(Modifier.fillMaxWidth()) {
                listOf(
                    Triple(0, "장소", places?.size),
                    Triple(1, "노선", if (busDone) routes.size else null),
                    Triple(2, "정류장", if (busDone) stops.size else null),
                ).forEach { (i, label, n) ->
                    val on = tab == i
                    Column(Modifier.weight(1f).selectable(selected = on, role = androidx.compose.ui.semantics.Role.Tab) { vm.firstSearchTab(); vm.pickSearchTab(i) }, horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            label + (n?.let { " $it" } ?: ""),
                            Modifier.padding(vertical = 10.dp),
                            textAlign = TextAlign.Center,
                            fontWeight = if (on) FontWeight.ExtraBold else FontWeight.Medium,
                            color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Box(Modifier.fillMaxWidth().height(3.dp).background(if (on) MaterialTheme.colorScheme.primary else Color.Transparent))
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            SearchBasePicker { vm.rebaseSearch() }
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(if (tab == 0 && com.eunho.tagohub.ui.common.isBigText()) "가까운 순" else if (v.mine) "내 위치에서 가까운 순"
                    else "지도 가운데에서 가까운 순" + if (vm.knowsMe) " · 거리는 내 위치에서" else "", Modifier.weight(1f), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (tab == 0) TextButton(onClick = { vm.searchHere() }) {
                    Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("현 지도에서 다시 찾기", fontSize = 13.sp)
                }
            }
            progress?.let { (done, total) ->
                if (tab == 1) LinearProgressIndicator(progress = { if (total == 0) 0f else done.toFloat() / total }, modifier = Modifier.fillMaxWidth())
            }
            val empty: @Composable (String) -> Unit = { msg -> Text(msg, Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
            when (tab) {
                0 -> when {
                    places == null -> empty("찾는 중…")
                    places.isEmpty() -> empty("맞는 장소가 없어요. 지도를 옮기고 「현 지도에서 다시 찾기」를 눌러 보세요.")
                    else -> LazyColumn {
                        itemsIndexed(places, key = { i, p -> "$i:${p.name}" }) { i, p ->
                            Row(
                                Modifier.fillMaxWidth().then(if (i < 12) Modifier.riseIn(i) else Modifier).clickable { vm.pickPlace(p) }.padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(Modifier.width(28.dp)) {
                                    Text("${i + 1}", fontWeight = FontWeight.Bold, fontSize = 13.sp,
                                        color = if (i < 15) Color(0xFFE5483F) else MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                Column(Modifier.weight(1f)) {
                                    Text(p.name, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    val sub = listOfNotNull(meterText(p.distance), p.category, p.address).joinToString(" · ")
                                    if (sub.isNotEmpty()) Text(sub, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
                1 -> when {
                    !busDone || finding -> empty("찾는 중…")
                    routes.isEmpty() -> empty(if (v.q.any(Char::isDigit)) "맞는 노선이 없어요. 번호를 다시 확인하거나 정류장 이름으로 찾아보세요." else "노선은 번호로 찾아요 (예: 101, 마을 3).")
                    else -> LazyColumn {
                        itemsIndexed(routes.take(60), key = { i, r -> "$i:${r.routeId}" }) { i, r ->
                            androidx.compose.foundation.layout.Box(if (i < 12) Modifier.riseIn(i) else Modifier) { RouteListRow(r, names[r.cityCode]) { vm.pickRoute(r) } }
                        }
                        com.eunho.tagohub.data.RouteQuery.more(routes.size, 60)?.let { m -> item { androidx.compose.material3.Text(m, Modifier.padding(16.dp), style = androidx.compose.material3.MaterialTheme.typography.bodySmall) } }
                    }
                }
                else -> when {
                    !busDone -> empty("찾는 중…")
                    stops.isEmpty() -> empty("맞는 정류장이 없어요. 정류장 안내판의 번호로도 찾을 수 있어요.")
                    else -> LazyColumn {
                        itemsIndexed(stops, key = { i, s -> "$i:${s.name}:${s.lat}" }) { i, s ->
                            androidx.compose.foundation.layout.Box(if (i < 12) Modifier.riseIn(i) else Modifier) { when (s) {
                                is MapViewModel.StopRow.Stop -> {
                                    val dir by produceState<String?>(null, s.stop.nodeId) { value = vm.stopDirection(s.stop.nodeId)?.let { "$it 방면" } }
                                    StopListRow(
                                        s.stop, meterText(s.dist),
                                        listOfNotNull(names[s.stop.cityCode], dir).joinToString(" · ").ifEmpty { null },
                                        vm.stopNumbers(s.stop),
                                    ) { vm.openSearchStop(s) }
                                }
                                is MapViewModel.StopRow.Station -> Row(
                                    Modifier.fillMaxWidth().clickable { vm.openSearchStop(s) }.padding(horizontal = 16.dp, vertical = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Icon(Icons.Filled.DirectionsSubway, contentDescription = null, tint = Color(0xFF6A3FC8), modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(10.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(s.group.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                                        if (s.group.displayLines.isNotEmpty()) Text(s.group.displayLines.joinToString(" · "),
                                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                    meterText(s.dist)?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary) }
                                }
                            } }
                            HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                        }
                    }
                }
            }
        }
    }
}
