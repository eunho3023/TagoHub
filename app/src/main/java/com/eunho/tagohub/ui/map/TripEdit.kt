package com.eunho.tagohub.ui.map

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Point
import android.view.MotionEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.data.*
import com.eunho.tagohub.ui.bus.rideStopsFor
import com.eunho.tagohub.ui.bus.stopRoutesFor
import com.eunho.tagohub.ui.common.PillChip
import com.eunho.tagohub.ui.theme.busRouteColor
import com.eunho.tagohub.ui.theme.subwayLineColor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.Projection
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Overlay
import org.osmdroid.views.overlay.Polyline
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/*
 * 나의 이동 지도에 직접 넣기·고치기 (사용자 요청 2026-12-31, 웹 tripedit.js 와 같은 차례):
 * 날짜 → 교통수단 → 노선 → 승차 정류장 → 하차 정류장 → 지도에 구간 표시. 정류장은 목록이나 지도의 점을 눌러 고름.
 */

private val KST: ZoneId = ZoneId.of("Asia/Seoul")
private val ON = Color(0xFF2E9E5B)
private val OFF = Color(0xFFD7262E)
/** 같은 구간을 다니는 다른 노선은 이만큼까지 살펴봄 */
private const val MAX_OTHERS = 12
/** 길 모양을 이만큼 기다려도 안 오면 정류장 사이를 곧게 이어 넣을 수 있게 함 */
private const val SHAPE_WAIT_MS = 10_000L

private class OpenRoute(val route: BusRoute, val stops: List<RouteStop>) {
    val heads = MyTrips.headings(stops)
    var line by mutableStateOf<List<LatLng>?>(null)
    var waiting by mutableStateOf(true)
    val color get() = busRouteColor(route.routeType)
}
private class Other(val route: BusRoute, val cut: Pair<Int, Int>, val stops: Int, val meters: Double)
private class Section(val names: List<String>, val at: Set<Int>, val points: List<LatLng>, val ways: List<List<Int>> = emptyList()) { val meters = Shapes.length(points) }

/** 탈것 하나를 고르는 중. [index] 번째를 바꿈(-1 이면 더하기) */
private class Pick(val index: Int, was: MyTrips.Ride?, private val scope: CoroutineScope) {
    var kind by mutableStateOf(if (was?.kind == MyTrips.Kind.Subway) MyTrips.Kind.Subway else MyTrips.Kind.Bus)
    var q by mutableStateOf(if (was?.kind == MyTrips.Kind.Bus) was.no else "")
    var bus by mutableStateOf<OpenRoute?>(null)
    var sub by mutableStateOf<RideLines.Line?>(null)
    var a by mutableStateOf<Int?>(null)
    var b by mutableStateOf<Int?>(null)
    var way by mutableIntStateOf(0)
    var msg by mutableStateOf("")
    var others by mutableStateOf<List<Other>?>(null)
    var othersNote by mutableStateOf("")
    /** 받는 중인 것. 새로 고르면 앞의 것을 멈춤 (늦게 온 답이 고른 것을 덮지 않게) */
    private var job: Job? = null
    /** 다른 노선 찾기는 따로: 길 모양을 받는 중이어도 그쪽을 멈추지 않게 */
    private var othersJob: Job? = null
    val open get() = bus != null || sub != null

    init {
        if (was != null) job = scope.launch {
            if (was.kind == MyTrips.Kind.Subway) {
                val l = RideLines.byName(withContext(Dispatchers.IO) { RideLines.all() }, was.no) ?: return@launch
                fun at(n: String) = l.stations.indexOfFirst { StationName.norm(it.name) == StationName.norm(n) }.takeIf { it >= 0 }
                val i = at(was.board); val j = at(was.alight)
                val w = if (i != null && j != null) RideLines.ways(l, i, j) else emptyList()
                sub = l; a = i; b = j.takeIf { w.isNotEmpty() }
                way = w.indexOfFirst { idx -> idx.map { StationName.norm(l.stations[it].name) } == was.stops.map(StationName::norm) }.coerceAtLeast(0)
            } else if (was.routeId != null) {
                val r = withContext(Dispatchers.IO) { StopDb.peek()?.routeById(was.routeId) }
                    ?: GyeonggiRouteBook.get(Graph.gyeonggi)?.get(was.routeId) ?: was.city?.let { BusRoute(was.routeId, was.no, null, null, null, null, null, null, null, null, it) } ?: return@launch
                load(r, was.stops.ifEmpty { listOf(was.board, was.alight) }, null, null)
            }
        }
    }

