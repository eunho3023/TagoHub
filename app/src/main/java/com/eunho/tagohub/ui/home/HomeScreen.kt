package com.eunho.tagohub.ui.home

import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.History
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import com.eunho.tagohub.ui.common.pressScale
import com.eunho.tagohub.ui.common.riseIn
import com.eunho.tagohub.ui.map.MapMode
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AirportShuttle
import androidx.compose.material.icons.outlined.Directions
import androidx.compose.material.icons.outlined.DirectionsTransit
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.DirectionsBus
import androidx.compose.material.icons.outlined.DirectionsSubway
import androidx.compose.material.icons.outlined.Flight
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Map
import androidx.compose.material.icons.outlined.Navigation
import androidx.compose.material.icons.outlined.Traffic
import androidx.compose.material.icons.outlined.Train
import androidx.compose.material.icons.outlined.Work
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.material.icons.filled.Umbrella
import androidx.compose.material.icons.filled.NightsStay
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WbCloudy
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.Thermostat
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.gestures.draggable
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.data.Favorite
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.SavedKind
import com.eunho.tagohub.data.SavedPlace
import com.eunho.tagohub.ui.ModeJump
import com.eunho.tagohub.ui.common.AnimatedValueText
import com.eunho.tagohub.ui.bus.cardArrivalsFor
import com.eunho.tagohub.ui.map.MapViewModel
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import com.eunho.tagohub.ui.theme.NumberFont
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.theme.busRouteColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** 아래 탭: 홈(지도)·대중교통(버스·지하철·기차·고속시외·항공)·내비게이션·설정 */
enum class AppTab(val label: String, val icon: ImageVector) {
    Home("홈", Icons.Outlined.Home),
    Transit("대중교통", Icons.Outlined.DirectionsTransit),
    Navi("길찾기", Icons.Outlined.Directions),
    Settings("설정", Icons.Outlined.Settings),
}

/** 아래 메뉴 높이 (광고 배너 최대 높이도 같음) */
const val NAV_HEIGHT_DP = 70

@Composable
fun AppBottomNav(active: AppTab, onSelect: (AppTab) -> Unit, modifier: Modifier = Modifier) {
    // 떠 있는 둥근 막대, 고른 탭은 회색 알약 (웹 #nav 와 같음, 2026-12-31)
    Surface(modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.background) {
        Column {
            // 광고: 메뉴와 같은 너비, 높이는 메뉴 높이(70dp)까지. 메뉴를 가리지 않고 그 위 칸에 (메뉴는 그대로 눌림)
            com.eunho.tagohub.ui.common.AdBanner(maxHeightDp = NAV_HEIGHT_DP)
            val big = com.eunho.tagohub.ui.common.isBigText()
            val pill = RoundedCornerShape(50)
            Row(
                Modifier.fillMaxWidth().height(NAV_HEIGHT_DP.dp).padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 6.dp)
                    .shadow(6.dp, pill).background(MaterialTheme.colorScheme.surface, pill).padding(4.dp),
            ) {
                AppTab.entries.forEach { tab ->
                    val on = tab == active
                    val tint = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    val back by androidx.compose.animation.animateColorAsState(if (on) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent, label = "tab")
                    Column(
                        Modifier.weight(1f).fillMaxSize().clip(pill).background(back).selectable(selected = on, role = Role.Tab) { onSelect(tab) },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Box(
                            Modifier
                                .size(width = 54.dp, height = if (big) 22.dp else 24.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                tab.icon,
                                contentDescription = null,
                                tint = tint,
                                modifier = Modifier.size(21.dp),
                            )
                        }
                        // 글자 크기 설정이 커져도 탭 이름이 잘리지 않게 최대 두 줄로 표시
                        Text(
                            tab.label,
                            fontSize = 12.sp,
                            fontWeight = if (on) FontWeight.Black else FontWeight.SemiBold,
                            color = tint,
                            maxLines = 2,
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        )
                    }
                }
            }
        }
    }
}

private class Tile(val label: String, val icon: ImageVector, val light: Color, val dark: Color, val onClick: () -> Unit)

