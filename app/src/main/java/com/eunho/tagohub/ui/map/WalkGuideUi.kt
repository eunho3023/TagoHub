package com.eunho.tagohub.ui.map

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.DirectionsWalk
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.SubRide
import com.eunho.tagohub.guidance.WalkAlert

/** 도보 결과의 「음성 안내 시작」 단추 */
@Composable
internal fun WalkGuideButton(name: String, path: List<LatLng>, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val current by WalkAlert.target.collectAsStateWithLifecycle()
    val note by WalkAlert.note.collectAsStateWithLifecycle()
    val withPermission = rememberGuidancePermission()
    Column(modifier) {
        if (current?.path == path) OutlinedButton(onClick = { WalkAlert.stop(context) }, modifier = Modifier.fillMaxWidth()) { Text("음성 안내 끄기") }
        else Button(onClick = { withPermission { WalkAlert.start(context, WalkAlert.Target(name, path)) } }, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.AutoMirrored.Filled.DirectionsWalk, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(if (current == null) "음성 안내 시작" else "이 길로 음성 안내 바꾸기")
        }
        if (current == null) note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
        Text(
            "걷는 동안 꺾는 곳을 말로 알려 드려요. 화면을 꺼도 돼요. 횡단보도·신호는 알리지 못해요. 위치는 휴대폰 안에서만 써요.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** 도보 음성 안내 중일 때 지도 위 한 줄 카드: "80m 앞 왼쪽 · 1.2km 남음 [끄기]" */
@Composable
internal fun WalkStatusCard(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val target by WalkAlert.target.collectAsStateWithLifecycle()
    val now by WalkAlert.now.collectAsStateWithLifecycle()
    val note by WalkAlert.note.collectAsStateWithLifecycle()
    val t = target ?: return
    val u = now
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), shadowElevation = 4.dp, color = MaterialTheme.colorScheme.surface) {
        Row(Modifier.padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.AutoMirrored.Filled.DirectionsWalk, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
            Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
                Text(
                    u?.next ?: "위치 확인 중", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    color = if (u?.off == true) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                )
                Text("${t.name}까지" + (u?.let { " ${SubRide.distText(it.leftM)}" } ?: " 도보 안내"), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, maxLines = 2) }
            }
            TextButton(onClick = { WalkAlert.stop(context) }) { Text("끄기") }
        }
    }
}