    fun openRoute(r: BusRoute, cut: Pair<Int, Int>? = null, stop: BusStop? = null) {
        job?.cancel()
        job = scope.launch { load(r, null, cut, stop) }
    }
    fun openLine(l: RideLines.Line, at: Int?) { job?.cancel(); clear(); sub = l; a = at }

    private suspend fun load(r: BusRoute, names: List<String>?, cut: Pair<Int, Int>?, stop: BusStop?) {
        msg = "노선을 받는 중..."
        val stops = rideStopsFor(Graph.repo, r.routeId, r.cityCode).filter { it.lat != null && it.lng != null }
        if (stops.size < 2) { msg = "이 노선의 정류장 목록을 받지 못했어요"; return }
        clear()
        val o = OpenRoute(r, stops)
        val c = cut ?: names?.let { MyTrips.findCut(stops, it) }
        a = c?.first ?: stop?.let { s ->
            stops.indexOfFirst { TagoIds.legacy(it.nodeId) == TagoIds.legacy(s.nodeId) }.takeIf { it >= 0 }
                ?: stops.indexOfFirst { s.lat != null && s.lng != null && com.eunho.tagohub.core.Geo.meters(it.lat!!, it.lng!!, s.lat!!, s.lng!!) < 60 }.takeIf { it >= 0 }
        }
        b = c?.second
        bus = o
        o.line = withTimeoutOrNull(SHAPE_WAIT_MS) { AppShapes.ride(r.routeId, r.routeNo) }?.takeIf { it.size > 1 }
        o.waiting = false
    }

    private fun clear() { othersJob?.cancel(); bus = null; sub = null; a = null; b = null; way = 0; msg = ""; others = null; othersNote = "" }
    fun close() { job?.cancel(); clear() }

    /** 정류장·역 하나를 누름: 처음은 승차, 다음은 하차 */
    fun choose(i: Int) {
        val from = a
        othersJob?.cancel()
        msg = ""; others = null; othersNote = ""; way = 0
        val l = sub; val r = bus
        if (from == null || b != null || i == from) { a = if (i == from && b == null) null else i; b = null }
        else if (l != null) { if (RideLines.ways(l, from, i).isNotEmpty()) b = i else msg = "이 두 역은 이어서 갈 수 없어요. 갈아탔으면 따로 넣어 주세요" }
        else if (r != null && MyTrips.cut(r.stops, from, i) != null) b = i
        else { a = i; msg = "앞 정류장이라 승차 정류장을 바꿨어요. 반대 방향으로 탔다면 「방면」을 보고 골라 주세요" }
    }

    fun section(): Section? {
        val i = a ?: return null; val j = b ?: return null
        sub?.let { l ->
            val w = RideLines.ways(l, i, j)
            val idx = w.getOrNull(way) ?: w.firstOrNull() ?: return null
            return Section(idx.map { l.stations[it].name }, idx.toSet(), l.path(idx), w)
        }
        val r = bus ?: return null
        val cut = MyTrips.cut(r.stops, i, j) ?: return null
        fun at(k: Int) = LatLng(r.stops[k].lat!!, r.stops[k].lng!!)
        // 순환 노선이 종점을 지나가면 종점에서 나눠 자름 (선은 기점에서 종점까지 하나)
        val parts = (if (j > i) listOf(cut) else listOf((i..r.stops.lastIndex).toList(), (0..j).toList())).filter { it.size > 1 }
        return Section(cut.map { r.stops[it].name }, cut.toSet(), parts.flatMap { p -> p.map(::at).let { s -> r.line?.let { Shapes.rideLine(it, s) } ?: s } })
    }

