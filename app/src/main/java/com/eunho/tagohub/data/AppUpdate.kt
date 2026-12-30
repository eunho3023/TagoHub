package com.eunho.tagohub.data

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import com.eunho.tagohub.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/**
 * 앱 업데이트 (플레이스토어 없이 웹에서 내려받은 공개용 앱).
 * 하루 한 번 안내 파일(APP_UPDATE_URL)을 보고, 새것이면 와이파이에서 미리 받아 둔 뒤 창으로 알림. "업데이트"를 누르면 안드로이드 설치 기능으로 넘김.
 * 깔기 전에 확인: 크기·SHA-256 · 같은 앱 이름 · 안내 파일과 같은 버전 · 지금 앱과 같은 서명. 하나라도 다르면 지움.
 * 휴대폰용 시험 앱(fast)·개발 앱은 서명이 달라 덮어쓸 수 없어 APP_UPDATE_URL 이 비어 있고 아무것도 안 함.
 * 플레이스토어에 올릴 때는 이 기능과 REQUEST_INSTALL_PACKAGES 를 빼야 함 (스토어 밖 업데이트를 금지).
 */
object AppUpdate {
    private const val TAG = "AppUpdate"
    private const val PREF = "app_update"
    /** "나중에"를 누르면 이만큼 뒤에 다시 알림 (설정에서는 언제든 업데이트할 수 있음) */
    private const val SNOOZE_MS = 3 * 24 * 3600_000L

    sealed interface State {
        data object None : State
        data object Checking : State
        /** 새것이 있음 (아직 안 받음: 데이터 요금이 드는 연결) */
        data class Found(val m: AppManifest) : State
        data class Downloading(val m: AppManifest, val percent: Int) : State
        data class Ready(val m: AppManifest) : State
        data class Installing(val m: AppManifest) : State
        data class Failed(val message: String) : State
    }

    val state = MutableStateFlow<State>(State.None)
    /** 업데이트 창을 띄움 */
    val show = MutableStateFlow(false)
    val enabled: Boolean get() = BuildConfig.APP_UPDATE_URL.isNotBlank()

    private val running = Mutex()
    private val client by lazy { Http.builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build() }
    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
    private fun apk(ctx: Context) = File(File(ctx.noBackupFilesDir, "update"), "new.apk")
    private fun metered(ctx: Context) = (ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager)?.isActiveNetworkMetered != false

    /** 앱을 열 때 저절로 (하루 한 번). 받아 둔 것이 있으면 다시 묻지 않고 그것으로 알림 */
    suspend fun auto(ctx: Context) {
        if (!enabled || state.value !is State.None) return
        run(ctx) {
            val p = prefs(ctx)
            val now = System.currentTimeMillis()
            val kept = AppManifest.parse(p.getString("manifest", "").orEmpty())?.takeIf { it.fits(BuildConfig.VERSION_CODE.toLong(), Build.VERSION.SDK_INT) }
            if (kept == null) apk(ctx).delete()
            else if (apk(ctx).length() == kept.size && problem(ctx, kept) == null) { ready(ctx, kept, now); return@run }
            val fails = p.getInt("fails", 0)
            if (metered(ctx) || !DataManifest.due(now, p.getLong("last", 0), fails)) return@run
            runCatching { fetch(ctx) }.onSuccess { m ->
                if (m != null) { download(ctx, m); ready(ctx, m, now) }
                p.edit().putLong("last", now).remove("fails").apply()
            }.onFailure {
                p.edit().putLong("last", now).putInt("fails", fails + 1).apply()
                state.value = State.None   // 저절로 하는 확인은 조용히 (다음에 다시)
                Log.w(TAG, "앱 업데이트 확인 실패: ${it.message}")
            }
        }
    }

    /** 설정에서 "앱 버전"을 눌렀을 때: 바로 확인. 없으면 false */
    suspend fun checkNow(ctx: Context): Boolean {
        if (!enabled) return false
        when (state.value) { is State.Found, is State.Ready, is State.Downloading, is State.Installing -> { show.value = true; return true } else -> {} }
        var found = false
        run(ctx) {
            state.value = State.Checking
            runCatching { fetch(ctx) }.onSuccess { m ->
                found = m != null
                state.value = when {
                    m == null -> State.None
                    apk(ctx).length() == m.size && problem(ctx, m) == null -> State.Ready(m)
                    else -> State.Found(m)
                }
            }.onFailure { found = true; state.value = State.Failed("새 버전을 확인하지 못했어요. 인터넷 연결을 확인해 주세요.") }
        }
        if (found) show.value = true
        return found
    }

