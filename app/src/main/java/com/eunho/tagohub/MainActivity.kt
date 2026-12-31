package com.eunho.tagohub

import com.eunho.tagohub.core.init
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import com.eunho.tagohub.data.StopDb
import com.eunho.tagohub.ui.MainScreen
import com.eunho.tagohub.ui.theme.TagoTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    /** 설정에서 고른 글자 크기를 화면·대화창 모두에 (바꾸면 recreate 로 다시 들어옴) */
    override fun attachBaseContext(newBase: android.content.Context) {
        super.attachBaseContext(newBase)
        val size = com.eunho.tagohub.ui.theme.TextSizeSettings.get(newBase)
        if (size == com.eunho.tagohub.ui.theme.TextSize.Normal) return
        val phone = newBase.resources.configuration.fontScale
        applyOverrideConfiguration(android.content.res.Configuration().apply { fontScale = com.eunho.tagohub.ui.theme.TextSizeSettings.fontScale(phone, size) })
    }

    override fun onStart() {
        super.onStart()
        com.eunho.tagohub.core.AppState.foreground.value = true
        com.eunho.tagohub.data.CloudSync.resume()
        // 지난번에 데이터를 받다 실패했으면 앱으로 돌아왔을 때도 다시 해 봄 (때가 안 됐으면 아무것도 안 함)
        lifecycleScope.launch { if (StopDb.get(applicationContext) != null) com.eunho.tagohub.data.DataUpdater.check(applicationContext) }
        // 새 앱이 있는지 (공개용 앱만, 하루 한 번)
        lifecycleScope.launch { com.eunho.tagohub.data.AppUpdate.auto(applicationContext) }
    }

    override fun onStop() {
        com.eunho.tagohub.core.AppState.foreground.value = false
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        // 방향 고정이 남아 있으면 풀어서 폰을 돌리는 대로 따라가게
        requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    override fun onDestroy() {
        com.eunho.tagohub.ui.common.Ads.release(this)
        // 뒤로 가기 등으로 앱을 끝낼 때는 경로 안내도 끝냄 (홈 버튼·화면 회전은 해당 없음: 안내는 계속)
        if (isFinishing && !isChangingConfigurations && com.eunho.tagohub.guidance.DriveGuidance.active.value) {
            com.eunho.tagohub.guidance.DriveGuidance.stop(applicationContext)
        }
        super.onDestroy()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 앱이 비정상 종료되면 원인을 저장해 둠 (더보기 → 최근 오류)
        com.eunho.tagohub.data.CrashLog.install(applicationContext)
        com.eunho.tagohub.core.DevMode.init(applicationContext)
        com.eunho.tagohub.ui.common.Ads.init(this)
        enableEdgeToEdge()
        // 전국 정류장 DB 를 화면 그리기와 동시에 준비 (첫 실행 때만 복사, 이후엔 바로 열림)
        // 즐겨찾기·설정을 계정에 맞춰 둠 (로그인·네트워크가 안 되면 조용히 건너뜀)
        com.eunho.tagohub.data.CloudSync.start(applicationContext)
        com.eunho.tagohub.data.TrainStationGeo.init(applicationContext)
        com.eunho.tagohub.data.CoachTerminalGeo.init(applicationContext)
        com.eunho.tagohub.data.StopCompanions.init(applicationContext)
        com.eunho.tagohub.data.TrainTimetable.init(applicationContext)
        com.eunho.tagohub.data.AirSchedule.init(applicationContext)
        com.eunho.tagohub.data.SubwayCongestion.init(applicationContext)
        com.eunho.tagohub.data.RailFacilities.init(applicationContext)
        com.eunho.tagohub.data.TripCache.init(filesDir)
        com.eunho.tagohub.data.TrainKinds.init(filesDir)
        lifecycleScope.launch {
            StopDb.get(applicationContext)
            // 같은 자리 타 시·군 정류장 표: 서버(Firebase 등)에 더 새것이 있으면 하루 한 번·와이파이에서 받아 둠
            com.eunho.tagohub.data.StopCompanions.refresh(applicationContext)
            // 정류장·노선 데이터 자동 업데이트 (데이터 저장소, 하루 한 번·와이파이에서만)
            if (StopDb.get(applicationContext) != null) com.eunho.tagohub.data.DataUpdater.check(applicationContext)
            else {
                // 가벼운 앱(-Pslim) 처음 열 때: 정류장 자료가 앱 안에 없음 → 바로 받음 (약 26MB). 못 받으면 30·60·90초 … 뒤 다시
                android.widget.Toast.makeText(applicationContext, "정류장 자료를 받는 중이에요 (약 26MB, 처음 한 번)", android.widget.Toast.LENGTH_LONG).show()
                for (n in 1..5) {
                    if (com.eunho.tagohub.data.DataUpdater.check(applicationContext, force = true) != null) {
                        android.widget.Toast.makeText(applicationContext, "정류장 자료를 받았어요", android.widget.Toast.LENGTH_SHORT).show()
                        break
                    }
                    kotlinx.coroutines.delay(30_000L * n)
                }
            }
        }
        // 잘 안 바뀌는 정보(노선 모양·정류장 순서·노선 정보 등)를 저장해 두는 곳
        com.eunho.tagohub.data.StaticCache.init(filesDir, appVersionCode())
        com.eunho.tagohub.data.AssetText.init(this)
        com.eunho.tagohub.data.EasyWalk.init(this)
        com.eunho.tagohub.data.OverlaySnapshot.init(filesDir)
        com.eunho.tagohub.data.ArrivalLog.init(filesDir)
        com.eunho.tagohub.data.SegmentTimes.init(filesDir)
        // 지난 운행 기록을 중계 서버에도 모아 다른 사용자들과 함께 씀 (서버를 안 쓰면 아무것도 안 함)
        com.eunho.tagohub.data.ArrivalLog.onHits = com.eunho.tagohub.data.SharedArrivalLog::enqueue
        com.eunho.tagohub.data.DriveLog.init(filesDir)
        com.eunho.tagohub.data.MyTrips.init(filesDir)
        com.eunho.tagohub.guidance.DriveGuidance.loadPrefs(applicationContext)
        com.eunho.tagohub.ui.theme.ThemeSettings.load(applicationContext)
        com.eunho.tagohub.data.RecentDestinations.load(applicationContext)
        com.eunho.tagohub.data.SearchHistory.load(applicationContext)
        com.eunho.tagohub.data.SearchBase.load(applicationContext)
        com.eunho.tagohub.data.RecentItems.load(applicationContext)
        com.eunho.tagohub.data.RouteHistory.load(applicationContext)
        com.eunho.tagohub.data.VisitLog.load(applicationContext)
        com.eunho.tagohub.data.NightSettings.load(applicationContext)
        // 다른 기기에서 바꿨거나 로그인한 계정의 최근 기록·화면 모드 등을 받으면 바로 다시 읽음
        lifecycleScope.launch {
            com.eunho.tagohub.data.CloudSync.applied.collect { n ->
                if (n == 0) return@collect
                com.eunho.tagohub.ui.theme.ThemeSettings.load(applicationContext)
                com.eunho.tagohub.data.SearchHistory.load(applicationContext)
                com.eunho.tagohub.data.RecentItems.load(applicationContext)
                com.eunho.tagohub.data.RouteHistory.load(applicationContext)
                com.eunho.tagohub.data.NightSettings.load(applicationContext)
                com.eunho.tagohub.data.VehicleSettings.load(applicationContext)
                com.eunho.tagohub.guidance.DriveGuidance.loadPrefs(applicationContext)
            }
        }
        com.eunho.tagohub.data.VehicleSettings.load(applicationContext)
        com.eunho.tagohub.data.MapEdits.loadAdmin(applicationContext)
        com.eunho.tagohub.data.TrainLate.init(applicationContext)
        // 자동 로그인을 꺼 두었으면 앱을 새로 켤 때 로그아웃 (화면 돌리기 같은 다시 만들기는 빼고)
        if (savedInstanceState == null && !com.eunho.tagohub.data.IdAccount.autoLogin(this) &&
            runCatching { com.google.firebase.auth.FirebaseAuth.getInstance().currentUser != null }.getOrDefault(false)) {
            com.eunho.tagohub.data.CloudAccount.signOut(this)
        }
        com.eunho.tagohub.data.IdAccount.init()
        if (savedInstanceState == null) takeEmailLink(intent)   // 글자 크기를 바꿔 다시 만들어질 때 옛 링크를 또 쓰지 않게
        // 첫 화면을 다 그리면 시스템에 알림 (앱 시작 시간 측정, developer.android.com/quality/technical 의 reportFullyDrawn)
        // 처음 연 사람에게 사용법 (ui/common/Onboarding.kt). 다시 만들어질 때(화면 돌림)는 다시 띄우지 않음
        if (savedInstanceState == null) com.eunho.tagohub.ui.common.Onboarding.checkFirstRun(this)
        setContent { TagoTheme { androidx.activity.compose.ReportDrawn(); MainScreen() } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        takeEmailLink(intent)
    }

    /** 메일의 로그인 링크를 눌러 앱이 열렸으면 링크를 넘겨서 로그인을 마무리하게 함 */
    private fun takeEmailLink(intent: Intent?) {
        val link = intent?.data?.toString() ?: return
        if (com.eunho.tagohub.data.CloudAccount.isEmailLink(link)) com.eunho.tagohub.data.CloudAccount.emailLink.value = link
    }

    /** 앱 버전 번호 (업데이트되면 저장해 둔 노선 정보를 새로 받기 위해) */
    private fun appVersionCode(): Long = runCatching {
        val info = packageManager.getPackageInfo(packageName, 0)
        if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    }.getOrDefault(0L)
}
