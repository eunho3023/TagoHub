@file:OptIn(ExperimentalMaterial3Api::class)

package com.eunho.tagohub.ui.coach

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.eunho.tagohub.core.Fmt
import com.eunho.tagohub.core.Load
import com.eunho.tagohub.core.TagoResult
import com.eunho.tagohub.core.TagoTime
import com.eunho.tagohub.core.toLoad
import com.eunho.tagohub.data.ExpArrival
import com.eunho.tagohub.data.Graph
import com.eunho.tagohub.data.Place
import com.eunho.tagohub.ui.common.AnimatedValueText
import com.eunho.tagohub.ui.common.LoadView
import com.eunho.tagohub.ui.common.ChoiceTabs
import com.eunho.tagohub.ui.common.MessageBox
import com.eunho.tagohub.ui.common.OdSelector
import com.eunho.tagohub.ui.common.Pill
import com.eunho.tagohub.ui.common.PlacePickerSheet
import com.eunho.tagohub.ui.common.ScreenTitle
import com.eunho.tagohub.ui.common.Tnum
import com.eunho.tagohub.ui.theme.ModeColor
import com.eunho.tagohub.ui.timetable.TimetableController
import com.eunho.tagohub.ui.timetable.TimetablePane
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import com.eunho.tagohub.data.CoachWeekday
import kotlinx.coroutines.flow.MutableStateFlow
import java.time.LocalTime
import java.time.temporal.ChronoUnit

enum class CoachMode(val label: String) { Express("고속버스"), Suburb("시외버스"), Live("고속 실시간") }

class CoachViewModel : ViewModel() {
    private val repo = Graph.repo
    val mode = MutableStateFlow(CoachMode.Express)

    val express = TimetableController(
        scope = viewModelScope,
        placeLoader = { q -> repo.expTerminalPlaces(q) },
        gradeLoader = { repo.expGrades() },
        tripLoader = { d, a, date, g -> repo.expTrips(d.id, a.id, date, g?.id, d.name, a.name) },
        geo = com.eunho.tagohub.data.CoachTerminalGeo,
        // 출발 터미널을 고르면 도착은 거기서 가는 터미널만 (도착을 먼저 고르면 전체)
        connectedIds = { fixed, fixedIsDep -> if (fixedIsDep) repo.expDestinationIds(fixed.id) else null },
    )

    val suburb = TimetableController(
        scope = viewModelScope,
        placeLoader = { q -> repo.suburbTerminalPlaces(q) },
        gradeLoader = { repo.suburbGrades() },
        tripLoader = { d, a, date, g -> repo.suburbTrips(d.id, a.id, date, g?.id, d.name, a.name) },
        geo = com.eunho.tagohub.data.CoachTerminalGeo,
    )

    /** 시간표가 공개되지 않은 터미널이면 그 안내 ("운행편이 없어요"는 안 다니는 것처럼 보였음, 2026-12-27) */
    suspend fun noTimetableNote(express: Boolean, d: Place, a: Place, date: java.time.LocalDate): String = withContext(Dispatchers.IO) {
        val db = CoachWeekday.db()
        val none = if (db == null) null else listOf(d, a).firstOrNull { CoachWeekday.noTimetable(db, if (express) repo.expTerminalIds(it.id) else listOf(it.id)) }
        if (none != null) "${none.name}은(는) 공개된 시간표가 없어요. 버스가 다니는지, 몇 시에 있는지 터미널에 확인하세요."
        else CoachWeekday.emptyNote(d.name, a.name, java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.now(), date).toInt(), !express)
    }

    // ── 고속버스 실시간 도착 (ExpBusArrInfo: 별도 터미널 코드 체계) ──
    val liveDep = MutableStateFlow<Place?>(null)
    val liveArr = MutableStateFlow<Place?>(null)
    val live = MutableStateFlow<Load<List<ExpArrival>>>(Load.Idle)
    val liveUpdated = MutableStateFlow<LocalTime?>(null)

    fun setLiveDep(p: Place) {
        liveDep.value = p
        liveArr.value = null
        live.value = Load.Idle
    }

    fun setLiveArr(p: Place) {
        liveArr.value = p
        live.value = Load.Loading
    }

    suspend fun depPlaces(q: String) = repo.expArrDepPlaces(q)

    suspend fun arrPlaces(q: String): TagoResult<List<Place>> {
        val d = liveDep.value ?: return TagoResult.Error("출발 터미널을 먼저 선택하세요.")
        return repo.expArrDestPlaces(d.id, q)
    }

    suspend fun refreshLive() {
        val d = liveDep.value ?: return
        val a = liveArr.value ?: return
        val r = repo.expArrivalsAll(d.id, a.id)
        // 갱신 실패 시 직전 목록은 유지
        if (r is TagoResult.Success || live.value !is Load.Ok) live.value = r.toLoad()
        if (r is TagoResult.Success) liveUpdated.value = LocalTime.now()
    }
}