    /** 같은 정류장에서 타고 내릴 수 있는 다른 노선 */
    fun findOthers() {
        val r = bus ?: return; val s1 = r.stops[a ?: return]; val s2 = r.stops[b ?: return]
        othersNote = "찾는 중..."
        othersJob?.cancel()
        othersJob = scope.launch {
            suspend fun at(s: RouteStop) = (stopRoutesFor(Graph.repo, BusStop(r.route.cityCode, s.nodeId, s.name, s.nodeNo, s.lat, s.lng)) as? TagoResult.Success)?.data
            val x = at(s1); val y = at(s2)
            if (x == null || y == null) { othersNote = "다른 노선을 받지 못했어요"; return@launch }
            val second = y.map { TagoIds.legacy(it.routeId) }.toSet()
            val both = x.filter { TagoIds.legacy(it.routeId) in second && TagoIds.legacy(it.routeId) != TagoIds.legacy(r.route.routeId) }.distinctBy { Triple(it.routeNo, it.startName, it.endName) }
            val list = both.take(MAX_OTHERS).map { o ->
                async {
                    val city = o.cityCode.ifEmpty { r.route.cityCode }
                    val l = rideStopsFor(Graph.repo, o.routeId, city).filter { it.lat != null && it.lng != null }
                    MyTrips.sameCut(l, s1, s2)?.let { c -> val idx = MyTrips.cut(l, c.first, c.second)!!; Other(o.copy(cityCode = city), c, idx.size - 1, Shapes.length(idx.map { LatLng(l[it].lat!!, l[it].lng!!) })) }
                }
            }.awaitAll().filterNotNull().sortedBy { it.stops }
            others = list
            othersNote = if (list.isEmpty()) "이 구간을 바로 가는 다른 노선이 없어요" else if (both.size > MAX_OTHERS) "먼저 찾은 ${MAX_OTHERS}개 노선만 살펴봤어요." else ""
        }
    }

    fun leg(): MyTrips.Leg? {
        val s = section() ?: return null
        val r = bus?.route
        if (bus?.waiting == true) return null
        return MyTrips.Leg(MyTrips.Ride(kind, r?.routeNo ?: sub!!.name, s.names.first(), s.names.last(), s.meters.toInt(), r?.routeId, r?.cityCode?.ifEmpty { null }, s.names), MyTrips.thin(s.points).takeIf { it.size > 1 })
    }
}

/** 적던 것: 어두운 화면·글자 크기가 바뀌어 화면이 새로 만들어져도 남게 화면 밖에 둠 */
internal object TripDraft {
    /** 직접 넣기(0)·고치는 기록 */
    var editing by mutableStateOf<Long?>(null)
        private set
    var form: TripForm? = null
    fun open(id: Long) { form = null; editing = id }
    fun close() { form = null; editing = null }
}
internal class TripForm(was: MyTrips.Trip?) {
    val start = Instant.ofEpochMilli(was?.atMs ?: System.currentTimeMillis()).atZone(KST)
    var day by mutableStateOf(start.toLocalDate())
    var minute by mutableIntStateOf(start.hour * 60 + start.minute)
    var arrive by mutableStateOf<Int?>(null)
    var legs by mutableStateOf(was?.let { MyTrips.legs(it) }.orEmpty())
    var changed by mutableStateOf(false)
}

