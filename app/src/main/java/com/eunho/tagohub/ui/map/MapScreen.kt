@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.eunho.tagohub.ui.map

import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.selection.selectable
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.widget.VideoView
import androidx.activity.compose.BackHandler
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.material.icons.filled.DirectionsSubway
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ExperimentalMaterial3Api
import com.eunho.tagohub.data.RouteTimes
import com.eunho.tagohub.data.JeonjuTimetable
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.SwapVert
import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.data.TripPlan
import com.eunho.tagohub.data.TripLeg
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.basicMarquee
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.unit.isSpecified
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.DirectionsBus
import androidx.compose.material.icons.filled.DirectionsCar
import androidx.compose.material.icons.filled.LocalParking
import androidx.compose.material.icons.filled.EvStation
import androidx.compose.material.icons.filled.Wc
import androidx.compose.material.icons.filled.AccountBalance
import androidx.compose.material.icons.automirrored.filled.DirectionsBike
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Directions
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Work
import androidx.compose.material.icons.filled.School
import androidx.compose.material.icons.outlined.Home as OutlinedHome
import androidx.compose.material.icons.outlined.School as OutlinedSchool
import androidx.compose.material.icons.outlined.Work as OutlinedWork
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.combinedClickable
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Train
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Flight
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.filled.DirectionsBoat
import androidx.compose.material.icons.filled.Thunderstorm
import androidx.compose.material.icons.filled.WaterDrop
import androidx.compose.material.icons.filled.Water
import androidx.compose.material.icons.filled.Construction
import androidx.compose.material.icons.filled.Report
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Tsunami
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.Traffic
import androidx.compose.material.icons.filled.Dangerous
import androidx.compose.material.icons.filled.Sensors
import androidx.compose.material.icons.filled.AcUnit
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.filled.AirportShuttle
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.PaddingValues
import com.eunho.tagohub.data.Favorite
import com.eunho.tagohub.data.VisitLog
import androidx.compose.material3.AssistChip
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.filled.Star
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.composed
import com.eunho.tagohub.ui.common.pressScale
import com.eunho.tagohub.ui.common.riseIn
import com.eunho.tagohub.ui.common.screenEnter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoTime
import com.eunho.tagohub.data.TripPlanner
import com.eunho.tagohub.core.valueOrNull
import com.eunho.tagohub.ui.bus.BusDest
import com.eunho.tagohub.ui.bus.StopRouteItem
import com.eunho.tagohub.ui.bus.hideDuplicateNumbers
import com.eunho.tagohub.ui.bus.currentLocation
import com.eunho.tagohub.ui.bus.lastKnownLocation
import com.eunho.tagohub.ui.bus.hasLocationPermission
import com.eunho.tagohub.ui.bus.startLocationUpdates
import com.eunho.tagohub.ui.common.LoadView
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.ui.bus.RouteListRow
import com.eunho.tagohub.ui.bus.StopListRow
import com.eunho.tagohub.ui.bus.TimelineRow
import com.eunho.tagohub.ui.bus.TurnMarker
import com.eunho.tagohub.ui.common.BoardLink
import com.eunho.tagohub.ui.common.BoardUpdated
import com.eunho.tagohub.ui.common.LiveBoard
import com.eunho.tagohub.ui.common.PlacePickerSheet
import com.eunho.tagohub.ui.common.SectionHeader
import com.eunho.tagohub.ui.common.SearchBox
import com.eunho.tagohub.ui.subway.StationDetailPanel
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalFocusManager
import com.eunho.tagohub.ui.common.Pill
import com.eunho.tagohub.ui.common.Tnum
import com.eunho.tagohub.data.StationGroup
import com.eunho.tagohub.ui.theme.subwayLineColor
import com.eunho.tagohub.ui.theme.BoardColor
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.theme.busRouteColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalTime

private fun LocalTime.hhmm() = TagoTime.clockText(hour * 60 + minute)

/** 새로고침 버튼: 누르면 아이콘이 한 바퀴 돌아 눌렸다는 것을 보여 줌 */
@Composable
internal fun RefreshButton(onRefresh: () -> Unit) {
    var spins by remember { mutableIntStateOf(0) }
    val angle by androidx.compose.animation.core.animateFloatAsState(spins * 360f, androidx.compose.animation.core.tween(700), label = "refresh-spin")
    IconButton(onClick = { spins++; onRefresh() }) {
        Icon(Icons.Filled.Refresh, contentDescription = "새로고침", modifier = Modifier.graphicsLayer { rotationZ = angle })
    }
}

@Composable
fun MapScreen(
    vm: MapViewModel = viewModel(),
    mapMode: MapMode = MapMode.Bus,
    onMapModeChange: ((MapMode) -> Unit)? = null,
    // 홈: 검색창 자리에 앱 이름 카드, 아무 것도 고르지 않았을 때 아래에 홈 시트
    homeTop: (@Composable () -> Unit)? = null,
    homeSheet: (@Composable (androidx.compose.ui.unit.Dp) -> Unit)? = null,
) {
    LaunchedEffect(mapMode) { vm.configure(mapMode) }
    val context = LocalContext.current
    val dark = com.eunho.tagohub.ui.theme.LocalDarkTheme.current
    val scope = rememberCoroutineScope()

    val mode by vm.mode.collectAsStateWithLifecycle()
    val mapFailure by vm.mapFailure.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val trainView by vm.trainView.collectAsStateWithLifecycle()
    val panel by vm.panel.collectAsStateWithLifecycle()
    val selected by vm.selected.collectAsStateWithLifecycle()
    val route by vm.route.collectAsStateWithLifecycle()
    val wantsLocate by vm.wantsLocate.collectAsStateWithLifecycle()
    val baseMap by vm.baseMap.collectAsStateWithLifecycle()
    var baseMenu by remember { mutableStateOf(false) }
    val station by vm.station.collectAsStateWithLifecycle()
    val refreshTick by vm.refreshTick.collectAsStateWithLifecycle()
    val overlays by vm.overlays.collectAsStateWithLifecycle()
    val uticLoading by vm.uticLoading.collectAsStateWithLifecycle()
    val uticRiskLoading by vm.uticRiskLoading.collectAsStateWithLifecycle()
    val uticSafetyLoading by vm.uticSafetyLoading.collectAsStateWithLifecycle()
    val itsCctvLoading by vm.itsCctvLoading.collectAsStateWithLifecycle()
    val selectedItsCctv by vm.selectedItsCctv.collectAsStateWithLifecycle()
    val itsRoadLoading by vm.itsRoadLoading.collectAsStateWithLifecycle()
    val itsRoadCachedLayers by vm.itsRoadCachedLayers.collectAsStateWithLifecycle()
    val selectedItsRoadFeature by vm.selectedItsRoadFeature.collectAsStateWithLifecycle()
    val selectedUticIncident by vm.selectedUticIncident.collectAsStateWithLifecycle()

    // 지도: 브이월드 (VWorldCanvas).
    // 화면 생명주기에 맞춰 resume/pause
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var mapAttempt by remember { mutableStateOf(0) }
    var mapFailed by remember { mutableStateOf(false) }
    val osm: MapEngine = remember(mapAttempt) {
        mapFailed = false
        // 2026-11-30: 웹과 같은 브이월드 지도 (VWorldCanvas)
        VWorldCanvas(context, vm)
    }
    DisposableEffect(osm, lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> osm.resume()
                Lifecycle.Event.ON_PAUSE -> osm.pause()
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        osm.resume()
        vm.attach(osm, dark)
        onDispose {
            lifecycle.removeObserver(observer)
            vm.detach(osm)
            osm.release()
        }
    }

    fun locate() {
        scope.launch {
            val loc = currentLocation(context)
            if (loc == null) android.widget.Toast.makeText(context, "현재 위치를 가져오지 못했어요. 위치 서비스가 켜져 있는지 확인하세요.", android.widget.Toast.LENGTH_SHORT).show()
            else {
                vm.setMe(loc.latitude, loc.longitude, center = true)
                if (!com.eunho.tagohub.core.Geo.inKorea(loc.latitude, loc.longitude)) android.widget.Toast.makeText(context, "지금 위치가 우리나라 밖으로 잡혀서 지도를 옮기지 않았어요.", android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

    var locationKey by remember { mutableStateOf(0) }
    var showLocationWhy by remember { mutableStateOf(false) }
    var showLocationSettings by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.any { it }) { locate(); locationKey++ }
        // 두 번 거부하면 안드로이드가 더는 묻지 않음 → 설정에서 켜는 길을 알려 줌
        else if ((context as? android.app.Activity)?.shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION) == false) showLocationSettings = true
        else android.widget.Toast.makeText(context, "위치 권한이 없어 현재 위치를 표시할 수 없어요.", android.widget.Toast.LENGTH_SHORT).show()
    }
    if (showLocationSettings) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { showLocationSettings = false },
            title = { Text("위치 권한이 꺼져 있어요") },
            text = { Text("설정에서 권한 → 위치 → '앱 사용 중에만 허용'을 고르면 내 위치를 볼 수 있어요. 켜지 않아도 정류장이나 장소를 검색해서 쓸 수 있어요.") },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    showLocationSettings = false
                    runCatching {
                        context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", context.packageName, null)))
                    }
                }) { Text("설정 열기") }
            },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { showLocationSettings = false }) { Text("닫기") } },
        )
    }
    // 내 위치: 화면이 보이는 동안 GPS 를 따라 계속 움직임 (앱이 뒤로 가면 멈춰 배터리 아낌)
    val compass = remember { com.eunho.tagohub.core.HeadingSensor(context) { vm.onCompass(it) } }
    DisposableEffect(lifecycle, locationKey) {
        var stop: () -> Unit = {}
        val obs = androidx.lifecycle.LifecycleEventObserver { _, e ->
            when (e) {
                androidx.lifecycle.Lifecycle.Event.ON_RESUME -> { stop(); stop = startLocationUpdates(context) {
                    if (!com.eunho.tagohub.guidance.DriveGuidance.simulating.value) {
                        vm.setMe(it.latitude, it.longitude, center = false)
                        vm.onGpsFix(it.hasBearing(), it.bearing, if (it.hasSpeed()) it.speed else 0f)
                        compass.setLocation(it.latitude, it.longitude)
                    }
                } }
                androidx.lifecycle.Lifecycle.Event.ON_PAUSE -> { stop(); stop = {}; compass.stop() }
                else -> {}
            }
            if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME) compass.start()
        }
        lifecycle.addObserver(obs)
        onDispose { lifecycle.removeObserver(obs); stop(); compass.stop() }
    }

    // 처음 사용 안내를 보는 동안은 묻지 않음: 안내를 닫으면 그때 (ui/common/Onboarding.kt)
    val onboarding by com.eunho.tagohub.ui.common.Onboarding.show.collectAsStateWithLifecycle()
    if (showLocationWhy && !onboarding) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { showLocationWhy = false },
            title = { Text("내 위치를 사용할게요") },
            text = { Text("내 주변 정류장과 역, 가까운 버스·지하철을 보여 드리려면 위치 권한이 필요해요. 위치는 주변 정보를 찾는 데만 써요.") },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    showLocationWhy = false
                    permission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                }) { Text("계속") }
            },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { showLocationWhy = false }) { Text("나중에") } },
        )
    }

    // 시작: 저장된 자리가 있으면 그대로 두고 내 위치 점만, 없으면 내 위치로 이동.
    // 휴대폰이 알고 있는 마지막 위치를 먼저 바로 쓰고, 새 위치는 뒤에서 받아 보정 (GPS 를 기다리지 않음)
    LaunchedEffect(wantsLocate) {
        if (wantsLocate) {
            vm.wantsLocate.value = false
            if (!hasLocationPermission(context) && !vm.startsAtSaved && vm.askLocationOnce()) {
                // 앱을 처음 켰을 때 현재 위치로 띄우려면 권한이 필요 → 이유를 먼저 설명하고 한 번만 묻는다 (허용하면 locate() 가 내 위치로 이동)
                showLocationWhy = true
            } else if (hasLocationPermission(context)) {
                val center = !vm.startsAtSaved
                val quick = lastKnownLocation(context)
                quick?.let { vm.setMe(it.latitude, it.longitude, center) }
                currentLocation(context)?.let { vm.setMe(it.latitude, it.longitude, center && quick == null) }
            }
        }
    }

    // 패널이 떠 있는 동안만 도착정보·버스위치 갱신
    LaunchedEffect(selected, refreshTick) { selected?.let { vm.runStop(it) } }
    LaunchedEffect(route, refreshTick) { route?.let { vm.runRoute(it) } }

    BackHandler(enabled = panel != MapPanel.None) { vm.closePanel() }
    // 장소 카드가 열려 있으면 뒤로 가기로 먼저 닫음 (앱 종료 묻기보다 먼저)
    val pickedOpen by vm.picked.collectAsStateWithLifecycle()
    // 분류 단추(홈 지도 음식점·카페 …): 뒤로 가기로 끔. 홈이 아닌 지도로 가면 끔 (점·목록이 남지 않게)
    val chipOn by vm.chip.collectAsStateWithLifecycle()
    BackHandler(enabled = chipOn != null && pickedOpen == null && panel == MapPanel.None) { vm.pickChip(null) }
    // 검색 결과 보기(장소·노선·정류장 탭)도 같게: 뒤로 가기로 닫고, 홈이 아닌 지도로 가면 닫음
    val searchOn by vm.searchView.collectAsStateWithLifecycle()
    BackHandler(enabled = searchOn != null && pickedOpen == null && panel == MapPanel.None) { vm.closeSearch() }
    LaunchedEffect(homeTop == null) {
        if (homeTop == null && vm.chip.value != null) vm.pickChip(null)
        if (homeTop == null && vm.searchView.value != null) vm.closeSearch()
    }
    BackHandler(enabled = pickedOpen != null) { vm.closePick() }
    // 경로 안내 중에는 검색창·하단 패널을 숨기고 안내 화면만 보여줌
    val guiding by com.eunho.tagohub.guidance.DriveGuidance.active.collectAsStateWithLifecycle()
    val freeDriving by com.eunho.tagohub.guidance.FreeDriveSession.active.collectAsStateWithLifecycle()
    // 경로 안내든 자유주행이든 달리는 중이면 검색창·하단 패널은 숨김
    val driving = guiding || freeDriving

    // 패널 높이(화면 대비 비율). 패널 종류가 바뀌면 기본 높이로
    val sheetFrac = remember { mutableFloatStateOf(0.45f) }
    LaunchedEffect(panel) {
        sheetFrac.floatValue = when (panel) {
            MapPanel.Stop -> 0.4f
            // 노선은 정류장 목록이 바로 보이게 더 높이 (위쪽 30% 는 지도)
            MapPanel.Route -> ROUTE_SHEET_FRAC
            MapPanel.Train -> 0.5f
            // 역 상세는 노선 배지·탭·버튼이 많아 낮으면 도착 목록이 안 보임 → 노선처럼 높게
            MapPanel.Station -> 0.75f
            MapPanel.Plan -> 0.55f
            MapPanel.None -> sheetFrac.floatValue
        }
    }

    // 도로 소통: 화면이 보이는 동안 1분마다 새로 받고 오래된 색은 지움 (예전엔 지도를 움직일 때만 받음)
    val flowOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    LaunchedEffect(flowOwner) {
        flowOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { while (true) { vm.tickFlow(); delay(61_000) } }
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
      val sheet = remember(constraints.maxHeight) { Sheet(sheetFrac, constraints.maxHeight.toFloat()) }
      CompositionLocalProvider(LocalSheet provides sheet) {
        key(osm) { AndroidView(factory = { osm.view }, modifier = Modifier.fillMaxSize()) }
        // 야간 주행 모드: 달리는 중 밤이면(또는 항상으로 정했으면) 지도를 어둡게 덮음. 눌러도 지도에 그대로 전달됨
        val nightMode by com.eunho.tagohub.data.NightSettings.mode.collectAsStateWithLifecycle()
        val hour by produceState(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)) {
            while (true) { value = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY); delay(60_000) }
        }
        if (com.eunho.tagohub.data.NightMode.dimNow(nightMode, driving, hour, satellite = (baseMap ?: vm.effectiveBase()) == BaseMap.Satellite)) {
            Box(Modifier.fillMaxSize().background(Color(0xFF050A14).copy(alpha = com.eunho.tagohub.data.NightSettings.DIM_ALPHA)))
        }

        // ── 지도 버튼 (내 위치 · 지도 설정) ──
        // 평소엔 검색창 바로 아래 오른쪽, 안내 중에는 화면 아래쪽 (파란 배너·소통 막대를 가리지 않게)
        val mapButtons: @Composable (Modifier) -> Unit = { m ->
            Column(m, verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.End) {
                if (mapFailed) {
                    SmallFloatingActionButton(onClick = { mapAttempt++ }, shape = androidx.compose.foundation.shape.CircleShape, containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface) {
                        Icon(Icons.Filled.Refresh, contentDescription = "지도 다시 시도")
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                if (!driving) MapClock(Modifier.padding(end = 6.dp))
                SmallFloatingActionButton(onClick = {
                    if (driving && vm.recenterGuidance()) Unit
                    else if (hasLocationPermission(context)) locate()
                    else permission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                }, shape = androidx.compose.foundation.shape.CircleShape, containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface) { Icon(Icons.Filled.MyLocation, contentDescription = "내 위치") }
                }
                // 기차·고속시외·항공·제보·공지사항은 왼쪽 메뉴(☰)로
                // 지하철 실시간 열차는 늘 표시 (버튼 없앰)
                // 지도 종류: 기본·위성
                if (mode == "map") {
                    SmallFloatingActionButton(onClick = { baseMenu = true }, shape = androidx.compose.foundation.shape.CircleShape, containerColor = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface) {
                        Icon(Icons.Filled.Layers, contentDescription = "지도 종류와 레이어")
                    }
                }
                // 홈: 레이어 버튼 아래 현 위치 날씨 (누르면 자세히, 홈 위 카드에서 옮겨 옴)
                if (homeTop != null && !driving) com.eunho.tagohub.ui.home.WeatherPill()
            }
        }

        // ── 상단 안내 ── (검색창은 화면 폭을 다 씀, 버튼은 그 아래로)
        if (!driving) Column(
            Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(start = 12.dp, end = 12.dp, top = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (homeTop != null) {
                homeTop()
                // 검색창 바로 밑 분류 단추 (카카오맵·네이버 지도처럼, 웹 홈 지도와 같음)
                com.eunho.tagohub.ui.home.MapChipRow(vm)
            }
            else when (mapMode) {
                MapMode.Subway -> StationSearch(vm)
                MapMode.Bus -> BusSearchBar(vm)
                MapMode.Transit -> BusSearchBar(vm, withStations = true)
            }
            // 안내 중 카드는 단추 위에: 밑에 두면 아래 패널에 늘 가려졌음 (2026-12-31)
            AlightStatusCard()
            WalkStatusCard()
            // 나침반은 이 버튼들 바로 밑에 오게 지도에 위치를 알려 줌
            val density = androidx.compose.ui.platform.LocalDensity.current
            // 도로 소통이 오래돼 색을 지웠을 때 안내 (웹 지도 .flowlate 와 같은 말): 단추 왼쪽 (단추 밑은 아래 패널에 가려짐)
            val flowLate by vm.flowLate.collectAsStateWithLifecycle()
            Box(Modifier.fillMaxWidth()) {
                if (flowLate) Surface(
                    Modifier.align(Alignment.TopStart).padding(top = 6.dp, end = 124.dp),
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 2.dp,
                ) {
                    Text("교통정보가 늦어지고 있어요", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
                }
                mapButtons(
                    Modifier
                        .align(Alignment.TopEnd)
                        .onGloballyPositioned { c -> osm.setCompassTop(c.boundsInRoot().bottom + with(density) { 8.dp.toPx() }) },
                )
            }
            // 지도를 아예 못 띄울 때의 안내만 보임 (부가 기능의 경고·'확대하면 …' 안내는 지움)
            mapFailure?.let { Banner(it) { vm.mapFailure.value = null } }
            // 숨은 조작(지도 길게 누르기)은 처음 한 번만 짧게 알려 줌
            var longPressHint by remember { mutableStateOf(!hintSeen(context, "map_long_press")) }
            if (longPressHint && mapFailure == null) Banner("지도를 누르면 그 곳으로 길찾기를 시작할 수 있어요.", info = true) {
                markHintSeen(context, "map_long_press")
                longPressHint = false
            }
            val itsRoadLabels = mapOf(
                "its_events" to "ITS 돌발정보",
                "its_disasters" to "ITS 재난정보",
                "its_vsl" to "가변속도표지",
                "its_vms" to "도로전광표지",
                "its_safe_driving" to "주의운전",
                "its_vds" to "VDS 시설물",
                "its_ice_sections" to "상습 결빙구간",
            )
            itsRoadLabels.filterKeys { it in overlays }.forEach { (id, label) ->
            }
            // 새로고침할 때 화면 위를 가로지르던 진행 줄은 지움 (사용자 요청 2026-11-30)
        }

        // ── 안내 중 버튼 ── (아래쪽으로 내려 파란 배너·소통 막대를 가리지 않게)
        if (driving) mapButtons(
            Modifier
                .align(Alignment.BottomEnd)
                .windowInsetsPadding(WindowInsets.navigationBars)
                .padding(bottom = 96.dp, end = 30.dp),
        )

        // ── 경로 안내 중 화면 (배너·소통 막대·도착 시각 바) ──
        DriveGuidanceOverlay(vm)
        FreeDriveOverlay(vm)

        // ── 하단 패널 ── (imePadding: 키보드가 올라오면 패널도 키보드 위로, 내려가면 다시 아래로)
        val pickedPlace by vm.picked.collectAsStateWithLifecycle()
        // 태블릿·폴더블·가로 화면처럼 폭이 넓으면 패널이 화면 전체 폭으로 퍼지지 않게 왼쪽에 폭을 제한해 붙임
        val wideScreen = maxWidth >= 600.dp
        val screenH = maxHeight
        if (!driving) Column(
            Modifier
                .align(if (wideScreen) Alignment.BottomStart else Alignment.BottomCenter)
                .then(if (wideScreen) Modifier.widthIn(max = 440.dp) else Modifier)
                .windowInsetsPadding(WindowInsets.statusBars)
                .imePadding(),
        ) {
            val editing by vm.mapEdit.collectAsStateWithLifecycle()
            editing?.let { MapEditBar(vm, it) }
            val fixingStops by vm.stopFix.collectAsStateWithLifecycle()
            if (editing == null) fixingStops?.let { StopFixBar(vm, it) }
            // 지도 고치기 (설정에서 시작): 시작하자마자 정류장·역을 바로 옮기는 상태로, 막대에는 저장하기·끝내기.
            // 노선 모양 고치기 등을 마치고 돌아와도 다시 이 상태 (옮겨 둔 것은 그대로)
            val editOn by com.eunho.tagohub.data.MapEdits.editing.collectAsStateWithLifecycle()
            LaunchedEffect(editOn, editing == null, fixingStops == null) {
                if (editOn && editing == null) { if (fixingStops == null) vm.startStopFixMode() else vm.redrawStopFix() }
                if (!editOn && fixingStops != null) vm.stopFixClose()
            }
            // 고치기 중에도 정류장·역 패널은 보여서 노선 모양 고치기·묶기로 갈 수 있음 (묶기 중에만 숨김)
            val busyEditing = editing != null || fixingStops?.joining == true
            if (!busyEditing) pickedPlace?.let { PickCard(vm, it) }
            // 패널이 바뀌면(정류장 → 노선 등) 새 패널이 아래에서 떠오름 (홈 시트는 그대로)
            if (!busyEditing) androidx.compose.runtime.key(panel) { Box(if (panel != MapPanel.None) Modifier.screenEnter() else Modifier) { when (panel) {
                MapPanel.Stop -> selected?.let { StopPanel(vm, it, hasRoute = route != null) }
                MapPanel.Route -> route?.let { RoutePanel(vm, it, hasStop = selected != null) }
                MapPanel.Station -> station?.let { d ->
                    val favs by vm.favorites.collectAsStateWithLifecycle()
                    val railName = remember(d) { vm.railStationFor(d.group)?.name }   // 지하철역과 같은 자리의 기차역
                    PanelSurface {
                        androidx.compose.runtime.CompositionLocalProvider(com.eunho.tagohub.ui.subway.LocalTrainPath provides { line, dest -> vm.trainTrackNames(d.group, line, dest) }) {
                        StationDetailPanel(
                            d, vm.stations,
                            onClose = vm::closePanel,
                            refreshKey = refreshTick,
                            onRefresh = vm::refreshNow,
                            onArrivalClick = { a -> vm.showArrivalPath(d.group, a) },
                            onUseStation = { asOrigin -> vm.useStationAs(d.group, asOrigin) },
                            onStationName = { n -> vm.stationGroupNear(n, d.group)?.let { vm.focusStation(it) } },
                            neighborResolver = { line, all, code -> vm.neighborsOf(d.group, line, all, code) },
                            favorite = favs.any { it.kind == Favorite.Kind.Station && it.id == d.group.id },
                            onFavorite = { vm.toggleFavorite(Favorite.of(d.group)) },
                            railStationName = railName,
                            onRailJump = railName?.let { rn -> { asOrigin -> vm.jumpToTrain(rn, asOrigin) } },
                        )
                        }
                        val admin by com.eunho.tagohub.data.MapEdits.editing.collectAsStateWithLifecycle()   // 설정에서 지도 고치기를 시작했을 때만
                        // 역 위치는 지도에서 바로 옮김 (고치기 중 역을 누르면 이미 골라져 있음), 여기서는 노선 모양
                        if (admin) MapEditLinks(d.group.displayLines.map { line -> "$line 모양 고치기" to { vm.startRailEdit(line) } })
                    }
                }
                MapPanel.Train -> trainView?.let { TrainPanel(vm, it, hasStation = station != null) }
                MapPanel.Plan -> PlannerPanel(vm)
                MapPanel.None -> if (pickedPlace == null) {
                    if (searchOn != null && homeSheet != null) com.eunho.tagohub.ui.home.SearchResultSheet(vm, screenH)
                    else if (chipOn != null && homeSheet != null) com.eunho.tagohub.ui.home.MapChipSheet(vm, screenH)
                    else homeSheet?.invoke(screenH)
                }
            } } }
        }
      }
    }
    val gotLayers by vm.layerGot.collectAsStateWithLifecycle()
    val liveSignal by vm.selectedSignal.collectAsStateWithLifecycle()
    liveSignal?.let {
        if (com.eunho.tagohub.data.SignalPlans.isPlanId(it.id)) SignalPlanDialog(it, vm::dismissLiveSignal) else LiveSignalDialog(it, vm::dismissLiveSignal)
    }
    selectedItsCctv?.let { cctv ->
        ItsCctvDialog(cctv = cctv, onDismiss = vm::dismissItsCctv)
    }
    selectedItsRoadFeature?.takeIf { it.layer == com.eunho.tagohub.data.ExMapLayers.REST }?.let { feature ->
        RestAreaDialog(feature, vm::dismissItsRoadFeature)
    }
    selectedItsRoadFeature?.takeIf { it.layer == com.eunho.tagohub.data.BuildingShops.LAYER }?.let { feature ->
        BuildingShopsDialog(feature, vm::dismissItsRoadFeature)
    }
    selectedItsRoadFeature?.takeIf { it.layer != com.eunho.tagohub.data.ExMapLayers.REST && it.layer != com.eunho.tagohub.data.BuildingShops.LAYER }?.let { feature ->
        val lines = feature.details.lines().filter { it.isNotBlank() }
        val period = lines.filter { Regex("""\d{4}[-.]\d{2}[-.]\d{2}""").containsMatchIn(it) }
        MapInfoDialog(
            title = feature.title,
            body = (lines - period.toSet()).joinToString("\n").ifBlank { "ITS에서 제공한 도로 정보입니다." },
            period = period,
            source = listOfNotNull(
                com.eunho.tagohub.data.LayerSource.of(feature) + " 제공",
                gotLayers[feature.layer]?.note()?.takeIf { it.isNotEmpty() },
                // 고정 자료: 언제까지 모은 것인지
                if (feature.layer in com.eunho.tagohub.data.Amenity.KINDS) com.eunho.tagohub.data.Amenity.refNote(com.eunho.tagohub.data.Amenity.refOf(feature.layer)) else null,
            ).joinToString("\n"),
            onDismiss = vm::dismissItsRoadFeature,
        )
    }
    selectedUticIncident?.let { i ->
        MapInfoDialog(
            title = i.title,
            body = i.address.orEmpty(),
            period = listOfNotNull(com.eunho.tagohub.data.EventTime.period(i.startDate, i.endDate)),
            source = listOfNotNull("경찰청·지자체 (UTIC) 제공", gotLayers["utic_incidents"]?.note()?.takeIf { it.isNotEmpty() }).joinToString("\n"),
            onDismiss = vm::dismissUticIncident,
        )
    }
    if (baseMenu && mode == "map") {
        MapLayerSheet(
            base = baseMap ?: vm.effectiveBase(),
            overlays = overlays,
            uticLoading = uticLoading,
            uticRiskLoading = uticRiskLoading,
            uticSafetyLoading = uticSafetyLoading,
            itsCctvLoading = itsCctvLoading,
            loadingLayers = itsRoadLoading,
            cachedLayers = itsRoadCachedLayers,
            layerGot = vm.layerGot.collectAsStateWithLifecycle().value,
            onBaseSelect = vm::setBaseMap,
            onToggle = vm::toggleOverlay,
            zoom = vm.viewZoom(),
            onDismiss = { baseMenu = false },
        )
    }
}

