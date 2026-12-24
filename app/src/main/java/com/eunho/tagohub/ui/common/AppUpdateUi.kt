package com.eunho.tagohub.ui.common

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.eunho.tagohub.BuildConfig
import com.eunho.tagohub.data.AppManifest
import com.eunho.tagohub.data.AppUpdate
import com.eunho.tagohub.data.AppUpdate.State
import kotlinx.coroutines.launch

/** 새 버전 안내 창 (data/AppUpdate.kt) */
@Composable
fun AppUpdateHost() {
    val show by AppUpdate.show.collectAsStateWithLifecycle()
    val onboarding by Onboarding.show.collectAsStateWithLifecycle()
    val state by AppUpdate.state.collectAsStateWithLifecycle()
    if (!show || onboarding || state is State.None || state is State.Checking) return
    // 창을 닫아도 받기가 끊기지 않게 화면(액티비티) 범위에서
    val ctx = LocalContext.current.applicationContext
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    val s = state
    AlertDialog(
        onDismissRequest = { AppUpdate.later(ctx) },
        title = { Text(if (s is State.Failed) "업데이트하지 못했어요" else "새 버전이 있어요") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                when (s) {
                    is State.Found -> { Notes(s.m); Text("앱 파일 약 ${s.m.size / 1_000_000}MB를 받아요. 와이파이가 아니면 데이터 요금이 들 수 있어요.") }
                    is State.Ready -> { Notes(s.m); Text("설치하는 동안 앱이 닫혀요. 끝나면 다시 열어 주세요. 즐겨찾기와 설정은 그대로예요.\n처음 한 번은 \"이 출처 허용\"을 켜고 돌아와 업데이트를 다시 눌러 주세요.") }
                    is State.Downloading -> { Text(if (s.percent >= 100) "받은 파일을 확인하는 중이에요" else "받는 중 ${s.percent}%"); LinearProgressIndicator(progress = { s.percent / 100f }, modifier = Modifier.fillMaxWidth()) }
                    is State.Installing -> { Text("설치하는 중이에요. 앱이 곧 닫혀요."); LinearProgressIndicator(Modifier.fillMaxWidth()) }
                    is State.Failed -> Text(s.message)
                    else -> {}
                }
            }
        },
        confirmButton = {
            if (s is State.Found || s is State.Ready) TextButton(onClick = { owner.lifecycleScope.launch { AppUpdate.update(ctx) } }) { Text("업데이트") }
        },
        dismissButton = {
            TextButton(onClick = { AppUpdate.later(ctx) }) { Text(if (s is State.Failed || s is State.Downloading || s is State.Installing) "닫기" else "나중에") }
        },
    )
}

@Composable
private fun Notes(m: AppManifest) = Text("지금 ${BuildConfig.VERSION_NAME} → 새 버전 ${m.versionName}" + if (m.notes.isBlank()) "" else "\n${m.notes}")

/** 설정의 "앱 버전" 한 줄: 누르면 바로 확인 (공개용 앱만) */
@Composable
fun AppVersionRow() {
    val state by AppUpdate.state.collectAsStateWithLifecycle()
    val ctx = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val value = when (state) {
        is State.Checking -> "확인 중"
        is State.Found, is State.Ready -> "새 버전 있음"
        is State.Downloading -> "받는 중"
        else -> BuildConfig.VERSION_NAME
    }
    SettingsRow("앱 버전", value, onClick = if (!AppUpdate.enabled) null else ({
        scope.launch { if (!AppUpdate.checkNow(ctx) && AppUpdate.state.value is State.None) Toast.makeText(ctx, "최신 버전이에요", Toast.LENGTH_SHORT).show() }
    }))
}
