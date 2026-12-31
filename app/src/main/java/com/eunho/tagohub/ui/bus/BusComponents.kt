package com.eunho.tagohub.ui.bus

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DirectionsBus
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoTime
import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.BusLocation
import com.eunho.tagohub.data.BusRoute
import com.eunho.tagohub.data.BusStop
import com.eunho.tagohub.data.RouteStop
import com.eunho.tagohub.ui.common.AnimatedValueText
import com.eunho.tagohub.ui.common.FitText
import com.eunho.tagohub.ui.common.LoadView
import com.eunho.tagohub.ui.common.MessageBox
import com.eunho.tagohub.ui.common.Pill
import com.eunho.tagohub.ui.common.PlacePickerSheet
import com.eunho.tagohub.ui.common.ScreenTitle
import com.eunho.tagohub.ui.common.SearchBox
import com.eunho.tagohub.ui.common.SectionHeader
import com.eunho.tagohub.ui.common.Tnum
import com.eunho.tagohub.ui.theme.BoardColor
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.theme.busRouteColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalTime
import kotlin.coroutines.resume

private fun LocalTime.hhmm() = TagoTime.clockText(hour * 60 + minute)

@Composable
internal fun RouteListRow(r: BusRoute, region: String? = null, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Pill(r.routeNo, busRouteColor(r.routeType), Modifier.widthIn(min = 48.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                listOfNotNull(r.startName, r.endName).joinToString(" ↔ ").ifEmpty { r.routeNo },
                style = MaterialTheme.typography.bodyLarge,
            )
            val sub = listOfNotNull(region, r.routeType).joinToString("   ")
            if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun StopListRow(s: BusStop, distance: String?, region: String? = null, numbers: String? = null, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(s.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            val sub = listOfNotNull(region, (numbers ?: s.nodeNo)?.let { "정류장 번호 $it" }).joinToString("   ")
            if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        distance?.let { Text(it, style = MaterialTheme.typography.bodyMedium.merge(Tnum), color = ModeColor.BusText) }
    }
}

/** 도착 예정 시각이 이만큼 지나도 "정류장 도착"이 남으면 화면에서 숨김 */
private const val STALE_ARRIVED_SEC = 60

/** elapsedSec: 도착정보를 받은 뒤 지난 초. 다음 갱신 전까지 매초 줄어든다 */
/** dirLabel: 정류장 방면 (회차 노선에만 붙임 — 편도 노선은 기점-종점으로 충분) */
/** onBell: 승차 알림 종 (null 이면 안 보임), bellOn: 이 노선에 승차 알림이 켜져 있음 */
@Composable
internal fun StopRouteItem(
    row0: StopRouteRow,
    elapsedSec: Int = 0,
    dirLabel: String? = null,
    bellOn: Boolean = false,
    onBell: (() -> Unit)? = null,
    plan: Pair<List<Int>, Boolean>? = null,
    onClick: () -> Unit,
) {
    // API 가 "정류장 도착"을 계속 주는 지역(전주 등)은 버스가 떠난 뒤에도 몇 분씩 남는다.
    // 도착 예정 시각이 1분 넘게 지난 "도착"만 화면에서 숨긴다 (값을 새로 만들지는 않음).
    // 전주처럼 버스가 있는 정류장을 주는 곳은 "1개 전"도: 도착 예정이 1분 넘게 지났는데 아직 한 정류장 앞이면 이미 지나간 것 (자료가 1~2분 늦음)
    val row = row0.copy(arrivals = row0.arrivals.filterNot { a ->
        val sec = a.arrSeconds
        !a.waiting && !a.departing && (a.prevStops == 0 || (a.prevStops == 1 && a.atStop != null)) && sec != null && sec + STALE_ARRIVED_SEC < elapsedSec
    })
    // 1분 30초 안으로 다가온 버스를 마지막으로 본 때(분): 그 버스가 간 뒤 같은 차의 시간표 시각을 "4분 후"로 다시 보이지 않게 (웹 bus.js nearAt)
    val nearAt = androidx.compose.runtime.saveable.rememberSaveable(row0.routeId) { androidx.compose.runtime.mutableIntStateOf(-1) }
    row.arrivals.firstOrNull()?.let { a ->
        val near = !a.waiting && !a.departing && (a.arrSeconds ?: Int.MAX_VALUE) - elapsedSec <= 90
        androidx.compose.runtime.SideEffect { if (near) nearAt.intValue = java.time.LocalTime.now().let { it.hour * 60 + it.minute } }
    }
    val cs = MaterialTheme.colorScheme
    val variant = cs.onSurfaceVariant
    // 실시간 값은 빨강(오류색), 위치·배차로 어림한 값은 회색
    val live = cs.error
    // 큰 글씨면 오른쪽 칸을 없애고 번호 아래로 쌓음 (번호가 "1-1…"로 잘렸음 2026-12-22)
    val big = com.eunho.tagohub.ui.common.isBigText()
    val arrivals: @Composable (Modifier, Alignment.Horizontal) -> Unit = { mod, side ->
        // 오른쪽: 첫 차·다음 차를 한 줄씩 "4분 17초 (6개 전)". 너비를 묶어 긴 글("내일 09:10 · 하루 1번 · …")은 두 줄로 (왼쪽 번호 자리를 밀어내지 않게)
        Column(mod, horizontalAlignment = side) {
            val first = row.arrivals.getOrNull(0)
            val second = row.arrivals.getOrNull(1)
            // 도착 정보가 없으면 "정보없음" 대신 첫차·막차·배차로: 운행종료 + 첫차까지 남은 시간, 운행 중이면 다음 출발 어림 (첫차·막차를 모를 때만 정보없음)
            // 이 정류장 시간표를 알면 다음 시각을 먼저 (막차만 보여 하루 두 번뿐인 것처럼 보이지 않게)
            val noLive = if (first == null) java.time.LocalTime.now().let { it.hour * 60 + it.minute }.let { n ->
                com.eunho.tagohub.data.NoLiveText.planned(plan?.first, plan?.second == true, n, nearAt.intValue.takeIf { it >= 0 })
                    ?: com.eunho.tagohub.data.NoLiveText.describe(row.firstTime, row.lastTime, row.interval, n)?.let {
                        // 시간표를 받는 몇 초 동안 "막차 18:35"가 다음 차처럼 보이지 않게
                        if (plan == null && it.main.startsWith("막차")) com.eunho.tagohub.data.NoLiveText.Text("시간표 받는 중", null, false) else it
                    }
            } else null
            if (first == null) {
                Text(noLive?.main ?: if (row.ended) "운행 종료" else "정보없음", style = MaterialTheme.typography.bodyLarge, color = variant, maxLines = 1)
                noLive?.sub?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = variant, maxLines = if (big) 4 else 2, textAlign = if (big) androidx.compose.ui.text.style.TextAlign.Start else androidx.compose.ui.text.style.TextAlign.End) }
            } else {
                // 오는 차가 첫차·막차면 시각 앞에 표시 (사용자 요청 2026-12-17)
                val nowMin = java.time.LocalTime.now().let { it.hour * 60 + it.minute }
                val tags = listOf(0, 1).map { if (row.arrivals.getOrNull(it)?.hold != null) null else com.eunho.tagohub.data.NoLiveText.tripTag(row.firstTime, row.lastTime, row.interval, nowMin, it, row.arrivals.size) }
                for ((i, a) in listOf(first, second).withIndex()) {
                    if (a == null) {
                        // 다음 차: 막차가 오는 중이면 그 뒤로는 운행 종료, 아니면 막차 시각을 알면 그것, 모르면 정보없음
                        if (i == 1 && tags[0] == "막차") Text("이후 운행 종료", style = MaterialTheme.typography.bodyMedium, color = variant)
                        else if (i == 1) Text(row.lastTime?.let { if (com.eunho.tagohub.data.NoLiveText.onceADay(row.firstTime, it)) "하루 1번 $it" else if (row.routeId.startsWith("SEB")) "막차 $it" else "기점 막차 $it" } ?: "정보없음", style = MaterialTheme.typography.bodyMedium, color = variant)
                        continue
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        tags[i]?.let { t ->
                            com.eunho.tagohub.ui.common.Pill(t, if (t == "막차") cs.error else cs.primary)
                            Spacer(Modifier.width(4.dp))
                        }
                        // 남은 시간은 바뀐 숫자만 굴러 올라오고, 괄호 속 "(6개 전 · 저상)"은 그대로 (Motion.kt RollingText)
                        val v = compactArrival(arrivalLine(a, elapsedSec))
                        val cut = v.indexOf(" (").takeIf { it > 0 } ?: v.length
                        val st = (if (i == 0) MaterialTheme.typography.bodyLarge else MaterialTheme.typography.bodyMedium).merge(Tnum)
                        val col = if (a.estimated || a.scheduled || a.departing || a.hold != null) variant else live
                        val fw = if (i == 0) FontWeight.Bold else FontWeight.Medium
                        com.eunho.tagohub.ui.common.RollingText(v.substring(0, cut), st, col, fontWeight = fw)
                        if (cut < v.length) Text(v.substring(cut), style = st, color = col, fontWeight = fw, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
    // 노선 한 칸: 흰 바탕에 [종류 배지][번호 (기점-종점)] / 방향 줄, 오른쪽에 도착 두 줄과 동그란 종 버튼. 칸 사이는 가는 줄
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(start = 16.dp, end = 12.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                row.routeType?.takeIf { it.isNotBlank() }?.let { t ->
                    Text(
                        t.removeSuffix("버스"),
                        Modifier.background(busRouteColor(t), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp),
                        color = Color.White, fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1,
                    )
                    Spacer(Modifier.width(6.dp))
                }
                val ends = listOfNotNull(row.startName, row.endName).joinToString("-")
                // 번호는 늘 다 보이게 따로 (예전엔 번호·기종점을 한 글로 잘라서, 오른쪽 글이 길면 번호까지 ".." 만 보였음 2026-12-01)
                Text(
                    row.routeNo, color = cs.onSurface, fontSize = 18.sp, lineHeight = 22.sp, fontWeight = FontWeight.ExtraBold,
                    maxLines = 1, softWrap = false,
                )
                if (ends.isNotEmpty()) Text(
                    "($ends)", Modifier.weight(1f, fill = false),
                    color = cs.onSurface, fontSize = 18.sp, lineHeight = 22.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            val a0 = row.arrivals.firstOrNull()
            val roundTrip = com.eunho.tagohub.data.RouteDirections.isRoundTrip(row.startName, row.endName)
            // 방향(지역 API, 없으면 순환 노선의 방향) · 다른 시군 · 현재 정류장(지역 API)
            val dir = a0?.towards?.let { "$it 방향" } ?: if (roundTrip) dirLabel?.let { "$it 방향" } else null
            val sub = listOfNotNull(row.region, dir, a0?.atStop?.let { "현재 $it" }).joinToString(" · ").ifEmpty { null }
            if (sub != null) Text(sub, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodyMedium, color = variant, maxLines = if (big) 3 else 1, overflow = TextOverflow.Ellipsis)
            if (big) arrivals(Modifier.padding(top = 6.dp), Alignment.Start)
        }
        if (!big) {
            Spacer(Modifier.width(10.dp))
            arrivals(Modifier.widthIn(max = 168.dp), Alignment.End)
        }
        if (onBell != null) {
            Spacer(Modifier.width(10.dp))
            Surface(
                onClick = onBell,
                shape = CircleShape,
                color = if (bellOn) cs.primaryContainer else Color.Transparent,
                border = androidx.compose.foundation.BorderStroke(1.dp, if (bellOn) cs.primary else cs.outlineVariant),
                modifier = Modifier.size(40.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        if (bellOn) Icons.Filled.NotificationsActive else Icons.Outlined.NotificationsNone,
                        contentDescription = if (bellOn) "승차 알림 끄기" else "승차 알림",
                        tint = if (bellOn) cs.primary else variant,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
    }
}

/** "4분 17초 · 6정류장 전 · 저상" → "4분 17초 (6개 전 · 저상)" (정류장 칸 오른쪽에 한 줄로) */
private fun compactArrival(line: String): String {
    val parts = line.split(" · ")
    if (parts.size < 2) return line
    val rest = parts.drop(1).joinToString(" · ") { it.replace("정류장 전", "개 전") }
    return "${parts.first()} ($rest)"
}

/** 도착 문구: 항상 초까지 + 남은 정류장 + 저상 (TAGO 버스도착정보 필드 그대로) */
internal fun arrivalLine(a: BusArrival, elapsedSec: Int): String = com.eunho.tagohub.data.ArrivalText.line(a, elapsedSec)

/** 노선 타임라인 왼쪽 여백 너비 (차량번호·회차 알약이 들어감) */
private val TIMELINE_GUTTER = 108.dp

@Composable
internal fun TurnMarker(color: Color) {
    // 회차 표시는 노선 띠 왼쪽 여백에 알약으로 (정류장 도착 앱처럼)
    Row(Modifier.padding(start = 12.dp, top = 2.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(TIMELINE_GUTTER), contentAlignment = Alignment.CenterEnd) {
            Pill("회차", color, filled = false)
        }
        Box(Modifier.width(34.dp), contentAlignment = Alignment.Center) {
            Box(
                Modifier
                    .width(8.dp)
                    .height(24.dp)
                    .background(color)
            )
        }
    }
}

@Composable
internal fun TimelineRow(
    s: RouteStop,
    color: Color,
    isFirst: Boolean,
    isLast: Boolean,
    buses: List<BusLocation>,
    /** 이 정류장을 막 떠나 다음 정류장으로 가는 중인 버스 (띠의 아래쪽, 다음 정류장 바로 앞에 그림) */
    between: List<BusLocation> = emptyList(),
    focused: Boolean,
    /** 이 정류장 첫차·막차 예상 시각 ("07:24 - 23:12") */
    times: String? = null,
    /** 실시간 도착 ("3정류장 전 · 5분 후"). 있으면 이름 아래에 빨간 글씨로 */
    live: String? = null,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clickable(onClick = onClick)
            .background(if (focused) color.copy(alpha = 0.10f) else Color.Transparent)
            .padding(start = 12.dp, end = 16.dp),
    ) {
        // 왼쪽 여백: 이 정류소에 있는 버스의 차량번호 알약 (노선 띠 바로 옆)
        Box(Modifier.width(TIMELINE_GUTTER).fillMaxHeight(), contentAlignment = Alignment.CenterEnd) {
            buses.firstOrNull()?.let { b ->
                Column(horizontalAlignment = Alignment.End) {
                    // 차량번호는 ... 으로 잘리지 않게: 자리가 모자라면 글자만 줄여 끝까지 보임
                    FitText(
                        (busTag(b) ?: "운행 중") + (b.crowd?.let { " · $it" } ?: "") + if (buses.size > 1) " 외 ${buses.size - 1}" else "",
                        Modifier
                            .padding(end = 6.dp)
                            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
                            .padding(horizontal = 8.dp, vertical = 3.dp),
                        maxSizeSp = 12f, minSizeSp = 8f,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
            // 이 정류소를 떠나 다음 정류소로 가는 중인 버스: 아래쪽(다음 정류소 바로 앞)에 차량번호
            between.firstOrNull()?.let { b ->
                Column(Modifier.align(Alignment.BottomEnd).padding(bottom = 2.dp), horizontalAlignment = Alignment.End) {
                    FitText(
                        (busTag(b) ?: "운행 중") + (b.crowd?.let { " · $it" } ?: "") + if (between.size > 1) " 외 ${between.size - 1}" else "",
                        Modifier
                            .padding(end = 6.dp)
                            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                        maxSizeSp = 11f, minSizeSp = 8f,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }
        Box(
            Modifier
                .width(34.dp)
                .fillMaxHeight(),
            contentAlignment = Alignment.Center,
        ) {
            // 노선 띠(노선도처럼 굵게): 첫/끝 정류소에서는 반쪽만
            Column(Modifier.fillMaxHeight()) {
                Box(
                    Modifier
                        .width(8.dp)
                        .weight(1f)
                        .background(if (isFirst) Color.Transparent else color)
                )
                Box(
                    Modifier
                        .width(8.dp)
                        .weight(1f)
                        .background(if (isLast) Color.Transparent else color)
                )
            }
            if (between.isNotEmpty()) {
                // 떠난 버스: 띠 아래쪽에 작은 앰버 원 (정류소 점과 겹치지 않게)
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 2.dp)
                        .size(18.dp)
                        .clip(CircleShape)
                        .background(BoardColor.AmberFill)
                        .border(2.dp, color, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Filled.DirectionsBus, contentDescription = "이동 중인 버스", tint = BoardColor.OnAmber, modifier = Modifier.size(10.dp))
                }
            }
            // 정류소 점은 늘 그리고, 버스가 닿으면 그 위에 버스 원이 통통 튀며 나타남 (떠나면 작아지며 사라짐)
            Box(
                Modifier
                    .size(18.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface)
                    .border(3.dp, color, CircleShape)
            )
            androidx.compose.animation.AnimatedVisibility(
                visible = buses.isNotEmpty(),
                enter = androidx.compose.animation.scaleIn(androidx.compose.animation.core.spring(dampingRatio = 0.45f, stiffness = 500f), initialScale = 0.3f) + androidx.compose.animation.fadeIn(),
                exit = androidx.compose.animation.scaleOut(targetScale = 0.4f) + androidx.compose.animation.fadeOut(),
            ) {
                // 버스가 있는 정류소: 앰버 원에 버스 아이콘
                Box(
                    Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(BoardColor.AmberFill)
                        .border(3.dp, color, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Filled.DirectionsBus, contentDescription = "버스", tint = BoardColor.OnAmber, modifier = Modifier.size(16.dp))
                }
            }
        }
        Column(
            Modifier
                .weight(1f)
                .padding(horizontal = 10.dp, vertical = 11.dp)
        ) {
            Text(
                s.name,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (focused || buses.isNotEmpty()) FontWeight.Black else FontWeight.Medium,
            )
            if (live != null) Text(live, style = MaterialTheme.typography.bodyMedium.merge(Tnum), fontWeight = FontWeight.ExtraBold, color = Color(0xFFD92D20))
            val sub = listOfNotNull(times, s.nodeNo).joinToString("   ")
            if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall.merge(Tnum), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// ───────────────────────── 위치 ─────────────────────────

internal fun hasLocationPermission(ctx: Context): Boolean =
    ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

/** 휴대폰이 이미 알고 있는 마지막 위치 (기다림 없이 바로) */
@SuppressLint("MissingPermission")
internal fun lastKnownLocation(ctx: Context): Location? {
    val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    return lm.getProviders(true)
        .mapNotNull { p -> runCatching { lm.getLastKnownLocation(p) }.getOrNull() }
        .maxByOrNull { it.time }
}

/** 내 위치 계속 받기 (GPS·네트워크, 2초 또는 3m 마다). 돌려주는 함수를 부르면 멈춤 */
@SuppressLint("MissingPermission")
internal fun startLocationUpdates(ctx: Context, minMeters: Float = 3f, onLocation: (Location) -> Unit): () -> Unit {
    if (!hasLocationPermission(ctx)) return {}
    val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    // 람다로 쓰면 안드로이드 10 이하에서 위치를 끄고 켤 때 없는 함수를 불러 튕기므로 모두 적음
    val listener = object : android.location.LocationListener {
        override fun onLocationChanged(location: Location) = onLocation(location)
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
    }
    // 꺼져 있어도 걸어 둠: 앱을 켠 채 위치를 켜면 바로 받게 (전에는 앱을 나갔다 와야 잡혔음, 2026-12-31)
    listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .forEach { p -> runCatching { lm.requestLocationUpdates(p, 2000L, minMeters, listener, android.os.Looper.getMainLooper()) } }
    return { runCatching { lm.removeUpdates(listener) } }
}

/** Play 서비스 없이 LocationManager 만 사용. 2분 이내 캐시 → 없으면 1회 측위(최대 10초) */
@SuppressLint("MissingPermission")
internal suspend fun currentLocation(ctx: Context): Location? {
    val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    val last = lm.getProviders(true)
        .mapNotNull { p -> runCatching { lm.getLastKnownLocation(p) }.getOrNull() }
        .maxByOrNull { it.time }
    if (last != null && System.currentTimeMillis() - last.time < 120_000) return last
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return last

    val provider = when {
        lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
        lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
        else -> return last
    }
    val fresh = withTimeoutOrNull(10_000) {
        suspendCancellableCoroutine<Location?> { cont ->
            val signal = CancellationSignal()
            cont.invokeOnCancellation { signal.cancel() }
            lm.getCurrentLocation(provider, signal, ctx.mainExecutor) { loc ->
                if (cont.isActive) cont.resume(loc)
            }
        }
    }
    return fresh ?: last
}
