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
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.eunho.tagohub.MainActivity
import com.eunho.tagohub.R
import com.eunho.tagohub.data.AlightStage
import com.eunho.tagohub.data.AlightTracker
import com.eunho.tagohub.data.NavText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * 하차 알림: 버스·지하철을 타고 가는 동안 GPS 로 내릴 곳까지의 거리를 재서, 가까워지면 음성·진동·알림으로 알려준다.
 * 앱을 닫거나 화면을 꺼도 계속 동작한다(경로 안내와 달리 앱을 닫아도 끄지 않음: 주머니에 넣고 타는 것이 목적).
 * 내릴 곳을 알린 뒤 잠시 지나면 스스로 끝낸다. 알림의 [알림 끄기] 로도 끌 수 있다.
 */
class AlightService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var tracker: AlightTracker? = null
    private var progress: com.eunho.tagohub.data.AlightProgress? = null
    private var voice: GuidanceVoice? = null
    private var locationManager: LocationManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var stopJob: Job? = null
    private var begun = false
    private var lastNotifyAt = 0L
    private var lastFixAt = 0L
    /** 이동 기록에 첫 점을 남기기 전 (알림을 새로 켜면 앞의 길과 곧게 잇지 않음) */
    private var freshTrack = true
    /** 지금 알리는 내릴 곳. 끌 때는 AlightAlert.target 이 먼저 비워지므로 여기 둠 */
    private var current: AlightAlert.Target? = null
    private var gpsAt = 0L

    private val listener = com.eunho.tagohub.core.SafeLocationListener { loc -> handleLocation(loc) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!begun) begin()
        else AlightAlert.target.value?.let { if (!it.same(current)) switchTo(it) }
        // 시스템이 죽였을 때 내릴 곳 없이 되살아나지 않도록 자동 재시작 안 함
        return START_NOT_STICKY
    }

    /** 앞 구간 알림이 끝나기 전에 다음 구간의 내릴 곳을 켬: 끝내기로 한 것을 멈추고 새 내릴 곳으로 (전에는 앞 정류장을 그대로 따라가 새 알림이 안 울렸음, 2026-12-31) */
    private fun switchTo(target: AlightAlert.Target) {
        stopJob?.cancel()
        stopJob = null
        flushTrack()
        freshTrack = true
        lastNotifyAt = 0L
        val t = watch(target)
        // 위치가 다시 잡힐 때까지 앞 정류장의 "지금 내리세요"가 남아 있지 않게
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).run {
            cancel(ALERT_ID)
            notify(ONGOING_ID, ongoingNotification("${t.label} 하차 알림", "위치를 확인하는 중…", null, null))
        }
        noteIfGpsOff()
        voice?.speak("${t.label}에서 내릴 때 알려드릴게요.")
    }

    private fun noteIfGpsOff() {
        if (locationManager?.isProviderEnabled(LocationManager.GPS_PROVIDER) == false) AlightAlert.note.value = "위치(GPS)가 꺼져 있습니다. 켜야 하차 알림이 동작합니다."
    }

    private fun watch(target: AlightAlert.Target): AlightTracker {
        current = target
        progress = com.eunho.tagohub.data.AlightProgress(target.stops, if (target.subway) 600.0 else com.eunho.tagohub.data.AlightProgress.NEAR_M)
        return AlightTracker(target.name, target.lat, target.lng, target.subway).also { tracker = it }
    }

    private fun flushTrack() { current?.let { com.eunho.tagohub.data.MyTrips.flush(it.name, System.currentTimeMillis()) } }

    private fun begin() {
        begun = true
        createChannels()
        val target = AlightAlert.target.value
        if (target == null) {
            stopSelf()
            return
        }
        // 위치 권한이 없으면 위치 유형 서비스를 올릴 수 없다(안드로이드 14부터 예외로 앱이 종료됨)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            AlightAlert.note.value = "위치 권한이 없어 하차 알림을 시작하지 못했습니다."
            AlightAlert.target.value = null
            stopSelf()
            return
        }
        val t = watch(target)
        try {
            val first = ongoingNotification("${t.label} 하차 알림", "위치를 확인하는 중…", null, null)
            if (Build.VERSION.SDK_INT >= 29) startForeground(ONGOING_ID, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            else startForeground(ONGOING_ID, first)
        } catch (e: Exception) {
            Log.w(TAG, "포그라운드 서비스를 시작하지 못함", e)
            AlightAlert.note.value = "하차 알림을 시작하지 못했습니다. 앱을 화면에 띄운 상태에서 다시 시도하세요."
            AlightAlert.target.value = null
            stopSelf()
            return
        }
        voice = GuidanceVoice(this).also { it.enabled = AlightAlert.voiceOn.value }
        scope.launch { AlightAlert.voiceOn.collect { on -> voice?.enabled = on; if (!on) voice?.stopSpeaking() } }
        wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tagohub:alight").apply { acquire(MAX_SESSION_MS) }

        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        locationManager = lm
        try {
            noteIfGpsOff()
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, UPDATE_MS, 0f, listener, Looper.getMainLooper())
            // 건물·지하 근처에서 GPS 가 늦을 때를 위해 네트워크 위치도 받음 (오차가 크면 걸러짐)
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, UPDATE_MS * 3, 0f, listener, Looper.getMainLooper())
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "위치 권한 오류", e)
            stopSelf()
            return
        }
        // 위치 신호가 한참 없으면 알려줌 (지하철 터널 등)
        scope.launch {
            while (true) {
                delay(30_000L)
                val gap = System.currentTimeMillis() - lastFixAt
                if (lastFixAt != 0L && gap > 90_000L) AlightAlert.note.value = "위치 신호가 약합니다. 지하에서는 알림이 늦을 수 있어요."
            }
        }
        voice?.speak("${t.label}에서 내릴 때 알려드릴게요.")
    }

    private fun handleLocation(loc: Location) {
        val t = tracker ?: return
        lastFixAt = System.currentTimeMillis()
        // 「이 경로로 이동」을 누른 경로의 내릴 곳이면 지나간 길도 이 휴대폰에 남김 (data/MyTrips.kt)
        // GPS 가 잡히는 동안은 기지국·와이파이 위치를 섞지 않음 (서 있는데 왔다 갔다 한 것으로 남음)
        val gps = loc.provider == LocationManager.GPS_PROVIDER
        // 너무 흐린 GPS 는 남기지도 않으므로, 그동안은 더 또렷한 네트워크 위치를 씀 (높은 건물 사이·버스 안쪽)
        if (gps && (!loc.hasAccuracy() || loc.accuracy <= com.eunho.tagohub.data.MyTrips.MAX_ACCURACY_M)) gpsAt = lastFixAt
        current?.takeIf { gps || lastFixAt - gpsAt > 20_000L }?.let { a ->
            if (com.eunho.tagohub.data.MyTrips.track(a.name, loc.latitude, loc.longitude, if (loc.hasAccuracy()) loc.accuracy.toDouble() else 0.0, lastFixAt, freshTrack)) freshTrack = false
        }
        if (AlightAlert.note.value?.startsWith("위치 신호") == true) AlightAlert.note.value = null
        val u = t.update(loc.latitude, loc.longitude, if (loc.hasAccuracy()) loc.accuracy.toDouble() else 0.0)
        AlightAlert.distance.value = u.distanceM
        val left = progress?.update(loc.latitude, loc.longitude)
        AlightAlert.stopsLeft.value = left
        updateOngoing(t.label, u.distanceM, u.stage, left, progress?.bar)
        u.speak?.let { text ->
            voice?.speak(text)
            alertNotification(text)
            if (u.vibrate) vibrate(u.stage)
        }
        // 내리라고 알린 뒤 잠시 지나면 끝냄 (지나쳤으면 더 빨리)
        if (stopJob == null && (u.finished || t.arrivedAnnounced)) {
            stopJob = scope.launch {
                delay(if (u.finished) 30_000L else 120_000L)
                stopSelf()
            }
        }
    }

    private fun updateOngoing(label: String, distance: Double, stage: AlightStage, left: Int?, bar: Pair<Int, Int>?) {
        val now = System.currentTimeMillis()
        if (now - lastNotifyAt < 3000L) return
        lastNotifyAt = now
        // 남은 정거장을 알면 제목에 크게 ("문정 정류장까지 3정거장"), 아래에 거리
        val title = when {
            stage == AlightStage.Now || left == 0 -> "$label · 이번에 내리세요"
            left != null -> "${label}까지 ${left}정거장"
            else -> "$label 하차 알림"
        }
        val text = when (stage) {
            AlightStage.Passed -> "지나쳤습니다"
            AlightStage.Now -> "지금 내리세요"
            else -> "남은 거리 ${NavText.short(distance)}"
        }
        val chip = if (stage == AlightStage.Passed) "지나침" else com.eunho.tagohub.data.AlightProgress.chip(left) ?: NavText.short(distance)
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(ONGOING_ID, ongoingNotification(title, text, chip, bar))
    }

    /**
     * 진행 중 알림. 2026-12-01: 알림창 맨 아래 "조용한 알림"으로 접혀 잘 안 보였음 → 보통 중요도 채널(소리·진동 없음),
     * 진행 막대(탄 곳 → 내릴 곳), 안드로이드 16 실시간 업데이트(잠금 화면 위·상태 표시줄 칩 "3정거장")
     */
    private fun ongoingNotification(title: String, text: String, chip: String?, bar: Pair<Int, Int>?): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this, 2,
            Intent(this, AlightService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val b = NotificationCompat.Builder(this, ONGOING_CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(open)
            .addAction(0, "알림 끄기", stop)
            .setRequestPromotedOngoing(true)
        // 진행 막대: 안드로이드 16 진행 상황 중심 알림(ProgressStyle) — 정거장마다 한 칸, 내릴 곳에 점. 예전 버전은 보통 진행 막대
        bar?.let { (max, done) -> b.setStyle(progressStyle(max, done.coerceIn(0, max))) }
        chip?.let { b.setShortCriticalText(it) }
        return b.build()
    }

    /** 탄 곳 → 내릴 곳 진행 막대: 정거장이 40개 이하면 정거장마다 한 칸(칸 사이가 정류장), 내릴 곳에 점 */
    private fun progressStyle(max: Int, done: Int): NotificationCompat.ProgressStyle {
        val s = NotificationCompat.ProgressStyle().setStyledByProgress(true).setProgress(done)
        if (max in 1..40) repeat(max) { s.addProgressSegment(NotificationCompat.ProgressStyle.Segment(1)) }
        else s.addProgressSegment(NotificationCompat.ProgressStyle.Segment(max.coerceAtLeast(1)))
        s.addProgressPoint(NotificationCompat.ProgressStyle.Point(max.coerceAtLeast(1)))
        return s
    }

    /** 화면 위에 잠깐 떠서 눈에도 띄는 알림 (소리·진동은 직접 냄) */
    private fun alertNotification(text: String) {
        val open = PendingIntent.getActivity(
            this, 3,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(this, ALERT_CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("하차 알림")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setTimeoutAfter(60_000L)
            .setContentIntent(open)
            .build()
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(ALERT_ID, n)
    }

    private fun vibrate(stage: AlightStage) {
        val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
            (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION") getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        if (vibrator == null || !vibrator.hasVibrator()) return
        // 곧: 짧게 두 번 / 지금·지나침: 길게 세 번
        val pattern = if (stage == AlightStage.Soon) longArrayOf(0, 300, 200, 300) else longArrayOf(0, 700, 250, 700, 250, 700)
        runCatching { vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1)) }
    }

    private fun createChannels() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 예전 낮은 중요도 채널은 지움 (채널 중요도는 만든 뒤 바꿀 수 없어 새 이름으로)
        nm.deleteNotificationChannel(OLD_ONGOING_CHANNEL)
        if (nm.getNotificationChannel(ONGOING_CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(ONGOING_CHANNEL, "하차 알림 진행", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "하차 알림이 켜져 있는 동안 내릴 곳까지 남은 정거장·거리를 보여줍니다."
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            })
        }
        if (nm.getNotificationChannel(ALERT_CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(ALERT_CHANNEL, "하차 알림", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "곧 내릴 때와 지나쳤을 때 화면에 띄워 알려줍니다."
                setSound(null, null)       // 소리는 음성 안내가, 진동은 앱이 직접 냄
                enableVibration(false)
            })
        }
    }

    override fun onDestroy() {
        locationManager?.removeUpdates(listener)
        flushTrack()
        voice?.shutdown()
        wakeLock?.takeIf { it.isHeld }?.release()
        scope.cancel()
        AlightAlert.target.value = null
        AlightAlert.distance.value = null
        AlightAlert.stopsLeft.value = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.eunho.tagohub.guidance.ALIGHT_START"
        const val ACTION_STOP = "com.eunho.tagohub.guidance.ALIGHT_STOP"
        private const val OLD_ONGOING_CHANNEL = "alight_ongoing"
        private const val ONGOING_CHANNEL = "alight_live"
        private const val ALERT_CHANNEL = "alight_alert"
        private const val ONGOING_ID = 4102
        private const val ALERT_ID = 4103
        private const val TAG = "TagoAlight"
        private const val UPDATE_MS = 2000L
        /** 안 끝나도 여기서 멈춤(배터리 보호): 3시간 */
        private const val MAX_SESSION_MS = 3L * 60 * 60 * 1000
    }
}