private data class MapLayerOption(
    /** 한 항목이 여러 출처의 레이어를 함께 켜고 끔 (예: 돌발 = UTIC + ITS) */
    val ids: List<String>,
    val title: String,
    val icon: androidx.compose.ui.graphics.vector.ImageVector,
)

/** 레이어 묶음 [이름, 항목의 첫 id…] (웹 topis.js LAYER_GROUPS 와 같은 차례). 빠진 것은 "그 밖"으로 */
private val LAYER_GROUPS = listOf(
    "도로" to listOf("ex_flow", "utic_incidents", "seoul_acc", "ex_burst", "ex_congest", "ex_safe", "its_cctv", "traffic_lights", "amenity_buslane", "amenity_oneway", "amenity_crosswalk"),
    "대중교통" to listOf(com.eunho.tagohub.data.CoachAll.LAYER, "seoul_bike", "ferry"),
    "날씨·물" to listOf("warn", "river", "dam"),
    "시설" to listOf("ex_rest", "ex_toll", "ev"),
)

/** 켜 둔 레이어가 무엇을 보여 주는지 한 줄 (첫 id 기준, 웹 topis.js LAYER_LIST 의 설명과 같은 뜻) */
private val LAYER_HELP = mapOf(
    "ex_flow" to "구간 속도 · 초록 원활, 주황 서행, 빨강 정체",
    "utic_incidents" to "전국 도로의 공사·사고·통제",
    "seoul_acc" to "서울 시내 사고·공사",
    "ex_burst" to "한국도로공사 사고·작업·통제 문자 정보",
    "ex_congest" to "고속도로에서 지금 막히는 구간과 속도",
    "ex_safe" to "고속도로에서 조심할 구간",
    "its_cctv" to "고속도로·국도 실시간 영상",
    "traffic_lights" to "서울·울산은 지금 신호, 인천·대구는 오늘 신호 계획(실시간 아님)",
    "amenity_buslane" to "시작점과 운영 시간",
    "amenity_oneway" to "시작점과 가는 방향",
    "amenity_crosswalk" to "보행자 신호등·음향신호기가 있는지",
    com.eunho.tagohub.data.CoachAll.LAYER to "예상 위치 (실시간 아님, 2025년 3월 평일 시간표) · 속이 빈 점도 예상",
    "seoul_bike" to "지금 빌릴 수 있는 대수",
    "ferry" to "오늘 출항편이 있는 항구 · 빨강이 통제",
    "warn" to "빨강 경보, 주황 주의보, 회색 예비특보",
    "river" to "홍수 기준 수위와 견줌 · 빨강 경보, 보라 심각",
    "dam" to "진한 파랑일수록 많이 방류, 회색은 멈춤",
    "ex_rest" to "주유 가격·편의시설·메뉴",
    "ex_toll" to "고속도로 요금소와 나들목",
    "ev" to "지금 충전할 수 있는 대수 (한국전력 충전소)",
)

/** "지도설정" 시트: 지도 종류 카드 + 둥근 아이콘 격자 (켜면 파란 원, 끄면 회색 원) */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MapLayerSheet(
    base: BaseMap,
    overlays: Set<String>,
    uticLoading: Boolean,
    uticRiskLoading: Boolean,
    uticSafetyLoading: Boolean,
    itsCctvLoading: Boolean,
    layerGot: Map<String, com.eunho.tagohub.data.LayerGot>,
    loadingLayers: Set<String>,
    cachedLayers: Set<String>,
    onBaseSelect: (BaseMap) -> Unit,
    onToggle: (String) -> Unit,
    zoom: Double = 99.0,
    onDismiss: () -> Unit,
) {
    // 켜 두었는데 지금 배율에서는 안 그려지는 레이어 (VWorldCanvas.drawMarks 의 최소 배율과 같음, 웹 topis.js farHint 처럼, 2026-12-20)
    fun far(ids: List<String>) = ids.filter { it in overlays }.let { on -> on.isNotEmpty() && on.all { zoom < layerMinZoom(it) } }
    val layers = listOf(
        // 전국에서 지금 달리는 고속·시외버스 (평일 시간표로 어림한 자리, data/CoachAll.kt)
        MapLayerOption(listOf(com.eunho.tagohub.data.CoachAll.LAYER), "고속·시외버스", Icons.Filled.DirectionsBus),
        MapLayerOption(listOf("its_cctv"), "CCTV", Icons.Filled.Videocam),
        // 신호등: 위치(전국) + 파란 테두리는 눌러서 실시간 신호(서울·울산)나 신호 계획(인천·대구)
        MapLayerOption(listOf("traffic_lights"), "신호등", Icons.Filled.Traffic),
        MapLayerOption(listOf("utic_incidents", "its_events"), "돌발·사고", Icons.Filled.Warning),
        // 서울시 교통정보(TOPIS): 도로 소통 색, 돌발(사고·공사) (서울만)
        MapLayerOption(listOf("seoul_acc"), "서울 돌발", Icons.Filled.Warning),
        // 공영자전거 대여소(서울 따릉이·대전 타슈·세종 어울링·창원 누비자 등): 빌릴 수 있는 대수
        MapLayerOption(listOf("seoul_bike"), "공영자전거", Icons.AutoMirrored.Filled.DirectionsBike),
        // 전기차 충전소(한국전력): 지금 충전 가능한 대수
        MapLayerOption(listOf("ev"), "전기차 충전", Icons.Filled.EvStation),
        // 「건물 가게」 레이어는 뺌 (2026-12-17): 위치를 누르면 나오는 「이 건물 가게」 목록과 겹침
        // 편의시설 (표준데이터, data/Amenity.kt): 공중화장실, 교통약자(전동휠체어 충전기·이동지원센터 예약 전화), 졸음쉼터, 환승센터
        // 주차장·화장실·기업은행은 레이어에서 빼고 지도 위 분류 단추와 고른 곳 카드에 (웹처럼, 2026-12-24 사용자)
        // 전동휠체어 충전기·정비소는 층에서 빼고 지도에서 고른 곳 카드에 (data/Amenity.kt CARD, 2026-12-20 사용자)
        // 자동차 정비소(영업 중), 버스전용차로(시작점·운영시간) — 표준데이터
        MapLayerOption(listOf("amenity_buslane"), "버스전용차로", Icons.Filled.DirectionsBus),
        // 일방통행(시작점·가는 방향), 횡단보도(신호등·음향신호기 등) — 표준데이터
        MapLayerOption(listOf("amenity_oneway"), "일방통행", Icons.Filled.Warning),
        MapLayerOption(listOf("amenity_crosswalk"), "횡단보도", Icons.AutoMirrored.Filled.DirectionsWalk),
        // 고속도로 + 국도·지방도·광역시 큰길(data/RoadFlow.kt) + 서울 시내(TOPIS)를 한 스위치로 (2026-12-30)
        MapLayerOption(listOf("ex_flow", "road_flow", "seoul_flow"), "도로 소통", Icons.Filled.Traffic),
        MapLayerOption(listOf("ex_congest"), "정체구간", Icons.Filled.Traffic),
        MapLayerOption(listOf("ex_burst"), "고속도로 돌발", Icons.Filled.Warning),
        MapLayerOption(listOf("ex_safe"), "안전주행 안내", Icons.Filled.Warning),
        // 댐 방류·하천 수위·기상특보·여객선 통제 (data/AlertLayers.kt, 웹과 같음 2026-12-22)
        MapLayerOption(listOf("dam"), "댐 방류", Icons.Filled.WaterDrop),
        MapLayerOption(listOf("river"), "하천 수위", Icons.Filled.Water),
        MapLayerOption(listOf("warn"), "기상특보", Icons.Filled.Thunderstorm),
        MapLayerOption(listOf("ferry"), "여객선 통제", Icons.Filled.DirectionsBoat),
        MapLayerOption(listOf("ex_rest"), "휴게소", Icons.Filled.Place),
        MapLayerOption(listOf("ex_toll", "ex_ic"), "영업소·IC", Icons.Filled.Directions),
    )
    val groups = LAYER_GROUPS.map { (name, ids) -> name to ids.mapNotNull { id -> layers.find { it.ids.first() == id } } }
        .plus("그 밖" to layers.filter { o -> LAYER_GROUPS.none { o.ids.first() in it.second } }).filter { it.second.isNotEmpty() }
    val anyLoading = uticLoading || uticRiskLoading || uticSafetyLoading || itsCctvLoading || loadingLayers.isNotEmpty()
    val blue = Color(0xFF3B8CFF)

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = MaterialTheme.colorScheme.surface) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 28.dp)) {
            Text(
                "지도설정",
                Modifier.fillMaxWidth().padding(vertical = 14.dp),
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = blue,
            )
            if (anyLoading) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
            else HorizontalDivider()

            // 지도 종류
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 20.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                BaseMap.entries.forEach { type ->
                    val picked = base == type
                    Column(
                        Modifier.weight(1f).selectable(selected = picked, role = androidx.compose.ui.semantics.Role.RadioButton) { onBaseSelect(type) },
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            Modifier.size(width = 88.dp, height = 64.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (type == BaseMap.Satellite) Color(0xFF3E5A3A) else Color(0xFFE9E3C9))
                                .then(if (picked) Modifier.border(2.dp, blue, RoundedCornerShape(8.dp)) else Modifier),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (picked) {
                                Box(Modifier.fillMaxSize().background(blue.copy(alpha = 0.85f)), contentAlignment = Alignment.Center) {
                                    Icon(Icons.Filled.Check, contentDescription = "선택됨", tint = Color.White, modifier = Modifier.size(28.dp))
                                }
                            }
                        }
                        Text(
                            type.label,
                            Modifier.padding(top = 8.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = if (picked) FontWeight.Bold else FontWeight.Normal,
                            color = if (picked) blue else MaterialTheme.colorScheme.onSurface,
                        )
                    }
                }
            }
            HorizontalDivider(Modifier.padding(horizontal = 16.dp))
            if (overlays.any { zoom < layerMinZoom(it) }) Text(
                "지금은 너무 멀리 봐서 켜 둔 정보 중 일부가 안 보여요. 지도를 확대해 보세요.",
                Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            // 레이어 격자: 묶음마다 제목, 한 줄 4개
            groups.forEach { (group, options) ->
            Text(
                group, Modifier.padding(start = 20.dp, top = 16.dp).semantics { heading() },
                style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold,
            )
            FlowRow(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                maxItemsInEachRow = 4,
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                options.forEach { option ->
                    val on = option.ids.any { it in overlays }
                    Column(
                        Modifier.weight(1f).toggleable(value = on, role = androidx.compose.ui.semantics.Role.Switch) {
                            // 켜져 있으면 전부 끄고, 아니면 전부 켬 (하나씩 뒤집되 이미 원하는 상태인 것은 건드리지 않음)
                            option.ids.forEach { id -> if ((id in overlays) == on) onToggle(id) }
                        },
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            Modifier.size(64.dp).clip(CircleShape)
                                .background(if (on) blue else MaterialTheme.colorScheme.surfaceContainerHighest),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                option.icon,
                                contentDescription = null,
                                modifier = Modifier.size(30.dp),
                                tint = if (on) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        com.eunho.tagohub.ui.common.FitText(
                            option.title,
                            Modifier.padding(top = 6.dp),
                            maxSizeSp = 12f, minSizeSp = 9f,
                            fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                            color = if (on) blue else MaterialTheme.colorScheme.onSurface,
                        )
                        if (on && far(option.ids)) Text(
                            "확대해야 보여요",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        // 실시간 레이어: 언제 받았는지, 새로 못 받았는지 (여러 자료면 못 받은 것·오래된 것 먼저, 2026-12-22)
                        else if (on) option.ids.filter { it in overlays }.mapNotNull { id -> layerGot[id]?.let { id to it } }
                            .minWithOrNull(compareBy({ !it.second.failed }, { it.second.at ?: 0L }))?.let { (id, g) ->
                                Text(
                                    g.note(drop = com.eunho.tagohub.data.LayerGot.dropMs(id)), style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center,
                                    color = if (g.failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                    }
                }
                // 마지막 줄 빈칸을 채워 정렬 유지
                repeat((4 - options.size % 4) % 4) { Spacer(Modifier.weight(1f)) }
            }
            // 켠 것만 설명 (다 적으면 창이 너무 길어짐)
            options.filter { o -> o.ids.any { it in overlays } }.forEach { o ->
                LAYER_HELP[o.ids.first()]?.let {
                    val off = if (o.ids.first() == com.eunho.tagohub.data.CoachAll.LAYER && com.eunho.tagohub.data.Holidays.scheduleDay(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul"))).value > 5)
                        " · 오늘은 쉬는 날인데 평일 시간표라 안 다니는 편도 있어요" else ""
                    Text("${o.title}: $it$off", Modifier.padding(horizontal = 20.dp, vertical = 2.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            }
        }
    }
}

/** 레이어가 지도에 그려지는 최소 배율 (VWorldCanvas.drawMarks: CCTV·교통안전 11, 신호등은 늘, 점은 10,
 *  소통 선은 받는 범위(가로세로 4도, MapViewModel.ITS_ROAD_MAX_LAT_SPAN) 안이면 보여 대략 8) */
internal fun layerMinZoom(id: String): Double = when (id) {
    "traffic_lights" -> 0.0
    "seoul_flow", "ex_flow" -> 8.0
    "road_flow" -> 11.0
    "its_cctv", "utic_safety" -> 11.0
    "warn", com.eunho.tagohub.data.CoachAll.LAYER -> 0.0
    "dam", "river", "ferry" -> 7.0
    else -> 10.0
}

/** 휴게소 마커 상세: 열면서 주유 가격·편의시설·입점 브랜드·대표 메뉴를 받아 보여줌 */
@Composable
private fun RestAreaDialog(feature: com.eunho.tagohub.data.ItsRoadFeature, onDismiss: () -> Unit) {
    val code = feature.id.substringAfter(':')
    val repo = remember { com.eunho.tagohub.data.ExRestRepository() }
    val detail by produceState<com.eunho.tagohub.data.ExRestDetail?>(null, feature.id) {
        value = runCatching { repo.detail(code, feature.title) }.getOrNull()
            ?: com.eunho.tagohub.data.ExRestDetail(null, emptyList(), emptyList(), emptyList())
    }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(12.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        title = { Text(feature.title, fontWeight = FontWeight.Bold) },
        text = {
            val d = detail
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (feature.details.isNotBlank()) {
                    Text(feature.details, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                when {
                    d == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
                    d.isEmpty -> Text("등록된 상세 정보가 없어요.", style = MaterialTheme.typography.bodyMedium)
                    else -> {
                        d.gas?.let { g ->
                            RestSection("주유 가격" + (g.company?.let { " · $it" } ?: "")) {
                                listOfNotNull(g.gasoline?.let { "휘발유 $it" }, g.diesel?.let { "경유 $it" }, g.lpg?.let { "LPG $it" })
                                    .forEach { Text(it, style = MaterialTheme.typography.bodyLarge) }
                                g.tel?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                        }
                        if (d.facilities.isNotEmpty()) {
                            RestSection("편의시설") { Text(d.facilities.joinToString(" · "), style = MaterialTheme.typography.bodyMedium) }
                        }
                        if (d.brands.isNotEmpty()) {
                            RestSection("입점 매장") { Text(d.brands.joinToString(" · "), style = MaterialTheme.typography.bodyMedium) }
                        }
                        if (d.foods.isNotEmpty()) {
                            RestSection("메뉴") {
                                d.foods.forEach { f ->
                                    Row {
                                        Text((if (f.recommended) "★ " else "") + f.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                                        f.price?.let { Text(it + "원", style = MaterialTheme.typography.bodyMedium) }
                                    }
                                }
                            }
                        }
                    }
                }
                Text("한국도로공사 제공", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("확인", color = Color(0xFF3B8CFF)) } },
    )
}

@Composable
private fun RestSection(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = Color(0xFF3B8CFF))
        content()
    }
}

/** 지도 위 정보(마커)를 눌렀을 때: 제목 / 본문 / 기간 / 제공처 / 확인 */
@Composable
private fun MapInfoDialog(title: String, body: String, period: List<String>, source: String, onDismiss: () -> Unit) {
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(12.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        title = { Text(title, fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                if (body.isNotBlank()) Text(body, style = MaterialTheme.typography.bodyLarge)
                if (period.isNotEmpty()) Text(period.joinToString("\n"), style = MaterialTheme.typography.bodyLarge)
                Text(source, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("확인", color = Color(0xFF3B8CFF)) } },
    )
}

private tailrec fun android.content.Context.findActivity(): android.app.Activity? = when (this) {
    is android.app.Activity -> this
    is android.content.ContextWrapper -> baseContext.findActivity()
    else -> null
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
private fun ItsCctvDialog(cctv: com.eunho.tagohub.data.ItsCctv, onDismiss: () -> Unit) {
    val context = LocalContext.current
    var playbackError by remember(cctv.id) { mutableStateOf<String?>(null) }
    // 목록에 든 영상 주소는 시각이 들어 있어 오래되면 안 열림 → 재생 직전에 이 CCTV 의 주소를 새로 받아 씀 (못 받으면 목록의 주소)
    var streamUrl by remember(cctv.id) { mutableStateOf(cctv.streamUrl) }
    // ExoPlayer: 창을 열자마자 재생 (버퍼 0.3초만 모이면 시작)
    val player = remember(cctv.id) {
        androidx.media3.exoplayer.ExoPlayer.Builder(context)
            .setLoadControl(androidx.media3.exoplayer.DefaultLoadControl.Builder().setBufferDurationsMs(1500, 6000, 300, 600).build())
            .build().apply {
                repeatMode = androidx.media3.common.Player.REPEAT_MODE_ONE
                playWhenReady = true
            }
    }
    val repo = remember { com.eunho.tagohub.data.ItsCctvRepository() }
    var retried by remember(cctv.id) { mutableStateOf(false) }
    fun play(url: String) {
        // 주소에 .m3u8 이 없고(서버가 302 로 넘겨 줌) 확장자로는 HLS 인지 알 수 없어서 형식을 직접 지정
        player.setMediaItem(
            androidx.media3.common.MediaItem.Builder()
                .setUri(com.eunho.tagohub.data.CctvProxy.wrap(url))
                .setMimeType(androidx.media3.common.MimeTypes.APPLICATION_M3U8)
                .build(),
        )
        player.prepare()
    }
    LaunchedEffect(cctv.id) {
        streamUrl = repo.freshStreamUrl(cctv) ?: cctv.streamUrl
        play(streamUrl)
    }
    val scope = rememberCoroutineScope()
    DisposableEffect(player) {
        val listener = object : androidx.media3.common.Player.Listener {
            override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                if (!retried) {
                    // 한 번은 주소를 다시 받아 재시도 (처음 받은 주소가 그 사이 만료됐을 수 있음)
                    retried = true
                    scope.launch {
                        repo.freshStreamUrl(cctv)?.let { streamUrl = it }
                        play(streamUrl)
                    }
                } else {
                    playbackError = "앱에서 영상을 재생하지 못했어요 (${error.errorCodeName}). 외부 플레이어로 시도해 보세요."
                }
            }
        }
        player.addListener(listener)
        onDispose { player.removeListener(listener); player.release() }
    }

    var fullscreen by rememberSaveable(cctv.id) { mutableStateOf(false) }
    // 화면 방향은 고정하지 않음(예전에 가로로 고정했다가 세로로 안 돌아오는 문제). 폰을 가로로 돌리면 영상이 크게 보임

    if (fullscreen) {
        // 전체화면은 별도 창(Dialog)이 아니라 화면 위에 직접 덮는다: 창 크기가 회전 전 값으로 남아 영상이 밀리던 문제
        BackHandler { fullscreen = false }
        val activity = context.findActivity()
        DisposableEffect(Unit) {
            val window = activity?.window
            val controller = window?.let { androidx.core.view.WindowCompat.getInsetsController(it, it.decorView) }
            controller?.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller?.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            // 노치(카메라 구멍)가 있는 기기에서 가로로 돌렸을 때 옆이 검게 비지 않게
            if (android.os.Build.VERSION.SDK_INT >= 28) {
                window?.attributes = window?.attributes?.apply {
                    layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
            onDispose { controller?.show(androidx.core.view.WindowInsetsCompat.Type.systemBars()) }
        }
            Box(Modifier.fillMaxSize().background(Color.Black)) {
                key(cctv.id) {
                    AndroidView(
                        factory = { viewContext ->
                            androidx.media3.ui.PlayerView(viewContext).apply {
                                this.player = player
                                useController = false
                                resizeMode = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FIT
                                setBackgroundColor(android.graphics.Color.BLACK)
                            }
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
                Row(
                    Modifier.align(Alignment.TopStart).fillMaxWidth().background(Color(0x66000000)).padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        cctv.name,
                        Modifier.weight(1f).padding(start = 8.dp),
                        style = MaterialTheme.typography.titleMedium,
                        color = Color.White,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    TextButton(onClick = { fullscreen = false }) { Text("전체화면 종료", color = Color.White) }
                    IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, contentDescription = "닫기", tint = Color.White) }
                }
                playbackError?.let {
                    Text(
                        it,
                        Modifier.align(Alignment.BottomCenter).background(Color(0x99000000)).padding(8.dp),
                        style = MaterialTheme.typography.bodySmall,
                        color = Color.White,
                    )
                }
            }
    } else Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(0.92f).widthIn(max = 480.dp),
            shape = RoundedCornerShape(12.dp),
            tonalElevation = 6.dp,
        ) {
            // 가로 화면은 세로가 짧아서 아래 버튼이 잘렸음 → 전체화면·닫기를 맨 위로 올리고, 내용은 스크롤, 영상 높이는 화면에 맞춤
            val screenH = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(cctv.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    IconButton(onClick = { fullscreen = true }) { Icon(Icons.Filled.Fullscreen, contentDescription = "전체화면") }
                    IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
                }
                Text(
                    "${if (cctv.roadType == "ex") "고속도로" else "국도"} · ${cctv.format ?: "실시간 영상"}" +
                        (cctv.resolution?.let { " · $it" } ?: ""),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                key(cctv.id) {
                    AndroidView(
                        factory = { viewContext ->
                            androidx.media3.ui.PlayerView(viewContext).apply {
                                this.player = player
                                useController = false
                                setBackgroundColor(android.graphics.Color.BLACK)
                            }
                        },
                        modifier = Modifier.fillMaxWidth().height(minOf(220, (screenH * 0.5).toInt()).dp),
                    )
                }
                playbackError?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
                Text(
                    "ITS가 제공하는 고속도로·국도 CCTV입니다. 기기 또는 영상 제공 상태에 따라 재생되지 않을 수 있어요.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                ) {
                    TextButton(
                        onClick = {
                            val uri = Uri.parse(com.eunho.tagohub.data.CctvProxy.wrap(streamUrl))
                            try {
                                context.startActivity(
                                    Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.apple.mpegurl"),
                                )
                            } catch (_: ActivityNotFoundException) {
                                try {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, uri))
                                } catch (_: ActivityNotFoundException) {
                                    playbackError = "이 영상을 열 수 있는 외부 플레이어가 설치되어 있지 않아요."
                                } catch (_: SecurityException) {
                                    playbackError = "외부 플레이어를 실행할 권한이 없어요."
                                }
                            } catch (_: SecurityException) {
                                playbackError = "외부 플레이어를 실행할 권한이 없어요."
                            }
                        },
                    ) { Text("외부 플레이어") }
                    TextButton(onClick = { fullscreen = true }) { Text("전체화면") }
                    TextButton(onClick = onDismiss) { Text("닫기") }
                }
            }
        }
    }
}

/** 장소 카드 "주변 버스정류장" 버튼 (분류 코드와 겹치지 않는 이름) */
private const val BUS_CHIP = "BUS"

/** 지도에서 고른 곳: 여기서 출발 / 여기로 도착 */
@Composable
private fun PickCard(vm: MapViewModel, p: MapViewModel.PickedPlace) {
    // 주변 목록·가까운 정류장이 길어져도 지도가 보이게 화면의 60%까지만, 넘치면 카드 안에서 스크롤
    val maxH = (androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * 0.6f).dp
    Surface(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 8.dp)
            .heightIn(max = maxH),
        shape = RoundedCornerShape(16.dp),
        shadowElevation = 2.dp,
    ) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 6.dp, top = 10.dp, bottom = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Place, contentDescription = null, tint = Color(0xFFE53935))
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    Text(p.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    p.sub?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    // 도로명 · (지번) … · (우) … (지도에서 누른 곳)
                    p.detail?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    if (p.lots.isNotEmpty()) PlaceLots(p.building, p.lots, p.zip)
                    val extra = listOfNotNull(p.category, p.phone).joinToString(" · ")
                    if (extra.isNotEmpty()) Text(extra, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    val uri = androidx.compose.ui.platform.LocalUriHandler.current
                    p.url?.let { u ->
                        Text(p.linkLabel ?: "자세히 보기", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.clickable { runCatching { uri.openUri(u) } })
                    }
                }
                IconButton(onClick = vm::closePick) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
            }
            Row(Modifier.padding(top = 6.dp, end = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // 버튼 이름이 두 줄로 꺾이지 않게 한 줄로 (자리가 모자라면 글자를 줄임)
                val tight = androidx.compose.foundation.layout.PaddingValues(horizontal = 6.dp, vertical = 8.dp)
                OutlinedButton(onClick = { vm.usePicked(asOrigin = true) }, modifier = Modifier.weight(1f), contentPadding = tight) { com.eunho.tagohub.ui.common.FitText("여기서 출발", maxSizeSp = 15f) }
                OutlinedButton(onClick = vm::usePickedAsVia, modifier = Modifier.weight(1f), contentPadding = tight) { com.eunho.tagohub.ui.common.FitText("경유지로", maxSizeSp = 15f) }
                Button(onClick = { vm.usePicked(asOrigin = false) }, modifier = Modifier.weight(1f), contentPadding = tight) { com.eunho.tagohub.ui.common.FitText("여기로 도착", maxSizeSp = 15f) }
            }
            Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { vm.saveHomeWork(com.eunho.tagohub.data.SavedKind.Home) }) { Text("집으로 저장") }
                TextButton(onClick = { vm.saveHomeWork(com.eunho.tagohub.data.SavedKind.Work) }) { Text("회사로 저장") }
                TextButton(onClick = { vm.saveHomeWork(com.eunho.tagohub.data.SavedKind.School) }) { Text("학교로 저장") }
            }
            // 휴게소면 주유 가격·편의시설·메뉴
            PlaceRestArea(p.lat, p.lng, p.name)
            // 고른 곳이 역이면 기차 시간표·지하철 노선 단추
            PlaceStations(vm, p)
            // 둘레 전동휠체어 충전기·자동차 정비소·졸음쉼터·교통약자 이동지원센터·환승센터
            PlaceNearAmenity(p.lat, p.lng)
            // 이 자리 건물의 가게 (상가정보, 누르면 층별로)
            PlaceBuildingShops(p.lat, p.lng)
            // 주변 찾기: 분류 버튼 + "주변 지하철역" 바로 뒤에 "주변 버스정류장" 버튼 (앱 정류장 자료로 찾음)
            var busOpen by remember(p) { mutableStateOf(false) }
            val chips = remember {
                com.eunho.tagohub.data.GeoLookup.CATEGORIES.filter { com.eunho.tagohub.data.AdTerms.categoryShown(it.first) }.flatMap { c -> if (c.first == "SW8") listOf(c, BUS_CHIP to "버스정류장") else listOf(c) }
            }
            androidx.compose.foundation.lazy.LazyRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(chips) { (code, label) ->
                    AssistChip(
                        onClick = {
                            if (code == BUS_CHIP) { busOpen = true; vm.nearby.value = null }
                            else { busOpen = false; vm.findNearby(code, label) }
                        },
                        label = { Text("주변 $label") },
                    )
                }
            }
            val near by vm.nearby.collectAsStateWithLifecycle()
            val nearFailed by vm.nearbyFailed.collectAsStateWithLifecycle()
            val transit by vm.nearbyTransit.collectAsStateWithLifecycle()
            if (busOpen) {
                // 주변 버스정류장: 다른 "주변 OO" 목록과 같은 모양. 누르면 그 정류장 패널 (도착 정보)
                val stops = transit?.stops
                Text(
                    when {
                        stops == null -> "버스정류장 찾는 중"
                        stops.isEmpty() -> "400m 안에 버스정류장 없음"
                        else -> "가까운 버스정류장"
                    },
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp),
                )
                stops.orEmpty().forEach { (m, d) ->
                    val st = m.main
                    Row(Modifier.fillMaxWidth().clickable { vm.openNearbyStop(st.nodeId) }.padding(vertical = 5.dp).padding(end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(st.name, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            // 타 시·군이 같이 서는 정류장은 번호를 모두 모아 한 줄로 (예: "정류장 30690 · 3110313")
                            val sub = listOfNotNull(
                                m.numbers.ifBlank { null }?.let { "정류장 $it" },
                                m.others.takeIf { it.isNotEmpty() }?.let { "타 시·군 ${it.size}곳" },
                            ).joinToString(" · ")
                            if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Text(if (d >= 1000) "%.1fkm".format(d / 1000) else "${d.toInt()}m", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            } else near?.let { (label, list) ->
                val missed = nearFailed?.takeIf { it.second == label }
                Text(if (missed != null) "$label 정보를 받지 못했어요" else if (list.isEmpty()) "1.5km 안에 $label 없음" else "가까운 $label", style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp))
                if (missed != null) TextButton(onClick = { vm.findNearby(missed.first, missed.second) }) { Text("다시 시도") }
                list.take(6).forEach { pl ->
                    Row(Modifier.fillMaxWidth().clickable { vm.pickPlace(pl) }.padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(pl.name, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                        pl.distance?.let { Text(if (it >= 1000) "%.1fkm".format(it / 1000.0) else "${it}m", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
            }
            // 기차역·터미널·공항: 그 시간표의 출발지·도착지로
            p.kind?.let { k ->
                Row(Modifier.padding(top = 4.dp, end = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { vm.jumpPicked(asOrigin = true) }, modifier = Modifier.weight(1f)) { com.eunho.tagohub.ui.common.FitText("${k.label} 출발", maxSizeSp = 15f) }
                    OutlinedButton(onClick = { vm.jumpPicked(asOrigin = false) }, modifier = Modifier.weight(1f)) { com.eunho.tagohub.ui.common.FitText("${k.label} 도착", maxSizeSp = 15f) }
                }
            }
        }
    }
}

@Composable
private fun Banner(text: String, info: Boolean = false, onClose: () -> Unit) {
    Surface(shape = RoundedCornerShape(12.dp), color = if (info) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.errorContainer, shadowElevation = 2.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text,
                Modifier
                    .weight(1f)
                    .padding(start = 14.dp, top = 10.dp, bottom = 10.dp),
                style = MaterialTheme.typography.bodySmall,
                color = if (info) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onErrorContainer,
            )
            IconButton(onClick = onClose) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
        }
    }
}

/** 바텀시트 높이 상태 (화면 높이 px 기준 비율) */
private class Sheet(val frac: MutableFloatState, val maxPx: Float)

private val LocalSheet = compositionLocalOf<Sheet?> { null }

/** 정류장·노선 정보를 지도 위 시트가 아니라 따로 열린 전체 화면으로 보여 줄 때 true */
private val LocalFullScreen = compositionLocalOf { false }

/** 전체 화면에서 "지도에서 보기"를 누르면 부를 동작 (지도 위 시트에서는 null) */
private val LocalShowMap = compositionLocalOf<(() -> Unit)?> { null }

private val SNAPS = listOf(0.22f, 0.45f, 0.7f, 0.88f, 1.0f)   // 1.0 = 맨 위까지 끌면 전체화면

/** 정류장 시간표를 열 때 시트 높이 (SNAPS 중 하나) */
private const val TIMETABLE_SHEET_FRAC = 0.88f

/** 시간표 한 줄 높이 (낮게 해서 한 화면에 시각이 여러 개 보이게) */
private val TIMETABLE_ROW = 42.dp

/** 위쪽 손잡이를 위아래로 끌면 높이가 바뀌고, 놓으면 가까운 높이(작게·중간·크게)에 맞춰진다. 손잡이를 누르면 중간↔크게 */
@Composable
private fun PanelSurface(
    /** 큰 글씨면 위 칸까지 함께 밀리게 (아래에 고정된 단추가 없는 패널만) */
    roomy: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    if (LocalFullScreen.current) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
            val top = Modifier.windowInsetsPadding(WindowInsets.statusBars)
            if (roomy) com.eunho.tagohub.ui.common.RoomyColumn(top.fillMaxSize(), content = content) else Column(top) { content() }
        }
        return
    }
    val sheet = LocalSheet.current
    val density = LocalDensity.current
    // 가로 화면처럼 세로가 짧으면 비율만으로는 패널이 너무 낮아져서(내용이 안 보임) 최소 높이를 보장 (화면보다 크진 않게)
    val heightDp = sheet?.let {
        val full = with(density) { it.maxPx.toDp() }
        with(density) { (it.maxPx * it.frac.floatValue).toDp() }.coerceAtLeast(minOf(190.dp, full))
    } ?: 340.dp
    val drag = rememberDraggableState { delta ->
        sheet?.let { it.frac.floatValue = (it.frac.floatValue - delta / it.maxPx).coerceIn(0.15f, 1.0f) }
    }
    Surface(
        Modifier
            .fillMaxWidth()
            .height(heightDp),
        shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp),
        shadowElevation = 2.dp,
        color = com.eunho.tagohub.ui.theme.glassColor(),
    ) {
        Column {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(26.dp)
                    .draggable(
                        state = drag,
                        orientation = Orientation.Vertical,
                        onDragStopped = { velocity ->
                            sheet?.let { s ->
                                val f = s.frac.floatValue
                                s.frac.floatValue = when {
                                    velocity < -1500f -> SNAPS.firstOrNull { it > f + 0.02f } ?: SNAPS.last()
                                    velocity > 1500f -> SNAPS.lastOrNull { it < f - 0.02f } ?: SNAPS.first()
                                    else -> SNAPS.minBy { kotlin.math.abs(it - f) }
                                }
                            }
                        },
                    )
                    ,
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .size(width = 44.dp, height = 5.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(MaterialTheme.colorScheme.outlineVariant)
                )
            }
            if (roomy) com.eunho.tagohub.ui.common.RoomyColumn(Modifier.weight(1f).fillMaxWidth(), content = content) else content()
        }
    }
}

/** 즐겨찾기 별 색 */
private val FAVORITE_GOLD = Color(0xFFF5B301)

@Composable
private fun PanelHeader(
    title: String,
    subtitle: String?,
    color: Color,
    onClose: () -> Unit,
    leading: @Composable () -> Unit = {},
    switchLabel: String? = null,
    onSwitch: () -> Unit = {},
    /** null 이면 별 버튼 없음 */
    favorite: Boolean? = null,
    onFavorite: () -> Unit = {},
    /** null 이면 새로고침 버튼 없음 */
    onRefresh: (() -> Unit)? = null,
    /** 둘째 줄(번호·방면) 오른쪽 끝에 붙일 것 */
    badge: (@Composable () -> Unit)? = null,
) {
    // 정류소·노선 패널 머리: 큰 굵은 이름, 오른쪽에 회색 원 안의 닫기(X) — 색 띠 없이 깔끔하게
    // 이름은 한 줄(길면 글자를 줄이고, 그래도 넘치면 옆으로 흐름). 번호·방면은 버튼 아래 전체 폭에 잘리지 않게 다 보여 줌
    val full = LocalFullScreen.current
    Column(Modifier.padding(start = if (full) 6.dp else 20.dp, end = 12.dp, top = 4.dp, bottom = 8.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (full) IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "뒤로") }
        leading()
        OneLineText(title, MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.ExtraBold), Modifier.weight(1f), minSp = 16f)
        if (switchLabel != null) TextButton(onClick = onSwitch) { Text(switchLabel, fontWeight = FontWeight.Bold) }
        onRefresh?.let { r -> RefreshButton(r) }
        if (favorite != null) com.eunho.tagohub.ui.common.FavoriteStar(favorite, onFavorite)
        if (!LocalFullScreen.current) Surface(onClick = onClose, shape = androidx.compose.foundation.shape.CircleShape, color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.size(48.dp)) {
            Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
        }
    }
    if (!subtitle.isNullOrBlank() || badge != null) Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            subtitle.orEmpty(),
            Modifier.weight(1f).padding(start = if (full) 48.dp else 0.dp, end = 8.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        badge?.invoke()
    }
    }
}

/**
 * 버스 노선 머리띠(노선도 방식): 노선 색 바탕에 굵은 노선번호와 종류 알약, 아래에 "기점 → 종점 · 배차 · 운행 중".
 * 닫기·즐겨찾기·새로고침은 흰 아이콘으로 오른쪽에.
 */
@Composable
private fun RouteBandHeader(
    routeNo: String,
    type: String?,
    line: String,
    detail: String,
    color: Color,
    onClose: () -> Unit,
    switchLabel: String?,
    onSwitch: () -> Unit,
    favorite: Boolean,
    onFavorite: () -> Unit,
    onRefresh: () -> Unit,
) {
    // 노선 종류 배지 + 큰 노선번호, 오른쪽에 새로고침·즐겨찾기·회색 원 닫기. 아래에 "기점 → 종점", 배차·운행 대수
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 4.dp, bottom = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (LocalFullScreen.current) IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "뒤로") }
            type?.takeIf { it.isNotBlank() }?.let {
                Pill(it.removeSuffix("버스"), color)
                Spacer(Modifier.width(10.dp))
            }
            Text(routeNo, fontSize = 28.sp, lineHeight = 32.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp, modifier = Modifier.weight(1f), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            if (switchLabel != null) TextButton(onClick = onSwitch) { Text(switchLabel, fontWeight = FontWeight.Bold) }
            RefreshButton(onRefresh)
            com.eunho.tagohub.ui.common.FavoriteStar(favorite, onFavorite)
            if (!LocalFullScreen.current) Surface(onClick = onClose, shape = androidx.compose.foundation.shape.CircleShape, color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.size(48.dp)) {
                Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
            }
        }
        if (line.isNotBlank()) Text(line, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 2.dp))
        if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = if (com.eunho.tagohub.ui.common.isBigText()) 5 else 2, overflow = TextOverflow.Ellipsis)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

