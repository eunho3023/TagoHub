package com.eunho.tagohub.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DirectionsBus
import androidx.compose.material.icons.filled.DirectionsSubway
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Place
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.Place2
import com.eunho.tagohub.data.StationGroup
import com.eunho.tagohub.ui.bus.RouteListRow
import com.eunho.tagohub.ui.bus.StopListRow
import com.eunho.tagohub.ui.common.MessageBox
import com.eunho.tagohub.ui.common.Pill
import com.eunho.tagohub.ui.common.SearchBox
import com.eunho.tagohub.ui.common.SectionHeader
import com.eunho.tagohub.ui.map.MapViewModel
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.theme.subwayLineColor

/** 어느 화면의 검색인지: 홈은 전부, 버스 탭은 정류소·노선, 지하철 탭은 역만 */
enum class SearchScope { All, Bus, Subway }

/** 검색 결과를 눌렀을 때 할 일 (화면이 지도를 열고 그곳으로 보냄) */
class SearchActions(
    val onPlace: (Place2) -> Unit,
    val onStation: (StationGroup) -> Unit,
    val onStop: (BusStop) -> Unit,
    val onRoute: (BusRoute) -> Unit,
    /** 결과 줄의 「출발」「도착」 (true = 출발). 없으면 단추를 안 보임 */
    val onEnd: ((com.eunho.tagohub.ui.map.PlanPoint, Boolean) -> Unit)? = null,
)

/** 검색 기준 고르기 「내 위치 중심」/「지도 중심」 ([com.eunho.tagohub.data.SearchBase], 웹 searchbase.js) */
@Composable
fun SearchBasePicker(onChange: () -> Unit = {}) {
    val map by com.eunho.tagohub.data.SearchBase.map.collectAsStateWithLifecycle()
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((label, on) in listOf("내 위치 중심" to false, "지도 중심" to true)) com.eunho.tagohub.ui.common.PillChip(label, map == on, {
            if (map != on) { com.eunho.tagohub.data.SearchBase.set(on); onChange() }
        })
    }
}

/** 결과 줄 오른쪽 「출발」「도착」: 그곳을 바로 길찾기에 넣음 (웹 검색 결과와 같음, 2026-12-22) */
@Composable
private fun EndButtons(actions: SearchActions, name: String, sub: String?, lat: Double?, lng: Double?) {
    val go = actions.onEnd ?: return
    if (lat == null || lng == null) return
    val point = com.eunho.tagohub.ui.map.PlanPoint(name, sub, lat, lng)
    for ((label, from) in listOf("출발" to true, "도착" to false)) androidx.compose.material3.TextButton(
        onClick = { go(point, from) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 6.dp),
        modifier = Modifier.widthIn(min = 44.dp).semantics { contentDescription = "$name $label" },
    ) { Text(label) }
}