/** 홈 위쪽 카드: 검색 (누르면 전체 화면 검색). 지도 위에 떠 있음. 앱 이름은 설정으로, 날씨는 지도 버튼 아래 [WeatherPill] 로 옮김 */
@Composable
fun HomeTopCard(modifier: Modifier = Modifier) {
    Surface(
        modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = com.eunho.tagohub.ui.theme.glassColor(),
        shadowElevation = 6.dp,
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Box(Modifier.riseIn(0)) { SearchBarButton() }
        }
    }
}

/**
 * 홈 지도 버튼(레이어) 아래: 내 위치의 지금 날씨 아이콘·기온과 미세먼지 등급 색 (기상청 초단기실황·초단기예보·에어코리아, data/HomeWeather.kt).
 * 폭은 지도 버튼과 같고 세로로 길게. 누르면 현 위치 날씨 자세히. 위치 권한이 없거나 못 받으면 안 보임
 */
@Composable
fun WeatherPill(modifier: Modifier = Modifier) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val now by androidx.compose.runtime.produceState<com.eunho.tagohub.data.HomeWeather.Now?>(null) {
        while (true) {
            if (com.eunho.tagohub.ui.bus.hasLocationPermission(context)) {
                val loc = com.eunho.tagohub.ui.bus.lastKnownLocation(context) ?: com.eunho.tagohub.ui.bus.currentLocation(context)
                if (loc != null) value = runCatching { com.eunho.tagohub.data.HomeWeather.now(loc.latitude, loc.longitude) }.getOrNull() ?: value
            }
            kotlinx.coroutines.delay(10 * 60_000L)
        }
    }
    val n = now ?: return
    var open by rememberSaveable { mutableStateOf(false) }
    val night = java.time.LocalTime.now(java.time.ZoneId.of("Asia/Seoul")).hour.let { it < 6 || it >= 19 }
    val (icon, tint) = weatherIcon(n.rain, n.detail?.sky, night)
    val temp = n.temp?.let { "${Math.round(it)}°" } ?: "–"
    val desc = listOfNotNull("현 위치 날씨", n.detail?.sky ?: n.rain, n.temp?.let { "기온 ${Math.round(it)}도" }, n.air?.let { "미세먼지 $it" }).joinToString(", ")
    Surface(
        onClick = { open = true },
        modifier = modifier.width(40.dp).semantics { contentDescription = desc },
        shape = RoundedCornerShape(20.dp),
        color = androidx.compose.material3.FloatingActionButtonDefaults.containerColor,
        contentColor = androidx.compose.material3.contentColorFor(androidx.compose.material3.FloatingActionButtonDefaults.containerColor),
        shadowElevation = 3.dp,
    ) {
        Column(Modifier.padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
            Text(temp, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, maxLines = 1)
            if (n.air != null) {
                Box(Modifier.width(32.dp).background(airColor(n.air), RoundedCornerShape(8.dp)).padding(vertical = 2.dp), contentAlignment = Alignment.Center) {
                    Text("미세", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1)
                }
            }
        }
    }
    if (open) WeatherDialog(n, night) { open = false }
}

/** 미세먼지 등급 색 (좋음 파랑 · 보통 초록 · 나쁨 주황 · 매우 나쁨 빨강) */
internal fun airColor(grade: String?): Color = when (grade) {
    "좋음" -> Color(0xFF2F7FE0)
    "보통" -> Color(0xFF2E9B57)
    "나쁨" -> Color(0xFFE8812A)
    "매우 나쁨" -> Color(0xFFD7262E)
    else -> Color(0xFF8A94A6)
}

/** 강수 형태·하늘 상태·밤낮 → 아이콘과 색 */
internal fun weatherIcon(rain: String?, sky: String?, night: Boolean): Pair<ImageVector, Color> = when {
    rain != null && "눈" in rain -> androidx.compose.material.icons.Icons.Filled.AcUnit to Color(0xFF5B9BD5)
    rain != null -> androidx.compose.material.icons.Icons.Filled.Umbrella to Color(0xFF3D6FD8)
    sky == "맑음" && night -> androidx.compose.material.icons.Icons.Filled.NightsStay to Color(0xFF6B6FC8)
    sky == "맑음" -> androidx.compose.material.icons.Icons.Filled.WbSunny to Color(0xFFF2A516)
    sky == "구름많음" -> androidx.compose.material.icons.Icons.Filled.WbCloudy to Color(0xFF9AA6B8)
    sky == "흐림" -> androidx.compose.material.icons.Icons.Filled.Cloud to Color(0xFF8592A6)
    else -> androidx.compose.material.icons.Icons.Filled.Thermostat to Color(0xFF8592A6)
}

