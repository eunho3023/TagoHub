package com.eunho.tagohub.ui.timetable

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.eunho.tagohub.data.LiveInfo
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/** 버스 시각은 한국 시각이라 폰 시간대와 상관없이 */
private val SEOUL = ZoneId.of("Asia/Seoul")

/** 인천국제공항: 출국장 대기·주차 빈자리(실시간)와 공항버스 (웹 site/js/air.js 의 "실시간"·"공항버스" 와 같음, 2026-12-27) */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun IcnSections() {
    var refresh by remember { mutableStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    val icn by produceState<LiveInfo.Icn?>(null, refresh) { loading = true; LiveInfo.icn()?.let { value = it }; loading = false }
    val live = icn
    val note = MaterialTheme.colorScheme.onSurfaceVariant
    if (live == null || (live.gates.isEmpty() && live.lots.isEmpty())) {
        Section("실시간") { Text(if (loading) "불러오는 중…" else "실시간 정보를 받지 못했어요.", fontSize = 14.sp, color = note) }
    } else listOf("T1", "T2").forEach { t ->
        val gates = live.gates.filter { it.terminal == t }
        val lots = live.lots.filter { it.name.startsWith(t) }
        if (gates.isNotEmpty()) Section("제${t.drop(1)}터미널 출국장 대기" + (live.at[t]?.let { " · $it 기준" } ?: "")) {
            gates.forEach { g -> LiveLine("${g.gate}번 출국장 (${g.hours})", "${g.wait} · ${g.people}명", levelColor(if (g.max >= 40) 3 else if (g.max >= 20) 2 else 1)) }
        }
        if (lots.isNotEmpty()) Section("제${t.drop(1)}터미널 주차 빈자리" + (live.at["lots"]?.let { " · $it 기준" } ?: "")) {
            lots.forEach { l -> LiveLine(l.name.drop(3), if (l.free > 0) "${l.free}대" else "만차", if (l.free > 0) Color.Unspecified else levelColor(4)) }
        }
    }
    if (live != null && (live.gates.isNotEmpty() || live.lots.isNotEmpty())) Text("인천국제공항공사 실시간 자료예요. 운영하지 않는 출국장은 빼고 보여요.", fontSize = 13.sp, color = note, modifier = Modifier.padding(top = 8.dp))
    TextButton(onClick = { refresh++ }) { Text("새로고침") }

    val got by produceState<List<LiveInfo.AirBus>?>(null, refresh) { if (value.isNullOrEmpty()) { value = null; value = LiveInfo.buses().orEmpty() } }
    var area by remember { mutableStateOf("서울") }
    var q by remember { mutableStateOf("") }
    Section("공항버스") {
        val buses = got
        if (buses.isNullOrEmpty()) {
            Text(if (buses == null) "불러오는 중…" else "공항버스 정보를 받지 못했어요.", fontSize = 14.sp, color = note)
            return@Section
        }
        OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth(), placeholder = { Text("버스 번호·내리는 곳") }, singleLine = true)
        val key = q.filterNot { it.isWhitespace() }
        if (key.isEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LiveInfo.AREAS.filter { a -> buses.any { it.area == a } }.forEach { a -> FilterChip(selected = a == area, onClick = { area = a }, label = { Text(a) }) }
        }
        val shown = buses.filter { b -> if (key.isEmpty()) b.area == area else key in (b.name + b.route).filterNot { it.isWhitespace() } }
        if (shown.isEmpty()) Text("찾는 공항버스가 없어요", fontSize = 14.sp, color = note)
        val now = LocalTime.now(SEOUL).let { it.hour * 60 + it.minute }
        val w = if (LiveInfo.weekend(LocalDate.now(SEOUL))) 1 else 0
        shown.forEach { b -> AirBusRow(b, now, w) }
        Text("인천공항에서 떠나는 시각이에요 (인천국제공항공사). 어른 요금이고, 바뀔 수 있으니 타기 전에 운수사에 확인해 주세요.", fontSize = 13.sp, color = note, modifier = Modifier.padding(top = 8.dp))
    }
}

@Composable
private fun AirBusRow(b: LiveInfo.AirBus, now: Int, w: Int) {
    val note = MaterialTheme.colorScheme.onSurfaceVariant
    var open by remember(b) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Text(b.name, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.Bold)
            b.fare?.let { Text(LiveInfo.won(it), fontSize = 15.sp, fontWeight = FontWeight.Bold) }
        }
        if (b.route.isNotEmpty()) Text(b.route, fontSize = 13.sp, color = note)
        listOf(Triple(1, b.t1, b.at1), Triple(2, b.t2, b.at2)).forEach { (n, ts, at) ->
            if (ts[w].isNotEmpty()) Text(
                "제${n}터미널" + (if (at.isEmpty()) "" else " ($at)") + "  " + LiveInfo.nextBuses(ts[w], now).joinToString(" · ").ifEmpty { "오늘 끝" },
                fontSize = 14.sp, fontWeight = FontWeight.SemiBold,
            )
        }
        listOf(b.grade, b.company).filter { it.isNotEmpty() }.joinToString(" · ").takeIf { it.isNotEmpty() }?.let { Text(it, fontSize = 13.sp, color = note) }
        if (b.t1.any { it.isNotEmpty() } || b.t2.any { it.isNotEmpty() }) {
            TextButton(onClick = { open = !open }) { Text(if (open) "접기" else "시간표 모두 보기") }
            if (open) listOf(1 to b.t1, 2 to b.t2).forEach { (n, ts) ->
                listOf("평일", "주말").forEachIndexed { i, d -> if (ts[i].isNotEmpty()) Text("제${n}터미널 $d  " + LiveInfo.allBuses(ts[i]), fontSize = 13.sp, modifier = Modifier.padding(bottom = 4.dp)) }
            }
        }
    }
}
