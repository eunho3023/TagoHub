package com.eunho.tagohub.ui.coach

import android.graphics.drawable.BitmapDrawable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import com.eunho.tagohub.core.AppState
import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.data.CarRouter
import com.eunho.tagohub.data.CoachGroups
import com.eunho.tagohub.data.CoachPos
import com.eunho.tagohub.data.CoachTerminalGeo
import com.eunho.tagohub.data.CoachWeekday
import com.eunho.tagohub.data.Holidays
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.Place
import com.eunho.tagohub.data.Trip
import com.eunho.tagohub.ui.map.MarkerBitmaps
import com.eunho.tagohub.ui.map.VehicleArt
import com.eunho.tagohub.ui.map.VehicleLayer
import com.eunho.tagohub.ui.map.VehicleMarker
import com.eunho.tagohub.ui.map.VWorldTiles
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.CopyrightOverlay
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Polyline
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId

/** 고속·시외버스 지도를 열 구간 (터미널 ID 는 NAEK…·NAI…) */
data class CoachLeg(val express: Boolean, val dep: Place, val arr: Place)

/** 두 터미널 모두 자리를 알아야 지도에 그릴 수 있음 */
fun canMap(dep: Place?, arr: Place?): Boolean =
    dep != null && arr != null && dep.id != arr.id && CoachTerminalGeo.pointOf(dep) != null && CoachTerminalGeo.pointOf(arr) != null

private const val LIVE = 0xFFD7262E.toInt()
private const val PLAN = 0xFF8A94A6.toInt()
private const val ROAD = 0xFF2F7CF6.toInt()
private const val ROAD_2 = 0xFF7FAEF9.toInt()
/** 한 번에 물어볼 터미널 번호 짝 (한 터미널이 노선마다 다른 번호를 씀: 센트럴시티 2 × 전주 5) */
private const val MAX_PAIRS = 12
/** 어느 짝이 맞는지 모를 때: 버스가 있던 짝만 이어 묻고, 이 번째마다 모두 다시 */
private const val ALL_EVERY = 10
/** 못 받은 짝은 지난 자료를 이만큼(분) 이어 씀 */
private const val KEEP_MIN = 90
/** 자동차 길이 직선보다 이만큼 길면 (배로만 가는 곳 등) 길로 보지 않음 */
private const val FAR_X = 2.2
private val KST: ZoneId = ZoneId.of("Asia/Seoul")

/**
 * 고속·시외버스가 지금 어디쯤인지 (웹 site/js/coachmap.js 와 같음). 자리 셈은 [CoachPos].
 * 터미널 자리와 길은 이 폰 안에서만 쓰고 서버에는 터미널 번호만 보냄.
 */
