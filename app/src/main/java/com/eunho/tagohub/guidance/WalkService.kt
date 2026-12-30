package com.eunho.tagohub.guidance

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.eunho.tagohub.MainActivity
import com.eunho.tagohub.R
import com.eunho.tagohub.data.SubRide
import com.eunho.tagohub.data.WalkTracker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * 도보 음성 안내: 걷는 동안 GPS 로 꺾는 곳까지의 거리를 재서 말로 알려 준다 ([WalkTracker]).
 * 화면을 꺼도 계속되고, 도착하면 스스로 끝난다. 알림의 [안내 끄기] 로도 끌 수 있다. 위치는 휴대폰 밖으로 보내지 않는다.
 */
class WalkService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var tracker: WalkTracker? = null
    private var target: WalkAlert.Target? = null
    private var voice: GuidanceVoice? = null
    private var locationManager: LocationManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastNotifyAt = 0L
    private var lastFixAt = 0L
    private var ending = false
    private var failed = false

    private val listener = LocationListener { loc -> handleLocation(loc) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) stopSelf() else begin()
        return START_NOT_STICKY
    }

    private fun begin() {
        val first = tracker == null
        createChannel()
        // 다른 길로 다시 시작하면 길만 바꿈
        val t = WalkAlert.target.value
        if (t == null || t === target) { if (t == null) stopSelf(); return }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            fail("위치 권한이 없어 도보 안내를 시작하지 못했습니다.")
            return
        }
        target = t; ending = false; failed = false
        val w = WalkTracker(t.path, t.name)
        tracker = w
        try {
            val n = notification("${t.name} 도보 안내", "위치를 확인하는 중…")
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(ID, n)
        } catch (e: Exception) {
            Log.w(TAG, "포그라운드 서비스를 시작하지 못함", e)
            fail("도보 안내를 시작하지 못했습니다. 앱을 화면에 띄운 상태에서 다시 시도하세요.")
            return
        }
        if (first) {
            voice = GuidanceVoice(this).also { v -> v.onChecked = { if (!v.koreanAvailable && WalkAlert.note.value == null) WalkAlert.note.value = NO_VOICE } }
            wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tagohub:walk").apply { acquire(MAX_SESSION_MS) }
            val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
            locationManager = lm
            try {
                if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) WalkAlert.note.value = "위치(GPS)가 꺼져 있습니다. 켜야 도보 안내가 동작합니다."
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, UPDATE_MS, 0f, listener, Looper.getMainLooper())
            } catch (e: Exception) {
                Log.w(TAG, "위치를 받지 못함", e)
                fail("위치를 받지 못해 도보 안내를 시작하지 못했습니다.")
                return
            }
            lastFixAt = System.currentTimeMillis()
            scope.launch {
                while (true) {
                    delay(10_000L)
                    if (System.currentTimeMillis() - lastFixAt > 25_000L) WalkAlert.note.value = WEAK
                }
            }
            // 안 끝나도 여기서 멈춤 (배터리 보호)
            scope.launch { delay(MAX_SESSION_MS); stopSelf() }
        }
        voice?.speak(w.start(), interrupt = !first)
        if (voice?.koreanAvailable == false && WalkAlert.note.value == null) WalkAlert.note.value = NO_VOICE
    }

    private fun fail(text: String) {
        failed = true
        WalkAlert.note.value = text
        WalkAlert.target.value = null
        stopSelf()
    }

    private fun handleLocation(loc: Location) {
        val w = tracker ?: return
        val t = target ?: return
        if (ending) return
        val acc = if (loc.hasAccuracy()) loc.accuracy.toDouble() else 0.0
        if (acc <= WalkTracker.MAX_ACCURACY_M) {
            lastFixAt = System.currentTimeMillis()
            if (WalkAlert.note.value == WEAK || WalkAlert.note.value?.startsWith("위치(GPS)") == true) WalkAlert.note.value = if (voice?.koreanAvailable == false) NO_VOICE else null
        }
        val u = w.update(loc.latitude, loc.longitude, acc)
        WalkAlert.now.value = u
        u.speak?.let { voice?.speak(it, interrupt = u.urgent) }
        val now = System.currentTimeMillis()
        if (u.speak != null || now - lastNotifyAt >= 5000L) {
            lastNotifyAt = now
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(ID, notification(u.next, "${t.name}까지 ${SubRide.distText(u.leftM)}"))
        }
        if (u.finished) {
            ending = true
            scope.launch { delay(8_000L); if (ending) stopSelf() }   // 마지막 말을 마칠 때까지
        }
    }

    private fun notification(title: String, text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 11, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this, 12, Intent(this, WalkService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(title).setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(open)
            .addAction(0, "안내 끄기", stop)
            .setRequestPromotedOngoing(true)
            .build()
    }

    private fun createChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL) == null) nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "도보 안내", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "도보 음성 안내가 켜져 있는 동안 다음에 꺾을 곳을 보여줍니다."
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            },
        )
    }

    override fun onDestroy() {
        locationManager?.removeUpdates(listener)
        voice?.shutdown()
        wakeLock?.takeIf { it.isHeld }?.release()
        scope.cancel()
        // 끄자마자 다시 시작했으면 새 길은 그대로 둠 (새 서비스가 이어받음)
        if (WalkAlert.target.value.let { it == null || it === target }) {
            WalkAlert.target.value = null
            WalkAlert.now.value = null
            if (!failed) WalkAlert.note.value = null
        }
        super.onDestroy()
    }

    private companion object {
        const val ACTION_STOP = "com.eunho.tagohub.guidance.WALK_STOP"
        const val CHANNEL = "walk_live"
        const val ID = 4110
        const val TAG = "TagoWalk"
        const val UPDATE_MS = 1000L
        const val NO_VOICE = "이 휴대폰에 한국어 음성이 없어 글로만 안내해요."
        const val WEAK = "위치 신호가 약해요. 지도를 함께 봐 주세요."
        const val MAX_SESSION_MS = 3L * 60 * 60 * 1000
    }
}