@Composable
fun CoachScreen(vm: CoachViewModel = viewModel()) {
    // 지도에서 고른 터미널: 고속버스에서 먼저 찾고, 없으면 시외버스
    androidx.compose.runtime.LaunchedEffect(Unit) {
        com.eunho.tagohub.ui.ModeJump.request.collect { j ->
            if (j?.kind == com.eunho.tagohub.ui.ModeJump.Kind.Coach) {
                com.eunho.tagohub.ui.ModeJump.request.value = null
                if (vm.express.jumpTo(j.name, j.asOrigin)) vm.mode.value = CoachMode.Express
                else if (vm.suburb.jumpTo(j.name, j.asOrigin)) vm.mode.value = CoachMode.Suburb
            }
        }
    }
    val mode by vm.mode.collectAsStateWithLifecycle()
    val accent = if (mode == CoachMode.Suburb) ModeColor.Suburb else ModeColor.Coach
    var leg by remember { mutableStateOf<CoachLeg?>(null) }
    leg?.let { CoachMapDialog(it) { leg = null } }

    Column(Modifier.fillMaxSize()) {
        ChoiceTabs(
            labels = CoachMode.entries.map { it.label },
            selectedIndex = mode.ordinal,
            onSelect = { vm.mode.value = CoachMode.entries[it] },
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )
        Spacer(Modifier.height(4.dp))
        when (mode) {
            CoachMode.Express -> TimetablePane(
                vm.express, ModeColor.Coach, "터미널", "전체 등급",
                "출발·도착 터미널을 고르면 배차 시간표가 표시돼요.",
                mapLabel = "지금 버스 위치를 지도에서 보기", canMap = ::canMap, onMap = { d, a -> leg = CoachLeg(true, d, a) }, emptyNote = { d, a, date -> vm.noTimetableNote(true, d, a, date) },
            )
            CoachMode.Suburb -> TimetablePane(
                vm.suburb, ModeColor.Suburb, "터미널", "전체 등급",
                "출발·도착 터미널을 고르면 배차 시간표가 표시돼요.",
                mapLabel = "지금 어디쯤인지 지도에서 보기 (시간표 기준)", canMap = ::canMap, onMap = { d, a -> leg = CoachLeg(false, d, a) }, emptyNote = { d, a, date -> vm.noTimetableNote(false, d, a, date) },
            )
            CoachMode.Live -> LivePane(vm) { leg = it }
        }
    }
}

