package com.eunho.tagohub.ui.map

import android.graphics.drawable.BitmapDrawable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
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
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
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
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.Gyeonggi
import com.eunho.tagohub.data.GyeonggiRouteBook
import com.eunho.tagohub.data.IdAccount
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.MyTrips
import com.eunho.tagohub.data.NavText
import com.eunho.tagohub.data.RideLines
import com.eunho.tagohub.data.StaticCache
import com.eunho.tagohub.data.StopDb
import com.eunho.tagohub.data.TagoIds
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import com.eunho.tagohub.data.TripCompare
import com.eunho.tagohub.data.TripPlan
import com.eunho.tagohub.data.TripStats
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import com.eunho.tagohub.ui.theme.subwayLineColor
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.CopyrightOverlay
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Polyline

/** 나의 이동 지도를 여는 신호. 값이 0 이면 이 달 전체, 다른 수면 그 기록 */
object MyTripsPage { val open = MutableStateFlow<Long?>(null) }

private val KST: ZoneId = ZoneId.of("Asia/Seoul")
private const val BUS = 0xFF2E9E5B.toInt()
private const val WALK = 0xFF9E9E9E.toInt()
/** 실제로 지나간 길 */
private const val REAL = 0xFFE8590C.toInt()
/** 고른 경로에서 벗어난 곳 */
private const val OFF = 0xFFB5179E.toInt()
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
    /** "month" 달마다, "year" 1년, "all" 전체 */
    var mode by rememberSaveable { mutableStateOf("month") }
    var hot by rememberSaveable { mutableStateOf(false) }
    var play by remember { mutableStateOf<List<MyTrips.Trip>?>(null) }
    var asking by remember { mutableStateOf<MyTrips.Trip?>(null) }
    var askAll by remember { mutableStateOf(false) }
    val failed by MyTrips.saveFailed.collectAsStateWithLifecycle()
    val month = YearMonth.parse(monthText)
    val now = remember(items, monthText, picked) { System.currentTimeMillis() }
    // 1년 보기에서는 monthText 가 마지막 달
    val from = when (mode) { "month" -> month; "year" -> month.minusMonths(11); else -> null }
    val here = remember(items, monthText, mode) { items.filter { val m = YearMonth.from(dayOf(it.atMs)); mode == "all" && it.atMs <= now || mode != "all" && m >= from!! && m <= month && (mode == "month" || it.atMs <= now) } }
    val one = if (mode == "month") here.firstOrNull { it.id == picked } else null
    val book by produceState<TripStats.Usage?>(null, here) { value = withContext(Dispatchers.Default) { TripStats.usage(here, now) } }
    val heat by produceState<List<TripStats.Hot>>(emptyList(), here, hot, one) { value = if (hot && one == null) withContext(Dispatchers.Default) { TripStats.heat(here.filter { it.atMs <= now }) } else emptyList() }
    // 지나간 길은 수천 점일 수 있어 뒤에서 셈
    val diff by produceState<Pair<MyTrips.Trip, TripCompare.Result?>?>(null, one) { value = one?.let { t -> t to withContext(Dispatchers.Default) { TripCompare.of(t) } } }
    val compared = diff?.takeIf { it.first.id == one?.id }?.second
    val sum = remember(here, now) { MyTrips.summary(here, now) }
    val byMonth = remember(here, mode) { if (mode == "month") emptyList() else here.groupBy { YearMonth.from(dayOf(it.atMs)) }.map { (m, l) -> m to MyTrips.summary(l, now) } }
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
            if (e == 0L || t != null) key(e) { TripEditDialog(t, trip, { TripDraft.close() }) { id -> TripDraft.close(); mode = "month"; play = null; picked = id; MyTrips.items.value.firstOrNull { it.id == id }?.let { monthText = YearMonth.from(dayOf(it.atMs)).toString() } } }
        }
        if (failed) Text("저장 공간이 없어 방금 남긴 기록은 앱을 끄면 사라질 수 있어요.", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        if (items.isEmpty()) {
            Text("아직 남긴 이동이 없어요. 길찾기에서 대중교통 경로를 고르고 「이 경로로 이동」을 누르면 여기에 모여요. 다녀온 이동을 직접 넣을 수도 있어요.", Modifier.padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            TextButton(onClick = { TripDraft.open(0L) }, Modifier.padding(horizontal = 16.dp)) { Text("＋ 직접 넣기") }
            return@TripsWindow
        }
        // 목록 밖에 둠: 내렸다 올라와도 다시 세지 않게. 지나간 길만 늘 때(하차 알림)도 다시 세지 않음
        var progOpen by rememberSaveable { mutableStateOf(false) }
        var progFailed by remember { mutableStateOf(false) }
        val ridden = remember(items) { items.map { Triple(it.id, it.atMs, it.rides) } }
        val progress by produceState<ProgressView?>(null, ridden, progOpen) { progFailed = false; value = if (progOpen) loadProgress(items, now).also { progFailed = it == null } else null }
        val months = items.map { YearMonth.from(dayOf(it.atMs)) }
        val thisMonth = YearMonth.from(dayOf(now))
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("month" to "달마다", "year" to "1년", "all" to "전체").forEach { (m, label) ->
                FilterChip(selected = mode == m, onClick = {
                    if (mode != m) { if (m == "year") monthText = TripStats.yearEnd(month, thisMonth).toString(); mode = m; picked = null; play = null }
                }, label = { Text(label) })
            }
        }
        if (mode != "all") Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            val step = if (mode == "year") 12L else 1L
            IconButton(enabled = months.any { it < from!! }, onClick = { monthText = month.minusMonths(step).toString(); picked = null; play = null }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = if (mode == "year") "앞의 1년" else "이전 달") }
            Text((if (mode == "year") "${ym(from!!)} ~ " else "") + ym(month), Modifier.padding(horizontal = 12.dp).weight(1f, false), style = if (mode == "year") MaterialTheme.typography.titleSmall else MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            IconButton(enabled = month < thisMonth || mode == "month" && months.any { it > month }, onClick = { monthText = month.plusMonths(step).toString(); picked = null; play = null }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = if (mode == "year") "다음 1년" else "다음 달") }
        }
        Box(Modifier.fillMaxWidth().weight(1f).clipToBounds()) { TripsMap(play ?: if (one != null) listOf(one) else remember(here) { here.filter { it.atMs <= now } }, one != null, compared?.off.orEmpty(), heat, play, mode == "month") { play = null } }
        LazyColumn(Modifier.fillMaxWidth().weight(1.2f)) {
            item { Stats(sum) }
            if (one != null) item { TextButton(onClick = { picked = null; play = null }, Modifier.padding(horizontal = 8.dp)) { Text("‹ 이 달 모두 보기") } }
            if (one == null && here.isNotEmpty()) item {
                TextButton(onClick = { hot = !hot; play = null }, Modifier.padding(horizontal = 8.dp)) { Text(if (hot) "교통수단 색으로 보기" else "많이 다닌 길 보기") }
                if (hot) HeatLegend()
                book?.takeIf { it.n > 0 }?.let { TripBook(it, mode != "month") }
            }
            if (one == null) item(key = "progress") { TripProgress(progOpen, progress, progFailed) { progOpen = !progOpen } }
            item { if (one == null) OutlinedButton(onClick = { TripDraft.open(0L) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) { Text("＋ 직접 넣기") } }
            if (here.isEmpty()) item { Text(if (mode == "month") "이 달에 남긴 이동이 없어요." else "이때 남긴 이동이 없어요.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
            // 1년·전체의 목록은 달마다 한 줄, 누르면 그 달
            if (mode != "month") byMonth.forEach { (m, s) ->
                item(key = "m$m") {
                    Row(Modifier.fillMaxWidth().clickable { mode = "month"; monthText = m.toString(); play = null }.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(ym(m), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
                            Text("${s.count}번 · ${NavText.short(s.meters.toDouble())}" + if (s.sec > 0) " · ${Fmt.minutes((s.sec / 60).toInt())}" else "", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
            if (mode == "month") days.forEach { (day, list) ->
                item(key = day.toString()) {
                    val went = remember(list) { list.filter { it.atMs <= now && it.lines.isNotEmpty() }.reversed() }
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(dayText(day), Modifier.weight(1f).padding(vertical = 4.dp), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold)
                        if (went.size > 1) PlayButton(play == went, "이 날 재생") { picked = null; play = if (play == went) null else went }
                    }
                }
                items(list.size, key = { list[it].id }) { i ->
                    TripRow(list[i], list[i].id == picked, now, compared.takeIf { list[i].id == one?.id }, items, play?.size == 1 && play?.first()?.id == list[i].id, onPlay = { play = if (play != null) null else listOf(list[i]) }, onClick = { play = null; picked = if (picked == list[i].id) null else list[i].id }, onEdit = { TripDraft.open(list[i].id) }, onDelete = { asking = list[i] })
                }
            }
            item {
                Column(Modifier.padding(16.dp)) {
                    Text("거리와 시간은 고른 경로 기준이라 실제와 다를 수 있어요. 도착 시각을 적지 않고 직접 넣은 이동은 시간 합계에 들어가지 않아요. 주황 선은 하차 알림을 켠 동안 실제로 지나간 길이고, 기록을 누르면 고른 경로와 견줘 보여 줘요. 기록은 이 휴대폰에만 있고 서버로 보내지 않아요. 최근 ${MyTrips.KEEP}번까지 남고, 앱을 지우면 함께 지워져요.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    TextButton(onClick = { askAll = true }) { Text("기록 모두 지우기", color = MaterialTheme.colorScheme.error) }
                }
            }
        }
        asking?.let { t ->
            Confirm("이 기록을 지울까요?", "${t.from} → ${t.to}", { asking = null }) { play = null; MyTrips.remove(t.id); if (picked == t.id) picked = null }
        }
        if (askAll) Confirm("기록 ${items.size}개를 모두 지울까요?", "지우면 되돌릴 수 없어요.", { askAll = false }) { play = null; MyTrips.clear(); picked = null }
    }
}

private fun ym(m: YearMonth) = "${m.year}년 ${m.monthValue}월"
private fun dayText(d: LocalDate) = "${d.monthValue}월 ${d.dayOfMonth}일 (${"월화수목금토일"[d.dayOfWeek.value - 1]})"

@Composable
private fun PlayButton(on: Boolean, label: String, onClick: () -> Unit) = TextButton(onClick = onClick) { Text(if (on) "■ 멈춤" else "▶ $label") }

@Composable
private fun RideChip(kind: MyTrips.Kind, no: String) =
    Text(no.ifBlank { kind.label }, Modifier.background(Color(tripColor(kind, no)), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeatLegend() = FlowRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    TripStats.HEAT.forEach { (_, c, l) ->
        Row(verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(12.dp).background(Color(c), RoundedCornerShape(6.dp))); Text(l, Modifier.padding(start = 4.dp), style = MaterialTheme.typography.bodySmall) }
    }
}

/** 이 기간의 결산과 도감 (탄 노선, 타고 내린 곳) */
@Composable
private fun TripBook(u: TripStats.Usage, whole: Boolean) {
    var open by rememberSaveable { mutableStateOf(0) }
    @Composable
    fun head(n: Int, title: String) = Row(Modifier.fillMaxWidth().clickable { open = if (open == n) 0 else n }.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
        Text(if (open == n) "접기" else "보기", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
    }
    @Composable
    fun row(l: String, v: String) = Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) { Text(l, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium); Text(v, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold) }
    @Composable
    fun more(size: Int) { if (size > SHOWN) Text("많은 차례로 ${SHOWN}개까지 보여요 (모두 ${size}개)", Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    Column(Modifier.fillMaxWidth()) {
        head(1, "결산")
        if (open == 1) {
            row("다닌 날", "${u.days}일"); row("환승", "${u.transfers}번")
            u.routes.firstOrNull()?.let { row("가장 많이 탄 노선", "${it.name.ifBlank { it.kind.label }} · ${it.n}번") }
            u.stops.firstOrNull()?.let { row("가장 많이 들른 곳", "${it.name} · ${it.n}번") }
            if (whole) u.month?.let { row("가장 많이 다닌 달", "${ym(it.first)} · ${it.second}번") }
        }
        head(2, "탄 노선 ${u.routes.size}개")
        if (open == 2) { u.routes.take(SHOWN).forEach {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) { RideChip(it.kind, it.name); Text("${it.n}번 · ${NavText.short(it.meters.toDouble())} · 마지막 ${dayText(dayOf(it.lastMs))}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }; more(u.routes.size) }
        head(3, "타고 내린 정류장·역 ${u.stops.size}곳")
        if (open == 3) { u.stops.take(SHOWN).forEach {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) { Text(it.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold); Text("${it.kind.label} · ${it.n}번 · 마지막 ${dayText(dayOf(it.lastMs))}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }; more(u.stops.size) }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}
private const val SHOWN = 100

private class ProgressView(val p: TripStats.Progress, val at: List<Pair<String, TripStats.Untried>>)
private const val TOP_STOPS = 5
/** 완주율과 안 타 본 노선에 쓸 노선 자료. 휴대폰 안의 자료만 읽고 서버에 어떤 노선을 탔는지 묻지 않음 */
private suspend fun loadProgress(list: List<MyTrips.Trip>, now: Long): ProgressView? = withContext(Dispatchers.IO) {
    val db = StopDb.peek() ?: return@withContext null
    val rides = list.filter { it.atMs <= now }.flatMap { it.rides }
    // 경기 노선 번호부: 받아야 하면 숫자 0~9 검색으로 모두 받는 것이라 탄 노선이 드러나지 않음. 늦으면 앱 안의 것
    val gg by lazy { runBlocking { runCatching { withTimeoutOrNull(8_000) { GyeonggiRouteBook.get(Graph.gyeonggi) } }.getOrNull() } ?: db.gyeonggiFileRoutes().associateBy { it.routeId } }
    val routes = rides.mapNotNull { r -> r.routeId.takeIf { r.kind == MyTrips.Kind.Bus } }.distinct().mapNotNull { id ->
        val r = db.routeById(id) ?: if (Gyeonggi.isGyeonggi(id)) gg[id] else null
        val file = db.routeStops(id)
        // 개편된 경기 노선은 직접 넣을 때 받아 둔 지금 것으로 (rideStopsFor 와 같음)
        val old = file.isEmpty() || Gyeonggi.isGyeonggi(id) && !GyeonggiRouteBook.sameStop(file.first().name, r?.startName)
        val stops = (if (old) StaticCache.routeStops(id) else null) ?: file
        if (stops.size < 2) return@mapNotNull null
        TagoIds.legacy(id) to TripStats.RouteBook(r?.startName, r?.endName, stops)
    }.toMap()
    val lines = if (rides.any { it.kind == MyTrips.Kind.Subway }) RideLines.all() else emptyList()
    val p = TripStats.progress(list, routes, { RideLines.byName(lines, it) }, now)
    ProgressView(p, p.stops.take(TOP_STOPS).map { s ->
        val at = s.at.flatMap { x -> val b = db.byId(x.nodeId) ?: return@flatMap emptyList<BusStop>(); listOf(b) + db.sameSpot(b) }.distinctBy { it.nodeId }
        s.name to TripStats.untried(list, at.flatMap { b -> db.stopRoutes(b.nodeId) + db.routeIdsAtStop(b.nodeId, Gyeonggi.PREFIX).mapNotNull { gg[it] } }, now)
    }.filter { it.second.all > 0 })
}

/** 노선 완주율과 안 타 본 노선 (모든 기록으로, 펼 때만 셈) */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TripProgress(open: Boolean, v: ProgressView?, failed: Boolean, onOpen: () -> Unit) {
    val soft = MaterialTheme.colorScheme.onSurfaceVariant
    @Composable
    fun small(s: String) = Text(s, Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = soft)
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("노선 완주율 · 안 타 본 노선", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
            Text(if (open) "접기" else "보기", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
        }
        if (open) {
            val x = v
            if (x == null) small(if (failed) "노선 자료를 아직 받지 못했어요. 잠시 뒤 다시 펴 주세요." else "세는 중...") else {
                x.p.rows.take(SHOWN).forEach { r ->
                    val c = Color(tripColor(r.kind, r.no))
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f).padding(end = 12.dp)) {
                            RideChip(r.kind, r.no)
                            if (r.from != null) Text("${r.from} ↔ ${r.to}", style = MaterialTheme.typography.bodySmall, color = soft)
                            Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(6.dp).background(MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(3.dp))) {
                                Box(Modifier.fillMaxWidth(r.got.toFloat() / r.all).height(6.dp).background(c, RoundedCornerShape(3.dp)))
                            }
                            Text("${if (r.kind == MyTrips.Kind.Subway) "역" else "정류장"} ${r.all}곳 가운데 ${r.got}곳 지남", style = MaterialTheme.typography.bodySmall, color = soft)
                        }
                        Text(if (r.percent == 100) "완주" else "${r.percent}%", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
                    }
                }
                small((if (x.p.rows.isEmpty()) "완주율을 셀 수 있는 이동이 아직 없어요." else "지금까지 남긴 모든 이동으로 셌어요. 왕복 노선은 가는 길과 오는 길을 모두 지나야 100%예요.") +
                    (if (x.p.rows.size > SHOWN) " 많이 지난 차례로 ${SHOWN}개까지 보여요 (모두 ${x.p.rows.size}개)." else "") +
                    if (x.p.unknown.isEmpty()) "" else " 정류장 목록이 없거나 노선이 바뀌어 셀 수 없는 노선: " + x.p.unknown.take(20).joinToString(", ") + if (x.p.unknown.size > 20) " 외 ${x.p.unknown.size - 20}개" else "")
                x.at.forEach { (name, u) ->
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                        Text(name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
                        Text(if (u.left.isEmpty()) "서는 노선 ${u.all}개를 모두 타 봤어요" else "서는 노선 ${u.all}개 가운데 ${u.left.size}개를 안 타 봤어요", style = MaterialTheme.typography.bodySmall, color = soft)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            u.left.take(40).forEach { Text(it, Modifier.border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold) }
                            if (u.left.size > 40) Text("외 ${u.left.size - 40}개", style = MaterialTheme.typography.bodySmall, color = soft)
                        }
                    }
                }
                if (x.at.isNotEmpty()) small("자주 타고 내린 정류장 ${x.at.size}곳에 서는 버스예요. 지금은 다니지 않는 노선이 섞여 있을 수 있어요.")
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/** 고른 기록의 시간 차례 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TripTimeline(t: MyTrips.Trip) = Column(Modifier.padding(top = 8.dp)) {
    TripStats.timeline(t).forEach { s ->
        Row(Modifier.padding(vertical = 2.dp)) {
            Text(s.atMs?.let(::clock) ?: "–", Modifier.widthIn(min = 48.dp).padding(end = 8.dp), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (s.what == TripStats.What.On && s.ride != null) RideChip(s.ride.kind, s.ride.no)
                Text("${s.name} ${s.what.label}", style = MaterialTheme.typography.bodySmall)
                if (s.atMs != null && !s.sure) Text("예상", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** 같은 곳을 오간 다른 이동과 견줌 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SameWay(s: TripStats.Same) = Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Text("같은 구간 ${s.n}번 비교", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.ExtraBold)
    s.ways.forEach { w ->
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            w.rides.forEachIndexed { i, r -> if (i > 0) Text("→", fontSize = 12.sp); RideChip(r.kind, r.no) }
            Text("${w.n}번 · 평균 ${Fmt.minutes(w.avgSec / 60)}" + (if (w.n > 1) " · 가장 빠름 ${Fmt.minutes(w.bestSec / 60)}" else "") + if (w.mine) " · 이번" else "", style = MaterialTheme.typography.bodySmall)
        }
    }
    Text(if (s.real == s.n) "직접 적은 도착 시각으로 견줬어요." else if (s.real > 0) "${s.n}번 가운데 ${s.real}번만 실제 도착 시각이 있고, 나머지는 길찾기의 예상 시간이에요." else "길찾기의 예상 시간으로 견줬어요. 고치기에서 도착 시각을 적으면 실제로 걸린 시간으로 견줘요.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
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
private fun TripRow(t: MyTrips.Trip, on: Boolean, now: Long, compared: TripCompare.Result?, all: List<MyTrips.Trip>, playing: Boolean, onPlay: () -> Unit, onClick: () -> Unit, onEdit: () -> Unit, onDelete: () -> Unit) {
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
                    RideChip(r.kind, r.no)
                }
            }
            if (on) {
                if (t.lines.isNotEmpty()) PlayButton(playing, "재생", onPlay)
                TripTimeline(t)
                remember(all, t, now) { TripStats.sameWay(all, t, now) }?.let { SameWay(it) }
            }
            if (on && compared != null) Column(Modifier.padding(top = 8.dp).fillMaxWidth().background(MaterialTheme.colorScheme.surface, RoundedCornerShape(10.dp)).padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("고른 경로와 비교", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.ExtraBold)
                TripCompare.texts(t, compared, System.currentTimeMillis()).forEach { Text(it, style = MaterialTheme.typography.bodySmall) }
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
private fun TripsMap(trips: List<MyTrips.Trip>, single: Boolean, off: List<TripCompare.Off>, heat: List<TripStats.Hot>, play: List<MyTrips.Trip>?, tracks: Boolean, onPlayed: () -> Unit) {
    val ctx = LocalContext.current
    val density = ctx.resources.displayMetrics.density
    val icons = remember { MarkerBitmaps(density) }
    val lineLayer = remember { FolderOverlay() }
    val endLayer = remember { FolderOverlay() }
    val playLayer = remember { FolderOverlay() }
    val map = remember { newTripMap(ctx, listOf(lineLayer, endLayer, playLayer)) }
    DisposableEffect(Unit) { map.onResume(); onDispose { map.onPause(); map.onDetach() } }
    var fitted by remember { mutableStateOf<List<Long>?>(null) }
    LaunchedEffect(trips, single, off, heat, tracks) {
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
        if (heat.isNotEmpty() && !single && play == null) heat.forEach { line(geo(it.points), TripStats.heatColor(it.n), 5f, false) }
        else trips.flatMap { t -> t.lines.map { l -> l to t.rides.getOrNull(l.ride)?.no } }.let { all ->
            // 날마다 다닌 같은 길은 한 번만
            (if (single) all else all.distinctBy { it.first.kind to it.first.points }).forEach { (l, no) ->
                val walk = l.kind == MyTrips.Kind.Walk
                line(geo(l.points), tripColor(l.kind, no), if (walk) 4f else if (single) 7f else 5f, walk)
            }
        }
        // 지나간 길은 이동마다 달라 여러 달을 겹칠 때는 고른 경로만
        if (tracks && heat.isEmpty()) trips.forEach { t -> t.tracks.filter { it.size > 1 }.forEach { s -> line(s.map { GeoPoint(it.lat, it.lng) }, REAL, 3f, false) } }
        off.forEach { line(geo(it.points), OFF, 6f, false) }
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
    // 재생: 다닌 차례로 점이 길을 따라감
    val done by rememberUpdatedState(onPlayed)
    LaunchedEffect(play) {
        playLayer.items.clear(); map.invalidate()
        val l = play ?: return@LaunchedEffect
        val ms = TripStats.replayMs(l.size)
        for (t in l) {
            val at = withContext(Dispatchers.Default) { TripStats.replayPath(t) } ?: continue
            val mark = Marker(map).apply {
                setIcon(BitmapDrawable(ctx.resources, icons.callout("${clock(t.atMs)} · ${t.rides.firstOrNull()?.no.orEmpty()} ${t.to}".replace("  ", " "), 4f, arrow = false)))
                setAnchor(0.5f, 1f); setInfoWindow(null)
                setOnMarkerClickListener { _, _ -> true }
            }
            var t0 = 0L
            while (true) {
                val f = withFrameMillis { n -> if (t0 == 0L) t0 = n; (n - t0).toDouble() / ms }
                val p = at(f)
                mark.position = GeoPoint(p.lat, p.lng)
                if (playLayer.items.isEmpty()) playLayer.add(mark)
                map.invalidate()
                if (f >= 1) break
            }
            playLayer.items.clear()
        }
        map.invalidate()
        done()
    }
    AndroidView(factory = { map }, modifier = Modifier.fillMaxSize())
}
