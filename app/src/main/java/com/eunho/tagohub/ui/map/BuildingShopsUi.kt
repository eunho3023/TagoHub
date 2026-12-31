package com.eunho.tagohub.ui.map

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.eunho.tagohub.data.BuildingShops
import com.eunho.tagohub.data.ItsRoadFeature
import com.eunho.tagohub.data.PublicGeo

/** 층마다 한 줄: 왼쪽 층 이름, 오른쪽 가게들 (층마다 30곳까지) */
@Composable
fun ShopFloorList(shops: List<PublicGeo.Shop>) {
    Column {
        BuildingShops.floorGroups(shops).forEach { (floor, list) ->
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Text(floor, Modifier.width(76.dp), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                Text(
                    list.take(30).joinToString(" · ") { s -> s.name + (s.category?.let { " ($it)" } ?: "") } + if (list.size > 30) " 외 ${list.size - 30}곳" else "",
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        Text("소상공인시장진흥공단 상가정보", Modifier.padding(top = 4.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 장소 카드: 누른 자리가 고속도로 휴게소면 주유 가격·편의시설·입점 매장·메뉴 (휴게소 층의 상세와 같은 자료). 아니면 아무것도 안 그림 */
@Composable
fun PlaceRestArea(lat: Double, lng: Double, name: String) {
    val repo = remember { com.eunho.tagohub.data.ExRestRepository() }
    val rest by produceState<ItsRoadFeature?>(null, lat, lng, name) {
        value = runCatching { com.eunho.tagohub.data.ExMapLayers.features(com.eunho.tagohub.data.ExMapLayers.REST) }.getOrNull()?.let { com.eunho.tagohub.data.ExRestParser.near(it, lat, lng, name) }
    }
    val r = rest ?: return
    val lines by produceState<List<Pair<String, String>>?>(null, r.id) {
        value = runCatching { com.eunho.tagohub.data.ExRestParser.lines(repo.detail(r.id.substringAfter(':'), r.title)) }.getOrDefault(emptyList())
    }
    Column(Modifier.padding(top = 4.dp, end = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(r.title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        when {
            lines == null -> Text("주유 가격·편의시설을 불러오는 중...", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            lines!!.isEmpty() -> Text("자세한 정보가 없어요", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            else -> lines!!.forEach { (k, v) ->
                Row {
                    Text(k, Modifier.width(76.dp), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                    Text(v, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

/** 처음 보이는 지번 수 (넘으면 「N개 더 보기」) */
private const val LOTS_SHOWN = 15

/** 장소 카드: 지번이 여러 개인 주소의 건물 이름과 지번을 한 줄씩, 끝에 우편번호 (2026-12-23 사용자 사진처럼, 웹 app.js .lots) */
@Composable
fun PlaceLots(building: String?, lots: List<String>, zip: String?) {
    var all by remember(lots) { mutableStateOf(false) }
    val cs = MaterialTheme.colorScheme
    @Composable fun line(tag: String, v: String) = Row(verticalAlignment = Alignment.CenterVertically) {
        Text(tag, Modifier.border(1.dp, cs.outlineVariant).padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall, color = cs.onSurfaceVariant)
        Text(v, Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant)
    }
    Column(verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(3.dp)) {
        building?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = cs.onSurfaceVariant) }
        (if (all) lots else lots.take(LOTS_SHOWN)).forEach { line("지번", it) }
        if (!all && lots.size > LOTS_SHOWN) Text(
            "지번 ${lots.size - LOTS_SHOWN}개 더 보기", Modifier.clickable { all = true }.padding(vertical = 6.dp),
            style = MaterialTheme.typography.labelLarge, color = cs.primary,
        )
        zip?.let { line("우", it) }
    }
}

/** 장소 카드: 고른 곳이 역이면 「기차 시간표」(출발에 그 역)와 지하철 노선 단추 (2026-12-23 사용자) */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun PlaceStations(vm: MapViewModel, p: MapViewModel.PickedPlace) {
    val s by produceState<MapViewModel.NearStations?>(null, p) { value = vm.stationsAt(p) }
    val near = s ?: return
    @Composable fun label(t: String) = Text(t, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    @Composable fun row(content: @Composable () -> Unit) = androidx.compose.foundation.layout.FlowRow(
        Modifier.padding(top = 6.dp, end = 10.dp), horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp),
        verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically,
    ) { content() }
    // 이름이 역이면 아래에 「기차 출발」「기차 도착」이 이미 있음
    near.train?.takeIf { p.kind != com.eunho.tagohub.ui.ModeJump.Kind.Train }?.let { t ->
        row { label("기차역 · $t"); com.eunho.tagohub.ui.common.PillChip("기차 시간표", false, { vm.openPickedTrain(t) }) }
    }
    near.subways.forEach { (g, m) ->
        row {
            label("지하철역 · ${g.name}" + if (m >= 15) " ${m.toInt()}m" else "")
            g.displayLines.forEach { l -> com.eunho.tagohub.ui.common.PillChip(l, false, { vm.openPickedSubway(g, l) }, textColor = com.eunho.tagohub.ui.theme.subwayLineColor(l)) }
        }
    }
}

/** 장소 카드: 누른 자리 60m 안 전동휠체어 충전기·자동차 정비소 (지도 층 대신, data/Amenity.kt CARD, 2026-12-20 사용자). 없으면 아무것도 안 그림 */
@Composable
fun PlaceNearAmenity(lat: Double, lng: Double) {
    val near by produceState<List<com.eunho.tagohub.data.Amenity.Near>>(emptyList(), lat, lng) { value = runCatching { com.eunho.tagohub.data.Amenity.cardNear(lat, lng) }.getOrDefault(emptyList()) }
    // 이동지원센터면 장애인콜택시 대기 건수도 (좌표는 안 보내고 전국 것을 받아 여기서 고름, 2026-12-27)
    val taxis by produceState<List<com.eunho.tagohub.data.LiveInfo.Taxi>>(emptyList(), near) { if (near.any { it.layer == "amenity_mobility" }) value = com.eunho.tagohub.data.LiveInfo.taxis() }
    if (near.isEmpty()) return
    Column(Modifier.padding(top = 4.dp, end = 10.dp)) {
        for (x in near) {
            val wait = if (x.layer == "amenity_mobility") com.eunho.tagohub.data.LiveInfo.taxiOf(taxis, lat, lng, x.desc)?.text else null
            val kind = com.eunho.tagohub.data.Amenity.CARD_NAMES[x.layer] ?: ""
            Text(
                telLinks(listOfNotNull(kind, x.name + if (x.m >= 15) " ${x.m}m" else "", x.desc.ifBlank { null }, wait).joinToString(" · ")),
                // 졸음쉼터는 주소만 있는 자리라 크게 (2026-12-24 사용자 "졸음쉼터인데 주소만 나와")
                style = if (x.layer == "amenity_drowsy") MaterialTheme.typography.titleSmall else MaterialTheme.typography.labelSmall,
                color = if (x.layer == "amenity_drowsy") MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(com.eunho.tagohub.data.Amenity.refNote(null), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 글 속 전화번호를 누르면 전화 화면이 열리게 (웹 amenity.js telLinks 와 같음) */
private val TEL = Regex("(?<![\\d-])(0\\d{1,3}-\\d{3,4}-\\d{4}|1\\d{3}-\\d{4})(?![\\d-])")
internal fun telLinks(text: String): androidx.compose.ui.text.AnnotatedString = androidx.compose.ui.text.buildAnnotatedString {
    append(text)
    val look = androidx.compose.ui.text.TextLinkStyles(androidx.compose.ui.text.SpanStyle(textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline))
    for (m in TEL.findAll(text)) addLink(androidx.compose.ui.text.LinkAnnotation.Url("tel:" + m.value, look), m.range.first, m.range.last + 1)
}

/**
 * 장소 카드: 누른 자리가 건물이면 "○○빌딩 입주 N곳" (누르면 층별로 펼침. 학원·유치원도 있어 "가게" 대신 "입주", 2026-12-17). 건물 밖이거나 가게가 없으면 아무것도 안 그림
 */
@Composable
fun PlaceBuildingShops(lat: Double, lng: Double) {
    val here by produceState<PublicGeo.Here?>(null, lat, lng) { value = PublicGeo.here(lat, lng) }
    val h = here ?: return
    if (h.shops.isEmpty()) return
    var open by remember(h.key) { mutableStateOf(false) }
    Column(Modifier.padding(top = 4.dp, end = 10.dp)) {
        Row(Modifier.fillMaxWidth().clickable { open = !open }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${h.building ?: "이 건물"} 입주 ${h.shops.size}곳",
                Modifier.weight(1f),
                style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary,
            )
            Icon(if (open) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = if (open) "접기" else "층별로 보기")
        }
        if (open) ShopFloorList(h.shops)
    }
}

/** 지도 "건물 가게" 점을 누름: 건물 이름·주소와 층별 가게 */
@Composable
fun BuildingShopsDialog(feature: ItsRoadFeature, onDismiss: () -> Unit) {
    val key = BuildingShops.keyOf(feature)
    val shops by produceState<List<PublicGeo.Shop>?>(null, key) { value = key?.let { PublicGeo.building(it) }.orEmpty() }
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(12.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        title = { Text(feature.title, fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                feature.details.lines().firstOrNull()?.takeIf { it.isNotBlank() && !it.startsWith("입주 ") }?.let {
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                when (val s = shops) {
                    null -> Text("입주한 곳을 불러오는 중...", style = MaterialTheme.typography.bodyMedium)
                    else -> if (s.isEmpty()) Text(feature.details.lines().last(), style = MaterialTheme.typography.bodyMedium)
                    else {
                        Text("입주 ${s.size}곳", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                        ShopFloorList(s)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("닫기") } },
    )
}