/**
 * 정류장·노선을 지도 없이 따로 여는 전체 화면 (홈·버스 탭에서 정류장이나 노선을 눌렀을 때).
 * 정류장 화면에서 노선을 누르면 노선 화면으로, 뒤로 가면 정류장으로 돌아온다.
 * [runLoops] 가 true 면 도착정보·버스 위치를 여기서 주기적으로 받음 (지도가 이미 떠 있으면 지도 쪽이 받음).
 */
@Composable
fun BusDetailScreen(vm: MapViewModel, runLoops: Boolean, onShowMap: () -> Unit, onLeave: () -> Unit) {
    val panel by vm.panel.collectAsStateWithLifecycle()
    val selected by vm.selected.collectAsStateWithLifecycle()
    val route by vm.route.collectAsStateWithLifecycle()
    val refreshTick by vm.refreshTick.collectAsStateWithLifecycle()
    if (runLoops) {
        LaunchedEffect(selected, refreshTick) { selected?.let { vm.runStop(it) } }
        LaunchedEffect(route, refreshTick) { route?.let { vm.runRoute(it) } }
    }
    BackHandler {
        vm.closePanel()
        if (vm.panel.value == MapPanel.None) onLeave()
    }
    LaunchedEffect(panel) { if (panel == MapPanel.None) onLeave() }
    CompositionLocalProvider(LocalFullScreen provides true, LocalShowMap provides onShowMap) {
        // 정류장 ↔ 노선이 바뀌면 새 화면이 아래에서 떠오름
        androidx.compose.runtime.key(panel) { Box(Modifier.fillMaxSize().screenEnter()) { when (panel) {
            MapPanel.Stop -> selected?.let { StopPanel(vm, it, hasRoute = route != null) }
            MapPanel.Route -> route?.let { d ->
                Column(Modifier.fillMaxSize()) {
                    Box(Modifier.weight(1f)) { RoutePanel(vm, d, hasStop = selected != null) }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Surface(color = MaterialTheme.colorScheme.surface) {
                        Surface(
                            onClick = onShowMap,
                            shape = androidx.compose.foundation.shape.CircleShape,
                            color = MaterialTheme.colorScheme.primaryContainer,
                            contentColor = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).heightIn(min = 48.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) { Text("지도에서 보기", fontWeight = FontWeight.ExtraBold, style = MaterialTheme.typography.titleSmall) }
                        }
                    }
                }
            }
            else -> Unit
        } } }
    }
}

/** 도착 정보를 언제 받았는지 한 줄 (웹 정류장 화면의 배지와 같은 말·색). [got] 은 받은 때 ([at] 이 기관의 자료 시각일 때만 따로). 누르면 뜻 풀이. 목록 자리를 줄이지 않게 번호·방면과 같은 줄에 둠 */
@Composable
internal fun StopLiveBadge(at: Long?, failed: Boolean, got: Long? = at) {
    val context = LocalContext.current
    val now by produceState(System.currentTimeMillis(), at) {
        while (true) {
            value = System.currentTimeMillis()
            delay(1000)
        }
    }
    val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val late = failed || (got != null && com.eunho.tagohub.data.LiveBadge.late(got, now))   // 새로고침이 실패했다고 알리면서 "실시간"이라고 하지 않게
    val old = at != null && com.eunho.tagohub.data.LiveBadge.old(at, now)   // 1분 넘게 지난 자료는 초록 실시간으로 보이지 않게
    val text = if (at != null) com.eunho.tagohub.data.LiveBadge.text(at, now, late) else if (failed) "받지 못했어요" else "받는 중"
    val (fg, bg) = when {
        late -> if (dark) Color(0xFFFCA5A5) to Color(0xFF3C1614) else Color(0xFFB42318) to Color(0xFFFDE8E6)
        at == null || old -> MaterialTheme.colorScheme.onSurfaceVariant to MaterialTheme.colorScheme.surfaceVariant
        else -> if (dark) Color(0xFF6EE7A0) to Color(0xFF12331F) else Color(0xFF0F7A3D) to Color(0xFFE3F6EA)
    }
    Text(
        text,
        Modifier
            .clip(androidx.compose.foundation.shape.CircleShape)
            .background(bg)
            .clickable(enabled = at != null, onClickLabel = "뜻 보기") {
                android.widget.Toast.makeText(context, com.eunho.tagohub.data.LiveBadge.help(late, old), android.widget.Toast.LENGTH_SHORT).show()
            }
            .padding(horizontal = 10.dp, vertical = 3.dp),
        color = fg, fontWeight = FontWeight.ExtraBold, style = MaterialTheme.typography.labelMedium,
    )
}