/**
 * 검색창 + 그 아래 결과. 지도를 띄우지 않고 이 화면 안에서 결과를 보여 준다.
 * 입력을 멈추면(0.3초) 엔터 없이 바로 검색하고, 초성("ㅅㅇㅇ")도 된다.
 * 장소는 브이월드 검색이라 초성은 안 되고, 지하철역·버스 정류소는 초성으로 찾는다.
 * 숫자가 든 말(노선번호)은 전국 검색이라 호출이 많아 엔터를 눌렀을 때만 찾는다.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchPanel(
    vm: MapViewModel,
    scope: SearchScope,
    query: String,
    onQuery: (String) -> Unit,
    actions: SearchActions,
    modifier: Modifier = Modifier,
    /** 검색창을 눌렀는지(글자를 칠 수 있는 상태) 바뀔 때 알림. 화면이 이때 다른 구역을 접어서 검색 중처럼 보이게 함 */
    onFocusChange: (Boolean) -> Unit = {},
    /** 검색창을 눌렀고 검색어가 비어 있을 때, 최근 검색어 아래에 더 보여 줄 것 (예: 최근 목적지) */
    whenFocused: @Composable () -> Unit = {},
) {
    // 결과를 눌러 연 검색어를 검색 기록에 남김
    val typed = androidx.compose.runtime.rememberUpdatedState(query)
    val actions = remember(actions) {
        SearchActions(
            onPlace = { com.eunho.tagohub.data.SearchHistory.add(typed.value); actions.onPlace(it) },
            onStation = { com.eunho.tagohub.data.SearchHistory.add(typed.value); actions.onStation(it) },
            onStop = { com.eunho.tagohub.data.SearchHistory.add(typed.value); actions.onStop(it) },
            onRoute = { com.eunho.tagohub.data.SearchHistory.add(typed.value); actions.onRoute(it) },
            onEnd = actions.onEnd?.let { go -> { p, from -> com.eunho.tagohub.data.SearchHistory.add(typed.value); go(p, from) } },
        )
    }
    val history by com.eunho.tagohub.data.SearchHistory.items.collectAsStateWithLifecycle()
    var focused by remember { mutableStateOf(false) }      // 검색창을 눌러 글자를 칠 수 있는 상태인지 (최근 검색은 이때만 보임)

    Column(modifier.fillMaxWidth()) {
        SearchBox(
            query, onQuery, "검색하기",
            onSearch = { if (scope != SearchScope.Subway && query.isNotBlank()) vm.searchBus(query) },
            onFocusChange = { focused = it; onFocusChange(it) },
        )
        if (query.isBlank()) {
            // 검색창을 누르면(검색어가 비어 있을 때) 그 아래에 최근 검색어를 보여 줌 (누르면 그 말로 검색, ✕ 로 하나씩 지움)
            if (focused && history.isNotEmpty()) {
                SectionHeader("최근 검색")
                history.take(8).forEach { h ->
                    Row(Modifier.fillMaxWidth().clickable { onQuery(h) }.padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(h, Modifier.weight(1f).padding(vertical = 10.dp), style = MaterialTheme.typography.bodyLarge)
                        androidx.compose.material3.IconButton(onClick = { com.eunho.tagohub.data.SearchHistory.remove(h) }) {
                            Icon(Icons.Filled.Close, contentDescription = "$h 지우기", modifier = Modifier.size(18.dp))
                        }
                    }
                }
            }
            if (focused) whenFocused()
            return@Column
        }
        SearchResults(vm, scope, query, actions, onQuery)
    }
}