/** [was] 가 null 이면 새로 넣기. 저장하면 [onSaved] 에 그 번호 */
@Composable
internal fun TripEditDialog(was: MyTrips.Trip?, onClose: () -> Unit, onSaved: (Long) -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val fresh = remember { TripDraft.form == null }
    val f = remember { TripDraft.form ?: TripForm(was).also { TripDraft.form = it } }
    val start = f.start
    val startMinute = start.hour * 60 + start.minute
    val end = remember { was?.takeIf { it.real && it.sec > 0 }?.let { t -> Instant.ofEpochMilli(t.atMs + t.sec * 1000L).atZone(KST).let { it.hour * 60 + it.minute } } }
    remember { if (fresh) f.arrive = end }
    var day by f::day
    var minute by f::minute
    var arrive by f::arrive
    var legs by f::legs
    var changed by f::changed
    var error by remember { mutableStateOf<String?>(null) }
    var pick by remember { mutableStateOf<Pick?>(null) }
    var leaving by remember { mutableStateOf(false) }
    val touched = changed || day != start.toLocalDate() || minute != startMinute || arrive != end

    fun back() {
        val p = pick
        if (p == null) { if (touched) leaving = true else onClose() }
        else if (p.open) p.close() else { p.close(); pick = null }
    }
    fun save() {
        val at = if (was != null && day == start.toLocalDate() && minute == startMinute) was.atMs else MyTrips.whenOf(day, minute)
        error = when {
            legs.isEmpty() -> "탄 버스나 지하철을 하나 이상 넣어 주세요"
            at > System.currentTimeMillis() + 60_000 && at != was?.atMs -> "아직 오지 않은 시각이에요. 다녀온 이동만 넣을 수 있어요"
            else -> null
        }
        if (error != null) return
        val base = was ?: MyTrips.Trip(at, at, "", "", 0, 0, emptyList(), emptyList(), hand = true)
        var t = (if (changed) MyTrips.withRides(base, legs) else base).copy(atMs = at, edited = was != null)
        val e = arrive
        if (e != null) t = t.copy(sec = MyTrips.spentSec(at, day, e), real = true)
        else if (changed || t.real) t = t.copy(sec = 0, real = false)
        val id = MyTrips.store(t, was == null)
        if (id == null) error = "기록이 꽉 차서 이보다 오래된 이동은 남길 수 없어요. 안 쓰는 기록을 지우고 다시 해 주세요" else onSaved(id)
    }
    fun time(m: Int, onPick: (Int) -> Unit) = TimePickerDialog(context, { _, h, mm -> onPick(h * 60 + mm); error = null }, m / 60, m % 60, false).show()

    TripsWindow(onBack = { back() }) {
        val p = pick
        if (p != null) {
            Head(if (p.index >= 0) "탄 것 고치기" else "탄 것 고르기", if (p.open) "승차 → 하차" else "교통수단 → 노선") { back() }
            if (p.open) StopPicker(p) {
                val leg = p.leg() ?: return@StopPicker
                legs = if (p.index >= 0) legs.toMutableList().also { it[p.index] = leg } else legs + leg
                changed = true; error = null
                p.close(); pick = null
            } else RoutePicker(p)
            return@TripsWindow
        }
        Head(if (was != null) "기록 고치기" else "직접 넣기", "이 휴대폰에만 저장돼요") { back() }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Label("날짜와 시각")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                PillChip("${day.year}년 ${day.monthValue}월 ${day.dayOfMonth}일", false, {
                    DatePickerDialog(context, { _, y, m, d -> day = LocalDate.of(y, m + 1, d); error = null }, day.year, day.monthValue - 1, day.dayOfMonth).apply { datePicker.maxDate = System.currentTimeMillis() }.show()
                }, dropdown = true)
                PillChip(clockText(minute) + " 출발", false, { time(minute) { minute = it } }, dropdown = true)
                PillChip(arrive?.let { clockText(it) + " 도착" } ?: "도착 시각 넣기 (몰라도 돼요)", false, { time(arrive ?: minute) { arrive = it } }, dropdown = true)
                if (arrive != null) TextButton(onClick = { arrive = null }) { Text("도착 시각 빼기") }
            }
            Label("탄 것")
            if (legs.isEmpty()) Small("버스나 지하철을 골라 탄 곳과 내린 곳을 정해 주세요.")
            legs.forEachIndexed { i, l ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Badge(l.ride.no.ifBlank { l.ride.kind.label }, Color(tripColor(l.ride.kind, l.ride.no)))
                        Text("${l.ride.board} → ${l.ride.alight}", fontWeight = FontWeight.Bold)
                        Small(rideText(l.ride))
                    }
                    if (l.ride.kind != MyTrips.Kind.Train) TextButton(onClick = { pick = Pick(i, l.ride, scope) }) { Text("고치기") }
                    TextButton(onClick = { legs = legs.filterIndexed { k, _ -> k != i }; changed = true }) { Text("빼기") }
                }
            }
            OutlinedButton(onClick = { pick = Pick(-1, null, scope) }, Modifier.fillMaxWidth()) { Text(if (legs.isEmpty()) "버스·지하철 고르기" else "갈아탄 것 더 넣기") }
            val lines = legs.mapNotNull { l -> l.line?.takeIf { it.size > 1 }?.let { TripStroke(it, tripColor(l.ride.kind, l.ride.no), 6f) } }
            if (lines.isNotEmpty()) Box(Modifier.fillMaxWidth().height(220.dp).clipToBounds()) {
                TripPickMap(lines, listOf(TripDot(lines.first().points.first(), ON.toArgb(), 8f, "승차"), TripDot(lines.last().points.last(), OFF.toArgb(), 8f, "하차")), legs.map { it.ride }) {}
            }
            Small(if (was != null && !was.hand && !was.edited) "탄 것을 바꾸면 길찾기가 그린 걷는 길은 빠지고, 고른 정류장 사이만 남아요." else "기록은 이 휴대폰에만 있고 서버로 보내지 않아요. 노선과 정류장 목록만 받아 와요.")
        }
        error?.let { Text(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.error) }
        Button(onClick = { save() }, Modifier.fillMaxWidth().padding(16.dp).heightIn(min = 52.dp), shape = CircleShape) { Text(if (was != null) "고친 대로 저장" else "나의 이동 지도에 남기기", fontWeight = FontWeight.ExtraBold) }
    }
    if (leaving) AlertDialog(
        onDismissRequest = { leaving = false }, title = { Text("적던 것을 버릴까요?") },
        confirmButton = { TextButton(onClick = onClose) { Text("버리기", color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = { leaving = false }) { Text("계속 적기") } },
    )
}

