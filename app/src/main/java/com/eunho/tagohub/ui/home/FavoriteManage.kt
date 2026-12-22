package com.eunho.tagohub.ui.home

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.data.CloudAccount
import com.eunho.tagohub.data.CloudSync
import com.eunho.tagohub.data.Favorite
import com.eunho.tagohub.data.FavoriteFile
import com.eunho.tagohub.data.LoginGate
import com.eunho.tagohub.ui.common.PillChip
import com.eunho.tagohub.ui.map.MapViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** 홈의 「관리」를 누르면 즐겨찾기 관리를 엶 */
object FavoriteManage { val open = MutableStateFlow(false) }

private val KINDS = listOf(null to "전체", Favorite.Kind.Stop to "정류장", Favorite.Kind.Route to "노선", Favorite.Kind.Station to "역")

/**
 * 즐겨찾기 관리: 종류별로 보기, 순서 바꾸기(앞의 4개가 홈에 보임), 여러 개 지우기, 파일로 내보내기·가져오기, 연동 상태.
 * 웹 site/js/favs.js 와 같은 일을 함 (2026-12-22)
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FavoriteTab(vm: MapViewModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val all by vm.favorites.collectAsStateWithLifecycle()
    var kindName by rememberSaveable { mutableStateOf<String?>(null) }
    val kind = Favorite.Kind.entries.firstOrNull { it.name == kindName }
    val items = all.filter { kind == null || it.kind == kind }
    var picked by remember { mutableStateOf(emptySet<Favorite>()) }
    val chosen = items.filter { it in picked }   // 다른 곳에서 지운 것·안 보이는 종류는 빠짐
    var asking by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) scope.launch {
            val text = vm.exportFavorites()
            message = if (writeText(context, uri, text)) "파일로 저장했어요. 집·회사 위치도 들어 있으니 다른 사람에게 보내지 마세요" else "파일로 저장하지 못했어요"
        }
    }
    val load = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            val n = readText(context, uri)?.let(vm::importFavorites)
            message = when (n) { null -> "타볼까 즐겨찾기 파일이 아니에요"; 0 -> "새로 더할 것이 없어요"; else -> "${n}개를 더했어요" }
        }
    }

    LazyColumn(Modifier.fillMaxSize()) {
        item {
            SyncLine()
            FlowRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                KINDS.forEach { (k, label) -> PillChip("$label ${all.count { k == null || it.kind == k }}", k == kind, { kindName = k?.name; picked = emptySet() }) }
            }
            message?.let { Text(it, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary) }
            if (items.isEmpty()) EmptyText("정류장·노선·역의 ★ 를 누르면 여기에 모여요.")
            else Row(Modifier.fillMaxWidth().padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                val every = chosen.size == items.size
                Row(Modifier.weight(1f).clickable { picked = if (every) emptySet() else items.toSet() }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = every, onCheckedChange = null, modifier = Modifier.padding(16.dp))
                    Text("모두 고르기", style = MaterialTheme.typography.bodyMedium)
                }
                TextButton(enabled = chosen.isNotEmpty(), onClick = { asking = true }) { Text(if (chosen.isEmpty()) "고른 것 지우기" else "고른 것 지우기 (${chosen.size})") }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
        itemsIndexed(items, key = { _, f -> "${f.kind}:${f.id}" }) { i, f ->
            Row(Modifier.fillMaxWidth().padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    Modifier.weight(1f).clickable { picked = if (f in picked) picked - f else picked + f }, verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = f in picked, onCheckedChange = null, modifier = Modifier.padding(16.dp))
                    Column(Modifier.weight(1f).padding(vertical = 10.dp)) {
                        Text(f.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                        val label = KINDS.first { it.first == f.kind }.second
                        Text(listOfNotNull(label, f.sub?.takeIf { it.isNotBlank() }).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                IconButton(enabled = i > 0, onClick = { message = null; vm.moveFavorite(f, -1, kind) }) { Icon(Icons.Filled.KeyboardArrowUp, contentDescription = "${f.name} 위로") }
                IconButton(enabled = i < items.lastIndex, onClick = { message = null; vm.moveFavorite(f, 1, kind) }) { Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "${f.name} 아래로") }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
        item {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (all.size > 4) Text("홈에는 맨 위 4개가 보여요.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedButton(onClick = { save.launch("타볼까-즐겨찾기.json") }, modifier = Modifier.fillMaxWidth()) { Text("파일로 내보내기") }
                OutlinedButton(onClick = { load.launch(arrayOf("application/json", "text/*", "application/octet-stream")) }, modifier = Modifier.fillMaxWidth()) { Text("파일에서 가져오기") }
                Text("즐겨찾기와 집·회사·학교를 옮겨요. 가져와도 지금 있는 것은 그대로예요. 웹에서 내보낸 파일도 돼요.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
    if (asking) AlertDialog(
        onDismissRequest = { asking = false },
        title = { Text("즐겨찾기 ${chosen.size}개를 지울까요?") },
        text = { Text("지우면 되돌릴 수 없어요.") },
        confirmButton = { TextButton(onClick = { message = "${chosen.size}개를 지웠어요"; vm.removeFavorites(chosen); picked = emptySet(); asking = false }) { Text("지우기") } },
        dismissButton = { TextButton(onClick = { asking = false }) { Text("취소") } },
    )
}

/** 연동 상태 한 줄: 로그인하지 않음 · 맞추는 중 · 마지막에 맞춘 때 · 못 맞춤 */
@Composable
private fun SyncLine() {
    val account by CloudAccount.state.collectAsStateWithLifecycle()
    val sync by CloudSync.state.collectAsStateWithLifecycle()
    val signedIn = remember(account) { LoginGate.signedIn() }
    val (title, text) = HomeText.syncLine(signedIn, sync, System.currentTimeMillis())
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
        Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold,
            color = if (signedIn && sync.failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
        Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

private suspend fun writeText(context: Context, uri: Uri, text: String): Boolean = withContext(Dispatchers.IO) {
    runCatching { context.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(text.toByteArray()) } }.isSuccess
}

/** 너무 크거나 못 읽으면 null */
private suspend fun readText(context: Context, uri: Uri): String? = withContext(Dispatchers.IO) {
    runCatching {
        context.contentResolver.openInputStream(uri)!!.use { s ->
            val out = java.io.ByteArrayOutputStream(); val buf = ByteArray(8192)
            while (true) { val n = s.read(buf); if (n < 0) break; out.write(buf, 0, n); if (out.size() > FavoriteFile.MAX_BYTES) return@runCatching null }
            out.toString("UTF-8")
        }
    }.getOrNull()
}
