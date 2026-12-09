package com.eunho.tagohub.ui.common

import android.app.Activity
import android.view.ViewGroup
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.eunho.tagohub.BuildConfig
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * 광고(AdMob 배너). 아래 메뉴(AppBottomNav) 바로 위 한 칸에만 보임: 메뉴와 같은 너비, 높이는 메뉴 높이까지.
 * 메뉴 위에 겹치지 않아 메뉴는 그대로 눌림. 화면(탭)을 바꿔도 광고를 다시 받지 않게 배너 하나를 같이 씀.
 * 광고를 못 받으면 칸을 비우지 않고 접음.
 */
object Ads {
    private var started = false
    private var view: AdView? = null
    private var viewWidth = 0
    private var owner: Activity? = null
    /** 광고를 받아 보여 줄 수 있음 (높이 dp, 0 이면 접음) */
    val height = MutableStateFlow(0)

    /** 광고를 함 (local.properties 에 실제 AdMob ID 가 있을 때만, app/build.gradle.kts adsOn) */
    val enabled: Boolean get() = BuildConfig.ADS_ON

    fun init(activity: Activity) {
        if (!enabled || started) return
        started = true
        // 광고 준비는 시간이 걸려 화면 그리기를 막지 않게 뒤에서
        CoroutineScope(Dispatchers.IO).launch { MobileAds.initialize(activity.applicationContext) {} }
    }

    /** 이 화면 너비(dp)의 배너. 처음이거나 너비·화면이 바뀌면 새로 받음 */
    fun banner(activity: Activity, widthDp: Int, maxHeightDp: Int): AdView {
        view?.let { v ->
            if (viewWidth == widthDp && owner === activity) { (v.parent as? ViewGroup)?.removeView(v); return v }
            v.destroy()
        }
        height.value = 0
        val size = AdSize.getInlineAdaptiveBannerAdSize(widthDp, maxHeightDp)
        val v = AdView(activity).apply {
            setAdSize(size)
            adUnitId = BuildConfig.ADMOB_BANNER_ID
            adListener = object : AdListener() {
                override fun onAdLoaded() {
                    // 받은 광고의 실제 높이 (메뉴 높이를 넘지 않게)
                    val h = adSize?.height ?: size.height
                    Ads.height.value = h.coerceIn(1, maxHeightDp)
                }
                override fun onAdFailedToLoad(error: LoadAdError) { Ads.height.value = 0 }
            }
            loadAd(AdRequest.Builder().build())
        }
        view = v; viewWidth = widthDp; owner = activity
        return v
    }

    /** 화면이 끝날 때 (MainActivity.onDestroy) */
    fun release(activity: Activity) {
        if (owner !== activity) return
        view?.destroy(); view = null; owner = null; height.value = 0
    }
}

/** 아래 메뉴 위 광고 한 칸. 광고와 메뉴 사이를 선으로 나눠 메뉴를 누르다 광고가 눌리지 않게 */
@Composable
fun AdBanner(maxHeightDp: Int, modifier: Modifier = Modifier) {
    if (!Ads.enabled) return
    val activity = LocalContext.current as? Activity ?: return
    val h by Ads.height.collectAsState()
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val w = maxWidth.value.toInt()
        Column(Modifier.fillMaxWidth()) {
            AndroidView(
                factory = { Ads.banner(activity, w, maxHeightDp) },
                modifier = Modifier.fillMaxWidth().height(h.dp),
            )
            if (h > 0) HorizontalDivider(Modifier.padding(top = 4.dp), color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}