@Composable
fun CoachMapDialog(leg: CoachLeg, onClose: () -> Unit) {
    val repo = Graph.repo
    var trips by remember(leg) { mutableStateOf<List<Trip>?>(null) }
    var tripsFailed by remember(leg) { mutableStateOf(false) }
    var lines by remember(leg) { mutableStateOf<List<CoachPos.Line>?>(null) }
    var road by remember(leg) { mutableStateOf(false) }
    var driveMin by remember(leg) { mutableStateOf(0.0) }
    var places by remember(leg) { mutableStateOf<Map<String, List<LatLng>>>(emptyMap()) }
    var live by remember(leg) { mutableStateOf<CoachPos.Live?>(null) }
    var liveFail by remember(leg) { mutableStateOf(false) }
    var tried by remember(leg) { mutableStateOf(false) }
    var now by remember(leg) { mutableLongStateOf(System.currentTimeMillis()) }
    var selected by remember(leg) { mutableStateOf<String?>(null) }

    // 오늘 시간표: 못 받으면 1분마다 다시, 자정이 지나면 새로
    LaunchedEffect(leg) {
        var day: LocalDate? = null
        while (true) {
            AppState.awaitForeground()
            val today = LocalDate.now(KST)
            if (day != today || tripsFailed || trips?.firstOrNull()?.missed == true) {
                val got = if (leg.express) repo.expTrips(leg.dep.id, leg.arr.id, today, null, leg.dep.name, leg.arr.name) else repo.suburbTrips(leg.dep.id, leg.arr.id, today, null, leg.dep.name, leg.arr.name)
                // 다시 받아도 못 받아 같은 평일 시간표면 그대로 둠 (버스 고른 것이 풀리지 않게)
                val same = day == today && got is TagoResult.Success && got.data.firstOrNull()?.missed == true && trips?.firstOrNull()?.missed == true
                if (same) Unit else if (got is TagoResult.Success) { trips = got.data; tripsFailed = false } else { if (day != today) trips = emptyList(); tripsFailed = true }
                day = today
            }
            AppState.pause(60_000)
        }
    }
    var vias by remember(leg) { mutableStateOf<List<CoachWeekday.Spot>>(emptyList()) }
    // 두 터미널 사이 길 (못 찾으면 곧은 선으로 두고, 두 번 더 찾아봄)
    LaunchedEffect(leg) {
        val a = CoachTerminalGeo.pointOf(leg.dep)?.let { LatLng(it.first, it.second) } ?: return@LaunchedEffect
        val b = CoachTerminalGeo.pointOf(leg.arr)?.let { LatLng(it.first, it.second) } ?: return@LaunchedEffect
        if (leg.express) places = withContext(Dispatchers.IO) { CoachPos.places() }
        // 버스가 실제로 서는 곳을 차례로 거치는 길 (승용차에 빠른 길로만 그리면 전주→센트럴시티가 호남제일문을 비켜 갔음, 2026-12-27)
        vias = withContext(Dispatchers.IO) { CoachWeekday.db()?.let { CoachWeekday.vias(it, if (leg.express) repo.expTerminalIds(leg.dep.id) else listOf(leg.dep.id), if (leg.express) repo.expTerminalIds(leg.arr.id) else listOf(leg.arr.id)) }.orEmpty() }
        for (tryNo in 0..2) {
            val way = withContext(Dispatchers.Default) {
                (if (vias.isEmpty()) null else CoachPos.roadVia(a, b, vias, ::driveLeg))
                    ?: driveLeg(a, b, false, false)?.takeIf { it.pts.size > 1 && it.m <= CarRouter.dist(a, b) * FAR_X }?.let { CoachPos.Way(it.pts, it.sec) }
            }
            road = way != null
            driveMin = (way?.sec ?: 0) / 60.0
            lines = withContext(Dispatchers.Default) { listOf(CoachPos.measure(way?.pts ?: listOf(a, b))) }
            if (road) break
            AppState.pause(30_000)
            AppState.awaitForeground()
        }
    }
    LaunchedEffect(leg) {
        if (!leg.express) return@LaunchedEffect
        val a = CoachTerminalGeo.pointOf(leg.dep)?.let { LatLng(it.first, it.second) } ?: return@LaunchedEffect
        val b = CoachTerminalGeo.pointOf(leg.arr)?.let { LatLng(it.first, it.second) } ?: return@LaunchedEffect
        snapshotFlow { trips != null && lines != null }.first { it }
        // 같은 이름 터미널이 번호가 여럿이면: 오늘 편이 있는 짝만, 없으면 모든 짝
        val own = trips.orEmpty().filter { it.note == null }.mapNotNull { t -> t.depId?.let { d -> t.arrId?.let { d to it } } }.distinct().take(MAX_PAIRS)
        val known = own.isNotEmpty()
        val all = own.ifEmpty { CoachGroups.pairs(repo.expTerminalIds(leg.dep.id), repo.expTerminalIds(leg.arr.id), MAX_PAIRS) }
        var asked = false
        var round = 0
        val kept = HashMap<Pair<String, String>, CoachPos.Live>()
        while (true) {
            AppState.awaitForeground()
            val hit = all.filter { kept[it]?.snap != null }
            val pairs = if (known || hit.isEmpty() || round++ % ALL_EVERY == 0) all else hit
            val res = coroutineScope { pairs.map { (d, e) -> async { repo.expArrivals(d.takeLast(3), e.takeLast(3)) } }.awaitAll() }
            tried = true
            liveFail = res.none { it is TagoResult.Success }
            now = System.currentTimeMillis()
            // 못 받은 짝은 지난 것을 이어 씀 (그 짝의 버스만 사라졌다 나타나지 않게)
            res.forEachIndexed { i, r -> if (r is TagoResult.Success) kept[pairs[i]] = CoachPos.readLive(r.data) }
            kept.values.removeAll { l -> l.snap != null && CoachPos.kstMin(now) - l.snap > KEEP_MIN }
            live = if (kept.isEmpty()) null else CoachPos.join(kept.values.toList())
            // 우리가 찾은 길 밖으로 다니는 버스가 있으면 그쪽 길도 하나 더
            val first = lines?.firstOrNull()
            val buses = live?.buses
            if (!asked && road && first != null && buses != null) {
                val second = withContext(Dispatchers.Default) {
                    CoachPos.otherWay(buses, places, first)?.let { via ->
                        asked = true
                        quietly {
                            // 그 지점까지 가는 길을 못 찾아 건너뛰었으면 그리지 않음
                            CoachPos.roadVia(a, b, CoachPos.wayStops(vias, via, first), ::driveLeg)?.let { CoachPos.measure(it.pts) }
                                ?.takeIf { it.len <= first.len * 1.5 && CoachPos.nearestOn(it, via).d <= CoachPos.ON_LINE_M }
                        }
                    }
                }
                if (second != null) lines = listOf(first, second)
            }
            AppState.pause(60_000)
        }
    }
    LaunchedEffect(leg) { while (true) { AppState.awaitForeground(); now = System.currentTimeMillis(); AppState.pause(20_000) } }

    val weekday = trips?.firstOrNull()?.note != null
    // 시간표를 댈 날(어제·오늘): 평일 기준표뿐이면 평일에만 (쉬는 날에는 다니지 않는 편이 많음)
    val days = remember(trips) {
        listOf(-1, 0).filter { k -> !weekday || Holidays.scheduleDay(LocalDate.now(KST).plusDays(k.toLong())).let { it != DayOfWeek.SATURDAY && it != DayOfWeek.SUNDAY } }
    }
    val plans = remember(trips) {
        trips.orEmpty().mapNotNull { t ->
            val d = t.dep ?: return@mapNotNull null
            val depMin = d.hour * 60 + d.minute
            CoachPos.Plan(depMin, t.arr?.let { depMin + java.time.Duration.between(d, it).toMinutes().toInt() }?.let { if (it < depMin) it + 1440 else it }, if (weekday) "" else t.kind)
        }
    }
    val list = remember(lines, live, plans, days, places, now) {
        lines?.let { l ->
            val seen = HashMap<String, Int>()
            CoachPos.buses(live, plans, l, places, now, driveMin, days).map { p ->
                val k = "${p.bus.dep}|${p.bus.grade}|${p.bus.corp}"
                val n = seen.merge(k, 1, Int::plus)
                "$k|$n" to p
            }
        }
    }

    // 둘째 길은 그 길로 간 버스가 지금 있을 때만 (까닭 없이 길이 둘로 보이지 않게)
    val both = list.orEmpty().any { it.second.way == 1 }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // 밝은 화면에서는 시계·배터리 글씨를 어둡게 (이 창은 따로라 앱 테마의 설정이 닿지 않음)
        val dark = LocalDarkTheme.current
        val view = LocalView.current
        SideEffect {
            (view.parent as? DialogWindowProvider)?.window?.let { w -> WindowCompat.getInsetsController(w, view).run { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark } }
        }
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.fillMaxSize().safeDrawingPadding()) {
                Row(Modifier.fillMaxWidth().padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "뒤로") }
                    Column(Modifier.weight(1f)) {
                        Text("버스 위치", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold)
                        Text("${leg.dep.name} → ${leg.arr.name}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Box(Modifier.fillMaxWidth().weight(1f).clipToBounds()) {
                    CoachMapView(leg, lines, both, road, list.orEmpty(), selected, live?.snap) { selected = if (selected == it) null else it }
                }
                LazyColumn(Modifier.fillMaxWidth().weight(1f)) {
                    item {
                        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                            notes(leg, live, liveFail, tried, trips, tripsFailed, weekday, 0 in days, road, lines != null, list?.size, both, now, planOnly = list.orEmpty().all { it.second.how == CoachPos.How.Plan }).forEach {
                                Text(it, Modifier.padding(vertical = 3.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                    itemsIndexed(list.orEmpty(), key = { _, x -> x.first }) { _, (id, p) ->
                        Row(
                            Modifier.fillMaxWidth()
                                .background(if (id == selected) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface)
                                .clickable { selected = if (selected == id) null else id }
                                .padding(horizontal = 16.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                                Text("${CoachPos.clock(p.bus.dep)} 출발" + if (p.bus.grade.isNotEmpty()) " · ${p.bus.grade}" else "", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold)
                                Text(CoachPos.where(p, live?.snap), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text((if (p.how == CoachPos.How.Plan) "약 " else "") + "${CoachPos.clock(p.bus.arr)} 도착" + if (p.how == CoachPos.How.Plan) "" else " 예정", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                Text("약 ${Fmt.minutes(p.left)} 남음", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
            }
        }
    }
}

private suspend fun driveLeg(p: LatLng, q: LatLng, fromRest: Boolean, toRest: Boolean): CoachPos.Leg? =
    quietly { CarRouter.coach(p, q, fromRest, toRest) }?.let { CoachPos.Leg(it.points, it.distanceMeters, it.durationSeconds) }

/** 안 되면 null (화면을 닫아 그만둔 것은 그대로 그만둠) */
private suspend fun <T> quietly(run: suspend () -> T?): T? = try { run() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { null }

private fun notes(
    leg: CoachLeg, live: CoachPos.Live?, liveFail: Boolean, tried: Boolean, trips: List<Trip>?, tripsFailed: Boolean,
    weekday: Boolean, drawn: Boolean, road: Boolean, ready: Boolean, count: Int?, both: Boolean, now: Long, planOnly: Boolean,
): List<String> = buildList {
    if (trips == null || !ready) { add("시간표와 길을 불러오는 중..."); return@buildList }
    val snap = live?.snap
    if (!leg.express) add("시외버스는 실시간 위치가 공개되지 않아, 시간표의 출발·도착 시각으로 어림한 자리예요. 막히면 실제와 많이 다를 수 있어요.")
    else if (snap != null) {
        val old = (CoachPos.kstMin(now) - snap).toInt().coerceAtLeast(0)
        add("국토교통부 자료 ${CoachPos.clock(snap)} 기준${if (old > 3) " (${Fmt.minutes(old)} 전)" else ""}이에요. GPS 가 아니라 지나간 나들목·다리 이름과 도착 예정 시각으로 어림한 자리라 몇 km 다를 수 있어요.")
    } else if (liveFail) add("실시간 위치를 받지 못해 시간표로 어림한 자리를 보여 드려요.")
    else if (tried) add("지금 이 노선의 실시간 자료가 없어 시간표로 어림한 자리를 보여 드려요.")
    else add("실시간 위치를 받는 중...")
    if (tripsFailed) add("오늘 시간표를 받지 못했어요.")
    else if (weekday) add(if (drawn) "${if (trips.first().missed) "오늘 시간표를 받지 못해" else "오늘 시간표가 없어"} ${CoachWeekday.SOURCE} 시간표로 그렸어요. 지금은 없어지거나 바뀐 편일 수 있어요." else "${if (trips.first().missed) "오늘 시간표를 받지 못했고" else "오늘 시간표가 없고"} 가진 것은 ${CoachWeekday.SOURCE} 시간표뿐이라, 쉬는 날에는 그리지 않아요.")
    if (!road) add("찻길을 찾지 못해 곧은 선 위에 그렸어요.")
    if (both) add("옅은 선은 다른 길로 간 버스가 달리는 길이에요.")
    // 쉬는 날이라 안 그린 것은 "없다"고 하지 않음
    if (count == null || count == 0) { if ((!leg.express || tried) && !(weekday && !drawn)) add("지금 달리고 있는 버스가 없어요.") } else add(if (planOnly) "지금 다닐 것으로 보이는 버스 ${count}대 (예상)" else "지금 ${count}대")
}

/** 이 화면만의 작은 지도: 길 + 두 터미널 + 버스 */
@Composable
private fun CoachMapView(leg: CoachLeg, lines: List<CoachPos.Line>?, both: Boolean, road: Boolean, buses: List<Pair<String, CoachPos.Pos>>, selected: String?, snap: Long?, onPick: (String) -> Unit) {
    val ctx = LocalContext.current
    val density = ctx.resources.displayMetrics.density
    val icons = remember { MarkerBitmaps(density) }
    val lineLayer = remember { FolderOverlay() }
    val endLayer = remember { FolderOverlay() }
    val busLayer = remember { VehicleLayer() }
    val art = remember { VehicleArt(density) }
    val map = remember {
        VWorldTiles.configure(ctx)
        MapView(ctx).apply {
            setMultiTouchControls(true)
            zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
            isTilesScaledToDpi = true
            minZoomLevel = VWorldTiles.MIN_ZOOM
            maxZoomLevel = VWorldTiles.MAX_ZOOM
            isHorizontalMapRepetitionEnabled = false
            isVerticalMapRepetitionEnabled = false
            setTileSource(VWorldTiles.base())
            controller.setZoom(7.0)
            controller.setCenter(GeoPoint(36.3, 127.8))
            listOf(lineLayer, endLayer, busLayer).forEach { overlays.add(it) }
            overlays.add(CopyrightOverlay(ctx).apply { setAlignRight(true); setTextSize(9) })
        }
    }
    DisposableEffect(Unit) { map.onResume(); onDispose { map.onPause(); map.onDetach() } }

    fun marker(at: LatLng, icon: android.graphics.Bitmap, ay: Float, tap: () -> Unit = {}) = Marker(map).apply {
        position = GeoPoint(at.lat, at.lng)
        setIcon(BitmapDrawable(ctx.resources, icon))
        setAnchor(0.5f, ay)
        setInfoWindow(null)
        setOnMarkerClickListener { _, _ -> tap(); true }
    }
    LaunchedEffect(lines, both) {
        val all = lines ?: return@LaunchedEffect
        lineLayer.items.clear(); endLayer.items.clear()
        all.take(if (both) 2 else 1).asReversed().forEach { l ->
            val pts = l.pts.map { GeoPoint(it.lat, it.lng) }
            val main = l === all[0]
            lineLayer.add(Polyline(map).apply {
                setPoints(pts)
                outlinePaint.color = if (main) ROAD else ROAD_2
                outlinePaint.strokeWidth = (if (main) 5f else 4f) * density
                outlinePaint.strokeJoin = android.graphics.Paint.Join.ROUND
                outlinePaint.strokeCap = android.graphics.Paint.Cap.ROUND
                if (!road) outlinePaint.pathEffect = android.graphics.DashPathEffect(floatArrayOf(8 * density, 6 * density), 0f)
                setInfoWindow(null)
                setOnClickListener { _, _, _ -> false }
            })
        }
        endLayer.add(marker(all[0].pts.first(), icons.callout(leg.dep.name, 4f, arrow = false), 1f))
        endLayer.add(marker(all[0].pts.last(), icons.callout(leg.arr.name, 4f, arrow = false), 1f))
        if (all.size == 1 && buses.none { it.first == selected }) {
            val box = BoundingBox.fromGeoPoints(all[0].pts.map { GeoPoint(it.lat, it.lng) })
            val fit = { map.zoomToBoundingBox(box, false, (44 * density).toInt()) }
            if (map.width > 0) fit() else map.addOnFirstLayoutListener { _, _, _, _, _ -> fit() }
        }
        map.invalidate()
    }
    LaunchedEffect(buses, selected, snap) {
        busLayer.items.clear()
        // 고른 버스는 맨 위에
        buses.sortedBy { it.first == selected }.forEach { (id, p) ->
            val sel = id == selected
            busLayer.add(VehicleMarker(map, art, busLayer, density).apply {
                position = GeoPoint(p.at.lat, p.at.lng)
                color = if (p.how == CoachPos.How.Plan) PLAN else LIVE
                no = CoachPos.clock(p.bus.dep)
                caption = if (sel) CoachPos.where(p, snap) else null
                this.selected = sel
                appear = false
                if (com.eunho.tagohub.data.VehicleLook.isNewYear()) wish = com.eunho.tagohub.data.VehicleLook.wish("coach:$id")
                val line = lines?.getOrNull(p.way)
                if (line != null && line.len > 0) steer(com.eunho.tagohub.data.VehicleLook.headingAt(line.pts, CoachPos.nearestOn(line, p.at).at / line.len))
                setOnMarkerClickListener { _, _ -> onPick(id); true }
            })
        }
        map.invalidate()
    }
    LaunchedEffect(selected) {
        buses.firstOrNull { it.first == selected }?.second?.let { map.controller.setZoom(maxOf(11.0, map.zoomLevelDouble)); map.controller.setCenter(GeoPoint(it.at.lat, it.at.lng)) }
    }
    AndroidView(factory = { map }, modifier = Modifier.fillMaxSize())
}
