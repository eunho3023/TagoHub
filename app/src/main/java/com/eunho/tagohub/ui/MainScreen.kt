package com.eunho.tagohub.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.eunho.tagohub.ui.coach.CoachScreen
import com.eunho.tagohub.ui.home.AppTab
import com.eunho.tagohub.ui.common.screenEnter
import com.eunho.tagohub.ui.home.BusTab
import com.eunho.tagohub.ui.home.TransitMode
import com.eunho.tagohub.ui.home.TransitScreen
import com.eunho.tagohub.ui.home.MorePage
import com.eunho.tagohub.ui.home.SearchActions
import com.eunho.tagohub.ui.home.SubwayTab
import com.eunho.tagohub.ui.home.TabScaffold
import com.eunho.tagohub.ui.navi.NavigationScreen
import com.eunho.tagohub.ui.navi.RouteTab
import com.eunho.tagohub.ui.common.clearFocusOnTapOutside
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.home.PageScaffold
import com.eunho.tagohub.ui.map.MapMode
import com.eunho.tagohub.ui.map.MapScreen
import com.eunho.tagohub.ui.map.MapViewModel
import com.eunho.tagohub.ui.timetable.AirScreen
import com.eunho.tagohub.ui.timetable.TrainScreen

/** 앱의 큰 화면들: 홈, 대중교통(버스·지하철·기차·고속시외·항공), 지도, 내비게이션, 도로교통, 설정 */
/** Bus: 지도 없이 따로 열리는 정류장·노선 화면 */
enum class Dest { Home, Transit, Navi, Road, Settings, Bus }

/** 지도 등에서 기차·고속시외·항공·도로교통을 열라는 요청이 오면 어느 화면(과 대중교통 갈래)인지 */
private fun ModeJump.Kind.dest(): Dest = if (this == ModeJump.Kind.Road) Dest.Road else Dest.Transit

private fun ModeJump.Kind.transitMode(): TransitMode? = when (this) {
    ModeJump.Kind.Train -> TransitMode.Train
    ModeJump.Kind.Coach -> TransitMode.Coach
    ModeJump.Kind.Air -> TransitMode.Air
    ModeJump.Kind.Road -> null
}

/**
 * 첫 화면은 홈 = 지도. 지도 위에 앱 이름·검색 카드와 끌어 올리는 홈 시트가 뜬다.
 * 대중교통·길찾기·설정 같은 화면은 지도 위를 덮고, 뒤로 가면 온 곳(대개 홈 지도)으로 돌아온다.
 */