/** 현 위치 날씨 자세히: 하늘·기온·체감·습도·강수량·바람, 미세먼지·초미세먼지 값과 등급, 기준 시각·출처 */
@Composable
private fun WeatherDialog(n: com.eunho.tagohub.data.HomeWeather.Now, night: Boolean, onClose: () -> Unit) {
    val w = com.eunho.tagohub.data.HomeWeather
    val d = n.detail
    val o = d?.obs
    val a = d?.air
    val (icon, tint) = weatherIcon(n.rain, d?.sky, night)
    fun num(v: Double) = if (v % 1.0 == 0.0) v.toInt().toString() else "%.1f".format(v)
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { androidx.compose.material3.TextButton(onClick = onClose) { Text("닫기") } },
        title = { Text("현 위치 날씨") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(40.dp))
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(n.temp?.let { "${num(Math.round(it * 10) / 10.0)}°" } ?: "–", fontSize = 28.sp, fontWeight = FontWeight.Black)
                        listOfNotNull(d?.sky, n.rain).joinToString(" · ").ifBlank { null }?.let { Text(it, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
                val rows = buildList {
                    w.feelsLike(o?.temp, o?.wind)?.let { add("체감 온도" to "${num(Math.round(it * 10) / 10.0)}°") }
                    o?.humidity?.let { add("습도" to "$it%") }
                    o?.rain1h?.let { add("1시간 강수량" to "${num(it)}mm") }
                    o?.wind?.let { add("바람" to listOfNotNull(w.windName(o.windDeg), "${num(it)}m/s").joinToString(" ")) }
                }
                rows.forEach { (k, v) -> WeatherRow(k, v) }
                if (a != null) {
                    androidx.compose.material3.HorizontalDivider()
                    WeatherRow("미세먼지", listOfNotNull(a.pm10?.let { "${num(it)}㎍/㎥" }, a.pm10Grade ?: a.grade.takeIf { a.pm10 == null && a.pm25 == null }).joinToString(" · "), airColor(a.pm10Grade ?: a.grade))
                    if (a.pm25 != null) WeatherRow("초미세먼지", "${num(a.pm25)}㎍/㎥ · ${a.pm25Grade}", airColor(a.pm25Grade))
                    a.station?.let { WeatherRow("측정소", listOfNotNull(it, a.time).joinToString(" · ")) }
                }
                Text(
                    listOfNotNull(d?.baseTime?.let { "$it 기준" }, "기상청 초단기실황·예보, 에어코리아").joinToString(" · "),
                    fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
    )
}

@Composable
private fun WeatherRow(label: String, value: String, valueColor: Color? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        Text(value, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = valueColor ?: MaterialTheme.colorScheme.onSurface)
    }
}

/**
 * 홈 아래 시트: 지도 위에 떠 있고 손으로 끌어 올리고 내린다.
 * 끝까지 내리면 손잡이와 제목만 남아 지도가 거의 다 보이고, 올리면 실시간 도착·바로가기·즐겨찾기·최근이 펼쳐진다.
 * 목록을 맨 위에서 더 내리면 시트가 내려가고, 위로 밀면 시트가 먼저 올라간 뒤 목록이 움직인다.
 */
@Composable
fun HomeSheet(
    vm: MapViewModel,
    search: SearchActions,
    onOpenMap: (MapMode) -> Unit,
    onOpenTab: (AppTab) -> Unit,
    onGoTo: (SavedPlace) -> Unit,
    onFavorite: (Favorite) -> Unit,
    maxHeight: androidx.compose.ui.unit.Dp,
) {
    val density = androidx.compose.ui.platform.LocalDensity.current.density
    // 시트 높이(dp): 접힘 · 중간 · 펼침
    val peek = 96f
    val full = (maxHeight.value * 0.86f).coerceAtLeast(peek + 160f)
    val mid = (maxHeight.value * 0.5f).coerceIn(peek + 80f, full)
    val snaps = listOf(peek, mid, full)
    var h by rememberSaveable { androidx.compose.runtime.mutableFloatStateOf(-1f) }
    if (h < 0f) h = mid
    h = h.coerceIn(peek, full)
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val sheetScroll = rememberScrollState()
    var recentY by remember { mutableStateOf(0) }
    var favY by remember { mutableStateOf(0) }

    // 놓을 때: 손가락 속도를 이어받아 스프링으로 멈춤 (조금 넘쳤다 돌아오지 않게 감쇠는 높게, 토스·지도 앱 시트 느낌)
    val sheetSpring = androidx.compose.animation.core.spring<Float>(dampingRatio = 0.86f, stiffness = 420f)
    var dragging by remember { mutableStateOf(false) }
    fun settle(velocity: Float) {
        dragging = false
        val target = when {
            velocity > 900f -> snaps.lastOrNull { it < h - 1f } ?: peek      // 아래로 휙 → 한 단계 내림
            velocity < -900f -> snaps.firstOrNull { it > h + 1f } ?: full    // 위로 휙 → 한 단계 올림
            else -> snaps.minBy { kotlin.math.abs(it - h) }
        }
        scope.launch { androidx.compose.animation.core.animate(h, target, initialVelocity = -velocity / density, animationSpec = sheetSpring) { v, _ -> h = v } }
        // 펼침에서 내려오면 목록을 맨 위로 (첫 카드가 잘려 보이지 않게)
        if (target < full - 1f && sheetScroll.value > 0) scope.launch { sheetScroll.animateScrollTo(0) }
    }
    fun expandThen(scrollTo: () -> Int) {
        scope.launch {
            androidx.compose.animation.core.animate(h, full, animationSpec = sheetSpring) { v, _ -> h = v }
            sheetScroll.animateScrollTo(scrollTo())
        }
    }
    // 목록 스크롤과 시트 끌기를 이어 줌
    val nested = remember(peek, full) {
        object : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
            override fun onPreScroll(available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                if (available.y >= 0f || h >= full) return androidx.compose.ui.geometry.Offset.Zero
                val next = (h - available.y / density).coerceAtMost(full)
                val used = next - h
                h = next
                return androidx.compose.ui.geometry.Offset(0f, -used * density)
            }
            override fun onPostScroll(consumed: androidx.compose.ui.geometry.Offset, available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                if (available.y <= 0f || h <= peek) return androidx.compose.ui.geometry.Offset.Zero
                val next = (h - available.y / density).coerceAtLeast(peek)
                val used = h - next
                h = next
                return androidx.compose.ui.geometry.Offset(0f, used * density)
            }
            override suspend fun onPreFling(available: androidx.compose.ui.unit.Velocity): androidx.compose.ui.unit.Velocity {
                if (snaps.any { kotlin.math.abs(it - h) < 1f }) return androidx.compose.ui.unit.Velocity.Zero
                settle(available.y)
                return available
            }
        }
    }
    val drag = androidx.compose.foundation.gestures.rememberDraggableState { delta -> h = (h - delta / density).coerceIn(peek, full) }

    Surface(
        Modifier.fillMaxWidth().height(h.dp),
        color = com.eunho.tagohub.ui.theme.glassColor(),
        shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
        shadowElevation = 10.dp,
    ) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            // 손잡이 + 제목: 끌어서 올리고 내림, 누르면 접기 ↔ 중간
            Column(
                Modifier
                    .fillMaxWidth()
                    .draggable(drag, androidx.compose.foundation.gestures.Orientation.Vertical, onDragStarted = { dragging = true }, onDragStopped = { v -> settle(v) })
                    .clickable(role = Role.Button) {
                        val target = if (h > peek + 1f) peek else mid
                        scope.launch { androidx.compose.animation.core.animate(h, target, animationSpec = sheetSpring) { v, _ -> h = v } }
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // 손잡이: 끄는 동안 조금 길어지고 진해짐
                val grabW by androidx.compose.animation.core.animateDpAsState(if (dragging) 48.dp else 36.dp, androidx.compose.animation.core.spring(stiffness = 600f), label = "grab")
                val grabC by androidx.compose.animation.animateColorAsState(if (dragging) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.outlineVariant, label = "grabc")
                Box(Modifier.padding(top = 10.dp, bottom = 10.dp).size(width = grabW, height = 5.dp).clip(CircleShape).background(grabC))
                Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("지금 오는 버스", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.onSurface)
                        Text("내 주변 정류장 · 즐겨찾기 · 최근 목적지", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Column(
                Modifier.widthIn(max = 720.dp).fillMaxWidth().weight(1f)
                    .nestedScroll(nested)
                    .verticalScroll(sheetScroll)
                    .padding(horizontal = 16.dp).padding(bottom = 16.dp),
            ) {
                // 시트를 올리면 가장 먼저 보이는 정보: 가까운 정류장에 지금 오는 버스
                LiveArrivalsCard(
                    onStop = search.onStop,
                    onShowMap = { onOpenMap(MapMode.Transit) },     // Bus 로 열면 지하철·기차가 지도에서 사라짐
                    modifier = Modifier.padding(top = 2.dp),
                )
                ShortcutTiles(
                    vm, onGoTo, onOpenTab,
                    onFavorites = { expandThen { favY } },
                    onRecent = { expandThen { recentY } },
                    modifier = Modifier.padding(top = 12.dp),
                )
                Spacer(Modifier.height(14.dp))
                Column(Modifier.onGloballyPositioned { recentY = it.positionInParent().y.toInt() }) { RecentChips(onGoTo, Modifier) }
                Spacer(Modifier.height(10.dp))
                Column(Modifier.onGloballyPositioned { favY = it.positionInParent().y.toInt() }) { Favorites(vm, onFavorite) }
                Spacer(Modifier.height(16.dp))
                NearbyStops(search.onStop, onShowMap = { onOpenMap(MapMode.Transit) })
                Spacer(Modifier.height(16.dp))
                TbnCard()
            }
        }
    }
}

/**
 * 교통방송 TBN: 지금 위치에서 잡히는 주파수 + TBN 앱 열기·누리집에서 듣기 (2026-12-18 사용자, 웹 home.js radioSection 과 같음).
 * 위치를 모르면 주파수 없이 단추만
 */
@Composable
private fun TbnCard() {
    val context = androidx.compose.ui.platform.LocalContext.current
    val near by androidx.compose.runtime.produceState<com.eunho.tagohub.data.Tbn.Near?>(null) {
        if (!com.eunho.tagohub.ui.bus.hasLocationPermission(context)) return@produceState
        val loc = com.eunho.tagohub.ui.bus.lastKnownLocation(context) ?: com.eunho.tagohub.ui.bus.currentLocation(context) ?: return@produceState
        value = com.eunho.tagohub.data.Tbn.near(loc.latitude, loc.longitude)
    }
    val tbn = com.eunho.tagohub.data.Tbn
    fun open(uri: String) = runCatching { context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(uri)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
    fun openApp() {
        val launch = context.packageManager.getLaunchIntentForPackage(tbn.PACKAGE)
        if (launch != null && runCatching { context.startActivity(launch.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
        if (!open("market://details?id=${tbn.PACKAGE}")) open("https://play.google.com/store/apps/details?id=${tbn.PACKAGE}")
    }
    Text("교통방송", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.onSurface)
    Spacer(Modifier.height(8.dp))
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFF0E7C66)), contentAlignment = Alignment.Center) {
                    Text("FM", fontSize = 12.sp, fontWeight = FontWeight.Black, color = Color.White)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    val n = near
                    if (n != null) {
                        Text("TBN ${n.name}교통방송  ${tbn.fm(n.mhz)}", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                        Text("지금 위치 기준" + if (n.relay) " · 이 근처 중계 (대표 ${tbn.fm(n.main)})" else "", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        Text("TBN 교통방송", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                        Text("위치를 켜면 이 근처 주파수를 알려 드려요", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.End) {
                androidx.compose.material3.OutlinedButton(onClick = { openApp() }) { Text("TBN 앱 열기") }
                Spacer(Modifier.width(8.dp))
                androidx.compose.material3.OutlinedButton(onClick = { open(tbn.webUrl(near?.areaCode ?: 1)) }) { Text("누리집에서 듣기") }
            }
        }
    }
}

/** 위쪽 로고: 앱 아이콘(접힌 지도 + 위치 핀) + 앱 이름 */
@Composable
internal fun BrandHeader(modifier: Modifier = Modifier, action: String? = null, onAction: () -> Unit = {}, trailing: (@Composable () -> Unit)? = null) {
    Row(modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        // 아이콘 그림은 둘레에 여백이 있어 조금 크게 그리고 잘라 냄
        Box(Modifier.size(34.dp).clip(RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) {
            androidx.compose.foundation.Image(
                androidx.compose.ui.res.painterResource(com.eunho.tagohub.R.drawable.ic_launcher),
                contentDescription = null,
                modifier = Modifier.requiredSize(42.dp),
            )
        }
        Spacer(Modifier.width(10.dp))
        Column {
            Text("타볼까", fontSize = 18.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.3).sp, color = MaterialTheme.colorScheme.onSurface)
            Text("원하는 곳 어디든지! 모두가 함께 만들어가는 지도!", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (trailing != null && action == null) {
            Spacer(Modifier.weight(1f))
            trailing()
        }
        if (action != null) {
            Spacer(Modifier.weight(1f))
            Surface(
                onClick = onAction,
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            ) {
                Text(action, Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp).wrapContentHeight(Alignment.CenterVertically), fontSize = 15.sp, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.primary)
            }
        }
    }
}

/** 최근에 길찾기한 목적지 (눌러서 바로 길찾기) */
@Composable
private fun RecentChips(onGoTo: (SavedPlace) -> Unit, modifier: Modifier = Modifier) {
    val items by com.eunho.tagohub.data.RecentDestinations.items.collectAsStateWithLifecycle()
    if (items.isEmpty()) return
    Column(modifier.padding(top = 18.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("최근 목적지", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.onSurface)
        Text("지우기", Modifier.clickable { com.eunho.tagohub.data.RecentDestinations.clear() }.padding(vertical = 8.dp), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
    }
    // 6곳까지, 한 줄에 다 안 들어가면 옆으로 밀어 봄
    Row(Modifier.padding(top = 4.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { r ->
            val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            Surface(
                onClick = { onGoTo(SavedPlace(r.name, r.lat, r.lng)) },
                interactionSource = src,
                shape = RoundedCornerShape(50),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                modifier = Modifier.pressScale(src),
            ) {
                Text(r.name, Modifier.heightIn(min = 32.dp).padding(horizontal = 14.dp).wrapContentHeight(Alignment.CenterVertically), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
    }
}

@Composable
private fun TileSection(title: String, tiles: List<Tile>, columns: Int, dark: Boolean) {
    Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(bottom = 8.dp, top = 4.dp))
    tiles.chunked(columns).forEach { row ->
        Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            row.forEach { t -> ModeTile(t, dark, Modifier.weight(1f)) }
            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

@Composable
private fun ModeTile(t: Tile, dark: Boolean, modifier: Modifier = Modifier) {
    val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    // 흰 카드에 수단 색 원형 아이콘 + 굵은 이름 (색은 아이콘에만)
    // 한 줄에 세 칸: 흰 카드, 위에 수단 색 원형 아이콘, 아래에 이름 (긴 이름도 줄바꿈 없이 한 줄에 들어가는 크기)
    Surface(
        onClick = t.onClick,
        // 사용법 안내의 떠 있는 카드: 테두리 없이 둥글고 부드러운 그림자 (어두운 모드는 한 단계 밝은 회색)
        shape = RoundedCornerShape(16.dp),
        color = if (dark) Color(0xFF2A2A2D) else MaterialTheme.colorScheme.surface,
        shadowElevation = if (dark) 0.dp else 4.dp,
        interactionSource = src,
        modifier = modifier.heightIn(min = 78.dp).pressScale(src),
    ) {
        Column(
            Modifier.padding(horizontal = 4.dp, vertical = 11.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
        ) {
            Box(
                Modifier.size(38.dp).background(if (dark) t.dark else t.light, RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(t.icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(21.dp))
            }
com.eunho.tagohub.ui.common.FitText(
                t.label,
                maxSizeSp = 13.5f, minSizeSp = 9f,
                fontWeight = FontWeight.ExtraBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

/** 바로가기 다섯 칸: 집 · 회사 · 학교(저장해 둔 곳으로 바로 길찾기), 즐겨찾기 · 최근(아래 목록으로 내려감) */
@Composable
private fun ShortcutTiles(vm: MapViewModel, onGoTo: (SavedPlace) -> Unit, onOpenTab: (AppTab) -> Unit, onFavorites: () -> Unit, onRecent: () -> Unit, modifier: Modifier = Modifier) {
    val saved by vm.trip.homeWork.state.collectAsStateWithLifecycle()
    val items: List<Triple<String, ImageVector, () -> Unit>> = listOf(
        Triple(SavedKind.Home.label, Icons.Outlined.Home, saved.home?.let { p -> { onGoTo(p) } } ?: { onOpenTab(AppTab.Navi) }),
        Triple(SavedKind.Work.label, Icons.Outlined.Work, saved.work?.let { p -> { onGoTo(p) } } ?: { onOpenTab(AppTab.Navi) }),
        Triple(SavedKind.School.label, Icons.Outlined.School, saved.school?.let { p -> { onGoTo(p) } } ?: { onOpenTab(AppTab.Navi) }),
        Triple("즐겨찾기", Icons.Outlined.StarBorder, onFavorites),
        Triple("최근", Icons.Outlined.History, onRecent),
    )
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        items.forEachIndexed { i, (label, icon, click) ->
            val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            // 처음 보일 때 왼쪽부터 차례로 떠오름 (사용법 안내의 결과 줄처럼)
            Column(Modifier.weight(1f).riseIn(i), horizontalAlignment = Alignment.CenterHorizontally) {
                // 칸마다 다른 파스텔 바탕 + 같은 계열 아이콘, 떠 있는 카드처럼 부드러운 그림자
                Surface(
                    onClick = click,
                    shape = RoundedCornerShape(16.dp),
                    color = com.eunho.tagohub.ui.theme.Pastel.bg(i),
                    shadowElevation = 3.dp,
                    interactionSource = src,
                    modifier = Modifier.fillMaxWidth().height(56.dp).pressScale(src),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(icon, contentDescription = label, tint = com.eunho.tagohub.ui.theme.Pastel.icon(i), modifier = Modifier.size(26.dp))
                    }
                }
                com.eunho.tagohub.ui.common.FitText(label, Modifier.padding(top = 6.dp), maxSizeSp = 12f, minSizeSp = 9f, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            }
        }
    }
}

/** 집·회사 한 번에 가기 (저장해 둔 것만 보임) */
@Composable
private fun SavedPlaces(vm: MapViewModel, onGoTo: (SavedPlace) -> Unit) {
    val saved by vm.trip.homeWork.state.collectAsStateWithLifecycle()
    if (saved.home == null && saved.work == null && saved.school == null) return
    val first = remember { com.eunho.tagohub.data.HomeWork.suggested(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)) }
    val order = listOf(first) + SavedKind.entries.filter { it != first }
    Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        order.forEach { kind ->
            val place = saved[kind] ?: return@forEach
            Surface(
                onClick = { onGoTo(place) },
                shape = RoundedCornerShape(50),
                color = MaterialTheme.colorScheme.surfaceVariant,
            ) {
                Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(com.eunho.tagohub.ui.map.savedKindIcon(kind, filled = false), contentDescription = null, tint = MaterialTheme.colorScheme.secondary, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("${kind.label}으로", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                }
            }
        }
    }
}

/** 자주 가는 곳: 즐겨찾기(앞에서 4개). 정류장은 가장 먼저 오는 버스와 남은 시간을 30초마다 새로 받아 보여줌 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
internal fun Favorites(vm: MapViewModel, onFavorite: (Favorite) -> Unit) {
    val favs by vm.favorites.collectAsStateWithLifecycle()
    val shown = remember(favs) { favs.take(4) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("즐겨찾기", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.onSurface)
        androidx.compose.material3.TextButton(onClick = { FavoriteManage.open.value = true }) { Text(if (favs.size > shown.size) "관리 · ${favs.size}개" else "관리") }
    }
    if (shown.isEmpty()) {
        Text(
            "정류장이나 노선의 ★ 를 누르면 여기에 모여요.",
            fontSize = 14.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = 8.dp),
        )
        return
    }
    // 이번에 못 받은 정류장 (오는 버스가 없는 것과 다르게 보여 줌)
    var missed by remember(shown) { mutableStateOf(emptySet<String>()) }
    val etas by produceState(emptyMap<String, List<RouteEta>>(), shown) {
        val stops = shown.filter { it.kind == Favorite.Kind.Stop }
        var fails = 0
        while (true) {
            // 앱이 내려가 있으면 기다림. 즐겨찾기마다 동시에 받고(공공 API 동시 요청은 앱이 4개로 제한), 오는 대로 화면에 채움.
            // 전에는 하나씩 차례로 받아서 즐겨찾기가 늘수록 오래 걸리고, 다 받은 뒤에야 한꺼번에 보였음
            com.eunho.tagohub.core.AppState.awaitForeground()
            val got = LinkedHashMap<String, List<RouteEta>>(value)
            var failed = false
            val miss = HashSet<String>()
            kotlinx.coroutines.coroutineScope {
                stops.forEach { f ->
                    launch {
                        when (val r = runCatching { cardArrivalsFor(Graph.repo, f.toStop()) }.getOrNull()) {
                            is TagoResult.Success -> got[f.id] = HomeText.routeEtas(r.data)
                            else -> { failed = true; miss += f.id }   // 이번에 못 받으면 지난 값을 그대로 둠
                        }
                        value = LinkedHashMap(got)
                        missed = if (f.id in miss) missed + f.id else missed - f.id
                    }
                }
            }
            // 못 받은 곳이 있으면 2·4·6초 뒤 다시, 다른 앱에 갔다 오면 바로
            fails = if (failed) fails + 1 else 0
            com.eunho.tagohub.core.AppState.pause(com.eunho.tagohub.core.AppState.retryMs(fails, 15_000L))   // 정류장 화면과 같은 15초 (예전엔 45초)
        }
    }
    // 오는 버스가 없는 정류장: 운행이 끝났는지·첫차 전인지 (5분마다 다시 셈)
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val none = shown.filter { it.kind == Favorite.Kind.Stop && etas[it.id]?.isEmpty() == true }.map { it.id }
    val rests by produceState(emptyMap<String, String>(), none) {
        while (none.isNotEmpty()) { value = stopRests(ctx, none); kotlinx.coroutines.delay(300_000L) }
        value = emptyMap()
    }
    // 하나의 흰 카드 안에 줄로 나눠서, 도착 시간은 빨간 글씨
    val red = if (LocalDarkTheme.current) Color(0xFFFF8A80) else Color(0xFFD92D20)
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column {
            shown.forEachIndexed { i, f ->
                val routes = etas[f.id].orEmpty()
                val first = routes.firstOrNull()
                val badgeText = when (f.kind) {
                    Favorite.Kind.Route -> f.name
                    Favorite.Kind.Stop -> first?.routeNo
                    Favorite.Kind.Station -> null
                }
                val badgeColor = when (f.kind) {
                    Favorite.Kind.Route -> busRouteColor(f.extra)
                    Favorite.Kind.Stop -> busRouteColor(first?.routeType)
                    Favorite.Kind.Station -> ModeColor.Subway
                }
                if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(MaterialTheme.colorScheme.outlineVariant))
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable { onFavorite(f) }.padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier.heightIn(min = 28.dp).widthIn(min = 34.dp).background(badgeColor, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (badgeText != null) Text(badgeText, fontSize = 14.sp, fontWeight = FontWeight.ExtraBold, color = Color.White, maxLines = 1)
                        else Icon(Icons.Outlined.DirectionsBus, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            if (f.kind == Favorite.Kind.Route) (f.sub ?: "노선") else f.name,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        // 정류장: 여기 서는 노선을 모두, 노선마다 가장 빨리 오는 버스. 역: 지나는 노선
                        if (f.kind == Favorite.Kind.Stop && routes.isNotEmpty()) {
                            androidx.compose.foundation.layout.FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.padding(top = 4.dp),
                            ) {
                                routes.forEach { r ->
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            r.routeNo,
                                            Modifier.background(busRouteColor(r.routeType), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp),
                                            fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, color = Color.White, maxLines = 1,
                                        )
                                        if (r.text != null) AnimatedValueText(" ${r.text}", label = "home-favorite-arrival") { value ->
                                            Text(value, fontFamily = NumberFont, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = if (r.seconds != null && r.seconds <= 180) red else MaterialTheme.colorScheme.onSurface)
                                        }
                                    }
                                }
                            }
                        }
                        if (f.kind == Favorite.Kind.Stop) HomeText.favoriteNote(etas[f.id]?.size, f.id in missed, rests[f.id])?.let { (note, bad) ->
                            Text(note, fontSize = 13.sp, color = if (bad) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (f.kind == Favorite.Kind.Station && !f.sub.isNullOrBlank()) {
                            Text(f.sub, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
    }
}