@Composable
private fun StopPanel(vm: MapViewModel, d: BusDest.Stop, hasRoute: Boolean) {
    val showMap = LocalShowMap.current
    val context = LocalContext.current
    val favs by vm.favorites.collectAsStateWithLifecycle()
    val rows by d.rows.collectAsStateWithLifecycle()
    val updated by d.updated.collectAsStateWithLifecycle()
    val checked by d.checked.collectAsStateWithLifecycle()
    val liveNote by d.note.collectAsStateWithLifecycle()
    val others by d.others.collectAsStateWithLifecycle()
    val direction by d.direction.collectAsStateWithLifecycle()
    // 정류장 주변 상권 이름("○○ 상권 근처")은 뺌: 늦게 와서 제목 줄이 한 번 더 바뀌고 꼭 필요한 정보가 아님 (사용자 요청 2026-12-21)
    // 같은 자리 다른 시군 정류장까지 번호를 모두: "30690 · 3110313"
    val numbers = (listOf(d.stop) + others).mapNotNull { it.nodeNo }.distinct()
        .mapIndexed { i, no -> if (i == 0 && direction != null) "$no (${direction} 방면)" else no }
        .joinToString(", ").ifEmpty { null }
    // 받은 뒤 지난 초 (매초 갱신) → 도착 시간이 실제로 줄어든다
    val elapsedSec by produceState(0, updated) {
        while (true) {
            value = updated?.let { java.time.Duration.between(it, LocalTime.now()).seconds.toInt().coerceIn(0, 600) } ?: 0
            delay(1000)
        }
    }
    val timetable by vm.stopTimetable.collectAsStateWithLifecycle()
    PanelSurface {
        PanelHeader(
            title = d.stop.name.replace(Regex("\\.지하철(\\d+호선)$"), " (\$1)"),   // "당산역.지하철2호선" → "당산역 (2호선)"
            subtitle = numbers,
            color = ModeColor.Bus,
            onClose = vm::closePanel,
            switchLabel = if (hasRoute) "노선 보기" else null,
            onSwitch = { vm.openPanel(MapPanel.Route) },
            favorite = favs.any { it.kind == Favorite.Kind.Stop && it.id == d.stop.nodeId },
            onFavorite = { vm.toggleFavorite(Favorite.of(d.stop)) },
            onRefresh = vm::refreshNow,
            badge = if (timetable == null && rows !is Load.Fail) ({ StopLiveBadge(checked, failed = liveNote != null) }) else null,
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        val admin by com.eunho.tagohub.data.MapEdits.editing.collectAsStateWithLifecycle()   // 설정에서 지도 고치기를 시작했을 때만
        // 위치는 지도에서 바로 옮김 (고치기 중 정류장을 누르면 이미 골라져 있음). 같은 자리 묶기는 아래 막대에서
        if (admin && d.stop.lat != null) Text("지도에서 새 위치를 누르면 이 정류장이 옮겨져요", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
        // 접힌 화면에서 버스 목록을 가리지 않게 한 줄로 (배지가 "연결 지연"을 알림)
        liveNote?.let {
            Text(it, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
        }
        // 노선 목록(가운데, 남는 높이를 모두 씀) + 아래 고정 바
        Box(Modifier.weight(1f)) {
            val tt = timetable
            if (tt != null) {
                StopTimetable(vm, tt, d.stop.nodeId)
            } else {
                val companions by d.others.collectAsStateWithLifecycle()
                val plans by d.plans.collectAsStateWithLifecycle()
                com.eunho.tagohub.ui.bus.BoardBellHost(d.stop, companions) { bellOn, onBell ->
                    LoadView(rows, isEmpty = { it.isEmpty() }, emptyText = "이 정류장을 지나는 노선 정보가 없어요.") { list ->
                        // 도착 정보: 따로 판에 담지 않고 패널 바탕에 노선마다 한 칸씩, 칸 사이는 가는 줄 (카카오·네이버 지도 정류장 화면처럼)
                        LazyColumn(Modifier.fillMaxSize()) {
                            items(hideDuplicateNumbers(list)) { row ->
                                // 노선을 누르면 지도에 노선 + 실시간 버스 위치, 종을 누르면 승차 알림
                                StopRouteItem(row, elapsedSec, direction, bellOn = bellOn(row), onBell = { onBell(row) }, plan = plans[row.routeId]) { vm.showRoute(row) }
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            }
                            // 웹 정류장 화면과 같게 목록 맨 아래에
                            item {
                                TextButton(
                                    onClick = { com.eunho.tagohub.data.ReportAbout.run { open.value = stop(d.stop.name, d.stop.nodeNo, d.stop.nodeId) } },
                                    modifier = Modifier.padding(horizontal = 8.dp).heightIn(min = 48.dp),
                                ) { Text("틀린 정보 알리기") }
                            }
                        }
                    }
                }
            }
        }
        val twoRows = com.eunho.tagohub.ui.common.isBigText() || showMap != null   // 「지도」 단추까지 있으면 보통 글씨도 한 줄에 안 들어감
        val useStop: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit = {
            // 남은 폭을 두 버튼이 반씩 나눔 (안 그러면 "여기서 출발"이 다 차지해서 "여기로 도착"이 0 폭으로 사라짐). 좁으면 글자가 줄어듦
            val pad = PaddingValues(horizontal = 10.dp)
            androidx.compose.material3.OutlinedButton(onClick = { vm.useStopAs(d.stop, asOrigin = true); showMap?.invoke() }, modifier = Modifier.weight(1f).heightIn(min = 48.dp), shape = androidx.compose.foundation.shape.CircleShape, contentPadding = pad) {
                com.eunho.tagohub.ui.common.FitText("여기서 출발", fontWeight = FontWeight.ExtraBold, maxSizeSp = 16f, minSizeSp = 10f)
            }
            Button(onClick = { vm.useStopAs(d.stop, asOrigin = false); showMap?.invoke() }, modifier = Modifier.weight(1f).heightIn(min = 48.dp), shape = androidx.compose.foundation.shape.CircleShape, contentPadding = pad) {
                com.eunho.tagohub.ui.common.FitText("여기로 도착", fontWeight = FontWeight.ExtraBold, maxSizeSp = 16f, minSizeSp = 10f)
            }
        }
        // 아래 바: 왼쪽 시간표(↔ 실시간) 알약, 오른쪽 파란 [출발][도착] 알약 (이 정류장을 길찾기 출발지·도착지로)
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(
                onClick = { if (timetable == null) vm.openStopTimetable() else vm.closeStopTimetable() },
                shape = androidx.compose.foundation.shape.CircleShape,
                color = MaterialTheme.colorScheme.primaryContainer,
                contentColor = MaterialTheme.colorScheme.primary,
            ) {
                Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (timetable == null) Icons.Filled.Schedule else Icons.Filled.DirectionsBus, contentDescription = null, modifier = Modifier.size(22.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(if (timetable == null) "시간표" else "실시간", fontWeight = FontWeight.ExtraBold, style = MaterialTheme.typography.titleSmall)
                }
            }
            // 방문 장소로 저장: 목록 위 큰 버튼 대신 아래 바의 동그란 버튼 (목록이 한 덩어리로 보이게)
            if (d.stop.lat != null && d.stop.lng != null) {
                Surface(
                    onClick = {
                        val saved = VisitLog.addStop(d.stop)
                        android.widget.Toast.makeText(context, if (saved) "방문 장소에 저장했어요." else "이 정류장의 위치 정보가 없어요.", android.widget.Toast.LENGTH_SHORT).show()
                    },
                    shape = androidx.compose.foundation.shape.CircleShape,
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.size(48.dp),
                ) {
                    Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.Place, contentDescription = "방문 장소로 저장", modifier = Modifier.size(22.dp)) }
                }
            }
            if (showMap != null) {
                Surface(onClick = showMap, shape = androidx.compose.foundation.shape.CircleShape, color = MaterialTheme.colorScheme.surfaceVariant) {
                    Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("지도", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
            if (d.stop.lat == null) Spacer(Modifier.weight(1f)) else if (!twoRows) useStop()
        }
        // 한 줄에 다 안 들어가면 "여"만 보였음 (2026-12-22): 출발·도착은 둘째 줄로
        if (twoRows && d.stop.lat != null) Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) { useStop() }
    }
}

/** 정류장 시간표 화면(계획 시각·지난 운행 기록)을 다시 그리는 간격 (사용자 요청 15초, 2026-12-17) */
private const val STOP_TIMETABLE_REFRESH_MS = 15_000L

/** 정류장 예상 시간표: 요일 → 노선 → 이 정류장에 서는 예상 시각 (다음 차 강조) */
@Composable
private fun StopTimetable(vm: MapViewModel, state: Load<List<RouteTimes>>, nodeId: String) {
    val day by vm.timetableDay.collectAsStateWithLifecycle()
    val preferredRouteId by vm.timetablePreferredRouteId.collectAsStateWithLifecycle()
    var pick by remember(preferredRouteId) { mutableStateOf(preferredRouteId) }
    // 시간표를 열면 지도 위 시트를 높여 시각이 여러 줄 보이게 (사용자가 더 높여 둔 건 그대로)
    val sheet = LocalSheet.current
    LaunchedEffect(Unit) { sheet?.let { if (it.frac.floatValue < TIMETABLE_SHEET_FRAC) it.frac.floatValue = TIMETABLE_SHEET_FRAC } }
    Column(Modifier.fillMaxSize()) {
        Text(
            // 공식 배차표(회차별 출발 시각)가 있는 노선과 배차 간격으로 어림한 노선을 다르게 적음 (2026-12-31)
            (state as? Load.Ok)?.value?.let { l -> l.firstOrNull { it.routeId == pick } ?: l.firstOrNull() }.let { r ->
                if (r != null && r.loaded && !r.estimated) "공식 배차표의 출발 시각에 정류장 사이 소요시간을 더한 시간표예요. 실제와 몇 분 다를 수 있어요."
                else "첫차·막차·배차간격에 정류장 사이 소요시간을 더해 계산한 예상 시간표예요. 실제와 다를 수 있어요."
            },
            Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 6.dp),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        // 요일: 고른 것은 굵은 테두리, 나머지는 회색 알약
        LazyRow(
            modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(com.eunho.tagohub.data.DayKind.entries) { k ->
                val on = k == day
                Surface(
                    onClick = { vm.openStopTimetable(k) },
                    shape = CircleShape,
                    color = if (on) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f),
                    border = if (on) androidx.compose.foundation.BorderStroke(2.dp, MaterialTheme.colorScheme.onSurface) else null,
                ) {
                    Box(Modifier.heightIn(min = 40.dp).widthIn(min = 44.dp).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text(k.label, style = MaterialTheme.typography.titleSmall, fontWeight = if (on) FontWeight.ExtraBold else FontWeight.Medium)
                    }
                }
            }
        }
        LoadView(state, onRetry = { vm.openStopTimetable() }, isEmpty = { it.isEmpty() }, emptyText = "시간표가 없어요.") { list ->
            val cur = list.firstOrNull { it.routeId == pick } ?: list.first()
            LaunchedEffect(list, preferredRouteId) {
                if (list.none { it.routeId == pick }) {
                    pick = preferredRouteId?.takeIf { id -> list.any { it.routeId == id } } ?: list.firstOrNull()?.routeId
                }
            }
            Column(Modifier.fillMaxSize()) {
                var picking by remember { mutableStateOf(false) }
                Surface(
                    onClick = { picking = true },
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                ) {
                    Row(Modifier.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        RouteTitle(cur, Modifier.weight(1f))
                        Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "버스 선택")
                    }
                }
                if (picking) {
                    ModalBottomSheet(onDismissRequest = { picking = false }) {
                        Text("노선 선택", Modifier.fillMaxWidth().padding(bottom = 12.dp),
                            style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                        LazyColumn(Modifier.padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
                            items(list) { r ->
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            pick = r.routeId
                                            picking = false
                                        }
                                        .padding(horizontal = 8.dp, vertical = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    RouteTitle(r, Modifier.weight(1f))
                                    if (r.routeId == cur.routeId) Icon(Icons.Filled.Check, contentDescription = "선택됨")
                                }
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            }
                        }
                    }
                }
                // 이 노선은 앱이 실제로 본 정류장 사이 통행시간으로 계산했는지
                if (cur.measured) {
                    Text(
                        "버스들의 실제 운행 기록으로 잰 정류장 사이 소요시간을 반영했어요.",
                        Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                // 계획 시각(첫차·막차·배차) ↔ 지난 운행 기록(이 폰이 본 실제 도착을 요일별로)
                var observed by rememberSaveable { mutableStateOf(false) }
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = !observed, onClick = { observed = false }, label = { Text("계획 시각") })
                    FilterChip(selected = observed, onClick = { observed = true }, label = { Text("지난 운행 기록") })
                }
                if (observed) {
                    ObservedTimetable(cur.routeId, nodeId, busRouteColor(cur.routeType))
                    return@Column
                }
                // 전국 노선은 고를 때 계산 (첫차·막차·배차간격 + 이 정류장까지 소요시간)
                LaunchedEffect(cur.routeId, cur.loaded) { if (!cur.loaded) vm.ensureTimes(cur.routeId) }
                if (!cur.loaded) {
                    LinearProgressIndicator(Modifier.fillMaxWidth().padding(16.dp), color = busRouteColor(cur.routeType))
                    Text("시간표 계산 중", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodyMedium)
                    return@Column
                }
                if (cur.minutes.isEmpty()) {
                    Text(
                        if (cur.failed) "노선 정보를 받지 못했어요. 잠시 뒤 시간표를 다시 열어 주세요." else "이 노선은 시간 정보가 없어요.",
                        Modifier.padding(16.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    return@Column
                }
                val today = day == com.eunho.tagohub.data.DayKind.today()
                val now by produceState(LocalTime.now().let { it.hour * 60 + it.minute }, day, cur.routeId) {
                    while (true) {
                        val time = LocalTime.now()
                        value = time.hour * 60 + time.minute
                        delay(STOP_TIMETABLE_REFRESH_MS)
                    }
                }
                val next = if (today) cur.minutes.firstOrNull { it >= now } else null
                val nextIdx = next?.let { cur.minutes.indexOf(it) } ?: -1
                val listState = rememberLazyListState()
                // 열자마자 다음 차가 맨 위 근처에 보이게
                LaunchedEffect(cur.routeId, day, nextIdx) { if (nextIdx > 1) listState.scrollToItem(nextIdx - 1) }
                val line = MaterialTheme.colorScheme.outlineVariant
                val routeColor = busRouteColor(cur.routeType)
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = androidx.compose.foundation.BorderStroke(1.dp, line),
                    modifier = Modifier.fillMaxWidth().weight(1f).padding(horizontal = 12.dp).padding(top = 8.dp, bottom = 8.dp),
                ) {
                    Column(Modifier.fillMaxSize()) {
                        TimetableRow(
                            MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), line, TIMETABLE_ROW,
                            { TimetableHead(if (cur.estimated) "예상 시간표" else "배차표 기준") },
                            { TimetableHead("이전 차와 간격") },
                            { TimetableHead(if (today) "남은 시간" else "순서") },
                        )
                        LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
                            itemsIndexed(cur.minutes) { i, m ->
                                val isNext = i == nextIdx
                                val isPast = today && m < now
                                val dim = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f)
                                TimetableRow(
                                    if (isNext) routeColor.copy(alpha = 0.10f) else Color.Transparent, line, TIMETABLE_ROW,
                                    {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            if (i == 0) TimetableBadge("첫", routeColor)
                                            else if (i == cur.minutes.lastIndex) TimetableBadge("막", MaterialTheme.colorScheme.error)
                                            Text(
                                                JeonjuTimetable.clock(m),
                                                style = MaterialTheme.typography.titleMedium.merge(Tnum),
                                                fontWeight = FontWeight.ExtraBold,
                                                color = if (isNext) routeColor else if (isPast) dim else MaterialTheme.colorScheme.onSurface,
                                            )
                                        }
                                    },
                                    {
                                        Text(
                                            if (i == 0) "-" else "${m - cur.minutes[i - 1]}분",
                                            style = MaterialTheme.typography.bodyLarge.merge(Tnum), color = dim,
                                        )
                                    },
                                    {
                                        val mins = m - now
                                        Text(
                                            when {
                                                !today -> "${i + 1}번째"
                                                isPast -> "지남"
                                                mins >= 60 -> "${mins / 60}시간 ${mins % 60}분 후"
                                                else -> "${mins}분 후"
                                            },
                                            style = MaterialTheme.typography.bodyLarge.merge(Tnum),
                                            fontWeight = if (isNext) FontWeight.ExtraBold else FontWeight.Normal,
                                            color = if (isNext) routeColor else dim,
                                        )
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 시간표 한 줄: 세 칸(1.4 : 1 : 1)을 세로 줄로 나누고 아래에 가로 줄 */
@Composable
private fun TimetableRow(
    bg: Color,
    line: Color,
    height: androidx.compose.ui.unit.Dp,
    first: @Composable () -> Unit,
    second: @Composable () -> Unit,
    third: @Composable () -> Unit,
) {
    Column {
        Row(Modifier.fillMaxWidth().height(height).background(bg)) {
            Box(Modifier.weight(1.4f).fillMaxHeight(), contentAlignment = Alignment.Center) { first() }
            Box(Modifier.width(1.dp).fillMaxHeight().background(line))
            Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) { second() }
            Box(Modifier.width(1.dp).fillMaxHeight().background(line))
            Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) { third() }
        }
        HorizontalDivider(color = line)
    }
}

@Composable
private fun TimetableHead(text: String) {
    com.eunho.tagohub.ui.common.FitText(
        text, Modifier.padding(horizontal = 6.dp),
        color = MaterialTheme.colorScheme.onSurface, maxSizeSp = 15f, minSizeSp = 10f, fontWeight = FontWeight.Medium,
        textAlign = TextAlign.Center,
    )
}

/** 첫차·막차 표시 (시각 앞의 작은 네모) */
@Composable
private fun TimetableBadge(text: String, color: Color) {
    Surface(
        shape = RoundedCornerShape(5.dp),
        color = color.copy(alpha = 0.12f),
        border = androidx.compose.foundation.BorderStroke(1.dp, color.copy(alpha = 0.5f)),
        modifier = Modifier.padding(end = 6.dp),
    ) {
        Text(text, Modifier.padding(horizontal = 5.dp, vertical = 1.dp), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = color)
    }
}

private fun arrivalAgeSeconds(updated: java.time.LocalTime?): Int {
    if (updated == null) return 0
    val raw = java.time.Duration.between(updated, java.time.LocalTime.now()).seconds
    val normalized = when {
        raw >= 0 -> raw
        raw >= -5 -> 0
        else -> raw + 86_400
    }
    return normalized.toInt().coerceIn(0, 1_200)
}

/**
 * "이 버스에 탔어요" (개발자 로그인일 때만): 누르면 이 폰의 GPS 로 탄 버스를 찾아 노선 위 실제 자리에 놓고, 고른 정류장까지 남은 시간도 그 자리에서 셈.
 * 위치는 폰 안에서만 쓰고 보내지 않음. 노선 화면이 떠 있는 동안만 GPS 를 받음
 */
@Composable
private fun RideRow(
    vm: MapViewModel, d: BusDest.Route, ride: com.eunho.tagohub.data.Ride?, live: Boolean,
    list: List<com.eunho.tagohub.data.RouteStop>, shown: List<com.eunho.tagohub.data.BusLocation>,
    focusIdx: Int, nowMs: Long, segSec: (Int) -> Double,
) {
    val context = LocalContext.current
    val launcher = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()) {
        if (com.eunho.tagohub.ui.bus.hasLocationPermission(context)) vm.startRide(d)
    }
    if (ride == null) {
        androidx.compose.material3.OutlinedButton(
            onClick = {
                if (com.eunho.tagohub.ui.bus.hasLocationPermission(context)) vm.startRide(d)
                else launcher.launch(arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION))
            },
            modifier = Modifier.padding(horizontal = 12.dp),
        ) { Text("이 버스에 탔어요") }
        return
    }
    androidx.lifecycle.compose.LifecycleResumeEffect(ride) {
        val stop = startLocationUpdates(context, minMeters = 0f) { l ->
            if (!com.eunho.tagohub.guidance.DriveGuidance.simulating.value) {
                vm.onRideFix(d, l.latitude, l.longitude, if (l.hasAccuracy()) l.accuracy.toDouble() else 999.0,
                    if (l.hasBearing()) l.bearing.toDouble() else null, if (l.hasSpeed()) l.speed.toDouble() else 0.0)
            }
        }
        onPauseOrDispose { stop() }
    }
    // 찾는 동안 GPS 가 아예 안 오면 계속 기다리지 않게
    LaunchedEffect(ride) {
        delay(com.eunho.tagohub.data.Ride.FIND_MS + 10_000)
        if (ride.vehicleNo == null) { vm.stopRide(); vm.banner.value = "위치 신호를 받지 못했어요. 창가에서 다시 눌러 주세요." }
    }
    val no = ride.vehicleNo
    val text = when {
        no == null -> "내 위치로 탄 버스를 찾는 중…"
        !live -> "탄 버스 $no · 위치 신호가 약해 예상 위치로 보여요"
        else -> {
            val pos = shown.firstOrNull { it.vehicleNo == no }?.let { b -> list.indexOfFirst { it.ord == b.ord }.takeIf { it >= 0 }?.let { i -> i + (ride.along(b) ?: 0.0).toFloat() } }
            val to = focusIdx.takeIf { pos != null && it > pos } ?: pos?.let { (it.toInt() + 1).takeIf { n -> n <= list.lastIndex } }
            val left = if (pos != null && to != null) com.eunho.tagohub.data.RouteLive.approach(pos, to, segSec) else null
            // 새 GPS 가 올 때까지는 지난 초만큼 줄여서
            val sec = left?.let { (it.sec - ((nowMs - ride.atMs) / 1000.0).coerceAtLeast(0.0)).coerceAtLeast(0.0) }
            "탄 버스 $no · 내 위치 기준" + (if (left != null && to != null && sec != null)
                "\n${list[to].name}까지 " + (if (left.stops > 0) "${left.stops}정류장 · " else "") + com.eunho.tagohub.data.ArrivalText.time(sec.toInt()) else "")
        }
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
        TextButton(onClick = vm::stopRide) { Text("내렸어요") }
    }
}

@Composable
private fun RoutePanel(vm: MapViewModel, d: BusDest.Route, hasStop: Boolean) {
    val favs by vm.favorites.collectAsStateWithLifecycle()
    val stopTimes by d.stopTimes.collectAsStateWithLifecycle()
    val info by d.info.collectAsStateWithLifecycle()
    val stops by d.stops.collectAsStateWithLifecycle()
    val buses by d.buses.collectAsStateWithLifecycle()
    val busesAt by d.updated.collectAsStateWithLifecycle()
    val busesFailed by d.failed.collectAsStateWithLifecycle()
    val byStop by d.byStop.collectAsStateWithLifecycle()
    val r = info.valueOrNull()
    val color = busRouteColor(d.routeType ?: r?.routeType)
    var showTimetableStopPicker by rememberSaveable(d.routeId) { mutableStateOf(false) }
    // 운행 시간 안인데 위치를 받아도 버스가 없음: 위치를 보내지 않는 노선일 수 있음 (여수 365-5 초도, 웹 bus.js 와 같은 문구)
    val noLive = buses.isEmpty() && busesAt != null && r?.firstTime != null && r.lastTime != null &&
        TagoTime.inService(r.firstTime, r.lastTime, LocalTime.now().let { it.hour * 60 + it.minute })
    // 위치를 새로 못 받는 중이면 "n분 전에 받은 위치" (10초마다 다시 셈: 새 위치가 안 와도 글자가 바뀌게)
    val clock by produceState(LocalTime.now()) { while (true) { kotlinx.coroutines.delay(10_000); value = LocalTime.now() } }
    val staleNote = com.eunho.tagohub.ui.bus.staleBusNote(busesAt, clock, buses.isNotEmpty())
    // 방금 받았어도 기관의 위치 자료가 1분 넘게 지났으면 알림
    val oldNote = if (staleNote == null) com.eunho.tagohub.ui.bus.oldDataNote(buses, clock) else null

    PanelSurface(roomy = true) {
        RouteBandHeader(
            routeNo = d.routeNo,
            type = d.routeType ?: r?.routeType,
            line = listOfNotNull(r?.startName, r?.endName).joinToString(" → "),
            detail = listOfNotNull(
                r?.interval?.let { "배차 ${it}분" },
                if (noLive) "실시간 위치가 들어오지 않아요 (${if (com.eunho.tagohub.data.NoLiveText.onceADay(r?.firstTime, r?.lastTime)) "하루 1번 ${r?.firstTime}" else "운행 시간 ${r?.firstTime}~${r?.lastTime}"})" else com.eunho.tagohub.ui.bus.busCountText(buses.size, busesAt != null, busesFailed, r?.firstTime, r?.lastTime, clock.hour * 60 + clock.minute),
                if (byStop && staleNote == null) "위치는 정류장 기준" else null,
                staleNote,
                oldNote,
            ).joinToString(" · "),
            color = color,
            onClose = vm::closePanel,
            switchLabel = if (hasStop) "정류장" else null,
            onSwitch = { vm.openPanel(MapPanel.Stop) },
            favorite = favs.any { it.kind == Favorite.Kind.Route && it.id == d.routeId },
            onFavorite = { vm.toggleFavorite(vm.routeFavorite(d)) },
            onRefresh = vm::refreshNow,
        )
        val siblings by d.siblings.collectAsStateWithLifecycle()
        siblings.forEach { (s, n) ->
            val times = listOfNotNull(s.firstTime, s.lastTime).distinct()
            Text(
                "같은 ${s.routeNo}번 다른 노선${if (times.isEmpty()) "" else if (times.size == 1) "(${times[0]} 출발)" else "(${times[0]}~${times[1]})"}에 ${n}대 운행 중 ›",
                Modifier.fillMaxWidth().clickable { vm.showSibling(d, s) }.heightIn(min = 44.dp).padding(horizontal = 16.dp, vertical = 12.dp),
                color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold,
            )
        }
        val admin by com.eunho.tagohub.data.MapEdits.editing.collectAsStateWithLifecycle()   // 설정에서 지도 고치기를 시작했을 때만
        if (admin) MapEditLinks(listOf("노선 모양 고치기" to { vm.startRouteShapeEdit() }))
        // 목록일 땐 정보 카드·첫차·막차 알림이 정류장 목록과 함께 스크롤됨 (고정이면 목록이 들어갈 자리가 없어짐). 배치도에서만 위에 고정
        var diagram by rememberSaveable { mutableStateOf(false) }
        val dir by d.dir.collectAsStateWithLifecycle()
        LoadView(stops, isEmpty = { it.isEmpty() }, emptyText = "노선의 정류장 정보가 없어요.") { all ->
            // 상·하행 "○○ 방면" 버튼: 목록은 그 방향만, 지도는 그 방향 선이 진하게
            val labels = remember(all) { vm.routeDirLabels(d) }
            labels?.let { names ->
                // 방면 탭: 고른 쪽은 굵게 + 아래 파란 줄
                Row(Modifier.fillMaxWidth()) {
                    names.forEachIndexed { i, name ->
                        val on = dir == i
                        Box(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 44.dp)
                                .selectable(selected = on, role = androidx.compose.ui.semantics.Role.Tab) { vm.setRouteDir(d, i) },
                            contentAlignment = Alignment.BottomCenter,
                        ) {
                            com.eunho.tagohub.ui.common.FitText(
                                "$name 방면",
                                Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 12.dp),
                                color = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                                maxSizeSp = 16f, minSizeSp = 10f,
                                fontWeight = if (on) FontWeight.ExtraBold else FontWeight.Medium,
                                textAlign = TextAlign.Center,
                            )
                            Box(Modifier.fillMaxWidth().height(3.dp).background(if (on) MaterialTheme.colorScheme.primary else Color.Transparent))
                        }
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
            val list = remember(all, dir) { vm.routeStopsInDir(d, all) }
            // 회차 정류장 뒤에 표시 (방향을 나눌 수 없는 노선에서만 의미가 있음)
            val turnOrd = remember(all) { if (labels == null) vm.routeTurnOrd(d) else null }
            // 버스 데이터가 바뀔 때만 배치를 계산한다. 배치도는 그 사이를 시간으로 움직이고,
            // 목록의 "정류장 사이" 표시는 다음 버스 갱신 때 새 위치로 옮긴다.
            // 위치 자료가 그대로여도(전주처럼 다음 정류장에 닿을 때까지 같은 값) 정류장을 떠난 버스는 목록에서도 옮겨 그리게 5초마다 다시 셈
            // (사용자 신고 2026-12-04: 남은 시간 글자는 바뀌는데 버스 아이콘은 그 자리에 멈춰 있었음)
            // 탄 버스("이 버스에 탔어요"): 내 GPS 자리로 바꿔 놓음. GPS 가 끊기면 버스 위치 자료 그대로
            val developer by com.eunho.tagohub.data.IdAccount.developer.collectAsStateWithLifecycle()
            val rideTick by vm.rideTick.collectAsStateWithLifecycle()
            val ride = remember(rideTick, developer) { vm.rideOf(d) }
            val placeTick by produceState(System.currentTimeMillis(), buses) { while (true) { delay(5000); value = System.currentTimeMillis() } }
            val rideLive = remember(ride, rideTick, placeTick) { ride?.live(System.currentTimeMillis()) == true }
            val shown = remember(buses, all, ride, rideTick, rideLive) { if (rideLive) ride!!.apply(buses, all) else buses }
            val rideAlong: (com.eunho.tagohub.data.BusLocation) -> Double? = { b -> if (rideLive) ride?.along(b) else null }
            val placement = remember(shown, list, placeTick) {
                val now = System.currentTimeMillis()
                com.eunho.tagohub.data.RouteLive.placement(shown, list, exact = rideAlong) { b, i ->
                    val from = list.getOrNull(i)
                    val to = list.getOrNull(i + 1)
                    val since = if (from != null) com.eunho.tagohub.data.BusSeen.since(d.routeId, b.vehicleNo, from.ord) else null
                    if (from == null || to == null || since == null) null
                    else {
                        val line = com.eunho.tagohub.data.TripPlanner.Line(d.routeId, d.routeNo, list)
                        val sec = com.eunho.tagohub.data.RouteTravel.travelSec(d.routeId, from.ord, to.ord) { a, z ->
                            com.eunho.tagohub.data.TripPlanner.minutesBetween(line, a, z)
                        }
                        com.eunho.tagohub.data.RouteLive.timedAlong(since, now, sec)
                    }
                }
            }
            val motions = remember(shown, list) {
                val line = com.eunho.tagohub.data.TripPlanner.Line(d.routeId, d.routeNo, list)
                com.eunho.tagohub.data.RouteLive.motions(
                    shown, list, exact = rideAlong,
                    since = { b, i -> com.eunho.tagohub.data.BusSeen.since(d.routeId, b.vehicleNo, list[i].ord) },
                    travelSec = { i, j ->
                        com.eunho.tagohub.data.RouteTravel.travelSec(d.routeId, list[i].ord, list[j].ord) { a, z ->
                            com.eunho.tagohub.data.TripPlanner.minutesBetween(line, a, z)
                        }
                    },
                )
            }
            // 목록에서 누른(지도에 표시된) 정류소에서 내리겠다고 알림을 켤 수 있음
            list.firstOrNull { it.nodeId == d.focusNodeId && it.lat != null && it.lng != null }?.let { s ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("${s.name}", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    // 노선 차례대로 이 정류장까지 (남은 정거장·진행 막대, 탄 곳은 처음 잡힌 정류장)
                    val upTo = com.eunho.tagohub.data.AlightProgress.slice(list.map { r -> r.lat?.let { la -> r.lng?.let { com.eunho.tagohub.data.LatLng(la, it) } } }, list.indexOf(s))
                    AlightButton(com.eunho.tagohub.guidance.AlightAlert.Target(s.name, s.lat!!, s.lng!!, false, d.routeNo, upTo))
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(false to "목록", true to "배치도").forEach { (isDiagram, label) ->
                    FilterChip(selected = diagram == isDiagram, onClick = { diagram = isDiagram }, label = { Text(label) })
                }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = {
                    val focused = list.firstOrNull { it.nodeId == d.focusNodeId }
                    if (focused != null) vm.openRouteStopTimetable(focused.nodeId, d.routeId)
                    else showTimetableStopPicker = true
                }) {
                    Icon(Icons.Filled.Schedule, contentDescription = "정류장별 시간표", modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (com.eunho.tagohub.ui.common.isBigText()) "시간표" else "정류장 시간표", maxLines = 1)   // 큰 글씨면 "시간/표" 로 쪼개졌음
                }
            }
            val listState = rememberLazyListState()
            LaunchedEffect(list) {
                // 정류소에서 들어왔으면 그 정류소 근처로, 아니면 첫 버스 근처로
                val target = list.indexOfFirst { it.nodeId == d.focusNodeId }.takeIf { it >= 0 }
                    ?: (placement.at.keys + placement.between.keys).minOrNull()
                if (target != null) listState.scrollToItem(target)
            }
            // 고른 정류장까지 몇 정류장·몇 분: 배치도 버스를 움직이는 것과 같은 구간 시간 (실측이 있으면 실측)
            val segSec = remember(list) {
                val line = com.eunho.tagohub.data.TripPlanner.Line(d.routeId, d.routeNo, list)
                val f: (Int) -> Double = { k ->
                    if (k + 1 > list.lastIndex) 0.0
                    else com.eunho.tagohub.data.RouteTravel.travelSec(d.routeId, list[k].ord, list[k + 1].ord) { a, z ->
                        com.eunho.tagohub.data.TripPlanner.minutesBetween(line, a, z)
                    }
                }
                f
            }
            // 몇 정류장·몇 분을 셀 정류장: 들어온 정류장, 배치도에서 누르면 그 정류장 (한 번 더 누르면 정류장 열기)
            var pick by rememberSaveable(d.routeId) { mutableStateOf(d.focusNodeId) }
            val focusIdx = list.indexOfFirst { it.nodeId == pick }
            val liveTick by produceState(System.currentTimeMillis(), motions) { while (true) { value = System.currentTimeMillis(); delay(1000) } }
            // 기점에 서 있는 버스: 다음 출발까지 남은 초를 도착 시간에 더함 (모르면 그 버스는 빼고 셈, 웹과 같음 2026-12-21)
            val originDeps by d.originDeps.collectAsStateWithLifecycle()
            val originWait: (com.eunho.tagohub.data.RouteLive.Motion) -> Double? = remember(originDeps, motions) {
                { m ->
                    val rank = com.eunho.tagohub.data.RouteLive.originRank(m, motions, System.currentTimeMillis())
                    com.eunho.tagohub.data.RouteLive.originWaitSec(originDeps?.first, originDeps?.second == true, LocalTime.now().toSecondOfDay(), rank, motions.map { it.from + 1 })
                }
            }
            if (developer) RideRow(vm, d, ride, rideLive, list, shown, focusIdx, liveTick, segSec)
            // 고른 정류장 줄에 머리줄과 같은 도착 예정 글귀 (정류장 화면에서 연 그 정류장이고 도착 정보가 새것일 때)
            var focusOfficial: String? = null
            var focusDue: com.eunho.tagohub.data.RouteLive.Due? = null
            if (focusIdx >= 0) {
                val fromStop by vm.selected.collectAsStateWithLifecycle()
                val stopRows = fromStop?.rows?.collectAsStateWithLifecycle()?.value
                val stopUpdated = fromStop?.updated?.collectAsStateWithLifecycle()?.value
                // 배치도·목록과 같은 값으로 1초마다 (예전엔 머리줄만 5초마다라 배치도 글자와 어긋났음)
                val approaching = remember(motions, focusIdx, liveTick) {
                    motions.mapNotNull { m -> com.eunho.tagohub.data.RouteLive.approachAt(m, liveTick, focusIdx, segSec, originWait) }
                }
                val officialLine = run {
                    val s = fromStop ?: return@run null
                    if (s.stop.nodeId != list[focusIdx].nodeId) return@run null
                    val row = (stopRows as? com.eunho.tagohub.core.Load.Ok)?.value?.firstOrNull { it.routeId == d.routeId } ?: return@run null
                    // 전주시 서버가 늦을 때 잠깐 쓰는 TAGO 값은 기점에서 기다리는 버스를 크게 다르게 줌(7분 뒤 버스가 19분) → 아래 목록·배치도와 같은 버스 위치 어림으로
                    if (com.eunho.tagohub.data.Jeonju.isJeonju(d.routeId) && row.arrivals.none { it.atStop != null }) return@run null
                    val elapsed = stopUpdated?.let { java.time.Duration.between(it, liveTick.let { java.time.LocalTime.now() }).seconds.toInt().coerceAtLeast(0) } ?: return@run null
                    val stopsAway = approaching.filter { !it.waiting }.map { it.stops }
                    focusDue = com.eunho.tagohub.data.RouteLive.officialDue(row.arrivals, elapsed, stopsAway)
                    focusOfficial = com.eunho.tagohub.data.RouteLive.officialParts(row.arrivals, elapsed, stopsAway)?.first()?.let { if (it.contains("정류장 전")) it else null }
                    com.eunho.tagohub.data.RouteLive.officialHeadline(list[focusIdx].name, row.arrivals, elapsed, stopsAway)
                }
                val coming = approaching.sortedBy { it.sec }.take(2)
                Text(
                    // 정류장 화면에서 연 그 정류장이면 정류장 화면과 같은 도착 예정 정보로 (없거나 오래됐으면 버스 위치 어림)
                    officialLine ?: com.eunho.tagohub.data.RouteLive.headline(
                        list[focusIdx].name, coming,
                        com.eunho.tagohub.data.RouteLive.noneWhy(motions, liveTick, focusIdx, if (labels != null) (shown.size - motions.size).coerceAtLeast(0) else 0),
                    ),
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Bold,
                    maxLines = if (com.eunho.tagohub.ui.common.isBigText()) 4 else 2,
                )
            } else if (diagram) {
                Text(
                    "정류장을 누르면 그 정류장까지 몇 정류장·몇 분 남았는지 보여요 (한 번 더 누르면 정류장 열기)",
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (diagram) {
                RouteDiagramView(
                    routeId = d.routeId,
                    stops = list,
                    color = color,
                    busMotions = motions,
                    focusedNodeId = pick,
                    onStop = { if (pick == it.nodeId) vm.focusRouteStop(it.nodeId) else pick = it.nodeId },
                    modifier = Modifier.fillMaxSize(),
                    segSec = segSec,
                    originWait = originWait,
                )
            } else LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
                // 정류장마다 가장 먼저 오는 버스: "3정류장 전 · 5분 후" (배치도와 같은 구간 시간, 1초마다 줄어듦)
                val official = focusOfficial
                val due = focusDue
                // 도착 예정이 말하는 버스와, 그 버스를 위치로 어림한 고른 정류장까지의 초
                val dueBus = if (due == null || focusIdx < 0) null else motions.mapNotNull { m ->
                    com.eunho.tagohub.data.RouteLive.approachAt(m, liveTick, focusIdx, segSec, originWait)?.takeIf { !it.waiting && it.departSec == null && it.stops > 0 && kotlin.math.abs(it.stops - due.stops) <= 1 }?.let { m to it }
                }.minByOrNull { kotlin.math.abs(it.second.stops - due.stops) }
                val liveOf = { i: Int ->
                    if (i == focusIdx && official != null) official
                    else motions.mapNotNull { m ->
                        com.eunho.tagohub.data.RouteLive.approachAt(m, liveTick, i, segSec, originWait)?.let { a ->
                            if (due != null && dueBus != null && dueBus.first === m && a.stops > 0) com.eunho.tagohub.data.RouteLive.fitDue(a, i < focusIdx, dueBus.second.sec, due.sec) else a
                        }
                    }
                        .minByOrNull { it.sec }?.let { com.eunho.tagohub.data.RouteLive.approachText(it) }
                }
                itemsIndexed(list) { i, s ->
                    if (i > 0 && list[i - 1].ord == turnOrd) TurnMarker(color)
                    TimelineRow(
                        s, color,
                        isFirst = i == 0,
                        isLast = i == list.lastIndex,
                        buses = placement.at[i].orEmpty(),
                        between = placement.between[i].orEmpty(),
                        focused = s.nodeId == d.focusNodeId,
                        times = stopTimes[s.ord]?.let { (a, b) -> "${JeonjuTimetable.clock(a)} - ${JeonjuTimetable.clock(b)}" },
                        live = liveOf(i),
                    ) { vm.focusRouteStop(s.nodeId) }
                }
            }
            if (showTimetableStopPicker) {
                ModalBottomSheet(onDismissRequest = { showTimetableStopPicker = false }) {
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                        Text(
                            "시간표를 볼 정류장",
                            Modifier.fillMaxWidth().padding(top = 4.dp),
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.ExtraBold,
                            textAlign = TextAlign.Center,
                        )
                        Text(
                            "정류장을 고르면 이 노선을 포함한 전체 시간표를 보여줘요.",
                            Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 10.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                        )
                        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 520.dp)) {
                            itemsIndexed(list, key = { _, stop -> stop.nodeId }) { i, stop ->
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            showTimetableStopPicker = false
                                            vm.openRouteStopTimetable(stop.nodeId, d.routeId)
                                        }
                                        .padding(horizontal = 8.dp, vertical = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(stop.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
                                        Text(
                                            stop.nodeNo ?: "노선 내 ${i + 1}번째 정류장",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    Icon(Icons.Filled.Schedule, contentDescription = "이 정류장 시간표")
                                }
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 지하철 탭 상단 역 검색 (내장 데이터라 입력하는 즉시 결과) */
@Composable
private fun StationSearch(vm: MapViewModel) {
    var query by rememberSaveable { mutableStateOf("") }
    val focus = LocalFocusManager.current
    val results = remember(query) { vm.searchStations(query) }
    fun pick(g: StationGroup) {
        vm.focusStation(g)
        query = ""
        focus.clearFocus()
    }
    Surface(shape = RoundedCornerShape(12.dp), color = com.eunho.tagohub.ui.theme.glassColor(), shadowElevation = 2.dp) {
        Column {
            SearchBox(query, { query = it }, "검색하기", onSearch = { results.firstOrNull()?.let { pick(it) } })
            results.forEach { g ->
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { pick(g) }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(g.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        g.displayLines.take(4).forEach { Pill(it, subwayLineColor(it)) }
                    }
                }
            }
        }
    }
}

/** 버스 탭 상단: 정류소명·정류소번호·노선번호를 전국에서 한 번에 검색. 결과에 지역 표시 */
@Composable
private fun BusSearchBar(vm: MapViewModel, withStations: Boolean = false) {
    val result by vm.busResult.collectAsStateWithLifecycle()
    // 버스·지하철 통합: 검색한 말로 지하철역도 (앱 안 데이터)
    var searched by rememberSaveable { mutableStateOf("") }
    val stations = remember(searched, result) { if (withStations && searched.isNotBlank()) vm.searchStations(searched).take(8) else emptyList() }
    // 장소도 같이 (브이월드 장소 검색)
    val places by produceState(emptyList<com.eunho.tagohub.data.Place2>(), searched) { value = vm.searchPlaces(searched) }
    // 지도를 만지거나 움직이면 키보드 내림
    val focusMgr = LocalFocusManager.current
    LaunchedEffect(Unit) { vm.hideKeyboard.collect { focusMgr.clearFocus() } }
    val progress by vm.busProgress.collectAsStateWithLifecycle()
    val names by vm.cityNames.collectAsStateWithLifecycle()
    var query by rememberSaveable { mutableStateOf("") }
    val focus = LocalFocusManager.current
    // 엔터를 안 쳐도 입력을 멈추면 바로 검색 (장소·역·정류소). 숫자가 든 말은 전국 노선 검색(느리고 호출이 많음)이라 엔터 때만
    LaunchedEffect(query) {
        if (query.isBlank()) return@LaunchedEffect
        kotlinx.coroutines.delay(350)
        searched = query
        if (!query.any(Char::isDigit)) vm.searchBus(query)
    }

    Surface(shape = RoundedCornerShape(12.dp), color = com.eunho.tagohub.ui.theme.glassColor(), shadowElevation = 2.dp) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                // 누르면 전체 화면 검색 (분류·집/회사·최근 기록). 고른 결과는 이 지도에서 열림
                com.eunho.tagohub.ui.home.SearchBarButton(Modifier.weight(1f), placeholder = "검색하기")
            }
            // 즐겨찾기: 검색어가 없을 때 검색창 바로 아래 (누르면 바로 열기)
            val favs by vm.favorites.collectAsStateWithLifecycle()
            if (query.isEmpty() && result is Load.Idle && favs.isNotEmpty()) {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(favs, key = { it.kind.name + it.id }) { f ->
                        AssistChip(
                            onClick = {
                                focus.clearFocus()
                                vm.openFavorite(f)
                            },
                            label = { Text(if (f.kind == Favorite.Kind.Route) "${f.name}번" else f.name, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                            leadingIcon = {
                                Icon(
                                    if (f.kind == Favorite.Kind.Route) Icons.Filled.DirectionsBus else Icons.Filled.Place,
                                    contentDescription = null,
                                    tint = if (f.kind == Favorite.Kind.Route) busRouteColor(f.extra) else ModeColor.Bus,
                                    modifier = Modifier.size(16.dp),
                                )
                            },
                            modifier = Modifier.widthIn(max = 180.dp),
                        )
                    }
                }
            }
            progress?.let { (done, total) ->
                LinearProgressIndicator(
                    progress = { if (total == 0) 0f else done.toFloat() / total },
                    modifier = Modifier.fillMaxWidth(),
                    color = ModeColor.Bus,
                )
                Text(
                    "전국 검색 중  $done / $total 지역",
                    Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (result !is Load.Idle) {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Box(Modifier.heightIn(max = 360.dp)) {
                    LoadView(
                        result,
                        onRetry = { vm.searchBus(query) },
                        isEmpty = { it.stops.isEmpty() && it.routes.isEmpty() && stations.isEmpty() && progress == null },
                        emptyText = "전국에서 검색 결과가 없어요. " + com.eunho.tagohub.data.Suggest.TIP,
                    ) { r ->
                        LazyColumn {
                            r.warning?.let { w ->
                                item { Text(w, Modifier.padding(12.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                            }
                            if (places.isNotEmpty()) {
                                item { SectionHeader("장소 ${places.size}") }
                                items(places.take(8)) { pl ->
                                    Row(
                                        Modifier
                                            .fillMaxWidth()
                                            .clickable {
                                                vm.pickPlace(pl)
                                                query = ""
                                                searched = ""
                                                vm.clearBusSearch()
                                                focus.clearFocus()
                                            }
                                            .padding(horizontal = 16.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Icon(Icons.Filled.Place, contentDescription = null, tint = Color(0xFFE53935), modifier = Modifier.size(18.dp))
                                        Spacer(Modifier.width(10.dp))
                                        Column(Modifier.weight(1f)) {
                                            Text(pl.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                            Text(listOfNotNull(pl.category, pl.address).joinToString(" · "), style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                }
                            }
                            if (stations.isNotEmpty()) {
                                item { SectionHeader("지하철역 ${stations.size}") }
                                items(stations) { g ->
                                    Row(
                                        Modifier
                                            .fillMaxWidth()
                                            .clickable {
                                                vm.focusStation(g)
                                                query = ""
                                                searched = ""
                                                vm.clearBusSearch()
                                                focus.clearFocus()
                                            }
                                            .padding(horizontal = 16.dp, vertical = 12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Icon(Icons.Filled.DirectionsSubway, contentDescription = null, tint = ModeColor.Subway, modifier = Modifier.size(18.dp))
                                        Spacer(Modifier.width(10.dp))
                                        Text(g.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            g.displayLines.take(4).forEach { Pill(it, subwayLineColor(it)) }
                                        }
                                    }
                                }
                            }
                            if (r.routes.isNotEmpty()) {
                                item { SectionHeader("노선 ${r.routes.size}") }
                                items(r.routes) { route ->
                                    RouteListRow(route, names[route.cityCode]) {
                                        vm.pickRoute(route)
                                        query = ""
                                        focus.clearFocus()
                                    }
                                }
                            }
                            if (r.stops.isNotEmpty()) {
                                item { SectionHeader("정류장 ${r.stops.size}") }
                                items(r.stops) { st ->
                                    val dir by produceState<String?>(null, st.nodeId) { value = vm.stopDirection(st.nodeId)?.let { "$it 방면" } }
                                    StopListRow(st, dir, names[st.cityCode], vm.stopNumbers(st)) {
                                        vm.pickStop(st)
                                        query = ""
                                        focus.clearFocus()
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

// ───────────────────────── 열차 경로 패널 ─────────────────────────

@Composable
private fun TrainPanel(vm: MapViewModel, v: TrainView, hasStation: Boolean) {
    v.timed?.let { TimedTrainPanel(vm, v, it); return }
    val color = subwayLineColor(v.lineName)
    val listState = rememberLazyListState()
    LaunchedEffect(v) {
        val i = v.path.indexOfFirst { it.norm == v.trainAtNorm }.takeIf { it >= 0 }
            ?: v.path.indexOfFirst { it.norm == v.focusNorm }.takeIf { it >= 0 }
        if (i != null && i > 2) listState.scrollToItem(i - 2)
    }
    PanelSurface {
        PanelHeader(
            title = v.dest?.let { "${it}행" } ?: "${v.lineName} 열차",
            subtitle = listOfNotNull(
                v.trainNo?.trimStart('0')?.takeIf { it.isNotEmpty() }?.let { "열차 $it" },
                v.status,
                "${v.path.first().norm} → ${v.path.last().norm}  ${v.path.size}개 역",
            ).joinToString("   "),
            color = color,
            onClose = vm::closePanel,
            leading = {
                Pill(v.lineName, color)
                Spacer(Modifier.width(8.dp))
            },
            switchLabel = if (hasStation) "역 정보" else null,
            onSwitch = { vm.openPanel(MapPanel.Station) },
            onRefresh = vm::refreshNow,
        )
        if (v.trainId == null) {
            Text(
                "이 열차의 실시간 위치를 찾지 못해 경로만 표시해요.",
                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
            itemsIndexed(v.path) { i, st ->
                MetroTimelineRow(
                    name = st.norm,
                    color = color,
                    isFirst = i == 0,
                    isLast = i == v.path.lastIndex,
                    trainHere = st.norm == v.trainAtNorm,
                    focused = st.norm == v.focusNorm,
                    isOrigin = i == 0 && st.norm == v.originNorm,
                    isPrevious = st.norm == v.previousNorm && st.norm != v.trainAtNorm,
                ) { vm.focusMetro(st) }
            }
        }
    }
}

/**
 * 시간표 열차(KTX·ITX·무궁화, 대구·대전·광주·김해)를 누름: 출발역 시각 → 종착역 시각, 지금 상태, 모든 정차역의 도착·출발 시각
 * (웹 topis.js 열차 카드와 같음). 창이 떠 있는 동안 15초마다 지금 시각으로 다시 셈
 */
@Composable
private fun TimedTrainPanel(vm: MapViewModel, v: TrainView, t: TimedTrain) {
    val color = Color(t.color)
    // 지연을 고치면 t 가 바뀌지만 같은 열차면 목록 자리는 그대로
    val clock by androidx.compose.runtime.rememberUpdatedState(t.clock)
    var now by remember(v.trainId) { mutableIntStateOf(t.clock()) }
    LaunchedEffect(v.trainId) { while (true) { delay(15_000); now = clock() } }
    val s = t.stops
    // 역에 서 있으면 그 역, 달리는 중이면 다음 정차역
    val at = s.indexOfFirst { now >= it.arrSec && now < it.depSec }
    val next = if (at >= 0) at else s.indexOfFirst { it.arrSec > now }
    fun hm(sec: Int) = TagoTime.clockText(Math.floorMod(sec / 60, 1440))
    val late = t.late
    val avg = com.eunho.tagohub.data.TrainLate.avgLabel()
    val lateText = late?.takeIf { it.user || it.avg || (s.getOrNull(next)?.late ?: 0) > 0 }?.let { l ->
        val n = s.getOrNull(next)?.late ?: 0
        if (l.user) (if (n > 0) " · 오늘 ${n}분 늦음" else " · 오늘 정시") + (if (l.from == com.eunho.tagohub.data.TrainLate.From.All) " (운영자가 고침)" else " (직접 고침)")
        else if (n > 0) " · ${avg.name} ${n}분 늦음" else " · ${avg.name} 정시"
    }.orEmpty()
    val plan = if (late != null) "계획 " else ""
    // "222분" 대신 "3시간 42분" (웹 coachall.js inMin 과 같게)
    fun mins(sec: Int): String {
        val m = ((sec - now + 59) / 60).coerceAtLeast(0)
        return if (m < 60) "${m}분" else "${m / 60}시간" + if (m % 60 > 0) " ${m % 60}분" else ""
    }
    val status = when {
        at >= 0 -> "${s[at].name} ${if (at == 0) "" else "정차 중 · "}$plan${hm(s[at].planDepSec)} 출발$lateText (약 ${mins(s[at].depSec)} 뒤)"
        next >= 0 -> "다음 정차 ${s[next].name} $plan${hm(s[next].planArrSec)} 도착$lateText (약 ${mins(s[next].arrSec)} 뒤)"
        else -> "운행이 끝났어요"
    }
    val listState = rememberLazyListState()
    LaunchedEffect(v.trainId) { if (next > 2) listState.scrollToItem(next - 2) }
    PanelSurface {
        PanelHeader(
            title = v.dest?.let { "${it}행" } ?: "${t.badge} 열차",
            subtitle = listOfNotNull(
                v.trainNo?.takeIf { it.isNotEmpty() }?.let { "열차 $it" },
                "${s.first().name} ${hm(s.first().planDepSec)} 출발 → ${s.last().name} ${hm(s.last().planArrSec)} 도착",
                status,
            ).joinToString("   "),
            color = color,
            onClose = vm::closePanel,
            leading = {
                Pill(t.badge, color)
                Spacer(Modifier.width(8.dp))
            },
            onRefresh = { now = t.clock() },
        )
        // 오늘 지연 고치기 단추는 접어 둠 (펴 두면 정차역 목록이 밀려남)
        var fixing by remember(v.trainId) { mutableStateOf(false) }
        Row(Modifier.padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    late?.user == true && late.from == com.eunho.tagohub.data.TrainLate.From.All -> "계획 시각에 운영자가 고친 오늘 지연을 더한 위치예요. 실시간이 아니에요."
                    late?.user == true -> "계획 시각에 직접 고친 오늘 지연을 더한 위치예요 (이 기기에만, 오늘 하루). 실시간이 아니에요."
                    lateText.isNotEmpty() -> "계획 시각에 ${avg.name} 지연${avg.span?.let { "($it)" } ?: ""}을 더한 위치예요. 실시간이 아니에요."
                    v.lineId == com.eunho.tagohub.data.CoachAll.LAYER -> "실시간 위치가 아니라 예상 위치예요. ${com.eunho.tagohub.data.CoachWeekday.SOURCE} 시간표로 계산해서, 지금은 없어지거나 바뀐 편일 수 있어요." +
                        if (com.eunho.tagohub.data.Holidays.scheduleDay(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).minusDays(if (now >= 86_400) 1 else 0)).value > 5) " 떠난 날이 쉬는 날이라 다니지 않는 편일 수 있어요." else ""
                    else -> "시간표로 그린 위치예요. 실제로는 몇 분 늦거나 이를 수 있어요." + (t.made?.let { " $it." } ?: "")
                } + (if (t.extras.isEmpty()) "" else " ${t.extras.joinToString("·")} 열차는 정해진 날에만 다니는 임시열차예요."),
                Modifier.weight(1f).padding(vertical = 4.dp),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (late != null) TextButton(onClick = { fixing = !fixing }) { Text(if (fixing) "접기" else "지연 고치기") }
        }
        // 오늘 지연 고치기: 고른 역(기본은 다음 역)부터
        var pick by remember(v.trainId) { mutableStateOf<Int?>(null) }
        val sel = pick?.takeIf { it >= next && next >= 0 } ?: next.takeIf { it >= 0 && s[it].lateKey != null }
        if (fixing && late != null && sel != null) TrainLateControls(vm, late, s[sel])
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
            itemsIndexed(s) { i, st ->
                val time = when {
                    i == 0 -> hm(st.planDepSec)
                    i == s.lastIndex -> hm(st.planArrSec)
                    st.planArrSec != st.planDepSec -> "${hm(st.planArrSec)}–${hm(st.planDepSec)}"
                    else -> hm(st.planDepSec)
                } + if (st.late > 0) " +${st.late}분" else ""
                MetroTimelineRow(
                    name = st.name,
                    color = color,
                    isFirst = i == 0,
                    isLast = i == s.lastIndex,
                    trainHere = i == at,
                    focused = i == next,
                    isOrigin = i == 0,
                    nextStop = i == next && i != at,
                    past = if (i == s.lastIndex) now >= st.arrSec else now >= st.depSec,
                    time = time,
                    bus = v.lineId == com.eunho.tagohub.data.CoachAll.LAYER,
                ) { if (fixing && st.lateKey != null && next in 0..i) pick = i }
            }
            // 중련: 짝 열차가 붙기 전·갈라진 뒤에 혼자 달리는 역과 시각
            t.solos.forEach { (title, l) ->
                item { Text("중련 $title", Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold) }
                itemsIndexed(l) { i, st ->
                    MetroTimelineRow(
                        name = st.name, color = color, isFirst = i == 0, isLast = i == l.lastIndex, trainHere = false, focused = false,
                        isOrigin = false, nextStop = false, past = (if (i == l.lastIndex) st.arrSec else st.depSec) <= now,
                        time = (if (i == 0) hm(st.planDepSec) else if (i == l.lastIndex || st.planArrSec == st.planDepSec) hm(st.planArrSec) else "${hm(st.planArrSec)}–${hm(st.planDepSec)}") + if (st.late > 0) " +${st.late}분" else "",
                        plain = true,
                    ) {}
                }
            }
        }
    }
}

/** 간선 열차 오늘 지연 고치기 (웹 trainpick.js lateCtlHtml 과 같음): − / + 1분씩, 정시, 평균대로 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun TrainLateControls(vm: MapViewModel, l: TimedLate, st: TimedStop) {
    val key = st.lateKey ?: return
    val error by com.eunho.tagohub.data.TrainLate.error.collectAsStateWithLifecycle()
    Column(Modifier.padding(horizontal = 16.dp)) {
        Text("${st.name}부터 ${if (st.late > 0) "${st.late}분 늦음" else "정시"}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
        androidx.compose.foundation.layout.FlowRow {
            TextButton(onClick = { vm.putTrainLate(l.no, key, st.late - 1) }, enabled = st.late > 0) { Text("−1분") }
            TextButton(onClick = { vm.putTrainLate(l.no, key, st.late + 1) }) { Text("+1분") }
            TextButton(onClick = { vm.putTrainLate(l.no, key, 0) }, enabled = !l.user || st.late > 0) { Text("정시") }
            if (l.canReset) TextButton(onClick = { vm.clearTrainLate(l.no) }) { Text(if (l.avg) "평균대로" else "되돌리기") }
        }
        Text(
            "정차역을 누르면 그 역부터 고쳐요. " + if (l.forAll) "고치면 웹과 앱의 모든 사용자에게 오늘 하루 보여요." else "이 기기에만, 오늘 하루 저장돼요.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
        Spacer(Modifier.height(6.dp))
    }
}

@Composable
private fun MetroTimelineRow(
    name: String,
    color: Color,
    isFirst: Boolean,
    isLast: Boolean,
    trainHere: Boolean,
    focused: Boolean,
    isOrigin: Boolean = false,
    isPrevious: Boolean = false,
    /** 시간표 열차: 다음에 설 역 */
    nextStop: Boolean = false,
    /** 시간표 열차: 이미 지난 역 (흐리게) */
    past: Boolean = false,
    /** 시간표 열차: 도착·출발 시각 ("17:46–17:47") */
    time: String? = null,
    /** 고속·시외버스: "역" 대신 출발·도착, 버스 그림 */
    bus: Boolean = false,
    /** "종착역" 같은 꼬리말을 붙이지 않음 (중련 짝이 혼자 달리는 구간) */
    plain: Boolean = false,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clickable(onClick = onClick)
            .background(if (focused) color.copy(alpha = 0.10f) else Color.Transparent)
            .padding(horizontal = 16.dp),
    ) {
        Box(
            Modifier
                .width(28.dp)
                .fillMaxHeight(),
            contentAlignment = Alignment.Center,
        ) {
            Column(Modifier.fillMaxHeight()) {
                Box(
                    Modifier
                        .width(4.dp)
                        .weight(1f)
                        .background(if (isFirst) Color.Transparent else color)
                )
                Box(
                    Modifier
                        .width(4.dp)
                        .weight(1f)
                        .background(if (isLast) Color.Transparent else color)
                )
            }
            if (trainHere) {
                Box(
                    Modifier
                        .size(24.dp)
                        .clip(CircleShape)
                        .background(color),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(if (bus) Icons.Filled.DirectionsBus else Icons.Filled.Train, contentDescription = if (bus) "버스" else "열차", tint = Color.White, modifier = Modifier.size(15.dp))
                }
            } else {
                Box(
                    Modifier
                        .size(if (isLast) 14.dp else 12.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(MaterialTheme.colorScheme.surface)
                        .border(3.dp, color, RoundedCornerShape(3.dp))
                )
            }
        }
        Column(
            Modifier
                .weight(1f)
                .padding(horizontal = 10.dp, vertical = 11.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge,
                    fontWeight = if (focused || isLast) FontWeight.Bold else FontWeight.Normal,
                    color = if (past && !trainHere) MaterialTheme.colorScheme.onSurfaceVariant else Color.Unspecified,
                )
                time?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = if (past && !trainHere) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface) }
            }
            val tags = buildList {
                if (isOrigin) add(if (bus) "출발" else if (time != null) "출발역" else "기점")
                if (isPrevious) add("전역")
                if (trainHere) add(if (time != null) "지금 정차 중" else "열차 현재 위치")
                if (nextStop) add("다음 정차")
                if (isLast && !plain) add(if (bus) "도착" else if (time != null) "종착역" else "종점")
            }
            if (tags.isNotEmpty()) {
                Text(
                    tags.joinToString(" · "),
                    style = MaterialTheme.typography.labelMedium,
                    color = if (trainHere || nextStop) color else MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = if (trainHere || nextStop) FontWeight.Bold else FontWeight.Normal,
                )
            }
        }
    }
}

// ───────────────────────── 길찾기 ─────────────────────────

private val LegColors = TripController.LEG_COLORS.map { Color(it) }

@Composable
private fun PlannerPanel(vm: MapViewModel) {
    val t = vm.trip
    val origin by t.origin.collectAsStateWithLifecycle()
    val dest by t.dest.collectAsStateWithLifecycle()
    val editing by t.editing.collectAsStateWithLifecycle()
    val selected by t.selected.collectAsStateWithLifecycle()
    val note by t.note.collectAsStateWithLifecycle()
    val fromCenter by t.fromCenter.collectAsStateWithLifecycle()
    val saving by t.saving.collectAsStateWithLifecycle()
    // 누른 칸(출발·도착)이 바로 입력칸 (길찾기 탭과 같게. 집·회사로 저장할 때만 아래 검색칸)
    var q by rememberSaveable(editing) { mutableStateOf("") }
    fun inputFor(field: PlanField): Triple<String, (String) -> Unit, () -> Unit>? =
        if (editing == field && saving == null) Triple(q, { v: String -> q = v; t.search(v) }, { t.search(q) }) else null

    PanelSurface(roomy = true) {
        PanelHeader(
            title = if (selected != null) "경로 상세" else "길찾기",
            subtitle = note ?: "대중교통·자동차·도보·자전거",
            color = ModeColor.Bus,
            onClose = vm::closePanel,
            switchLabel = if (selected != null) "목록" else null,
            onSwitch = { t.select(null) },
        )
        if (selected == null) {
            if (editing == null) HomeWorkChips(t)
            Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    PlanPointField("출발", if (editing == PlanField.Origin) "출발지를 입력하세요" else origin?.name ?: if (fromCenter) "지도 가운데 (내 위치를 몰라요)" else "내 위치", active = editing == PlanField.Origin, input = inputFor(PlanField.Origin)) { t.edit(PlanField.Origin) }
                    PlanPointField("도착", dest?.name ?: "목적지를 입력하세요", active = editing == PlanField.Dest, placeholder = dest == null, input = inputFor(PlanField.Dest)) {
                        t.edit(PlanField.Dest)
                    }
                }
                IconButton(onClick = t::swap) { Icon(Icons.Filled.SwapVert, contentDescription = "출발·도착 바꾸기") }
            }
            Spacer(Modifier.height(6.dp))
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        when {
            // 경유지는 출발·도착 칸이 없어서 아래 검색칸으로
            editing != null -> PlanSearch(t, editing!!, showBox = saving != null || editing == PlanField.Via, onQuery = { q = it })
            selected != null -> PlanDetail(t, selected!!)
            else -> PlanList(t, cards = true)
        }
    }
}

/**
 * 길찾기 탭 화면: 지도 밖에서 출발·도착을 고르고 경로 목록과 이동 순서를 봄 (지도 패널과 같은 [TripController] 를 씀).
 * 경로를 골랐거나 자동차·도보 경로가 나오면 "지도에서 보기"로 지도에 그림.
 */
@Composable
fun PlannerPage(vm: MapViewModel, onShowMap: () -> Unit, modifier: Modifier = Modifier) {
    val t = vm.trip
    val origin by t.origin.collectAsStateWithLifecycle()
    val dest by t.dest.collectAsStateWithLifecycle()
    val editing by t.editing.collectAsStateWithLifecycle()
    val selected by t.selected.collectAsStateWithLifecycle()
    val note by t.note.collectAsStateWithLifecycle()
    val fromCenter by t.fromCenter.collectAsStateWithLifecycle()
    val mode by t.mode.collectAsStateWithLifecycle()
    val ride by t.ridePlan.collectAsStateWithLifecycle()
    val saving by t.saving.collectAsStateWithLifecycle()
    // 고르는 중인 칸이 바로 입력칸 (집·회사로 저장할 때만 예전 검색칸)
    var q by rememberSaveable(editing) { mutableStateOf("") }
    fun inputFor(field: PlanField): Triple<String, (String) -> Unit, () -> Unit>? =
        if (editing == field && saving == null) Triple(q, { v: String -> q = v; t.search(v) }, { t.search(q) }) else null
    com.eunho.tagohub.ui.common.RoomyColumn(modifier.fillMaxSize()) {
        if (selected == null) {
            if (editing == null) HomeWorkChips(t)
            Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    PlanPointField("출발", if (editing == PlanField.Origin) "출발지를 입력하세요" else origin?.name ?: if (fromCenter) "지도 가운데 (내 위치를 몰라요)" else "내 위치", active = editing == PlanField.Origin, input = inputFor(PlanField.Origin)) { t.edit(PlanField.Origin) }
                    PlanPointField("도착", dest?.name ?: "목적지를 입력하세요", active = editing == PlanField.Dest, placeholder = dest == null, input = inputFor(PlanField.Dest)) {
                        t.edit(PlanField.Dest)
                    }
                }
                Surface(
                    onClick = t::swap,
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.padding(start = 8.dp).size(44.dp),
                ) { Box(contentAlignment = Alignment.Center) { Icon(Icons.Filled.SwapVert, contentDescription = "출발·도착 바꾸기") } }
            }
            Spacer(Modifier.height(6.dp))
        }
        if (selected != null || (mode != PlanMode.Transit && ride is Load.Ok)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (selected != null) TextButton(onClick = { t.select(null) }) { Text("‹ 목록") }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onShowMap) { Text("지도에서 보기") }
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        // 지도 위 판과 달리 바탕(Surface)이 없어 어두운 화면에서 글씨가 검게 나왔음 (찾은 장소 이름도, 2026-12-30)
        Box(Modifier.weight(1f)) { androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides MaterialTheme.colorScheme.onSurface) {
            when {
                editing != null -> PlanSearch(
                    t, editing!!,
                    showBox = saving != null,
                    onQuery = { q = it },
                    onPickOnMap = if (saving == null && editing != PlanField.Via) ({ vm.keepPlannerForMap(); onShowMap() }) else null,
                )
                selected != null -> PlanDetail(t, selected!!)
                else -> PlanList(t, onShowMap)
            }
        } }
    }
}

/**
 * 집·회사 한 번 길찾기 칩: 누르면 그곳으로 가는 길찾기, 길게 누르면 다시 설정. 아직 없으면 "집 설정".
 * 지금 시각에 갈 가능성이 큰 쪽(아침 회사·저녁 집)을 앞에 둔다.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun HomeWorkChips(t: TripController) {
    val saved by t.homeWork.state.collectAsStateWithLifecycle()
    val first = remember { com.eunho.tagohub.data.HomeWork.suggested(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)) }
    val order = listOf(first) + com.eunho.tagohub.data.SavedKind.entries.filter { it != first }
    // 집·회사·학교 + 출근 알림이 한 줄에 다 안 들어가면 옆으로 밀어 봄
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        order.forEach { kind ->
            val place = saved[kind]
            Surface(
                shape = RoundedCornerShape(50),
                color = ModeColor.Bus.copy(alpha = if (place != null && kind == first) 0.18f else 0.08f),
                modifier = Modifier.combinedClickable(
                    onClick = { if (place != null) t.goTo(place) else t.startSaving(kind) },
                    onLongClick = { t.startSaving(kind) },
                ),
            ) {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(savedKindIcon(kind), contentDescription = null, tint = ModeColor.BusText, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(
                        if (place != null) "${kind.label}으로" else "${kind.label} 설정",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold,
                        color = ModeColor.BusText,
                    )
                }
            }
        }
        if (saved.home != null && saved.work != null) CommuteReminderChip()
        if (saved.home != null || saved.work != null || saved.school != null) {
            Text("길게 누르면 변경", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun PlanPointField(
    label: String, value: String, active: Boolean, placeholder: Boolean = false,
    /** 있으면 이 칸이 글자를 바로 칠 수 있는 입력칸이 됨: (지금 글자, 바뀔 때, 검색) */
    input: Triple<String, (String) -> Unit, () -> Unit>? = null,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(10.dp),
        color = if (active) ModeColor.Bus.copy(alpha = 0.12f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = ModeColor.BusText, fontWeight = FontWeight.Bold, modifier = Modifier.widthIn(min = 36.dp).padding(end = 6.dp), maxLines = 1, softWrap = false)
            if (input != null) {
                val focus = remember { androidx.compose.ui.focus.FocusRequester() }
                LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
                androidx.compose.foundation.text.BasicTextField(
                    value = input.first,
                    onValueChange = input.second,
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = androidx.compose.ui.graphics.SolidColor(ModeColor.Bus),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Search),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { input.third() }),
                    modifier = Modifier.weight(1f).then(Modifier.focusRequester(focus)),
                    decorationBox = { inner ->
                        if (input.first.isEmpty()) Text(value, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        inner()
                    },
                )
            } else {
                Text(
                    value,
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (placeholder) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun PlanSearch(t: TripController, field: PlanField, showBox: Boolean = true, onQuery: (String) -> Unit = {}, onPickOnMap: (() -> Unit)? = null) {
    val results by t.results.collectAsStateWithLifecycle()
    val saving by t.saving.collectAsStateWithLifecycle()
    val near by t.resultsBase.collectAsStateWithLifecycle()
    val hints by t.hints.collectAsStateWithLifecycle()
    var q by rememberSaveable(field) { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        if (showBox) SearchBox(
            q,
            {
                q = it
                t.search(it)
            },
            saving?.let { "${it.label}으로 저장할 장소" }
                ?: when (field) {
                    PlanField.Dest -> "목적지"
                    PlanField.Via -> "경유지"
                    PlanField.Origin -> "출발지"
                },
            Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            onSearch = { t.search(q) },
        )
        if (q.isNotBlank()) com.eunho.tagohub.ui.home.SearchBasePicker { t.search(q) }
        if (hints.isNotEmpty()) FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("이걸 찾으세요?", Modifier.align(Alignment.CenterVertically), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            hints.forEach { h -> com.eunho.tagohub.ui.common.PillChip(h, false, {
                // 보이는 입력칸을 바꿈: 여기 검색칸이 없으면 위 출발·도착 칸 ([onQuery])
                if (showBox) q = h else onQuery(h)
                t.search(h)
            }) }
        }
        LazyColumn(Modifier.weight(1f)) {
            if (field == PlanField.Origin) {
                item {
                    PlanResultRow(Icons.Filled.MyLocation, "내 위치", "현재 위치에서 출발") { t.pick(null) }
                }
            }
            when (val r = results) {
                is Load.Loading -> item { LinearProgressIndicator(Modifier.fillMaxWidth().padding(16.dp), color = ModeColor.Bus) }
                is Load.Ok -> {
                    if (r.value.isEmpty()) item { MessageText("검색 결과가 없어요. " + com.eunho.tagohub.data.Suggest.TIP) }
                    else near?.let { b -> item { Text("${b.name}에서 가까운 순", Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) } }
                    items(r.value) { p ->
                        PlanResultRow(
                            if (p.stopId != null) Icons.Filled.DirectionsBus else Icons.Filled.Place, p.name,
                            // 거리를 앞에: 이름이 같은 다른 도시의 곳을 고르지 않게
                            listOfNotNull(near?.let { b -> com.eunho.tagohub.core.Geo.meters(b.lat, b.lng, p.lat, p.lng).toInt().let { if (it >= 1000) "%.1fkm".format(it / 1000.0) else "${it}m" } }, p.sub).joinToString(" · "),
                            onSetOrigin = if (saving == null && field != PlanField.Via) ({ t.pickAs(p, PlanField.Origin) }) else null,
                            onSetDest = if (saving == null && field != PlanField.Via) ({ t.pickAs(p, PlanField.Dest) }) else null,
                        ) { t.pick(p) }
                    }
                }
                is Load.Fail -> item { MessageText(r.message) }
                is Load.Idle -> item {
                    MessageText("장소를 검색하거나 지도에서 위치를 눌러 선택하세요.")
                    if (saving == null && field == PlanField.Dest) MyTripsEntry()
                }
            }
        }
        if (onPickOnMap != null) Surface(
            onClick = onPickOnMap,
            shape = CircleShape,
            color = MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).heightIn(min = 52.dp),
        ) {
            Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Place, contentDescription = null, modifier = Modifier.size(20.dp), tint = ModeColor.BusText)
                Spacer(Modifier.width(8.dp))
                Text("지도에서 고르기", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
            }
        }
    }
}

@Composable
private fun MessageText(text: String) {
    Text(text, Modifier.padding(16.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun PlanResultRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    sub: String?,
    onSetOrigin: (() -> Unit)? = null,
    onSetDest: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (!sub.isNullOrBlank()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (onSetOrigin != null) {
            Spacer(Modifier.width(8.dp))
            OutlinedButton(onClick = onSetOrigin, shape = CircleShape, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp), modifier = Modifier.heightIn(min = 36.dp)) {
                com.eunho.tagohub.ui.common.FitText("출발", maxSizeSp = 13f, minSizeSp = 10f, fontWeight = FontWeight.ExtraBold)
            }
        }
        if (onSetDest != null) {
            Spacer(Modifier.width(6.dp))
            Button(onClick = onSetDest, shape = CircleShape, contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp), modifier = Modifier.heightIn(min = 36.dp)) {
                com.eunho.tagohub.ui.common.FitText("도착", maxSizeSp = 13f, minSizeSp = 10f, fontWeight = FontWeight.ExtraBold)
            }
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun PlanList(t: TripController, onShowMap: (() -> Unit)? = null, cards: Boolean = false) {
    val plans by t.plans.collectAsStateWithLifecycle()
    val destination by t.dest.collectAsStateWithLifecycle()
    val ridePlan by t.ridePlan.collectAsStateWithLifecycle()
    val sort by t.sort.collectAsStateWithLifecycle()
    val mode by t.mode.collectAsStateWithLifecycle()
    val modeMinutes by t.modeMinutes.collectAsStateWithLifecycle()
    val nextStart by t.nextStart.collectAsStateWithLifecycle()

    Column(Modifier.fillMaxSize()) {
        if (destination == null && onShowMap != null) MyTripsEntry()
        if (destination != null) {
            androidx.compose.foundation.lazy.LazyRow(
                Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items(PlanMode.entries) { option ->
                    val icon = when (option) {
                        PlanMode.Transit -> Icons.Filled.DirectionsBus
                        PlanMode.Car -> Icons.Filled.DirectionsCar
                        PlanMode.Walk -> Icons.AutoMirrored.Filled.DirectionsWalk
                        PlanMode.Bicycle -> Icons.AutoMirrored.Filled.DirectionsBike
                    }
                    FilterChip(
                        selected = mode == option,
                        onClick = { if (mode != option) t.selectMode(option) },
                        label = { modeMinutes[option]?.let { com.eunho.tagohub.ui.common.FitText(com.eunho.tagohub.guidance.GuidanceText.duration(it * 60), maxSizeSp = 14f, minSizeSp = 10f) } ?: Spacer(Modifier.width(0.dp)) },
                        leadingIcon = { Icon(icon, contentDescription = option.label, modifier = Modifier.size(22.dp)) },
                    )
                }
            }
            // 경유지 (5곳까지, 대중교통·자동차·도보·자전거 모두 같은 목록)
            CarViaBar(t)
            if (mode == PlanMode.Transit || mode == PlanMode.Walk) EasyWalkRow(t)
            if (mode != PlanMode.Transit) {
                when (val route = ridePlan) {
                    is Load.Loading -> com.eunho.tagohub.ui.common.SkeletonRows(3)
                    is Load.Fail -> MessageText(route.message)
                    is Load.Ok -> {
                        val result = route.value
                        if (result.mode == PlanMode.Car) {
                            val driveOption by t.driveOption.collectAsStateWithLifecycle()
                            val driveAlts by t.driveAlts.collectAsStateWithLifecycle()
                            DriveRoutePanel(result, driveOption, t::selectDriveOption, driveAlts, t::fitDriveRoute, Modifier.weight(1f))
                        } else Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                            val distance = if (result.distanceMeters >= 1000) {
                                "%.1fkm".format(result.distanceMeters / 1000.0)
                            } else "${result.distanceMeters}m"
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "약 ${(result.durationSeconds + 59) / 60}분",
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(distance, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            if (result.mode == PlanMode.Walk && result.path.size > 1) WalkGuideButton(destination?.name ?: "도착지", result.path, Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                            RideSpan(result, Modifier.padding(horizontal = 16.dp, vertical = 2.dp))
                            if (result.kinds.isNotEmpty()) Text(
                                result.kinds, Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                                style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold,
                            )
                            if (result.mode == PlanMode.Bicycle) FlowRow(
                                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                            ) {
                                listOfNotNull(SPAN_GOOD to "자전거도로", SPAN_ROAD to "차도", (SPAN_TUNNEL to "터널·지하차도").takeIf { result.tunnelMeters > 0 }).forEach { (color, name) ->
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(Modifier.size(width = 18.dp, height = 4.dp).background(Color(color), RoundedCornerShape(2.dp)))
                                        Text(name, Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                            if (result.tunnelMeters > 0) Text(
                                "인도 표시가 없는 터널·지하차도를 ${com.eunho.tagohub.data.NavText.short(result.tunnelMeters.coerceAtLeast(10).toDouble())} 지나요 (지도에 빨간 구간). 차가 가까이 지나가니 조심하고, 밤에는 다른 길을 알아보세요",
                                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
                            )
                            if (result.spots > 0) Text(
                                com.eunho.tagohub.data.AccidentSpots.text(result.spots, result.mode == PlanMode.Bicycle),
                                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
                            )
                            Text(
                                "국토지리정보원 도로중심선·인도·자전거도로·육교(공공 자료) " + (if (result.mode == PlanMode.Walk) "도보 경로 · 인도 있는 길을" else "자전거 경로 · 자전거도로를") +
                                    " 먼저 골라요. 횡단보도·지하도 위치는 전국 자료가 모자라 나오지 않아요. 자동차 전용도로는 뺐지만 자료가 틀릴 수 있으니, " +
                                    if (result.mode == PlanMode.Walk) "보행자 통행 금지 표지가 있으면 들어가지 마세요" else "자전거 통행 금지 표지를 꼭 확인하세요",
                                Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            // 꺾는 길 (웹 places.js 와 같음)
                            val ways = remember(result.path) { com.eunho.tagohub.data.SubRide.walkGuide(result.path).map(com.eunho.tagohub.data.SubRide::guideText) }
                            if (ways.size > 1) StepMore("가는 길 ${ways.size}단계", ways, "ride" + result.mode)
                            ElevationChart(result.path)
                        }
                    }
                    is Load.Idle -> MessageText("${mode.label} 경로를 불러올 준비가 되었어요.")
                }
            }
        }
        if (mode == PlanMode.Transit) {
            // 가까우면 걷기 안내 (누르면 도보 탭으로, 웹과 같은 규칙)
            com.eunho.tagohub.data.WalkHint.of(modeMinutes[PlanMode.Walk], modeMinutes[PlanMode.Transit])?.let { hint ->
                androidx.compose.material3.Surface(
                    onClick = { t.selectMode(PlanMode.Walk) },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.primaryContainer,
                ) {
                    Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Filled.DirectionsWalk, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
                        Spacer(Modifier.width(10.dp))
                        Text(hint.text, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimaryContainer)
                        Text("도보 길 보기", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
                    }
                }
            }
            // 막차가 지났거나 첫차 전이면 다음에 언제 떠나면 되는지 (누르면 그 시각으로 다시 찾음)
            nextStart?.takeIf { plans is Load.Fail }?.let { at ->
                val W = com.eunho.tagohub.data.TripWhen
                if (at == 0L) MessageText("탈 차가 없어 다음 차를 찾고 있어요.") else {
                    val w = com.eunho.tagohub.data.TripWhen(com.eunho.tagohub.data.TripWhen.Kind.Depart, at)
                    MessageText("다음 차는 ${W.text(w).removeSuffix(" 출발")}쯤 나가면 탈 수 있어요.")
                    Button(onClick = { t.setTripWhen(w) }, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).heightIn(min = 48.dp), shape = CircleShape) {
                        Text("${W.text(w)}로 찾기", fontWeight = FontWeight.Bold)
                    }
                }
            }
            Box(Modifier.weight(1f)) {
                LoadView(
                    plans,
                    onRetry = t::plan,
                    isEmpty = { it.isEmpty() },
                    emptyText = "대중교통 경로가 없어요. 다른 이동수단을 선택해 경로를 확인하세요.",
                    idle = { MessageText("출발지와 도착지를 선택하면 대중교통 경로를 보여줍니다.") },
                ) { allPlans ->
                    // 종류 필터: 전체 / 버스 / 지하철 / 시외·고속 (경로에 실제로 있는 종류만 칩으로)
                    val kinds = remember(allPlans) { PlanKind.entries.filter { k -> k == PlanKind.All || allPlans.any { k.matches(it) } } }
                    var kindName by rememberSaveable { mutableStateOf(PlanKind.All.name) }
                    val kind = PlanKind.entries.firstOrNull { it.name == kindName }?.takeIf { it in kinds } ?: PlanKind.All
                    val list = remember(allPlans, kind) { allPlans.filter { kind.matches(it) } }
                    val fares by com.eunho.tagohub.data.TrainFare.known.collectAsStateWithLifecycle()
                    val shown = remember(list, sort, fares) { com.eunho.tagohub.data.TransitPick.sorted(list, sort) }
                    val best = remember(shown, fares) { com.eunho.tagohub.data.TransitPick.bestTags(shown) }
                    Column(Modifier.fillMaxSize()) {
                        if (kinds.size > 2) androidx.compose.foundation.lazy.LazyRow(
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            items(kinds) { k ->
                                com.eunho.tagohub.ui.common.PillChip("${k.label} ${allPlans.count { k.matches(it) }}", k == kind, { kindName = k.name })
                            }
                        }
                        var sortOpen by remember { mutableStateOf(false) }
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("경로 ${shown.size}개", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            com.eunho.tagohub.ui.common.PillChip("${sort.label}순", false, { sortOpen = true }, dropdown = true)
                        }
                        if (sortOpen) PlanSortSheet(sort, onPick = { t.sort.value = it }, onDismiss = { sortOpen = false })
                        if (cards) PlanCardPager(shown, sort.label + "순", t, Modifier.weight(1f).verticalScroll(rememberScrollState()))   // 짧은 화면에서 「경로 자세히」가 잘리면 밀어서 봄
                        else LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 12.dp)) {
                            itemsIndexed(shown) { i, p ->
                                PlanCard(p, tag = (listOfNotNull(if (i == 0) sort.label + "순" else null) + best[i]).joinToString(" · ").ifEmpty { null }, index = i) { t.select(p) }
                            }
                        }
                        if (onShowMap != null && shown.isNotEmpty()) {
                            Button(
                                onClick = { t.select(shown.first()); onShowMap() },
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).heightIn(min = 52.dp),
                                shape = CircleShape,
                            ) { Text("지도에서 보기", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp) }
                        }
                    }
                }
            }
        }
    }
}

/** 도보·자전거 경로의 고도 그래프: 오르막·내리막 합계와 지형 높이 선 (받지 못하면 아무것도 안 그림) */
@Composable
private fun ElevationChart(path: List<com.eunho.tagohub.data.LatLng>) {
    val profile by produceState<com.eunho.tagohub.data.Elevation.Profile?>(null, path) {
        value = if (path.size >= 2) com.eunho.tagohub.data.Elevation.profile(path) else null
    }
    val p = profile ?: return
    val line = MaterialTheme.colorScheme.primary
    val variant = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("고도", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold, modifier = Modifier.weight(1f))
            com.eunho.tagohub.ui.common.FitText(
                "오르막 ${p.ascent}m · 내리막 ${p.descent}m",
                color = variant, maxSizeSp = 13f, minSizeSp = 9f, fontWeight = FontWeight.Bold,
            )
        }
        androidx.compose.foundation.Canvas(Modifier.fillMaxWidth().height(72.dp).padding(top = 6.dp)) {
            val lo = p.min
            val span = (p.max - lo).coerceAtLeast(10.0)
            val step = size.width / (p.meters.size - 1)
            fun y(m: Double) = size.height - ((m - lo) / span).toFloat() * size.height
            val top = androidx.compose.ui.graphics.Path().apply {
                p.meters.forEachIndexed { i, m -> if (i == 0) moveTo(0f, y(m)) else lineTo(step * i, y(m)) }
            }
            val fill = androidx.compose.ui.graphics.Path().apply {
                addPath(top)
                lineTo(size.width, size.height)
                lineTo(0f, size.height)
                close()
            }
            drawPath(fill, line.copy(alpha = 0.16f))
            drawPath(top, line, style = androidx.compose.ui.graphics.drawscope.Stroke(width = 3.dp.toPx(), cap = androidx.compose.ui.graphics.StrokeCap.Round, join = androidx.compose.ui.graphics.StrokeJoin.Round))
        }
        Row(Modifier.fillMaxWidth().padding(top = 2.dp)) {
            Text("${p.min.toInt()}m", style = MaterialTheme.typography.labelSmall, color = variant)
            Spacer(Modifier.weight(1f))
            Text("최고 ${p.max.toInt()}m", style = MaterialTheme.typography.labelSmall, color = variant)
        }
        Text("대략적인 지형 높이예요 (다리·고가·지하도는 실제와 다를 수 있어요)", style = MaterialTheme.typography.labelSmall, color = variant)
    }
}

/** 「육교 적게」 단추 (대중교통·도보). 켜면 무엇이 되고 안 되는지 한 줄 */
@Composable
private fun EasyWalkRow(t: TripController) {
    val on by com.eunho.tagohub.data.EasyWalk.on.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        com.eunho.tagohub.ui.common.PillChip(com.eunho.tagohub.data.EasyWalk.NAME, on, { t.setEasyWalk(!on) })
        if (on) Text(com.eunho.tagohub.data.EasyWalk.NOTE, Modifier.padding(vertical = 2.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 자동차 길찾기 경유지: 순서대로 나열하고 하나씩 뺄 수 있음. 최대 5개 */
@Composable
private fun CarViaBar(t: TripController) {
    val vias by t.carVias.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        vias.forEachIndexed { i, v ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("경유 ${i + 1}  ${v.name}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                TextButton(onClick = { t.removeCarVia(i) }) { Text("빼기") }
            }
        }
        var whenOpen by remember { mutableStateOf(false) }
        val trip by t.tripWhen.collectAsStateWithLifecycle()
        if (whenOpen) TripWhenSheet(trip, onPick = { whenOpen = false; t.setTripWhen(it) }, onDismiss = { whenOpen = false })
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        // 글자 줄 하나 높이로 (예전 TextButton 은 위아래 빈칸이 커서 수단 줄과 경로 사이가 휑했음, 2026-12-08)
        if (vias.size < com.eunho.tagohub.data.DriveRoute.MAX_WAYPOINTS) {
            Text(
                if (vias.isEmpty()) "+ 경유지 추가" else "+ 경유지 더 추가 (${vias.size}/${com.eunho.tagohub.data.DriveRoute.MAX_WAYPOINTS})",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { t.edit(PlanField.Via) }
                    .padding(horizontal = 4.dp, vertical = 6.dp),
            )
        }
        Spacer(Modifier.weight(1f))
        com.eunho.tagohub.ui.common.PillChip(com.eunho.tagohub.data.TripWhen.text(trip), trip != null, { whenOpen = true }, dropdown = true)
        }
    }
}

/** 집·회사·학교 아이콘 */
internal fun savedKindIcon(kind: com.eunho.tagohub.data.SavedKind, filled: Boolean = true): androidx.compose.ui.graphics.vector.ImageVector = when (kind) {
    com.eunho.tagohub.data.SavedKind.Home -> if (filled) Icons.Filled.Home else Icons.Outlined.OutlinedHome
    com.eunho.tagohub.data.SavedKind.Work -> if (filled) Icons.Filled.Work else Icons.Outlined.OutlinedWork
    com.eunho.tagohub.data.SavedKind.School -> if (filled) Icons.Filled.School else Icons.Outlined.OutlinedSchool
}

/**
 * 지도 위 길찾기 결과: 위쪽 지도에는 고른 경로가 그려지고, 아래에서 경로 카드를 옆으로 넘기며 고름.
 * 카드를 누르면 그 경로가 지도에 그려지고(상세는 안 열림), 「경로 자세히」로 상세를 연다.
 */
@Composable
private fun PlanCardPager(shown: List<TripPlan>, sortLabel: String, t: TripController, modifier: Modifier = Modifier) {
    // 실시간으로 시각만 바뀐 것은 같은 목록으로 봄 (보던 카드·지도를 그대로)
    val same = shown.joinToString("/") { com.eunho.tagohub.data.RailRouter.rideKey(it).orEmpty() }
    var pv by remember(same) { mutableStateOf(0) }
    val fares by com.eunho.tagohub.data.TrainFare.known.collectAsStateWithLifecycle()
    val best = remember(shown, fares) { com.eunho.tagohub.data.TransitPick.bestTags(shown) }
    LaunchedEffect(same, pv) { shown.getOrNull(pv)?.let { t.preview(it) } }
    Column(modifier.fillMaxWidth()) {
        // 고른 경로에서 미리 알아야 할 것 (지도에 그린 그 경로. 짧은 화면에서도 보이게 카드 위에)
        val straight by t.straightNote.collectAsStateWithLifecycle()
        listOfNotNull(shown.getOrNull(pv)?.let { com.eunho.tagohub.data.TransitLive.longWait(it) }, straight)
            .forEach { WarnLine(it, Modifier.padding(horizontal = 18.dp, vertical = 2.dp)) }
        androidx.compose.foundation.lazy.LazyRow(
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            itemsIndexed(shown) { i, p ->
                val tag = when {
                    i == 0 -> sortLabel
                    best[i].isNotEmpty() -> best[i].joinToString(" · ")
                    p.legs.size == 1 -> "직통"
                    else -> "환승 ${p.legs.size - 1}회"
                }
                MiniPlanCard(p, tag, on = i == pv, index = i) { pv = i }
            }
        }
        Button(
            onClick = { shown.getOrNull(pv)?.let { t.select(it) } },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).heightIn(min = 52.dp),
            shape = CircleShape,
        ) { Text("경로 자세히", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp) }
    }
}

/** 걷기·탑승 시간 막대: 처음 보일 때 왼쪽부터 차오름 (카드가 떠오른 뒤, 디자인 개편 4단계) */
private fun Modifier.barFill(index: Int): Modifier = this.composed {
    val reduce = com.eunho.tagohub.ui.common.rememberReduceMotion()
    val fill = remember { androidx.compose.animation.core.Animatable(if (reduce) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (fill.value < 1f) {
            kotlinx.coroutines.delay(120L + index.coerceAtMost(8) * 40L)
            fill.animateTo(1f, androidx.compose.animation.core.tween(600, easing = androidx.compose.animation.core.CubicBezierEasing(0.22f, 1f, 0.36f, 1f)))
        }
    }
    graphicsLayer { scaleX = fill.value; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0.5f) }
}

/** 옆으로 넘기는 작은 경로 카드: 어떤 경로인지, 큰 분, 요금·환승, 걷기·탑승 막대, 노선 알약 */
@Composable
private fun MiniPlanCard(p: TripPlan, tag: String, on: Boolean, index: Int = 0, onClick: () -> Unit) {
    val variant = MaterialTheme.colorScheme.onSurfaceVariant
    // 고른 카드 테두리는 바로 바뀌지 않고 색·굵기가 부드럽게 옮겨 감
    val bw by androidx.compose.animation.core.animateDpAsState(if (on) 2.dp else 1.dp, label = "pbw")
    val bc by androidx.compose.animation.animateColorAsState(if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, label = "pbc")
    val press = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        border = androidx.compose.foundation.BorderStroke(bw, bc),
        interactionSource = press,
        modifier = Modifier.width(250.dp).riseIn(index.coerceAtMost(6)).pressScale(press),
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            com.eunho.tagohub.ui.common.FitText(tag, color = if (on) MaterialTheme.colorScheme.primary else variant, maxSizeSp = 12f, minSizeSp = 9f, fontWeight = FontWeight.ExtraBold)
            Row(verticalAlignment = Alignment.Bottom) {
                Text("${p.minutes}", fontSize = 32.sp, lineHeight = 36.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.6).sp)
                Text("분", Modifier.padding(start = 2.dp, bottom = 4.dp), fontSize = 15.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                com.eunho.tagohub.ui.common.FitText(
                    listOfNotNull(if (p.legs.size == 1) "직통" else "환승 ${p.legs.size - 1}회", costText(p)).joinToString(" · "),
                    Modifier.padding(bottom = 5.dp), color = variant, maxSizeSp = 12f, minSizeSp = 9f,
                )
            }
            PlanSpan(p)
            BasisRow(p, "도보 ${p.walkMinutes}분", Modifier.padding(top = 2.dp))
            Spacer(Modifier.height(8.dp))
            val walkStart = (p.walkStartM / com.eunho.tagohub.data.TripPlanner.WALK_M_PER_MIN).coerceAtLeast(1.0)
            val walkEnd = (p.walkEndM / com.eunho.tagohub.data.TripPlanner.WALK_M_PER_MIN).coerceAtLeast(1.0)
            Row(Modifier.fillMaxWidth().height(22.dp).barFill(index).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant)) {
                Box(Modifier.weight(walkStart.toFloat()).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    Text("${kotlin.math.ceil(walkStart).toInt()}분", fontSize = 10.sp, color = variant, maxLines = 1)
                }
                p.legs.forEachIndexed { i, leg ->
                    val ride = com.eunho.tagohub.data.TripPlanner.rideMinutes(leg).coerceAtLeast(2.0)
                    Box(Modifier.weight(ride.toFloat() * 1.6f).fillMaxHeight().clip(CircleShape).background(legColor(leg, i)), contentAlignment = Alignment.Center) {
                        Text("${kotlin.math.ceil(ride).toInt()}분", fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, color = Color.White, maxLines = 1)
                    }
                }
                Box(Modifier.weight(walkEnd.toFloat()).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    Text("${kotlin.math.ceil(walkEnd).toInt()}분", fontSize = 10.sp, color = variant, maxLines = 1)
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                p.legs.take(3).forEachIndexed { i, leg -> Pill(leg.routeNo, legColor(leg, i)) }
                if (p.legs.size > 3) Text("+${p.legs.size - 3}", fontSize = 12.sp, color = variant)
            }
        }
    }
}

/** 대중교통 결과 종류 필터 */
private enum class PlanKind(val label: String) {
    All("전체"), Bus("버스"), Subway("지하철"), Train("기차"), Coach("시외·고속");

    fun matches(p: TripPlan): Boolean = when (this) {
        All -> true
        Bus -> p.legs.none { it.station }
        Subway -> p.legs.any { it.subway }
        Train -> p.legs.any { it.train }
        Coach -> p.legs.any { it.intercity }
    }
}

/** 정렬 기준 시트: 하나 고르면 바로 적용하고, 「완료」로 닫음 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PlanSortSheet(current: PlanSort, onPick: (PlanSort) -> Unit, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.padding(bottom = 20.dp)) {
            Text("정렬 기준", Modifier.fillMaxWidth().padding(vertical = 8.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold)
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            PlanSort.entries.forEach { s ->
                val on = s == current
                Row(Modifier.fillMaxWidth().clickable { onPick(s) }.padding(horizontal = 20.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(s.label + "순", fontSize = 16.sp, fontWeight = FontWeight.ExtraBold, color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
                        Text(s.desc, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (on) Icon(Icons.Filled.Check, contentDescription = "선택됨", tint = MaterialTheme.colorScheme.primary)
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
            Button(onClick = onDismiss, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).heightIn(min = 52.dp), shape = CircleShape) {
                Text("완료", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
            }
        }
    }
}

/** 경로 카드: 큰 분, 오는 시각 범위, 걷기·탑승 시간 막대, 요약. 한 장씩 둥근 카드 */
@Composable
private fun PlanCard(p: TripPlan, tag: String? = null, index: Int = 0, onClick: () -> Unit) {
    val variant = MaterialTheme.colorScheme.onSurfaceVariant
    val now by liveClock(p)
    val clock = remember { java.time.format.DateTimeFormatter.ofPattern("a h:mm", java.util.Locale.KOREAN) }
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface,
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        // 카드는 차례로 떠오름 (디자인 개편 4단계, 웹 길찾기 목록과 같음)
        modifier = Modifier.fillMaxWidth().riseIn(index.coerceAtMost(8)).padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
    Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f)) {
                if (tag != null) Text(tag, fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.primary)
                Row(verticalAlignment = Alignment.Bottom) {
                    Text("${p.minutes}", fontSize = 32.sp, lineHeight = 36.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.6).sp)
                    Text("분", Modifier.padding(start = 2.dp, bottom = 4.dp), fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                val now = java.time.LocalTime.now()
                val about = if (com.eunho.tagohub.data.TransitPick.rangeOf(p) != null) "쯤" else ""
                if (p.leaveAt == null && p.t0 == null) Text("${now.format(clock)} – ${now.plusMinutes(p.minutes.toLong()).format(clock)}$about", style = MaterialTheme.typography.bodySmall, color = variant)
                Text(listOfNotNull(if (p.legs.size == 1) "직통" else "환승 ${p.legs.size - 1}회", costText(p)).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = if (p.legs.size == 1) ModeColor.BusText else variant, fontWeight = FontWeight.Bold)
            }
        }
        PlanSpan(p, Modifier.padding(top = 2.dp))
        BasisRow(p, "도보 ${p.walkMinutes}분", Modifier.padding(top = 4.dp))
        Spacer(Modifier.height(10.dp))
        // 걷기(회색) · 탑승(노선 색) 시간 막대
        val walkStart = (p.walkStartM / com.eunho.tagohub.data.TripPlanner.WALK_M_PER_MIN).coerceAtLeast(1.0)
        val walkEnd = (p.walkEndM / com.eunho.tagohub.data.TripPlanner.WALK_M_PER_MIN).coerceAtLeast(1.0)
        Row(Modifier.fillMaxWidth().height(24.dp).barFill(index).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant)) {
            Box(Modifier.weight(walkStart.toFloat()).fillMaxHeight(), contentAlignment = Alignment.Center) {
                Text("${kotlin.math.ceil(walkStart).toInt()}분", fontSize = 11.sp, color = variant, maxLines = 1)
            }
            p.legs.forEachIndexed { i, leg ->
                val ride = com.eunho.tagohub.data.TripPlanner.rideMinutes(leg).coerceAtLeast(2.0)
                Box(Modifier.weight(ride.toFloat() * 1.6f).fillMaxHeight().clip(CircleShape).background(legColor(leg, i)), contentAlignment = Alignment.Center) {
                    Text("${kotlin.math.ceil(ride).toInt()}분", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, color = Color.White, maxLines = 1)
                }
            }
            Box(Modifier.weight(walkEnd.toFloat()).fillMaxHeight(), contentAlignment = Alignment.Center) {
                Text("${kotlin.math.ceil(walkEnd).toInt()}분", fontSize = 11.sp, color = variant, maxLines = 1)
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Icons.AutoMirrored.Filled.DirectionsWalk, contentDescription = "걷기", tint = variant, modifier = Modifier.size(16.dp))
            p.legs.forEachIndexed { i, leg ->
                if (i > 0) Text("›", color = variant)
                if (!leg.subway) {
                    Icon(
                        if (leg.train) Icons.Filled.Train else if (leg.intercity) androidx.compose.material.icons.Icons.Filled.AirportShuttle else Icons.Filled.DirectionsBus,
                        contentDescription = if (leg.train) "기차" else if (leg.intercity) "시외·고속버스" else "시내버스",
                        tint = variant, modifier = Modifier.size(16.dp),
                    )
                }
                Pill(leg.routeNo, legColor(leg, i))
            }
            Text("›", color = variant)
            Icon(Icons.AutoMirrored.Filled.DirectionsWalk, contentDescription = "걷기", tint = variant, modifier = Modifier.size(16.dp))
        }
        Spacer(Modifier.height(4.dp))
        val parts = listOfNotNull(
            "${p.origin.name} 승차",
            p.legs.drop(1).takeIf { it.isNotEmpty() }?.joinToString(", ") { it.boardName }?.let { "$it 환승" },
            (if (p.stops > 0) "${p.stops}정류장" else "") + if (p.rideMeters > 0) " (${"%.1f".format(p.rideMeters / 1000)}km)" else "",
            p.legs.firstOrNull()?.let { l -> com.eunho.tagohub.data.TransitLive.legWaitText(l, now)?.let { (if (l.train) l.routeNo + " " else if (l.subway) "첫 열차 " else "첫 버스 ") + it } },
            // 버스·지하철로 역에 가는 경로도 기차 출발 시각을 바로 보이게
            p.legs.firstOrNull { it.train }?.takeIf { it !== p.legs.first() }?.let { l -> com.eunho.tagohub.data.TransitLive.legWaitText(l)?.let { l.routeNo + " " + it } },
            
            p.source,
        ).filter { it.isNotBlank() }
        Text(parts.joinToString("   "), style = MaterialTheme.typography.bodySmall, color = variant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        com.eunho.tagohub.data.TransitLive.longWait(p)?.let { WarnLine(it, Modifier.padding(top = 4.dp)) }
    }
    }
}

/** 실시간 도착이 있는 경로면 10초마다 바뀌는 지금 시각 (지난 만큼 줄여 보여 주려고) */
@Composable
private fun liveClock(p: TripPlan): androidx.compose.runtime.State<Long> {
    val on = p.legs.any { it.live != null }
    return produceState(System.currentTimeMillis(), p) {
        value = System.currentTimeMillis()
        while (on) { delay(10_000); value = System.currentTimeMillis() }
    }
}

/** 언제 나가 언제 닿는지: "08:12 출발 → 08:57 도착" (고른 시각, 지금 출발이면 찾은 때부터) */
@Composable
private fun PlanSpan(p: TripPlan, modifier: Modifier = Modifier) {
    val leave = p.leaveAt ?: p.t0 ?: return
    Text(com.eunho.tagohub.data.TripWhen.spanText(leave, leave + p.minutes * 60_000L, com.eunho.tagohub.data.TransitPick.basisOf(p) != com.eunho.tagohub.data.TransitPick.Basis.Sched), modifier,
        style = MaterialTheme.typography.bodyMedium.merge(Tnum), fontWeight = FontWeight.Bold)
}

/** 공공 자료 길찾기 요금은 어림 (TransitFare, 교통카드 성인) */
private fun isPublicFare(p: TripPlan) = p.source?.startsWith("공공") == true
private fun fareText(p: TripPlan, won: Int) = (if (isPublicFare(p)) "약 " else "") + "%,d".format(won) + "원"

/** 요금 글. 기차 어른 일반실·고속·시외버스(가장 싼 등급) 표 값을 더하고, 버스·지하철 요금만 모르면 표 값만 (웹 trainfare.js fareText 와 같음) */
@Composable
private fun costText(p: TripPlan, long: Boolean = false): String {
    val fares by com.eunho.tagohub.data.TrainFare.known.collectAsStateWithLifecycle()
    val c = com.eunho.tagohub.data.TrainFare.cost(p, fares)
    val all = c.all; val ticket = c.ticket
    fun won(n: Int) = "%,d원".format(n)
    if (ticket == null) return if (all == null) "요금 모름" else if (long) "요금 ${fareText(p, all)}" + (if (isPublicFare(p)) " (교통카드 성인)" else "") else fareText(p, all)
    val parts = listOfNotNull(c.rail?.takeIf { it > 0 }?.let { "기차 어른 일반실 ${won(it)}" }, c.coach?.takeIf { it > 0 }?.let { "고속·시외버스 ${won(it)}부터" }).joinToString(" + ")
    if (all == null) return if (long) "$parts (버스·지하철 요금은 모름)" else "표만 ${fareText(p, ticket)}"
    return if (long) "요금 ${fareText(p, all)} ($parts${if (all > ticket) " + 교통카드" else ""})" else fareText(p, all)
}

/** 무엇으로 맞춘 시간인지 (실시간·시간표·어림) + 어림이면 시간 범위 (웹 길찾기의 basisrow 와 같음) */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BasisRow(p: TripPlan, extra: String?, modifier: Modifier = Modifier) {
    val basis = com.eunho.tagohub.data.TransitPick.basisOf(p)
    val dark = com.eunho.tagohub.ui.theme.LocalDarkTheme.current
    val color = when (basis) {
        com.eunho.tagohub.data.TransitPick.Basis.Live -> if (dark) Color(0xFF7DD3A0) else Color(0xFF1B7A43)
        com.eunho.tagohub.data.TransitPick.Basis.Sched -> if (dark) Color(0xFFA9C4FF) else Color(0xFF2F4F8F)
        else -> if (dark) Color(0xFFF2C46D) else Color(0xFF8A5300)
    }
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(basis.label, Modifier.background(color.copy(alpha = 0.14f), CircleShape).padding(horizontal = 8.dp, vertical = 2.dp), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = color)
        listOfNotNull(extra, com.eunho.tagohub.data.TransitPick.rangeText(p)?.let { "$it 걸릴 수 있어요" }).forEach {
            Text(it, Modifier.padding(vertical = 2.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** 경로에서 미리 알아야 할 것 (오래 기다리는 환승, 직선으로 어림한 길) */
@Composable
private fun WarnLine(text: String, modifier: Modifier = Modifier) {
    Text("⚠ $text", modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
}

@Composable
private fun PlanDetail(t: TripController, p: TripPlan) {
    val now by liveClock(p)
    val clocks = remember(p) { com.eunho.tagohub.data.TransitLive.clocks(p) }
    // 걷는 구간마다 그 길 (탈것 번호 → 선)
    val walks = remember(p) { com.eunho.tagohub.data.TransitLive.walkSlots(p)?.zip(p.walkPaths.orEmpty())?.toMap().orEmpty() }
    val origin by t.origin.collectAsStateWithLifecycle()
    val dest by t.dest.collectAsStateWithLifecycle()
    val straight by t.straightNote.collectAsStateWithLifecycle()
    val missedNow by t.missedNow.collectAsStateWithLifecycle()
    val lateChanged by t.lateChanged.collectAsStateWithLifecycle()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 16.dp)) {
        item {
            Text(
                "약 ${p.minutes}분   " + (if (p.stops > 0) "${p.stops}정류장   " else "") + "도보 ${p.walkMinutes}분" +
                    "   " + costText(p, long = true),
                Modifier.padding(16.dp),
                style = MaterialTheme.typography.titleMedium.merge(Tnum),
                fontWeight = FontWeight.Bold,
            )
        }
        item {
            Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) {
                PlanSpan(p, Modifier.padding(bottom = 4.dp))
                // 주말·공휴일인데 평일 시간표밖에 없는 역 (웹과 같은 글, TransitRouter 가 출처 글에 적음)
                if (p.source?.contains(com.eunho.tagohub.data.TransitRouter.WEEKDAY_NOTE) == true) {
                    Text("⚠ 이 지하철역은 평일 시간표밖에 없어 평일 시각으로 맞췄어요. 주말·공휴일에는 다를 수 있으니 막차를 꼭 확인하세요", Modifier.padding(bottom = 4.dp),
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
                BasisRow(p, null)
                Text(com.eunho.tagohub.data.TransitPick.basisOf(p).help + " 길이 막히면 더 걸려요.", Modifier.padding(top = 2.dp),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (missedNow || lateChanged) item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                WarnLine(if (missedNow) "이 경로로는 지금 탈 수 있는 차가 없어요" else "열차 지연이 바뀌었어요", Modifier.weight(1f))
                TextButton(onClick = { t.plan() }) { Text("다시 찾기") }
            }
        }
        item { MyTripRow(t, p, usable = !missedNow) }
        if (p.legs.any { it.train }) item {
            Text(com.eunho.tagohub.data.TransitLive.trainNote(p),
                Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        listOfNotNull(com.eunho.tagohub.data.TransitLive.coachNote(p, com.eunho.tagohub.data.Holidays.scheduleDay(java.time.Instant.ofEpochMilli(p.leaveAt ?: now).atZone(java.time.ZoneId.of("Asia/Seoul")).toLocalDate()).value > 5),
            com.eunho.tagohub.data.TransitLive.longWait(p), com.eunho.tagohub.data.TransitLive.tightWait(p), straight).forEach { item { WarnLine(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) } }
        item { BrokenLifts(p.legs) }
        item {
            val first = p.legs.first()
            WalkStep("${origin?.name ?: "출발지"}에서 걷기", "${p.origin.name}${if (first.train) "역" else if (first.subway) "역" else " 정류장"}까지", p.walkStartM, first.walkBeforeSec, null, first.exitIn, walks[0])
        }
        p.legs.forEachIndexed { i, leg ->
            val color = legColor(leg, i)
            val prev = p.legs.getOrNull(i - 1)
            if (prev != null && (leg.walkBeforeSec > 0 || prev.alightName != leg.boardName && (p.transferWalkM > 0 || leg.subway != prev.subway || leg.train != prev.train))) {
                item {
                    WalkStep("환승: 걸어서 갈아타기", "${prev.alightName} → ${leg.boardName}", leg.walkBeforeSec * com.eunho.tagohub.data.TransitRouter.WALK_MPS, leg.walkBeforeSec, prev.exitOut, leg.exitIn,
                        walks[i].takeIf { !com.eunho.tagohub.data.TransitLive.inStation(p, i) })
                }
            }
            item {
                val wait = com.eunho.tagohub.data.TransitLive.legWaitText(leg, now) ?: if (p.leaveAt != null) "출발 전에 도착 정보를 확인해 주세요" else "지금 오는 ${if (leg.station) "열차" else "버스"} 정보가 없어요"
                StepRow(if (leg.train) Icons.Filled.Train else if (leg.subway) Icons.Filled.DirectionsSubway else if (leg.intercity) androidx.compose.material.icons.Icons.Filled.AirportShuttle else Icons.Filled.DirectionsBus, color,
                    (if (i == 0) "" else "환승  ") + (if (leg.station) "${leg.routeNo}${leg.trainDest?.let { " ($it 행)" }.orEmpty()} 탑승  ${leg.boardName}역" else "${(listOf(leg.routeNo) + leg.alternatives).joinToString(" · ")}${if (leg.intercity) "" else if (leg.vehicleType == "공항") "번 공항버스" else "번 시내버스"} 탑승  ${leg.boardName}") +
                        (if (i == 1) p.transferRemark?.let { " ($it)" }.orEmpty() else ""),
                    wait, highlight = leg.live != null, lead = com.eunho.tagohub.data.SubRide.wayText(leg))
            }
            item {
                val ride = "약 ${(leg.rideSec + 59) / 60}분".takeIf { leg.rideSec > 0 }
                StepRow(Icons.Filled.Place, color,
                    listOfNotNull(if (leg.stops > 0) "${leg.stops}${if (leg.station) "개 역" else "정거장"} 이동" else if (leg.meters > 0) "약 ${"%.1f".format(leg.meters / 1000)}km 이동" else "이동", ride).joinToString(" · "),
                    "${leg.alightName}${if (leg.station) "역" else ""} 하차" + clocks?.getOrNull(i)?.let { (a, b) -> " · ${com.eunho.tagohub.data.TripWhen.clock(a)}쯤 타서 ${com.eunho.tagohub.data.TripWhen.clock(b)}쯤 내려요" }.orEmpty())
            }
            if (leg.pathNames.size > 2) item {
                StepMore("지나는 ${if (leg.station) "역" else "정류장"} ${leg.pathNames.size - 1}곳", leg.pathNames.drop(1).let { l -> l.mapIndexed { n, s -> s + if (n == l.lastIndex) " (내리는 곳)" else "" } }, "$i|${leg.routeId}")
            }
            if (leg.subway) item { SubwayChange(leg, p.legs.getOrNull(i + 1), color) }
            item {
                // 내릴 곳 좌표: 구간이 직접 주거나, 없으면 정류장 DB 에서
                val alight = remember(leg.routeId, leg.alightStopId, leg.alightName) {
                    val la = leg.alightLat
                    val ln = leg.alightLng
                    // 탄 곳~내릴 곳 정류장 (앱 정류장 자료에 노선 순번이 있을 때만: 남은 정거장·진행 막대)
                    val legStops = if (leg.station || leg.fromSeq >= leg.toSeq) emptyList() else runCatching {
                        com.eunho.tagohub.data.StopDb.peek()?.routeStops(leg.routeId).orEmpty()
                            .filter { it.ord in leg.fromSeq..leg.toSeq && it.lat != null && it.lng != null }
                            .map { com.eunho.tagohub.data.LatLng(it.lat!!, it.lng!!) }
                    }.getOrDefault(emptyList())
                    if (la != null && ln != null) com.eunho.tagohub.guidance.AlightAlert.Target(leg.alightName, la, ln, leg.station, leg.routeNo, legStops)
                    else com.eunho.tagohub.data.StopDb.peek()?.byId(leg.alightStopId)?.let { s ->
                        if (s.lat != null && s.lng != null) com.eunho.tagohub.guidance.AlightAlert.Target(leg.alightName, s.lat!!, s.lng!!, leg.subway, leg.routeNo, legStops) else null
                    }
                }
                alight?.let { AlightButton(it, Modifier.padding(start = 58.dp, bottom = 6.dp)) }
            }
        }
        item {
            val last = p.legs.last()
            WalkStep("${p.dest.name}에서 걷기", "${dest?.name ?: "도착지"}까지", p.walkEndM, (p.walkEndM / com.eunho.tagohub.data.TransitRouter.WALK_MPS).toInt(), last.exitOut, null, walks[p.legs.size])
        }
    }
}

/** 걷는 구간: 어디까지·얼마나, 몇 번 출구, 어느 쪽으로 가는지 (꺾는 곳이 많으면 눌러서 펼침) */
@Composable
private fun WalkStep(title: String, to: String, meters: Double, sec: Int, exitOut: String?, exitIn: String?, path: List<com.eunho.tagohub.data.LatLng>?) {
    val sub = com.eunho.tagohub.data.SubRide
    // 두 점만 이은 어림 선이면 방향을 말하지 않음
    val turns = remember(path) { path?.takeIf { it.size > 2 }?.let { sub.walkGuide(it) }.orEmpty().map(sub::guideText) }
    StepRow(Icons.AutoMirrored.Filled.DirectionsWalk, MaterialTheme.colorScheme.onSurfaceVariant, title,
        listOfNotNull("$to · ${sub.distText(meters)} · 약 ${maxOf(1, (sec + 59) / 60)}분", turns.take(2).joinToString(" → ").takeIf { it.isNotEmpty() }?.let { it + if (turns.size > 2) " …" else "" }).joinToString("\n"),
        lead = sub.exitText(exitOut, exitIn))
    if (turns.size > 2) StepMore("가는 길 ${turns.size}단계", turns, title)
}

/** 눌러서 펼치는 차례 목록 (가는 길, 지나는 역). [id] 가 같으면 실시간으로 다시 그려도 펼친 채로 */
@Composable
private fun StepMore(label: String, lines: List<String>, id: String) {
    var open by rememberSaveable(id) { mutableStateOf(false) }
    Column(Modifier.padding(start = 58.dp, end = 16.dp)) {
        TextButton(onClick = { open = !open }, contentPadding = PaddingValues(0.dp)) { Text("$label ${if (open) "접기" else "보기"}") }
        if (open) lines.forEachIndexed { n, t ->
            Text("${n + 1}. $t", Modifier.padding(vertical = 2.dp), style = MaterialTheme.typography.bodySmall.merge(Tnum), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** 구간 색: 지하철은 노선 색, 버스는 구간 순서 색 */
private fun legColor(leg: TripLeg, i: Int): Color = if (leg.train) Color(TripController.RAIL_COLOR) else if (leg.subway) subwayLineColor(leg.routeNo) else LegColors[i % LegColors.size]

@Composable
private fun StepRow(icon: androidx.compose.ui.graphics.vector.ImageVector, color: Color, title: String, sub: String, highlight: Boolean = false, lead: String = "") {
    // 어두운 화면에서 남색·파랑 노선 색은 글씨로 쓰면 안 보임 → 글씨만 밝게 (2호선 "n분 뒤 도착"이 흐렸음, 2026-12-30)
    val ink = if (MaterialTheme.colorScheme.background.luminance() < 0.5f) androidx.compose.ui.graphics.lerp(color, Color.White, 0.5f) else color
    Row(Modifier.padding(horizontal = 16.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .size(30.dp)
                .clip(CircleShape)
                .background(color.copy(alpha = 0.15f)),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, contentDescription = null, tint = ink, modifier = Modifier.size(18.dp)) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            if (lead.isNotEmpty()) Text(lead, style = MaterialTheme.typography.bodyMedium.merge(Tnum), fontWeight = FontWeight.Bold)
            Text(
                sub,
                style = MaterialTheme.typography.bodySmall.merge(Tnum),
                color = if (highlight) ink else MaterialTheme.colorScheme.onSurfaceVariant,
                fontWeight = if (highlight) FontWeight.Bold else FontWeight.Normal,
            )
        }
    }
}

/** 「육교 적게」를 켰으면 타고 내리는 역의 고장 난 엘리베이터 (서울교통공사) */
@Composable
private fun BrokenLifts(legs: List<com.eunho.tagohub.data.TripLeg>) {
    val on by com.eunho.tagohub.data.EasyWalk.on.collectAsStateWithLifecycle()
    val bad by produceState(emptyList<String>(), on, legs.map { it.boardName + it.alightName }) { value = if (on) com.eunho.tagohub.data.EasyWalk.brokenOn(legs) else emptyList() }
    bad.forEach { WarnLine(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
}

/** 지하철 → 지하철 갈아타기 안내: 빨리 갈아타는 칸·문, 엘리베이터 길(눌러서 펼침). 자료가 없으면 아무것도 안 그림 */
@Composable
private fun SubwayChange(leg: com.eunho.tagohub.data.TripLeg, next: com.eunho.tagohub.data.TripLeg?, color: Color) {
    val g by produceState<com.eunho.tagohub.data.SubwayTransfer.Guide?>(null, leg.pathNames, next?.pathNames) {
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.eunho.tagohub.data.SubwayTransfer.of(leg, next) }
    }
    val guide = g ?: return
    val to = next?.routeNo.orEmpty()
    Column(Modifier.padding(start = 58.dp, end = 16.dp, bottom = 6.dp)) {
        if (guide.doors.isNotEmpty()) Text("${com.eunho.tagohub.data.SubwayTransfer.doorText(guide.doors)}에서 내리면 $to 갈아타기가 빨라요",
            style = MaterialTheme.typography.bodySmall.merge(Tnum), color = color, fontWeight = FontWeight.Bold)
        if (guide.lift.isNotEmpty()) {
            var open by remember(leg.routeId, leg.alightName) { mutableStateOf(com.eunho.tagohub.data.EasyWalk.on.value) }
            TextButton(onClick = { open = !open }, contentPadding = PaddingValues(0.dp)) { Text("엘리베이터로 $to 갈아타기 ${if (open) "접기" else "보기"}") }
            if (open) guide.lift.forEachIndexed { n, t ->
                Text("${n + 1}. $t", Modifier.padding(vertical = 2.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** 시간표 버스 이름: 종류 배지 + "4000(전주대캠퍼스-전주대캠퍼스)" */
@Composable
private fun RouteTitle(r: RouteTimes, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        r.routeType?.let {
            Pill(it.removeSuffix("버스"), busRouteColor(it))
            Spacer(Modifier.width(8.dp))
        }
        val ends = listOfNotNull(r.startName, r.endName).joinToString("-")
        // 아파트 이름·방면이 길어도 두 줄·"…" 없이 한 줄에 다 보이게
        OneLineText(r.routeNo + if (ends.isNotEmpty()) "($ends)" else "", MaterialTheme.typography.bodyLarge, Modifier.weight(1f))
    }
}

/**
 * 한 줄에 다 보이는 글자: 자리가 모자라면 글자를 [minSp] 까지 줄이고, 그래도 넘치면 옆으로 천천히 흘려 끝까지 보여 줌.
 */
@Composable
private fun OneLineText(text: String, style: androidx.compose.ui.text.TextStyle, modifier: Modifier = Modifier, minSp: Float = 12f) {
    val measurer = androidx.compose.ui.text.rememberTextMeasurer()
    BoxWithConstraints(modifier) {
        val maxW = constraints.maxWidth
        val base = if (style.fontSize.isSpecified) style.fontSize.value else 16f
        val size = remember(text, maxW, base) {
            var sp = base
            while (sp > minSp && measurer.measure(text, style.copy(fontSize = sp.sp), maxLines = 1, softWrap = false).size.width > maxW) sp -= 0.5f
            sp
        }
        Text(
            text,
            Modifier.basicMarquee(iterations = Int.MAX_VALUE, initialDelayMillis = 1500),
            style = style.copy(fontSize = size.sp),
            maxLines = 1,
            softWrap = false,
        )
    }
}

/** 처음 한 번만 보이는 안내를 봤는지 */
private fun hintSeen(context: android.content.Context, key: String): Boolean =
    runCatching { context.getSharedPreferences("hints", android.content.Context.MODE_PRIVATE).getBoolean(key, false) }.getOrDefault(true)

private fun markHintSeen(context: android.content.Context, key: String) {
    runCatching { context.getSharedPreferences("hints", android.content.Context.MODE_PRIVATE).edit().putBoolean(key, true).apply() }
}

/**
 * 지난 운행 기록으로 만든 요일별 예상 시간표 (월~일). 이 폰과 다른 사용자들(중계 서버에 모은 기록)이 본 실제 도착 시각을 묶어
 * 예상(가운데 값)·가장 빠른·가장 늦은 시각을 보여 준다. 기록은 6주 지나면 지움.
 */
@Composable
private fun ObservedTimetable(routeId: String, nodeId: String, color: Color) {
    val days = java.time.DayOfWeek.entries
    var day by rememberSaveable { mutableStateOf(java.time.LocalDate.now().dayOfWeek) }
    val hits by produceState(emptyList<com.eunho.tagohub.data.ArrivalStats.Hit>(), routeId, nodeId) {
        // 이 폰의 기록을 먼저 보여주고, 서버에 모인 다른 사용자들의 기록이 오면 합침
        val local = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.eunho.tagohub.data.ArrivalLog.read(routeId) }
        value = local
        // 열어 둔 동안 15초마다 다시 (그사이 다른 사용자·이 폰이 본 도착이 더해짐). 못 받으면 보던 것 그대로
        while (true) {
            val mine = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.eunho.tagohub.data.ArrivalLog.read(routeId) }
            val remote = com.eunho.tagohub.data.SharedArrivalLog.fetch(routeId, nodeId)
            if (remote.isNotEmpty()) value = com.eunho.tagohub.data.SharedArrivalLog.merge(mine, remote)
            else if (mine.size > value.size) value = mine
            delay(STOP_TIMETABLE_REFRESH_MS)
        }
    }
    val table = remember(hits, nodeId, day) { com.eunho.tagohub.data.ArrivalLog.table(hits, nodeId, day) }
    Column(Modifier.fillMaxSize()) {
        Text(
            "타볼까 사용자들이 본 실제 도착 시각으로 만든 예상 시간표예요. 실제 상황과 다를 수 있어요.",
            Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        LazyRow(
            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(days) { k ->
                com.eunho.tagohub.ui.common.PillChip(k.getDisplayName(java.time.format.TextStyle.SHORT, java.util.Locale.KOREAN), k == day, { day = k })
            }
        }
        if (table.slots.isEmpty()) {
            Text(
                "아직 이 요일의 기록이 없어요. 이 노선이나 정류장을 열어 두면 버스가 정류장을 지날 때마다 시각이 쌓이고, 같은 요일에 여러 번 쌓일수록 정확해져요.",
                Modifier.padding(16.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            return@Column
        }
        Text(
            "기록된 날 ${table.days}일 · ${table.slots.size}회" +
                if (table.slots.any { it.days < com.eunho.tagohub.data.ArrivalStats.MIN_DAYS }) " · 흐린 시각은 하루만 기록됐어요" else "",
            Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        val clock = { m: Int -> "%02d:%02d".format(m / 60, m % 60) }
        Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)).padding(vertical = 10.dp)) {
            listOf("예상 시간표", "가장 빠른", "가장 늦은").forEach {
                Text(it, Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
            }
        }
        LazyColumn(Modifier.fillMaxSize()) {
            itemsIndexed(table.slots) { i, slot ->
                // 하루만 기록된 운행은 흐리게 (그날만 늦거나 빨랐을 수 있음, 2026-12-17)
                val once = slot.days < com.eunho.tagohub.data.ArrivalStats.MIN_DAYS
                Row(Modifier.fillMaxWidth().alpha(if (once) 0.45f else 1f).padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        if (i == 0) {
                            Text("첫", Modifier.border(1.dp, color, RoundedCornerShape(4.dp)).padding(horizontal = 4.dp), color = color, style = MaterialTheme.typography.labelSmall)
                            Spacer(Modifier.width(6.dp))
                        }
                        Text(clock(slot.expected), style = MaterialTheme.typography.titleMedium, fontWeight = if (once) FontWeight.Medium else FontWeight.ExtraBold)
                    }
                    Text(clock(slot.earliest), Modifier.weight(1f), textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(clock(slot.latest), Modifier.weight(1f), textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

/** 내 위치 단추 옆의 지금 시각, 한국 시각 (2027-01-01 사용자 "현 위치 옆에 현재시간도 나오게", 웹 .mapclock 과 같음) */
@Composable
private fun MapClock(modifier: Modifier = Modifier) {
    fun text() = java.time.LocalTime.now(java.time.ZoneId.of("Asia/Seoul")).let { "%02d:%02d".format(it.hour, it.minute) }
    // 화면을 껐다 켜면 delay 가 멈춰 있던 만큼 늦으므로 짧게 나눠 봄 (글자가 바뀔 때만 다시 그림)
    val now by produceState(text()) { while (true) { delay(minOf(60_000 - System.currentTimeMillis() % 60_000 + 20, 5_000L)); value = text() } }
    Surface(modifier, shape = RoundedCornerShape(17.dp), color = MaterialTheme.colorScheme.surface, shadowElevation = 4.dp) {
        Text(now, Modifier.padding(horizontal = 10.dp, vertical = 6.dp), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
    }
}