@Composable
fun MainScreen() {
    var dest by rememberSaveable { mutableStateOf(Dest.Home) }
    var returnTo by rememberSaveable { mutableStateOf(Dest.Home) }
    var mapMode by rememberSaveable { mutableStateOf(MapMode.Transit) }
    var transitMode by rememberSaveable { mutableStateOf(TransitMode.Bus) }
    var showNotices by rememberSaveable { mutableStateOf(false) }
    var showReport by rememberSaveable { mutableStateOf(false) }
    var showHistory by rememberSaveable { mutableStateOf(false) }
    var askExit by rememberSaveable { mutableStateOf(false) }
    val mapVm = viewModel<MapViewModel>(key = "transitMap")
    // 지도 화면(지도 시작·타일·GPS)은 홈이 곧 지도라 바로 만들고, 그 뒤로는 계속 유지(상태·위치 보존).
    val guiding by com.eunho.tagohub.guidance.DriveGuidance.active.collectAsStateWithLifecycle()
    val freeDriving by com.eunho.tagohub.guidance.FreeDriveSession.active.collectAsStateWithLifecycle()
    var mapStarted by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(dest, guiding) { if (dest == Dest.Home || dest == Dest.Road || guiding) mapStarted = true }
    // 지도가 맨 앞에 보일 때만 도착정보·버스 위치를 주기적으로 받음 (다른 화면이 덮고 있거나 앱을 내려놓으면 멈춤)
    LaunchedEffect(dest) { com.eunho.tagohub.core.AppState.mapVisible.value = dest == Dest.Home || dest == Dest.Bus
        com.eunho.tagohub.core.AppState.tripVisible.value = dest == Dest.Home || dest == Dest.Navi }
    val activity = androidx.activity.compose.LocalActivity.current

    /** 다른 화면을 열 때 어디로 돌아올지 기억 (지도에서 열었으면 지도) */
    fun open(next: Dest) {
        if (dest == Dest.Home) returnTo = dest
        dest = next
    }
    fun openKind(k: ModeJump.Kind) {
        k.transitMode()?.let { transitMode = it }
        open(k.dest())
    }
    fun openTransit(mode: TransitMode) {
        transitMode = mode
        open(Dest.Transit)
    }
    fun openMap(mode: MapMode) { mapMode = mode; dest = Dest.Home }
    /** 정류장·노선을 지도 없이 따로 열기. 뒤로 가면 지금 보던 화면으로 */
    fun openBus() { if (dest != Dest.Bus) returnTo = dest; dest = Dest.Bus }
    fun onTab(tab: AppTab) {
        if (tab != AppTab.Home) returnTo = Dest.Home
        // 홈(또는 지도 없이 연 노선·정류장)에서 홈을 누르면 열린 것을 다 닫고 첫 화면으로
        if (tab == AppTab.Home && (dest == Dest.Home || dest == Dest.Bus)) mapVm.closeAllPanels()
        dest = when (tab) {
            AppTab.Home -> { mapMode = MapMode.Transit; Dest.Home }
            AppTab.Transit -> Dest.Transit
            AppTab.Navi -> Dest.Navi
            AppTab.Settings -> Dest.Settings
        }
    }
    // 검색 결과를 누르면 그때 지도를 열어 그곳을 보여 줌 (검색 자체는 홈·버스·지하철 탭 안에서)
    val searchActions = SearchActions(
        onPlace = { mapVm.pickPlace(it); openMap(MapMode.Transit) },
        onStation = { mapVm.focusStation(it); openMap(MapMode.Subway) },
        onStop = { mapVm.pickStop(it); openBus() },
        onRoute = { mapVm.pickRoute(it); openBus() },
        onEnd = { p, from -> mapVm.useAs(p, from); openMap(MapMode.Transit) },
    )

    LaunchedEffect(Unit) {
        // 지도의 ☰ 는 더보기를 엶 (신호를 먼저 비워야 다음에 다시 전달됨)
        ModeJump.drawer.collect {
            if (it) {
                ModeJump.drawer.value = false
                open(Dest.Settings)
            }
        }
    }
    LaunchedEffect(Unit) {
        // 출발/도착 요청은 그 화면이 받아서 채운 뒤 지움 — 여기서는 화면만 엶
        ModeJump.request.collect { j -> j?.let { openKind(it.kind) } }
    }
    LaunchedEffect(Unit) {
        ModeJump.open.collect { k -> if (k != null) { openKind(k); ModeJump.open.value = null } }
    }

    // 뒤로 가기: 지도 위 창은 지도 화면이 먼저 닫고(안쪽 핸들러가 우선), 그 뒤 다른 화면→온 곳, 홈→종료 확인
    BackHandler(enabled = dest == Dest.Home) { askExit = true }
    BackHandler(enabled = dest != Dest.Home && dest != Dest.Bus) { dest = returnTo }

    if (askExit) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { askExit = false },
            title = { Text("앱을 종료할까요?") },
            confirmButton = { androidx.compose.material3.TextButton(onClick = { askExit = false; activity?.finish() }) { Text("종료") } },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { askExit = false }) { Text("취소") } },
        )
    }

    // 지도 그림은 자기 칸 밖(시스템 막대 자리)까지 그려져서, 메뉴가 있거나 다른 화면이 덮을 때는 칸 안으로 자르고 바탕색을 깖 (2026-12-31)
    val clipMap = dest != Dest.Home || (!guiding && !freeDriving)
    Box(Modifier.fillMaxSize().background(if (dest != Dest.Home && dest != Dest.Transit && dest != Dest.Navi) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.background).windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))).clearFocusOnTapOutside()) {
        // 지도 탭: 지도 아래에 하단 탭 (달리는 중에는 숨김)
        // 지도는 하단 탭 위에서 끝나므로, 키보드가 올라올 때 패널을 키보드 높이 전체만큼 올리면 하단 탭 높이만큼 더 떠서
        // 패널과 키보드 사이로 지도가 보였음 → 하단 탭 높이는 이미 쓴 것으로 쳐서 그만큼 덜 올림
        var bottomNavPx by remember { mutableStateOf(0) }
        val density = androidx.compose.ui.platform.LocalDensity.current
        Column(Modifier.fillMaxSize()) {
            Box(
                Modifier
                    .weight(1f)
                    .then(if (clipMap) Modifier.clipToBounds() else Modifier)
                    .consumeWindowInsets(androidx.compose.foundation.layout.PaddingValues(bottom = with(density) { bottomNavPx.toDp() })),
            ) {
                val onFavorite = { f: com.eunho.tagohub.data.Favorite -> mapVm.openFavorite(f); if (f.kind == com.eunho.tagohub.data.Favorite.Kind.Station) openMap(MapMode.Subway) else openBus() }
                val onGoTo = { place: com.eunho.tagohub.data.SavedPlace ->
                    openMap(MapMode.Transit)
                    mapVm.openPlanner()
                    mapVm.trip.goTo(place)
                }
                val home = dest == Dest.Home
                if (mapStarted) MapScreen(
                    mapVm, mapMode, onMapModeChange = { mapMode = it },
                    homeTop = if (home) { { com.eunho.tagohub.ui.home.HomeTopCard() } } else null,
                    homeSheet = if (home) { { h -> com.eunho.tagohub.ui.home.HomeSheet(mapVm, searchActions, ::openMap, ::onTab, onGoTo, onFavorite, h) } } else null,
                )
            }
            if (dest == Dest.Home && !guiding && !freeDriving) {
                Box(Modifier.onSizeChanged { bottomNavPx = it.height }) { com.eunho.tagohub.ui.home.AppBottomNav(AppTab.Home, ::onTab) }
            } else if (bottomNavPx != 0) {
                LaunchedEffect(Unit) { bottomNavPx = 0 }
            }
        }
        if (dest != Dest.Home) {
            // 지도 위를 덮는 화면: 뒤의 지도가 터치를 받지 않게 막음
            Box(
                Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.surface)
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
            ) {
                androidx.compose.runtime.key(dest) { Box(Modifier.fillMaxSize().screenEnter()) { when (dest) {
                    Dest.Transit -> TabScaffold("대중교통", com.eunho.tagohub.ui.theme.headerColor(), AppTab.Transit, ::onTab) {
                        TransitScreen(
                            mode = transitMode,
                            onMode = { transitMode = it },
                            bus = { BusTab(mapVm, searchActions, onFavorite = { f -> mapVm.openFavorite(f); if (f.kind == com.eunho.tagohub.data.Favorite.Kind.Station) openMap(MapMode.Subway) else openBus() }, onShowMap = { openMap(MapMode.Bus) }) },
                            subway = { SubwayTab(mapVm, searchActions, onShowMap = { openMap(MapMode.Subway) }) },
                            train = { TrainScreen() },
                            coach = { CoachScreen() },
                            air = { AirScreen() },
                            ferry = { com.eunho.tagohub.ui.timetable.FerryScreen() },
                        )
                    }
                    Dest.Navi -> TabScaffold("길찾기", androidx.compose.ui.graphics.Color(0xFF294653), AppTab.Navi, ::onTab) {
                        // 찾아 둔 경로를 지우지 않고 지도로 (openPlanner 는 새로 시작이라 결과가 사라졌음, 2026-12-22)
                        RouteTab(mapVm, onShowMap = { mapVm.keepPlannerForMap(); openMap(MapMode.Transit) }) { NavigationScreen(
                            onPlanRoute = { openMap(MapMode.Transit); mapVm.openPlanner() },
                            onShowMap = { openMap(MapMode.Transit) },
                            onRoadInfo = { openKind(ModeJump.Kind.Road) },
                            onGoRecent = { place ->
                                openMap(MapMode.Transit)
                                mapVm.openPlanner()
                                mapVm.trip.goTo(place)
                            },
                        ) }
                    }
                    Dest.Road -> PageScaffold(ModeJump.Kind.Road, AppTab.Navi, ::onTab) { RoadInfoScreen(mapVm) }
                    Dest.Settings -> MorePage(
                        onOpen = ::openKind,
                        onNotices = { showNotices = true },
                        onReport = { showReport = true },
                        onHistory = { showHistory = true },
                        onTab = ::onTab,
                        onMapFix = { mapVm.startStopFixMode(); openMap(MapMode.Bus) },
                    )
                    Dest.Bus -> com.eunho.tagohub.ui.map.BusDetailScreen(
                        vm = mapVm,
                        runLoops = !mapStarted,
                        onShowMap = { openMap(MapMode.Transit) },
                        onLeave = { dest = returnTo },
                    )
                    Dest.Home -> Unit
                } } }
            }
        }
        // 전체 화면 검색: 홈·지도 검색창을 누르면 모든 화면 위에 뜸 (고르면 닫히고 지도에서 열림)
        val searchOpen by com.eunho.tagohub.ui.home.SearchPageState.open.collectAsStateWithLifecycle()
        if (searchOpen) com.eunho.tagohub.ui.home.SearchPage(
            vm = mapVm,
            actions = searchActions,
            onFavorite = { f -> mapVm.openFavorite(f); if (f.kind == com.eunho.tagohub.data.Favorite.Kind.Station) openMap(MapMode.Subway) else openBus() },
            onGoTo = { place ->
                openMap(MapMode.Transit)
                mapVm.openPlanner()
                mapVm.trip.goTo(place)
            },
            // 경로 기록을 누르면 그 도착지로 다시 길찾기 (기록 관리 창과 같게)
            onTrip = { r ->
                openMap(MapMode.Transit)
                mapVm.openPlanner()
                mapVm.trip.goTo(com.eunho.tagohub.data.SavedPlace(r.toName, r.toLat, r.toLng))
            },
            onEditHomeWork = { onTab(AppTab.Navi) },
            onClose = { com.eunho.tagohub.ui.home.SearchPageState.open.value = false },
        )
        // 처음 사용 안내: 모든 화면 위에 (ui/common/Onboarding.kt)
        val onboard by com.eunho.tagohub.ui.common.Onboarding.show.collectAsStateWithLifecycle()
        val ctx = androidx.compose.ui.platform.LocalContext.current
        androidx.compose.animation.AnimatedVisibility(
            onboard,
            enter = androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(320)) + androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(420)) { it / 30 },
            exit = androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(240)) + androidx.compose.animation.scaleOut(androidx.compose.animation.core.tween(240), targetScale = 0.98f),
        ) { com.eunho.tagohub.ui.common.OnboardingScreen(onDone = { com.eunho.tagohub.ui.common.Onboarding.done(ctx) }) }
    }
    if (showNotices) NoticesDialog { showNotices = false }
    if (showReport) ReportDialog { showReport = false }
    val reportAbout by com.eunho.tagohub.data.ReportAbout.open.collectAsStateWithLifecycle()
    reportAbout?.let { about -> ReportDialog(com.eunho.tagohub.data.ReportAbout.firstLine(about)) { com.eunho.tagohub.data.ReportAbout.open.value = null } }
    com.eunho.tagohub.ui.common.LoginGateHost(mapVm)
    com.eunho.tagohub.ui.common.EmailLinkHost()
    com.eunho.tagohub.ui.common.AccountSwitchHost()
    // 앱을 처음 깔았을 때 한 번: 로그인할지 물어봄
    com.eunho.tagohub.ui.common.FirstLoginPrompt()
    com.eunho.tagohub.ui.common.AppUpdateHost()
    // 자유주행·경로 안내가 끝나면 주행 기록 (위치별 속도, 단속카메라 앞 과속 여부)
    com.eunho.tagohub.ui.map.DriveLogHost()
    com.eunho.tagohub.ui.map.MyTripsHost(mapVm.trip)
    val manageFavorites by com.eunho.tagohub.ui.home.FavoriteManage.open.collectAsStateWithLifecycle()
    if (showHistory || manageFavorites) com.eunho.tagohub.ui.home.HistoryManageDialog(
        mapVm,
        onDismiss = { showHistory = false; com.eunho.tagohub.ui.home.FavoriteManage.open.value = false },
        startTab = if (manageFavorites) 2 else 0,
        // 경로 기록을 누르면 그 도착지로 다시 길찾기
        onGoRoute = { r ->
            openMap(MapMode.Transit)
            mapVm.openPlanner()
            mapVm.trip.goTo(com.eunho.tagohub.data.SavedPlace(r.toName, r.toLat, r.toLng))
        },
    )
}