private fun clockText(m: Int) = "%s %d:%02d".format(if (m < 720) "오전" else "오후", (m / 60 + 11) % 12 + 1, m % 60)
internal fun rideText(r: MyTrips.Ride) = listOfNotNull(if (r.stops.size > 1) "${r.stops.size - 1}정거장" else null, if (r.meters > 0) NavText.short(r.meters.toDouble()) else null).joinToString(" · ")

@Composable
private fun Head(title: String, sub: String, onBack: () -> Unit) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "뒤로") }
    Column(Modifier.weight(1f)) { Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold); Small(sub) }
}
@Composable
private fun Label(t: String, modifier: Modifier = Modifier) = Text(t, modifier.padding(top = 10.dp), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold)
@Composable
private fun Small(t: String, modifier: Modifier = Modifier) = Text(t, modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
@Composable
private fun Badge(no: String, color: Color) = Text(no, Modifier.background(color, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 2.dp), color = Color.White, fontWeight = FontWeight.Bold)

private fun LazyListScope.routeRows(list: List<BusRoute>, cities: Map<String, String>, onPick: (BusRoute) -> Unit) = itemsIndexed(list) { _, r ->
    Column(Modifier.fillMaxWidth().clickable { onPick(r) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Badge(r.routeNo, busRouteColor(r.routeType))
        Small(listOfNotNull(cities[r.cityCode], listOfNotNull(r.startName, r.endName).joinToString(" ↔ ").ifEmpty { null }).joinToString(" · "))
    }
}

/** 노선이나 정류장·역 이름으로 찾기. 앱 안 자료에서 찾아 서버에 묻지 않음 (경기 노선 번호부만 처음 한 번 받음) */
@Composable
private fun ColumnScope.RoutePicker(p: Pick) {
    var routes by remember { mutableStateOf<List<BusRoute>>(emptyList()) }
    var stops by remember { mutableStateOf<List<BusStop>>(emptyList()) }
    var lines by remember { mutableStateOf<List<RideLines.Line>>(emptyList()) }
    var cities by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var state by remember { mutableStateOf("") }
    var at by remember { mutableStateOf<BusStop?>(null) }
    val list = rememberLazyListState()
    LaunchedEffect(p.kind, p.q, at) {
        val q = p.q.trim()
        list.scrollToItem(0)
        if (p.kind == MyTrips.Kind.Subway) {
            state = "노선을 받는 중..."
            lines = withContext(Dispatchers.IO) { RideLines.all() }
            state = if (lines.isEmpty()) "지하철 노선 자료를 열지 못했어요" else ""
            return@LaunchedEffect
        }
        val s = at
        if (s != null) {
            routes = emptyList(); stops = emptyList(); state = "서는 노선을 받는 중..."
            routes = (stopRoutesFor(Graph.repo, s) as? TagoResult.Success)?.data.orEmpty().map { if (it.cityCode.isEmpty()) it.copy(cityCode = s.cityCode) else it }
            state = if (routes.isEmpty()) "서는 노선을 찾지 못했어요" else ""
            return@LaunchedEffect
        }
        if (q.isEmpty()) { routes = emptyList(); stops = emptyList(); state = "탄 버스의 노선 번호나 정류장 이름을 적어 주세요."; return@LaunchedEffect }
        delay(250)
        state = "찾는 중..."
        val db = StopDb.peek()
        if (db == null) { state = "저장된 정류장 데이터를 열지 못했어요."; return@LaunchedEffect }
        val (r, st) = withContext(Dispatchers.IO) { cities = db.cityNames(); (if (q.any(Char::isDigit)) db.searchRoutes(q) else emptyList()) to db.search(q, 20) }
        val gg = if (q.any(Char::isDigit)) GyeonggiRouteBook.get(Graph.gyeonggi)?.let { GyeonggiRouteBook.search(it, q) }.orEmpty() else emptyList()
        routes = (r + gg).distinctBy { TagoIds.legacy(it.routeId) }   // 번호·기종점이 같아도 다른 노선이 있음 (포항 206)
            .sortedWith(compareBy({ it.routeNo != q }, { it.routeNo.length })).take(200)
        stops = st
        state = if (routes.isEmpty() && st.isEmpty()) "찾는 노선이나 정류장이 없어요" else ""
    }
    Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf(MyTrips.Kind.Bus, MyTrips.Kind.Subway).forEach { k -> PillChip(k.label, p.kind == k, { if (p.kind != k) { p.close(); p.kind = k; p.q = ""; at = null } }) }
    }
    OutlinedTextField(p.q, { p.close(); p.q = it; at = null }, Modifier.fillMaxWidth().padding(horizontal = 16.dp), singleLine = true,
        label = { Text(if (p.kind == MyTrips.Kind.Bus) "노선 번호나 정류장 이름" else "역 이름이나 노선 이름") })
    if (p.msg.isNotEmpty()) Small(p.msg, Modifier.padding(16.dp, 8.dp))
    if (state.isNotEmpty()) Small(state, Modifier.padding(16.dp, 8.dp))
    LazyColumn(Modifier.fillMaxWidth().weight(1f), list) {
        if (p.kind == MyTrips.Kind.Subway) {
            val q = p.q.trim(); val key = StationName.norm(q)
            val hits = lines.map { l -> l to if (key.isEmpty()) -1 else l.stations.indexOfFirst { StationName.norm(it.name).startsWith(key) } }.filter { (l, i) -> q.isEmpty() || i >= 0 || q.replace(" ", "") in l.name.replace(" ", "") }
            if (hits.isEmpty() && lines.isNotEmpty()) item { Small("찾는 역이나 노선이 없어요", Modifier.padding(16.dp)) }
            itemsIndexed(hits) { _, (l, i) ->
                Column(Modifier.fillMaxWidth().clickable { p.openLine(l, i.takeIf { it >= 0 }) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Badge(l.name, subwayLineColor(l.name))
                    Small(if (i >= 0) "${l.stations[i].name}역에서 탐" else "${l.stations.first().name} ~ ${l.stations.last().name}")
                }
            }
            return@LazyColumn
        }
        val s = at
        if (routes.isNotEmpty()) item { Label(if (s != null) "${s.name}에 서는 노선" else "노선", Modifier.padding(horizontal = 16.dp)) }
        routeRows(routes, cities) { p.openRoute(it, stop = s) }
        if (stops.isNotEmpty()) item { Label("정류장", Modifier.padding(horizontal = 16.dp)) }
        itemsIndexed(stops) { _, x ->
            Column(Modifier.fillMaxWidth().clickable { p.close(); at = x }.padding(horizontal = 16.dp, vertical = 10.dp)) {
                Text(x.name, fontWeight = FontWeight.Bold)
                Small(listOfNotNull(cities[x.cityCode], x.nodeNo?.let { "정류장 번호 $it" }).joinToString(" · "))
            }
        }
    }
}

/** 노선 전체를 지도에 옅게, 고른 구간은 굵게. 목록이나 지도의 점을 눌러 승차·하차를 고름 */
@Composable
private fun ColumnScope.StopPicker(p: Pick, onTake: () -> Unit) {
    val bus = p.bus; val sub = p.sub
    val color = bus?.color ?: subwayLineColor(sub?.name.orEmpty())
    val names = remember(bus, sub) { bus?.stops?.map { it.name } ?: sub?.stations?.map { it.name }.orEmpty() }
    val at = remember(bus, sub) { bus?.stops?.map { LatLng(it.lat!!, it.lng!!) } ?: sub?.stations?.map { it.at }.orEmpty() }
    val s = remember(bus, sub, p.a, p.b, p.way, bus?.line) { p.section() }
    val what = if (sub != null) "역" else "정류장"
    val list = rememberLazyListState()
    // 처음 열 때 이미 고른 곳(고치기·정류장으로 찾기)이 있으면 그 자리부터
    LaunchedEffect(bus, sub) { p.a?.let { list.scrollToItem(it) } }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Badge(bus?.route?.routeNo ?: sub?.name.orEmpty(), color)
        bus?.let { Small(listOfNotNull(it.route.startName, it.route.endName).joinToString(" ↔ "), Modifier.weight(1f)) }
    }
    listOf(Triple("승차", p.a, ON), Triple("하차", p.b, OFF)).forEach { (label, i, c) ->
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(12.dp).background(c, CircleShape))
            Small(label)
            Text(i?.let { names.getOrNull(it) } ?: "아직 안 골랐어요", Modifier.weight(1f), fontWeight = FontWeight.Bold)
            if (i != null) bus?.heads?.getOrNull(i)?.let { Small("$it 방면") }
        }
    }
    if (p.msg.isNotEmpty()) Text(p.msg, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
    if (s != null) {
        if (sub != null && s.ways.size > 1) FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            s.ways.forEachIndexed { i, w -> PillChip("${names[w[1]]} 쪽으로 · ${w.size - 1}정거장", p.way == i, { p.way = i }) }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("${s.names.size - 1}정거장 · ${NavText.short(s.meters)}", fontWeight = FontWeight.ExtraBold)
                Small(if (sub != null || bus?.line != null) "고른 구간을 지도에 굵게 그렸어요" else if (bus?.waiting == true) "길 모양을 받는 중이에요" else "노선 길 모양이 없어 정류장 사이를 곧게 이었어요")
            }
            Button(onClick = onTake, enabled = bus?.waiting != true) { Text("이 구간 넣기", fontWeight = FontWeight.Bold) }
        }
    } else Small(if (p.a == null) "탄 ${what}을 목록이나 지도에서 눌러 주세요." else "이제 내린 ${what}을 눌러 주세요.", Modifier.padding(16.dp, 6.dp))
    val strokes = remember(bus, sub, bus?.line, s) {
        val whole = sub?.let { l -> l.edges.map { (i, j) -> l.path(i, j) } } ?: listOf(bus?.line ?: at)
        whole.filter { it.size > 1 }.map { TripStroke(it, color.copy(alpha = if (s != null) 0.4f else 1f).toArgb(), 4f) } + listOfNotNull(s?.points?.takeIf { it.size > 1 }?.let { TripStroke(it, color.toArgb(), 7f) })
    }
    val dots = remember(bus, sub, s, p.a, p.b) {
        at.mapIndexed { i, x -> if (i == p.a || i == p.b) TripDot(x, (if (i == p.a) ON else OFF).toArgb(), 8f, (if (i == p.a) "승차 · " else "하차 · ") + names[i]) else TripDot(x, null, if (s != null && i in s.at) 5f else 4f, null, color.toArgb()) }
    }
    Box(Modifier.fillMaxWidth().weight(1f).clipToBounds()) { TripPickMap(strokes, dots, listOf(bus, sub, s?.let { listOf(p.a, p.b, p.way) }), s?.points ?: at) { p.choose(it) } }
    LazyColumn(Modifier.fillMaxWidth().weight(1f), list) {
        itemsIndexed(names) { i, n ->
            val on = if (i == p.a) "승차" else if (i == p.b) "하차" else null
            bus?.heads?.let { h -> if (i == 0 || h[i] != h[i - 1]) Label("${h[i]} 방면", Modifier.padding(horizontal = 16.dp)) }
            Row(Modifier.fillMaxWidth().semantics { selected = on != null }.background(if (s != null && i in s.at) color.copy(alpha = 0.12f) else Color.Transparent).clickable { p.choose(i) }.heightIn(min = 48.dp).padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(10.dp).background(if (i == p.a) ON else if (i == p.b) OFF else color, CircleShape))
                Text(n, Modifier.weight(1f))
                if (on != null) Badge(on, if (i == p.a) ON else OFF)
            }
        }
        if (s != null && bus != null) {
            item { if (p.others == null && p.othersNote.isEmpty()) TextButton(onClick = { p.findOthers() }, Modifier.padding(horizontal = 8.dp)) { Text("같은 구간을 다니는 다른 노선 보기") } }
            p.others?.takeIf { it.isNotEmpty() }?.let { l ->
                item { Label("같은 구간을 다니는 다른 노선", Modifier.padding(horizontal = 16.dp)) }
                itemsIndexed(l) { _, o ->
                    Column(Modifier.fillMaxWidth().clickable { p.openRoute(o.route, cut = o.cut) }.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Badge(o.route.routeNo, busRouteColor(o.route.routeType))
                        Small(listOfNotNull(listOfNotNull(o.route.startName, o.route.endName).joinToString(" ↔ ").ifEmpty { null }, "${o.stops}정거장", "정류장 사이 ${NavText.short(o.meters)}", o.route.interval?.takeIf { it > 0 }?.let { "배차 ${it}분" }).joinToString(" · "))
                        Small("누르면 이 노선으로 바꿔요")
                    }
                }
            }
            if (p.othersNote.isNotEmpty()) item { Small(p.othersNote, Modifier.padding(16.dp)) }
        }
    }
}

