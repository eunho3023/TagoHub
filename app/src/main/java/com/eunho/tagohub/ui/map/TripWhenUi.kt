package com.eunho.tagohub.ui.map

import android.app.TimePickerDialog
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.eunho.tagohub.data.TripWhen
import com.eunho.tagohub.ui.common.PillChip

/** 길찾기 출발·도착 시각 고르기: 지금 출발 · 나중에 출발 · 도착 시각 (웹 길찾기의 시각 칸과 같음) */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun TripWhenSheet(current: TripWhen?, onPick: (TripWhen?) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val opened = remember { System.currentTimeMillis() }
    // 처음 보일 시각: 고른 것, 없으면 10분 뒤를 10분 단위로 올림
    val start = remember { current?.at?.takeIf { it > opened } ?: ((opened + 600_000L + 599_999L) / 600_000L * 600_000L) }
    var kind by remember { mutableStateOf(current?.kind ?: TripWhen.Kind.Depart) }
    var date by remember { mutableStateOf(TripWhen.date(start)) }
    var minute by remember { mutableStateOf(TripWhen.daySec(start) / 60) }
    var error by remember { mutableStateOf<String?>(null) }
    val today = remember { TripWhen.date(opened) }
    val dates = remember { (0..TripWhen.MAX_DAYS).map { today.plusDays(it.toLong()) } }
    val row = rememberLazyListState(dates.indexOf(date).coerceAtLeast(0))
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                PillChip("지금 출발", false, { onPick(null) })
                TripWhen.Kind.entries.forEach { k -> PillChip(k.label, kind == k, { kind = k; error = null }) }
            }
            Text(kind.ask, Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            LazyRow(state = row, contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(dates) { d -> PillChip(TripWhen.dayText(d, today), d == date, { date = d; error = null }) }
            }
            PillChip("%s %d:%02d".format(if (minute < 720) "오전" else "오후", (minute / 60 + 11) % 12 + 1, minute % 60), false, {
                TimePickerDialog(context, { _, h, m -> minute = h * 60 + m; error = null }, minute / 60, minute % 60, false).show()
            }, Modifier.padding(horizontal = 16.dp), dropdown = true)
            if (kind == TripWhen.Kind.Depart) FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(10 to "10분 뒤", 30 to "30분 뒤", 60 to "1시간 뒤").forEach { (n, label) ->
                    PillChip(label, false, { onPick(TripWhen(TripWhen.Kind.Depart, (System.currentTimeMillis() + 59_999L) / 60_000L * 60_000L + n * 60_000L)) })
                }
            }
            error?.let { Text(it, Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error) }
            Button(
                onClick = { val at = TripWhen.ms(date, minute); error = TripWhen.error(at); if (error == null) onPick(TripWhen(kind, at)) },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).heightIn(min = 52.dp), shape = CircleShape,
            ) { Text("이 시각으로 찾기", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp) }
        }
    }
}

/** 자동차·도보·자전거: 고른 시각이면 언제 나가 언제 닿는지([clock])와 미리 알 것 */
@Composable
internal fun RideSpan(plan: RidePlan, modifier: Modifier = Modifier, clock: Boolean = true) {
    val trip = plan.trip ?: return
    val s = trip.span(plan.durationSeconds)
    Column(modifier) {
        if (clock) Text(TripWhen.spanText(s.leave, s.arrive, true), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
        listOfNotNull(if (s.late) "지금 나가도 고른 시각보다 늦어요" else null,
            if (plan.mode == PlanMode.Car && !TripWhen.nearNow(trip, plan.durationSeconds)) "그때 길이 얼마나 막힐지는 알 수 없어요. 출퇴근 시간이면 더 일찍 나서세요" else null).forEach {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
