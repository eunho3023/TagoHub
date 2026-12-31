package com.eunho.tagohub.ui.map

import android.graphics.drawable.BitmapDrawable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.data.IdAccount
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.MyTrips
import com.eunho.tagohub.data.NavText
import com.eunho.tagohub.data.TripPlan
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import com.eunho.tagohub.ui.theme.subwayLineColor
import kotlinx.coroutines.flow.MutableStateFlow
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.CopyrightOverlay
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Polyline
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

/** 나의 이동 지도를 여는 신호. 값이 0 이면 이 달 전체, 다른 수면 그 기록 */
object MyTripsPage { val open = MutableStateFlow<Long?>(null) }

private val KST: ZoneId = ZoneId.of("Asia/Seoul")
private const val BUS = 0xFF2E9E5B.toInt()
private const val WALK = 0xFF9E9E9E.toInt()
/** 실제로 지나간 길 */
private const val REAL = 0xFFE8590C.toInt()
private fun dayOf(ms: Long): LocalDate = Instant.ofEpochMilli(ms).atZone(KST).toLocalDate()
private fun clock(ms: Long) = Instant.ofEpochMilli(ms).atZone(KST).let { "%02d:%02d".format(it.hour, it.minute) }

internal fun tripColor(kind: MyTrips.Kind, no: String?): Int = when (kind) {
    MyTrips.Kind.Bus -> BUS
    MyTrips.Kind.Subway -> subwayLineColor(no.orEmpty()).toArgb()
    MyTrips.Kind.Train -> TripController.RAIL_COLOR
    MyTrips.Kind.Walk -> WALK
}