/** 공지사항 (깃허브 notices.json) */
@Composable
private fun NoticesDialog(onClose: () -> Unit) {
    val list by androidx.compose.runtime.produceState<List<com.eunho.tagohub.data.Notices.Notice>?>(null) { value = com.eunho.tagohub.data.NoticeClient.load() }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { androidx.compose.material3.TextButton(onClick = onClose) { Text("닫기") } },
        title = { Text("뉴스") },
        text = {
            androidx.compose.foundation.lazy.LazyColumn {
                val l = list
                when {
                    l == null -> item { }
                    l.isEmpty() -> item { Text("새 소식이 없어요. (인터넷 연결을 확인하세요)") }
                    else -> items(l.size) { i ->
                        val n = l[i]
                        Column(Modifier.padding(vertical = 8.dp)) {
                            Text(n.title, fontWeight = FontWeight.Bold)
                            Text(n.date, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(n.body, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        },
    )
}

/** 앱 제보: 오류·추가·삭제 → 앱에서 바로 보냄 (깃허브 로그인 필요 없음). 못 보내면 깃허브 제보 화면(제목·내용 채움)으로 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun ReportDialog(first: String = "", onClose: () -> Unit) {
    var kind by rememberSaveable { mutableStateOf("오류") }
    var text by rememberSaveable { mutableStateOf(first) }   // 정류장에서 열었으면 어느 정류장인지 적혀 있음
    var sending by rememberSaveable { mutableStateOf(false) }
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    val context = androidx.compose.ui.platform.LocalContext.current
    androidx.compose.material3.AlertDialog(
        onDismissRequest = { if (!sending) onClose() },
        title = { Text("앱 제보") },
        text = {
            Column {
                Row(horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp)) {
                    com.eunho.tagohub.data.ReportSender.KINDS.forEach { k ->
                        androidx.compose.material3.FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(k) })
                    }
                }
                androidx.compose.material3.OutlinedTextField(text, { text = it.take(com.eunho.tagohub.data.ReportSender.MAX_CHARS) }, label = { Text("내용 (어디서, 무엇이)") },
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp), minLines = 4)
                Text("앱 버전과 기기 종류가 함께 전달돼요. 개인 정보는 보내지 않아요.", style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp))
            }
        },
        confirmButton = {
            androidx.compose.material3.TextButton(enabled = text.isNotBlank() && text.trim() != first.trim() && !sending, onClick = {
                sending = true
                com.eunho.tagohub.data.ReportSender.send(context, kind, text) { ok ->
                    if (ok) {
                        android.widget.Toast.makeText(context, "제보를 보냈어요. 고맙습니다!", android.widget.Toast.LENGTH_SHORT).show()
                    } else {
                        android.widget.Toast.makeText(context, "바로 보내지 못했어요. 깃허브 제보 화면을 열게요.", android.widget.Toast.LENGTH_LONG).show()
                        runCatching { uri.openUri(com.eunho.tagohub.data.Notices.reportUrl(kind, text)) }
                    }
                    sending = false
                    onClose()
                }
            }) { Text(if (sending) "보내는 중…" else "보내기") }
        },
        dismissButton = { androidx.compose.material3.TextButton(enabled = !sending, onClick = onClose) { Text("취소") } },
    )
}
