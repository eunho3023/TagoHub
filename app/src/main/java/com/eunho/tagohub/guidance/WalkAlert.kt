package com.eunho.tagohub.guidance

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.WalkUpdate
import kotlinx.coroutines.flow.MutableStateFlow

/** 도보 음성 안내의 공유 상태. 화면(단추·카드)과 포그라운드 서비스([WalkService])가 이 객체로 만난다 */
object WalkAlert {
    class Target(val name: String, val path: List<LatLng>)

    /** 안내 중인 길 (없으면 null) */
    val target = MutableStateFlow<Target?>(null)
    /** 마지막으로 잰 것 (위치를 아직 못 받았으면 null) */
    val now = MutableStateFlow<WalkUpdate?>(null)
    /** 사용자에게 보여줄 안내 문구 (예: 위치 권한 없음, GPS 꺼짐) */
    val note = MutableStateFlow<String?>(null)

    /** 시작. 앱이 화면에 보이는 상태에서 불러야 위치 서비스를 시작할 수 있음 */
    fun start(context: Context, t: Target) {
        now.value = null; note.value = null
        target.value = t
        ContextCompat.startForegroundService(context, Intent(context, WalkService::class.java))
    }

    fun stop(context: Context) {
        context.stopService(Intent(context, WalkService::class.java))
        target.value = null; now.value = null
    }
}