    /** 업데이트 단추: 안 받았으면 받고, 설치 허용이 없으면 허용 화면을 열고, 있으면 설치 */
    suspend fun update(ctx: Context) {
        val s = state.value
        val m = (s as? State.Found)?.m ?: (s as? State.Ready)?.m ?: return
        if (s is State.Found) {
            run(ctx) {
                runCatching { download(ctx, m) }.onSuccess { state.value = State.Ready(m) }
                    .onFailure { Log.w(TAG, "앱 받기 실패: ${it.message}"); state.value = State.Failed("새 버전을 받지 못했어요. 잠시 뒤 다시 해 주세요.") }
            }
            if (state.value !is State.Ready) return
        }
        if (!ctx.packageManager.canRequestPackageInstalls()) {
            runCatching { ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            return   // 허용하고 돌아와 "업데이트"를 다시 누름
        }
        state.value = State.Installing(m)
        runCatching { withContext(Dispatchers.IO) { install(ctx, m) } }.onFailure {
            Log.w(TAG, "설치 시작 실패: ${it.message}")
            state.value = State.Failed("설치를 시작하지 못했어요. 잠시 뒤 다시 해 주세요.")
        }
    }

    fun later(ctx: Context) {
        show.value = false
        prefs(ctx).edit().putLong("snooze", System.currentTimeMillis()).apply()
        if (state.value is State.Failed) state.value = State.None
    }

    private suspend fun run(ctx: Context, block: suspend () -> Unit) = withContext(Dispatchers.IO) {
        if (!running.tryLock()) return@withContext
        try { block() } finally { running.unlock() }
    }

    private fun ready(ctx: Context, m: AppManifest, now: Long) {
        state.value = State.Ready(m)
        val at = prefs(ctx).getLong("snooze", 0)
        // 승차·하차 알림을 쓰는 중이면 창을 띄우지 않음 (설치하면 알림이 끊김). 설정에는 "새 버전 있음"으로 보임
        val busy = com.eunho.tagohub.guidance.AlightAlert.target.value != null || com.eunho.tagohub.guidance.BoardAlert.target.value != null ||
            com.eunho.tagohub.guidance.WalkAlert.target.value != null
        if (!busy && (now < at || now - at >= SNOOZE_MS)) show.value = true
    }

    /** 안내 파일. 지금 앱이 최신이면 null */
    private fun fetch(ctx: Context): AppManifest? {
        val text = client.newCall(Request.Builder().url(BuildConfig.APP_UPDATE_URL).header("Cache-Control", "no-cache").build()).execute().use { r ->
            if (!r.isSuccessful) error("안내 파일 HTTP ${r.code}")
            r.body?.string().orEmpty()
        }
        val m = AppManifest.parse(text) ?: error("안내 파일 형식 오류")
        if (!m.fits(BuildConfig.VERSION_CODE.toLong(), Build.VERSION.SDK_INT)) return null
        prefs(ctx).edit().putString("manifest", text).apply()
        return m
    }

    private fun download(ctx: Context, m: AppManifest) {
        val f = apk(ctx)
        f.parentFile?.mkdirs()
        state.value = State.Downloading(m, 0)
        client.newCall(Request.Builder().url(DataManifest.fileUrl(BuildConfig.APP_UPDATE_URL, m.file)).header("Accept-Encoding", "identity").build()).execute().use { r ->
            if (!r.isSuccessful) error("앱 파일 HTTP ${r.code}")
            val input = r.body?.byteStream() ?: error("빈 응답")
            f.outputStream().use { out ->
                val buf = ByteArray(1 shl 16)
                var got = 0L
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    got += n
                    if (got > m.size) error("파일이 안내보다 큼")
                    out.write(buf, 0, n)
                    val pct = (got * 100 / m.size).toInt()
                    if ((state.value as? State.Downloading)?.percent != pct) state.value = State.Downloading(m, pct)
                }
            }
        }
        problem(ctx, m)?.let { f.delete(); error(it) }
    }

    /** 받은 파일에 문제가 있으면 까닭, 깔아도 되면 null */
    private fun problem(ctx: Context, m: AppManifest): String? {
        val f = apk(ctx)
        if (f.length() != m.size) return "크기가 다름"
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input -> val buf = ByteArray(1 shl 16); while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) } }
        if (md.digest().joinToString("") { "%02x".format(it) } != m.sha256) return "검증값이 다름"
        val pm = ctx.packageManager
        val new = pm.getPackageArchiveInfo(f.path, signFlag) ?: return "앱 파일이 아님"
        if (new.packageName != ctx.packageName) return "다른 앱"
        if (code(new) != m.versionCode || code(new) <= BuildConfig.VERSION_CODE) return "버전이 다름"
        val mine = signers(pm.getPackageInfo(ctx.packageName, signFlag))
        if (mine.isEmpty() || signers(new) != mine) return "서명이 다름"
        return null
    }

    @Suppress("DEPRECATION")
    private val signFlag = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    @Suppress("DEPRECATION")
    private fun code(p: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
    @Suppress("DEPRECATION")
    private fun signers(p: PackageInfo): Set<String> =
        (if (Build.VERSION.SDK_INT >= 28) p.signingInfo?.apkContentsSigners else p.signatures).orEmpty().map { it.toCharsString() }.toSet()

    private fun install(ctx: Context, m: AppManifest) {
        val installer = ctx.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(ctx.packageName)
            setSize(m.size)
            // 안드로이드 12부터: 자기 앱을 고치는 것이면 확인 창 없이 (휴대폰이 필요하다고 보면 그래도 물음)
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite("app", 0, m.size).use { out -> apk(ctx).inputStream().use { it.copyTo(out, 1 shl 16) }; session.fsync(out) }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                session.commit(PendingIntent.getBroadcast(ctx, 7301, Intent(ctx, AppUpdateReceiver::class.java), flags).intentSender)
            }
        } catch (e: Exception) { runCatching { installer.abandonSession(id) }; throw e }
    }

    /** 안드로이드가 알려 준 설치 결과 */
    fun onResult(ctx: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else intent.getParcelableExtra(Intent.EXTRA_INTENT)
                confirm?.let { runCatching { ctx.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
            }
            PackageInstaller.STATUS_SUCCESS -> { state.value = State.None; show.value = false }
            else -> {
                Log.w(TAG, "설치 실패 $status ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
                val m = (state.value as? State.Installing)?.m
                state.value = when (status) {
                    PackageInstaller.STATUS_FAILURE_ABORTED -> m?.let { State.Ready(it) } ?: State.None   // 확인 창에서 취소
                    PackageInstaller.STATUS_FAILURE_STORAGE -> State.Failed("저장 공간이 모자라 설치하지 못했어요.")
                    else -> State.Failed("설치하지 못했어요. 웹의 설정에서 앱을 다시 내려받아 주세요.")
                }
            }
        }
    }
}

class AppUpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = AppUpdate.onResult(context.applicationContext, intent)
}