@Composable
private fun LivePane(vm: CoachViewModel, onMap: (CoachLeg) -> Unit) {
    val dep by vm.liveDep.collectAsStateWithLifecycle()
    val arr by vm.liveArr.collectAsStateWithLifecycle()
    val state by vm.live.collectAsStateWithLifecycle()
    val updated by vm.liveUpdated.collectAsStateWithLifecycle()
    var picking by remember { mutableStateOf<Boolean?>(null) }
    var tick by remember { mutableIntStateOf(0) }

    LaunchedEffect(dep, arr, tick) {
        if (dep != null && arr != null) {
            while (true) {
                com.eunho.tagohub.core.AppState.awaitForeground()
                vm.refreshLive()
                com.eunho.tagohub.core.AppState.pause(60_000)
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
        OdSelector(
            dep, arr, ModeColor.Coach, "출발 터미널", "도착 터미널",
            onDep = { picking = true },
            onArr = { if (dep != null) picking = false },
            onSwap = null, // 도착 목록이 출발 터미널에 종속돼서 교환 불가
        )
        Row(
            Modifier
                .fillMaxWidth()
                .padding(start = 16.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "1분마다 자동으로 새로고침돼요",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = { tick++ }, enabled = dep != null && arr != null) {
                Icon(Icons.Filled.Refresh, contentDescription = "새로고침")
            }
        }
        // 이 탭의 터미널 번호(세 자리)는 시간표 터미널 ID(NAEK…)의 뒤 세 자리
        val from = dep?.let { it.copy(id = "NAEK" + it.id) }
        val to = arr?.let { it.copy(id = "NAEK" + it.id) }
        if (from != null && to != null && remember(from, to) { canMap(from, to) }) {
            Text(
                "지금 버스 위치를 지도에서 보기 ›",
                Modifier.fillMaxWidth().clickable { onMap(CoachLeg(true, from, to)) }.padding(horizontal = 16.dp, vertical = 12.dp),
                style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.ExtraBold, color = MaterialTheme.colorScheme.primary,
            )
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        LoadView(
            state,
            onRetry = { tick++ },
            isEmpty = { it.isEmpty() },
            emptyText = "지금 이 구간을 운행 중인 버스가 없어요.",
            idle = { MessageBox("출발·도착 터미널을 고르면 이미 출발한 버스의 현재 위치와 도착 예정 시각이 표시돼요.") },
        ) { list ->
            LazyColumn(Modifier.fillMaxSize()) {
                items(list) {
                    ExpArrivalRow(it)
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }

    picking?.let { isDep ->
        PlacePickerSheet(
            title = if (isDep) "출발 터미널" else "도착 터미널",
            onDismiss = { picking = null },
            onPick = { p ->
                if (isDep) vm.setLiveDep(p) else vm.setLiveArr(p)
                picking = null
            },
            loader = { q -> if (isDep) vm.depPlaces(q) else vm.arrPlaces(q) },
        )
    }
}

@Composable
private fun ExpArrivalRow(a: ExpArrival) {
    val variant = MaterialTheme.colorScheme.onSurfaceVariant
    // 기관 자료가 몇십 분 멈춰 있기도 해서(2026-12-26) 남은 시간은 도착 예정 시각에서 다시 셈하고, 위치는 언제 것인지 함께 적음
    val left = a.arrPredict?.let { ChronoUnit.MINUTES.between(java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Seoul")), it).toInt() }
    val seen = a.remainMinutes?.let { m -> a.arrPredict?.minusMinutes(m.toLong()) }
    // 기차·항공과 같은 카드(common.RideCard). 고속버스만의 정보는 아래 한 줄에만 담는다
    com.eunho.tagohub.ui.common.RideCard(
        accent = ModeColor.Coach,
        depText = a.depMinute?.let { TagoTime.clockText(it) } ?: "--:--",
        arrText = a.arrPredict?.let { TagoTime.hm(it) } ?: "--:--",
        depLabel = "출발",
        arrLabel = if (a.arrived) "도착 완료" else "도착 예정",
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        badge = a.grade,
        badgeColor = ModeColor.Coach,
        code = a.corp,
        dimmed = a.arrived,
        headNote = if (a.arrived) null else left?.let { if (it > 0) Fmt.minutes(it) + " 후" else "곧 도착" } ?: a.remainText,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (a.arrived) "도착 완료" else (seen?.let { TagoTime.hm(it) + " " } ?: "현재 ") + (a.location ?: "위치 미상"),
                Modifier.weight(1f),
                style = MaterialTheme.typography.bodySmall,
                color = variant,
            )
            if (!a.arrived) {
                a.arrPredict?.let {
                    Text("도착 예정 " + TagoTime.hm(it), style = MaterialTheme.typography.bodySmall, color = variant)
                }
            }
        }
    }
}