internal class TripStroke(val points: List<LatLng>, val color: Int, val width: Float)
/** [fill] 이 null 이면 흰 점에 [ring] 테두리 */
internal class TripDot(val at: LatLng, val fill: Int?, val r: Float, val label: String?, val ring: Int = android.graphics.Color.WHITE)

/** 정류장 점을 그리고, 누른 자리에서 가장 가까운 점을 알려 줌 */
private class DotOverlay(private val density: Float, private val onTap: (Int) -> Unit) : Overlay() {
    var dots: List<TripDot> = emptyList()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 13 * density; color = android.graphics.Color.WHITE; isFakeBoldText = true }
    private val pt = Point()
    private fun at(d: TripDot, pj: Projection) = pj.toPixels(GeoPoint(d.at.lat, d.at.lng), pt)
    override fun draw(c: Canvas, pj: Projection) {
        // 고른 두 점과 이름은 맨 위에
        for (d in dots.sortedBy { it.label != null }) {
            at(d, pj)
            paint.color = d.ring; c.drawCircle(pt.x.toFloat(), pt.y.toFloat(), (d.r + 2) * density, paint)
            paint.color = d.fill ?: android.graphics.Color.WHITE; c.drawCircle(pt.x.toFloat(), pt.y.toFloat(), d.r * density, paint)
            val l = d.label ?: continue
            val x = pt.x + 14 * density; val w = text.measureText(l)
            c.drawRoundRect(x, pt.y - 11 * density, x + w + 12 * density, pt.y + 11 * density, 6 * density, 6 * density, paint)
            c.drawText(l, x + 6 * density, pt.y + 5 * density, text)
        }
    }
    override fun onSingleTapConfirmed(e: MotionEvent, map: MapView): Boolean {
        val near = dots.indices.map { i -> at(dots[i], map.projection); i to Math.hypot((pt.x - e.x).toDouble(), (pt.y - e.y).toDouble()) }.minByOrNull { it.second } ?: return false
        if (near.second > 24 * density) return false
        onTap(near.first)
        return true
    }
}