/**
 * 검색 결과 (장소·지하철역·노선·정류장). 검색어를 멈추면(0.3초) 바로 찾고, 숫자가 든 말(노선번호)은 엔터를 눌렀을 때만 전국 검색.
 * [SearchPanel] 과 전체 화면 검색([SearchPage])이 함께 씀. 검색어가 비면 화면에서 빠지면서 버스 검색을 비움.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchResults(vm: MapViewModel, scope: SearchScope, query: String, actions: SearchActions, onQuery: (String) -> Unit) {
    val busLatest by vm.busResult.collectAsStateWithLifecycle()
    // 숫자가 든 말은 눌러야 찾아서, 검색어를 고치면 앞 검색어의 노선이 새 검색어의 결과처럼 남아 있었음 → 지금 검색어 것만 (2026-12-24)
    val asked = vm.busQuery == query.trim()
    val busResult = if (asked || !query.any(Char::isDigit)) busLatest else Load.Idle
    val progress by vm.busProgress.collectAsStateWithLifecycle()
    val names by vm.cityNames.collectAsStateWithLifecycle()
    var settled by remember { mutableStateOf("") }
    var placesDown by remember(query, scope) { mutableStateOf(false) }
    val byMap by com.eunho.tagohub.data.SearchBase.map.collectAsStateWithLifecycle()
    val places by produceState(emptyList<Place2>(), query, scope, byMap) {
        value = emptyList()
        if (scope == SearchScope.All && query.isNotBlank()) {
            kotlinx.coroutines.delay(300)
            value = vm.searchPlaces(query)
            placesDown = value.isEmpty() && com.eunho.tagohub.data.PublicGeo.placesDown
        }
    }
    val stations = remember(query, scope) { if (scope != SearchScope.Bus && query.isNotBlank()) vm.searchStations(query, 10) else emptyList() }

    LaunchedEffect(query, scope) {
        if (query.isBlank()) {
            settled = ""
            vm.clearBusSearch()
            return@LaunchedEffect
        }
        kotlinx.coroutines.delay(300)
        settled = query
        if (scope != SearchScope.Subway && !query.any(Char::isDigit)) vm.searchBus(query)
    }
    // 검색 결과 보기(지도 위 탭)로 넘어가면 그 검색은 그대로 둠. 다른 말을 쳤다가 닫았으면 결과 보기 검색어로 다시
    DisposableEffect(Unit) {
        onDispose {
            val v = vm.searchView.value
            if (v == null) vm.clearBusSearch() else if (vm.busQuery != v.q) vm.searchBus(v.q)
        }
    }
    // 거리(내 위치에서, 모르면 지도 가운데에서): 장소·정류장 줄에 "1.2km". 정류장은 내 위치, 다른 도시를 보고 있으면 지도 가운데에서 가까운 순
    val base = remember(query, byMap) { vm.searchBase() }
    fun far(lat: Double?, lng: Double?): Int? = if (base == null || lat == null || lng == null) null else vm.searchMeters(base.lat, base.lng, lat, lng)
    fun order(lat: Double?, lng: Double?): Int = if (base == null || lat == null || lng == null) Int.MAX_VALUE
        else com.eunho.tagohub.core.Geo.meters(base.lat, base.lng, lat, lng).toInt()
    fun farText(m: Int?): String? = m?.let { if (it >= 1000) "%.1fkm".format(it / 1000.0) else "${it}m" }

    val busResults: @Composable () -> Unit = {
        if (scope != SearchScope.Subway) {
            when (val r = busResult) {
                is Load.Ok -> {
                    if (r.value.routes.isNotEmpty()) {
                        SectionHeader("노선 ${r.value.routes.size}")
                        r.value.routes.take(60).forEach { route -> RouteListRow(route, names[route.cityCode]) { actions.onRoute(route) } }
                        com.eunho.tagohub.data.RouteQuery.more(r.value.routes.size, 60)?.let { Text(it, Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                    if (r.value.stops.isNotEmpty()) {
                        SectionHeader("정류장 ${r.value.stops.size}")
                        val near = remember(r.value.stops, byMap) { r.value.stops.sortedBy { order(it.lat, it.lng) } }
                        near.take(30).forEach { st ->
                            val dir by produceState<String?>(null, st.nodeId) { value = vm.stopDirection(st.nodeId)?.let { "$it 방면" } }
                            Row(verticalAlignment = Alignment.CenterVertically) { Box(Modifier.weight(1f)) { StopListRow(st, farText(far(st.lat, st.lng)), listOfNotNull(names[st.cityCode], dir).joinToString(" · ").ifEmpty { null }, vm.stopNumbers(st)) { actions.onStop(st) } }; EndButtons(actions, st.name, null, st.lat, st.lng) }
                        }
                    }
                    r.value.warning?.let { Text(it, Modifier.padding(12.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                }
                is Load.Fail -> MessageBox(r.message, isError = true, onRetry = { vm.searchBus(query) })
                else -> Unit
            }
        }
    }
    // 번호로 찾았으면 노선이 먼저: 장소 아래에 두니 눌러도 아무 일이 없는 것처럼 보였음 (2026-12-24)
    val byNumber = asked && query.any(Char::isDigit)

    Column(Modifier.fillMaxWidth()) {
        if (scope != SearchScope.Subway && query.isNotBlank()) SearchBasePicker()
        progress?.let { (done, total) ->
            LinearProgressIndicator(progress = { if (total == 0) 0f else done.toFloat() / total }, modifier = Modifier.fillMaxWidth(), color = ModeColor.Bus)
            Text(
                "전국 검색 중  $done / $total 지역",
                Modifier.padding(horizontal = 4.dp, vertical = 4.dp),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        // 버스 번호: 전국 여러 지역에 물어야 해서 누를 때만 찾음. 예전엔 아무 안내가 없어 노선이 없는 줄 알았음 (2026-12-24)
        if (scope != SearchScope.Subway && !asked && query.any(Char::isDigit)) Row(
            Modifier.fillMaxWidth().clickable { vm.searchBus(query) }.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.DirectionsBus, contentDescription = null, tint = ModeColor.Bus, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(10.dp))
            Text("「${query.trim()}」 버스 노선·정류장 번호 찾기", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = MaterialTheme.colorScheme.primary)
        }
        if (byNumber) busResults()
        if (scope == SearchScope.All && query.trim().length >= 2) AiPlaceSearch(vm, query.trim(), actions)
        if (places.isNotEmpty()) {
            SectionHeader("장소 ${places.size}")
            places.take(8).forEach { pl ->
                Row(
                    Modifier.fillMaxWidth().clickable { actions.onPlace(pl) }.padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Place, contentDescription = null, tint = Color(0xFFE53935), modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(pl.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                        Text(
                            listOfNotNull(farText(far(pl.lat, pl.lng)), pl.category, pl.address).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    EndButtons(actions, pl.name, pl.address, pl.lat, pl.lng)
                }
            }
        }
        if (stations.isNotEmpty()) {
            SectionHeader("지하철역 ${stations.size}")
            stations.forEach { g ->
                Row(
                    Modifier.fillMaxWidth().clickable { actions.onStation(g) }.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.DirectionsSubway, contentDescription = null, tint = ModeColor.Subway, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(g.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                        if (g.displayLines.isNotEmpty()) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(top = 4.dp)) {
                                g.displayLines.take(4).forEach { Pill(it, subwayLineColor(it)) }
                            }
                        }
                    }
                    EndButtons(actions, g.name + if (g.name.endsWith("역")) "" else "역", null, g.lat, g.lng)
                }
            }
        }
        if (!byNumber) busResults()
        val nothing = settled == query && progress == null && places.isEmpty() && stations.isEmpty() &&
            (scope == SearchScope.Subway || (busResult as? Load.Ok)?.value?.let { it.stops.isEmpty() && it.routes.isEmpty() } == true)
        // 영어 자판으로 친 말이나 한두 글자 틀린 이름이면 비슷한 이름 추천 (휴대폰 안에서만 찾음)
        val korean = remember(query) { com.eunho.tagohub.data.Suggest.toKorean(query) }
        // 엉뚱한 장소가 한두 곳만 잡혀도 추천 (역·정류장·노선이 하나도 없을 때)
        val found = (busResult as? Load.Ok)?.value
        val weak = settled == query && progress == null && (scope == SearchScope.Subway || found != null) &&
            com.eunho.tagohub.data.Suggest.weak(query, places.map { it.name }, stations.size + (found?.let { it.stops.size + it.routes.size } ?: 0))
        val near by produceState(emptyList<String>(), query, weak) { value = if (weak && korean == null) vm.similarNames(query) else emptyList() }
        val hints = listOfNotNull(korean) + near
        if (hints.isNotEmpty()) FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            Text("이걸 찾으세요?", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            hints.forEach { h -> com.eunho.tagohub.ui.common.PillChip(h, false, { onQuery(h) }) }
        }
        // 서버가 장소를 못 찾아 온 것이면 "없다"고 하지 않고 다시 해 보라고 (역·정류장은 앱 안 자료로 찾음)
        if (nothing) MessageBox(if (placesDown) "장소 검색이 지금 잘 안 돼요. 잠시 뒤에 다시 해 보세요. (역·정류장 이름은 찾을 수 있어요)" else "검색 결과가 없어요. " + com.eunho.tagohub.data.Suggest.TIP)
        else if (placesDown && places.isEmpty()) Text("장소는 지금 찾지 못했어요. 역·정류장·노선만 보여요.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * AI 장소 검색 (2026-12-17 사용자 요청): "조용한 카페", "주차 되는 국밥집"처럼 말로 찾기.
 * 누를 때만 서버(/w/ai/place → Cloudflare Workers AI)에 물음. 찾은 곳은 보통 장소 결과처럼 누르면 고름
 */
