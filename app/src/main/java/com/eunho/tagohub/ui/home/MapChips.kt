package com.eunho.tagohub.ui.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.LocalCafe
import androidx.compose.material.icons.filled.LocalConvenienceStore
import androidx.compose.material.icons.filled.LocalGasStation
import androidx.compose.material.icons.filled.LocalHospital
import androidx.compose.material.icons.filled.LocalParking
import androidx.compose.material.icons.filled.LocalPharmacy
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.Wc
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.ui.map.MapViewModel

/** 홈 지도 분류 단추 하나: 이름, 분류 코드, 아이콘, 지도 점 글자 */
private data class MapChip(val label: String, val code: String, val icon: ImageVector, val glyph: String)

/** 웹 홈 지도 단추(site/js/chips.js)와 같은 분류. 공공 자료(상가정보·오피넷·주차장 표준데이터)가 있는 것만 */
private val MAP_CHIPS = listOf(
    MapChip("음식점", "FD6", Icons.Filled.Restaurant, "음"),
    MapChip("카페", "CE7", Icons.Filled.LocalCafe, "카"),
    MapChip("편의점", "CS2", Icons.Filled.LocalConvenienceStore, "편"),
    MapChip("주유소", "OL7", Icons.Filled.LocalGasStation, "주"),
    MapChip("주차장", "PK6", Icons.Filled.LocalParking, "P"),
    MapChip("약국", "PM9", Icons.Filled.LocalPharmacy, "약"),
    MapChip("병원", "HP8", Icons.Filled.LocalHospital, "병"),
    // 레이어에서 옮김 (웹 chips.js 처럼, 2026-12-24 사용자)
    MapChip("화장실", "TOILET", Icons.Filled.Wc, "화"),
    MapChip("관광지", "SIGHT", Icons.Filled.PhotoCamera, "관"),
).filter { com.eunho.tagohub.data.AdTerms.categoryShown(it.code) }

private fun chipOf(code: String?) = MAP_CHIPS.firstOrNull { it.code == code }

/** 홈 검색창 바로 밑 분류 단추 줄 (카카오맵·네이버 지도처럼). 누르면 켜고, 켜진 것을 다시 누르면 끔 */
@Composable
fun MapChipRow(vm: MapViewModel) {
    val on by vm.chip.collectAsStateWithLifecycle()
    LazyRow(
        Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 0.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        items(MAP_CHIPS, key = { it.code }) { c ->
            val picked = c.code == on
            Surface(
                onClick = { if (picked) vm.pickChip(null) else vm.pickChip(c.code, c.glyph) },
                modifier = Modifier.semantics { selected = picked },
                shape = RoundedCornerShape(50),
                color = if (picked) MaterialTheme.colorScheme.primary else com.eunho.tagohub.ui.theme.glassColor(),
                border = BorderStroke(1.dp, if (picked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
                shadowElevation = 2.dp,
            ) {
                Row(Modifier.heightIn(min = 34.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    val tint = if (picked) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
                    Icon(c.icon, contentDescription = null, modifier = Modifier.size(16.dp), tint = tint)
                    Spacer(Modifier.width(4.dp))
                    Text(c.label, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = tint)
                }
            }
        }
    }
}

/** "350m" · "1.2km" */
private fun distText(m: Int?): String? = m?.let { if (it >= 1000) "%.1fkm".format(it / 1000.0) else "${it}m" }

/**
 * 분류 단추를 켰을 때 홈 시트 자리에 뜨는 목록: 지도 가운데에서 가까운 순 (최대 45곳).
 * 줄을 누르면 그 곳 카드, 「현 지도에서 다시 찾기」는 옮긴 지도 가운데로 다시, ✕ 는 단추를 끔
 */
@Composable
fun MapChipSheet(vm: MapViewModel, maxHeight: Dp) {
    val code by vm.chip.collectAsStateWithLifecycle()
    val list by vm.chipPlaces.collectAsStateWithLifecycle()
    val failed by vm.chipFailed.collectAsStateWithLifecycle()
    val chip = chipOf(code) ?: return
    Surface(
        Modifier.fillMaxWidth().height(maxHeight * 0.45f),
        shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp),
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 8.dp,
    ) {
        Column(Modifier.navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(chip.label + (list?.takeIf { !failed }?.let { " ${it.size}" } ?: ""), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold)
                    Text("지도 가운데에서 가까운 순", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                TextButton(onClick = { vm.pickChip(chip.code, chip.glyph) }) {
                    Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("현 지도에서 다시 찾기", fontSize = 13.sp)
                }
                IconButton(onClick = { vm.pickChip(null) }) { Icon(Icons.Filled.Close, contentDescription = "닫기") }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            val l = list
            when {
                l == null -> Text("찾는 중…", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                // 못 받은 것을 없다고 하지 않음 (웹 chips.js chipNote 와 같음)
                failed -> Row(Modifier.padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("받지 못했어요", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    TextButton(onClick = { vm.pickChip(chip.code, chip.glyph) }) { Text("다시 시도") }
                }
                l.isEmpty() -> Text("이 둘레 ${if (chip.code == "SIGHT") "10km" else "1.5km"} 안에 ${chip.label}이(가) 없어요. 지도를 옮기고 「현 지도에서 다시 찾기」를 눌러 보세요.",
                    Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                else -> LazyColumn {
                    itemsIndexed(l, key = { i, p -> "$i:${p.name}" }) { i, p ->
                        Row(
                            Modifier.fillMaxWidth().clickable { vm.pickPlace(p) }.padding(horizontal = 16.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            // 지도 이름표가 붙은 가까운 곳은 빨간 번호, 나머지는 회색
                            Box(Modifier.width(28.dp)) {
                                Text("${i + 1}", fontWeight = FontWeight.Bold, fontSize = 13.sp,
                                    color = if (i < 15) Color(0xFFE5483F) else MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Column(Modifier.weight(1f)) {
                                Text(p.name, fontWeight = FontWeight.Bold, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                val sub = listOfNotNull(distText(p.distance), p.category, p.address).joinToString(" · ")
                                if (sub.isNotEmpty()) Text(sub, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                    }
                }
            }
        }
    }
}