/** 경로 상세의 「이 경로로 이동」: 누를 때만 이 휴대폰에 남김 (웹 places.js tripHtml 과 같음). [usable] 이 아니면 새로 남기지 못함 */
@Composable
internal fun MyTripRow(t: TripController, p: TripPlan, usable: Boolean) {
    val developer by IdAccount.developer.collectAsStateWithLifecycle()
    if (!MyTrips.open(developer)) return
    val items by MyTrips.items.collectAsStateWithLifecycle()
    val origin by t.origin.collectAsStateWithLifecycle()
    val dest by t.dest.collectAsStateWithLifecycle()
    val center by t.fromCenter.collectAsStateWithLifecycle()
    val failed by MyTrips.saveFailed.collectAsStateWithLifecycle()
    val drawn by t.drawnLines.collectAsStateWithLifecycle()
    fun record(at: Long) = MyTrips.of(p, origin?.name ?: if (center) "지도 가운데 (${p.origin.name} 근처)" else null, dest?.name, at, drawn)
    val was = remember(items, p, origin, dest, center) { MyTrips.find(items, p, record(p.t0 ?: System.currentTimeMillis())) }
    // 찻길을 따라 그린 선을 나중에 받으면 기록도 그 선으로
    LaunchedEffect(p, was?.id, drawn) { if (was != null) MyTrips.refresh(was.id, record(was.atMs)) }
    if (was == null && !usable) return
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (was != null) {
            Column(Modifier.weight(1f)) {
                Text("나의 이동 지도에 남겼어요", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
                Text(if (failed) "저장 공간이 없어 앱을 끄면 사라질 수 있어요" else "하차 알림을 켜면 실제로 지나간 길도 남아요. 이 휴대폰에만 저장돼요", style = MaterialTheme.typography.bodySmall,
                    color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
            }
            TextButton(onClick = { MyTripsPage.open.value = was.id }) { Text("지도 보기") }
            TextButton(onClick = { MyTrips.remove(was.id) }) { Text("취소") }
        } else {
            Button(onClick = { MyTrips.press(p, record(System.currentTimeMillis())) }) { Text("이 경로로 이동", fontWeight = FontWeight.Bold) }
            Text("누르면 나의 이동 지도에 남아요", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** 길찾기 탭 첫 화면의 들어가는 줄 */
@Composable
internal fun MyTripsEntry() {
    val developer by IdAccount.developer.collectAsStateWithLifecycle()
    if (!MyTrips.open(developer)) return
    Row(Modifier.fillMaxWidth().clickable { MyTripsPage.open.value = 0L }.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("나의 이동 지도", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
            Text("대중교통으로 다닌 길을 지도에서 봐요", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

/** 설정·길찾기에서 여는 화면을 띄움 (MainScreen 에 한 번) */
@Composable
fun MyTripsHost(trip: TripController) {
    val open by MyTripsPage.open.collectAsStateWithLifecycle()
    open?.let { id -> MyTripsDialog(trip, id.takeIf { it != 0L }) { MyTripsPage.open.value = null } }
}

/** 나의 이동 지도: 달마다 다닌 길을 지도에 겹쳐 보고, 날짜별로 보거나 지움 (웹 mytripsui.js 와 같음) */
@Composable
private fun MyTripsDialog(trip: TripController, start: Long?, onClose: () -> Unit) {
    val items by MyTrips.items.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf(start) }
    var monthText by rememberSaveable { mutableStateOf(YearMonth.from(dayOf(items.firstOrNull { it.id == start }?.atMs ?: System.currentTimeMillis())).toString()) }
    var asking by remember { mutableStateOf<MyTrips.Trip?>(null) }
    var askAll by remember { mutableStateOf(false) }
    val failed by MyTrips.saveFailed.collectAsStateWithLifecycle()
    val month = YearMonth.parse(monthText)
    val now = remember(items, monthText, picked) { System.currentTimeMillis() }
    val here = remember(items, monthText) { items.filter { YearMonth.from(dayOf(it.atMs)) == month } }
    val one = here.firstOrNull { it.id == picked }
    val sum = remember(here, now) { MyTrips.summary(here, now) }
    val days = remember(here) { here.groupBy { dayOf(it.atMs) }.toList() }

    TripsWindow(onClose) {
        Row(Modifier.fillMaxWidth().padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "뒤로") }
            Column(Modifier.weight(1f)) {
                Text("나의 이동 지도", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold)
                Text("이 휴대폰에만 저장돼요", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        // 기록이 하나도 없을 때도 떠야 해서 목록보다 먼저
        TripDraft.editing?.let { e ->
            val t = items.firstOrNull { it.id == e }
            // 새로 남긴 것이 다른 달이면 그 달을 펴서 보여 줌
            if (e == 0L || t != null) key(e) { TripEditDialog(t, trip, { TripDraft.close() }) { id -> TripDraft.close(); picked = id; MyTrips.items.value.firstOrNull { it.id == id }?.let { monthText = YearMonth.from(dayOf(it.atMs)).toString() } } }
        }
        if (failed) Text("저장 공간이 없어 방금 남긴 기록은 앱을 끄면 사라질 수 있어요.", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        if (items.isEmpty()) {
            Text("아직 남긴 이동이 없어요. 길찾기에서 대중교통 경로를 고르고 「이 경로로 이동」을 누르면 여기에 모여요. 다녀온 이동을 직접 넣을 수도 있어요.", Modifier.padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            TextButton(onClick = { TripDraft.open(0L) }, Modifier.padding(horizontal = 16.dp)) { Text("＋ 직접 넣기") }
            return@TripsWindow
        }
        val months = items.map { YearMonth.from(dayOf(it.atMs)) }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            IconButton(enabled = months.any { it < month }, onClick = { monthText = month.minusMonths(1).toString(); picked = null }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = "이전 달") }
            Text("${month.year}년 ${month.monthValue}월", Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            IconButton(enabled = month < YearMonth.from(dayOf(now)) || months.any { it > month }, onClick = { monthText = month.plusMonths(1).toString(); picked = null }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = "다음 달") }
        }
        Box(Modifier.fillMaxWidth().weight(1f).clipToBounds()) { TripsMap(if (one != null) listOf(one) else here.filter { it.atMs <= now }, one != null) }
        LazyColumn(Modifier.fillMaxWidth().weight(1.2f)) {
            item { Stats(sum) }
            if (one != null) item { TextButton(onClick = { picked = null }, Modifier.padding(horizontal = 8.dp)) { Text("‹ 이 달 모두 보기") } }
            item { if (one == null) OutlinedButton(onClick = { TripDraft.open(0L) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) { Text("＋ 직접 넣기") } }
            if (here.isEmpty()) item { Text("이 달에 남긴 이동이 없어요.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
            days.forEach { (day, list) ->
                item(key = day.toString()) {
                    Text("${day.monthValue}월 ${day.dayOfMonth}일 (${"월화수목금토일"[day.dayOfWeek.value - 1]})", Modifier.padding(start = 16.dp, top = 14.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold)
                }
                items(list.size, key = { list[it].id }) { i ->
                    TripRow(list[i], list[i].id == picked, now, onClick = { picked = if (picked == list[i].id) null else list[i].id }, onEdit = { TripDraft.open(list[i].id) }, onDelete = { asking = list[i] })
                }
            }
            item {
                Column(Modifier.padding(16.dp)) {
                    Text("거리와 시간은 고른 경로 기준이라 실제와 다를 수 있어요. 도착 시각을 적지 않고 직접 넣은 이동은 시간 합계에 들어가지 않아요. 주황 선은 하차 알림을 켠 동안 실제로 지나간 길이에요. 기록은 이 휴대폰에만 있고 서버로 보내지 않아요. 최근 ${MyTrips.KEEP}번까지 남고, 앱을 지우면 함께 지워져요.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    TextButton(onClick = { askAll = true }) { Text("기록 모두 지우기", color = MaterialTheme.colorScheme.error) }
                }
            }
        }
        asking?.let { t ->
            Confirm("이 기록을 지울까요?", "${t.from} → ${t.to}", { asking = null }) { MyTrips.remove(t.id); if (picked == t.id) picked = null }
        }
        if (askAll) Confirm("기록 ${items.size}개를 모두 지울까요?", "지우면 되돌릴 수 없어요.", { askAll = false }) { MyTrips.clear(); picked = null }
    }
}

@Composable
private fun Confirm(title: String, text: String, onClose: () -> Unit, onYes: () -> Unit) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text(title) }, text = { Text(text) },
    confirmButton = { TextButton(onClick = { onClose(); onYes() }) { Text("지우기", color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(onClick = onClose) { Text("취소") } },
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Stats(s: MyTrips.Sum) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
        Row(Modifier.fillMaxWidth()) {
            listOf("${s.count}번" to "이동", NavText.short(s.meters.toDouble()) to "거리", (if (s.sec > 0) Fmt.minutes((s.sec / 60).toInt()) else "–") to "시간").forEach { (v, l) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(v, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold)
                    Text(l, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        FlowRow(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally)) {
            s.kinds.forEach { (k, m) -> Text("${k.label} ${NavText.short(m.toDouble())}", style = MaterialTheme.typography.bodySmall) }
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TripRow(t: MyTrips.Trip, on: Boolean, now: Long, onClick: () -> Unit, onEdit: () -> Unit, onDelete: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(if (on) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface).clickable(onClick = onClick).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(vertical = 10.dp)) {
            Text("${t.from} → ${t.to}", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
            Text((if (t.atMs > now) "예정 · " else "") + "${clock(t.atMs)} 출발 · " + (if (t.sec > 0) "${if (t.real) "" else "약 "}${Fmt.minutes(t.sec / 60)} · " else "") + NavText.short(t.meters.toDouble()) + (if (t.hand) " · 직접 넣음" else if (t.edited) " · 고침" else ""), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val first = t.tracks.firstOrNull()?.firstOrNull()
            if (first != null) Text("실제로 지나간 길 ${NavText.short(t.trackMeters)} (${clock(first.atMs)}~${clock(t.tracks.last().last().atMs)})", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                t.rides.forEachIndexed { i, r ->
                    if (i > 0) Text("→", fontSize = 12.sp)
                    Text(r.no.ifBlank { r.kind.label }, Modifier.background(Color(tripColor(r.kind, r.no)), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
            }
            // 고른 기록은 탄 것마다 어디서 어디까지 몇 정거장인지와 지난 정류장
            if (on && t.places.size > 2) Text("경유 " + t.places.drop(1).dropLast(1).joinToString(", ") { it.name }, Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodySmall)
            if (on) t.rides.forEachIndexed { i, r ->
                if (i > 0) Text(MyTrips.transferText(t.rides[i - 1], r), Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(listOf(r.no.ifBlank { r.kind.label }, "${r.board} → ${r.alight}", rideText(r)).filter { it.isNotEmpty() }.joinToString(" · "), Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
                if (r.stops.size > 2) Text(r.stops.joinToString(" → "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (on) TextButton(onClick = onEdit) { Text("고치기") }
        IconButton(onClick = onDelete) { Icon(Icons.Filled.Close, contentDescription = "${t.from}에서 ${t.to} 기록 지우기", modifier = Modifier.size(20.dp)) }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

/** 전체 화면 창. 뒤로 가기는 [onBack] */
@Composable
internal fun TripsWindow(onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) = Dialog(onDismissRequest = onBack, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    val dark = LocalDarkTheme.current
    val view = LocalView.current
    SideEffect {
        (view.parent as? DialogWindowProvider)?.window?.let { w -> WindowCompat.getInsetsController(w, view).run { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark } }
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { Column(Modifier.fillMaxSize().safeDrawingPadding(), content = content) }
}

internal fun newTripMap(ctx: android.content.Context, layers: List<org.osmdroid.views.overlay.Overlay>): MapView {
    VWorldTiles.configure(ctx)
    return MapView(ctx).apply {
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
        overlays.addAll(layers)
        overlays.add(CopyrightOverlay(ctx).apply { setAlignRight(true); setTextSize(9) })
    }
}

/** 이 화면만의 작은 지도 (고속버스 지도 CoachMap 과 같은 꼴) */
@Composable
private fun TripsMap(trips: List<MyTrips.Trip>, single: Boolean) {
    val ctx = LocalContext.current
    val density = ctx.resources.displayMetrics.density
    val icons = remember { MarkerBitmaps(density) }
    val lineLayer = remember { FolderOverlay() }
    val endLayer = remember { FolderOverlay() }
    val map = remember { newTripMap(ctx, listOf(lineLayer, endLayer)) }
    DisposableEffect(Unit) { map.onResume(); onDispose { map.onPause(); map.onDetach() } }
    var fitted by remember { mutableStateOf<List<Long>?>(null) }
    LaunchedEffect(trips, single) {
        lineLayer.items.clear(); endLayer.items.clear()
        val seen = ArrayList<GeoPoint>()
        fun line(pts: List<GeoPoint>, color: Int, width: Float, dash: Boolean) {
            seen += pts
            lineLayer.add(Polyline(map).apply {
                setPoints(pts)
                outlinePaint.color = color
                outlinePaint.strokeWidth = width * density
                outlinePaint.strokeJoin = android.graphics.Paint.Join.ROUND
                outlinePaint.strokeCap = android.graphics.Paint.Cap.ROUND
                if (dash) outlinePaint.pathEffect = android.graphics.DashPathEffect(floatArrayOf(2 * density, 7 * density), 0f)
                setInfoWindow(null)
                setOnClickListener { _, _, _ -> false }
            })
        }
        fun geo(l: List<LatLng>) = l.map { GeoPoint(it.lat, it.lng) }
        trips.forEach { t ->
            t.lines.forEach { l ->
                val walk = l.kind == MyTrips.Kind.Walk
                line(geo(l.points), tripColor(l.kind, t.rides.getOrNull(l.ride)?.no), if (walk) 4f else if (single) 7f else 5f, walk)
            }
        }
        trips.forEach { t -> t.tracks.filter { it.size > 1 }.forEach { s -> line(s.map { GeoPoint(it.lat, it.lng) }, REAL, 3f, false) } }
        if (single) trips.firstOrNull()?.lines?.filter { it.kind != MyTrips.Kind.Walk }?.let { rides ->
            fun end(at: LatLng, label: String) = endLayer.add(Marker(map).apply {
                position = GeoPoint(at.lat, at.lng)
                setIcon(BitmapDrawable(ctx.resources, icons.callout(label, 4f, arrow = false)))
                setAnchor(0.5f, 1f); setInfoWindow(null)
                setOnMarkerClickListener { _, _ -> true }
            })
            val all = trips.first().rides
            rides.forEach { l -> end(l.points.first(), if (l.ride in all.indices) MyTrips.rideLabel(all, l.ride) else "타는 곳") }
            if (rides.isNotEmpty()) end(rides.last().points.last(), "내리는 곳")
        }
        // 지나간 길이 늘어날 때마다 손으로 옮긴 지도를 되돌리지 않게, 보는 기록이 바뀔 때만 맞춤
        val ids = trips.map { it.id }
        if (seen.size > 1 && ids != fitted) {
            fitted = ids
            val box = BoundingBox.fromGeoPoints(seen)
            val fit = { map.zoomToBoundingBox(box, false, (40 * density).toInt(), 17.0, null); Unit }
            if (map.width > 0) fit() else map.addOnFirstLayoutListener { _, _, _, _, _ -> fit() }
        }
        map.invalidate()
    }
    AndroidView(factory = { map }, modifier = Modifier.fillMaxSize())
}