@Composable
private fun AiPlaceSearch(vm: MapViewModel, query: String, actions: SearchActions) {
    var asked by remember(query) { mutableStateOf(false) }
    val result by produceState<com.eunho.tagohub.data.PublicGeo.AiPlaces?>(null, query, asked) {
        value = null
        if (asked) value = vm.aiPlaces(query)
    }
    if (!asked) {
        Row(
            Modifier.fillMaxWidth().clickable { asked = true }.padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text("AI로 장소 찾기", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = MaterialTheme.colorScheme.primary)
                Text("「$query」에 맞는 곳을 AI가 찾아요", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        return
    }
    val r = result
    SectionHeader(if (r == null || r.error != null) "AI 장소 찾기" else "AI 장소 찾기 ${r.places.size}")
    when {
        r == null -> LinearProgressIndicator(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp))
        r.error != null -> Text(
            if (r.error == "busy") "AI 검색을 많이 썼어요. 잠시 뒤 다시 해 주세요" else "AI 검색이 지금 안 돼요. 잠시 뒤 다시 해 주세요",
            Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error,
        )
        else -> {
            val why = listOfNotNull(if (!r.ai) "지금은 AI를 쓸 수 없어 AI 없이 찾았어요" else r.explain, r.queries.takeIf { it.isNotEmpty() }?.joinToString(", ", prefix = "찾은 말: ")).joinToString(" · ")
            if (why.isNotEmpty()) Text(why, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (r.places.isEmpty()) Text("맞는 장소를 못 찾았어요", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = MaterialTheme.typography.bodySmall)
            r.places.take(10).forEach { pl ->
                Row(
                    Modifier.fillMaxWidth().clickable { actions.onPlace(pl) }.padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Place, contentDescription = null, tint = Color(0xFFE53935), modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(pl.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                        Text(listOfNotNull(pl.category, pl.address).joinToString(" · "), style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}