@Composable
private fun TripPickMap(strokes: List<TripStroke>, dots: List<TripDot>, key: Any?, fit: List<LatLng> = strokes.flatMap { it.points }, onDot: (Int) -> Unit) {
    val ctx = LocalContext.current
    val density = ctx.resources.displayMetrics.density
    val tap by rememberUpdatedState(onDot)
    val lineLayer = remember { FolderOverlay() }
    val dotLayer = remember { DotOverlay(density) { tap(it) } }
    val map = remember { newTripMap(ctx, listOf(lineLayer, dotLayer)) }
    DisposableEffect(Unit) { map.onResume(); onDispose { map.onPause(); map.onDetach() } }
    LaunchedEffect(strokes, dots) {
        lineLayer.items.clear()
        strokes.forEach { s ->
            lineLayer.add(Polyline(map).apply {
                setPoints(s.points.map { GeoPoint(it.lat, it.lng) })
                outlinePaint.color = s.color
                outlinePaint.strokeWidth = s.width * density
                outlinePaint.strokeJoin = Paint.Join.ROUND
                outlinePaint.strokeCap = Paint.Cap.ROUND
                setInfoWindow(null)
                setOnClickListener { _, _, _ -> false }
            })
        }
        dotLayer.dots = dots
        map.invalidate()
    }
    // 고른 것이 바뀔 때만 맞춤 (손으로 옮긴 지도를 되돌리지 않게)
    LaunchedEffect(key) {
        if (fit.size < 2) return@LaunchedEffect
        val box = BoundingBox.fromGeoPoints(fit.map { GeoPoint(it.lat, it.lng) })
        val go = { map.zoomToBoundingBox(box, false, (40 * density).toInt(), 17.0, null); Unit }
        if (map.width > 0) go() else map.addOnFirstLayoutListener { _, _, _, _, _ -> go() }
    }
    AndroidView(factory = { map }, modifier = Modifier.fillMaxSize())
}
