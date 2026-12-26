package com.eunho.tagohub.ui.map

import android.content.Context
import com.eunho.tagohub.BuildConfig
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.ITileSource
import org.osmdroid.tileprovider.tilesource.OnlineTileSourceBase
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.MapTileIndex

/** 지도 그림 받기 (브이월드 WMTS): 지도 탭(VWorldCanvas)과 고속·시외버스 지도(ui/coach/CoachMap)가 함께 씀 */
internal object VWorldTiles {
    const val MIN_ZOOM = 6.0
    const val MAX_ZOOM = 19.0
    /** 브이월드 키를 등록한 서비스 주소 (웹 타볼까) */
    private const val REFERER = "https://tabolkka.pages.dev/"
    val key = BuildConfig.VWORLD_KEY.replace(Regex("[^A-Za-z0-9-]"), "")

    /** 지도 그림 받기: 앱 이름을 알리고(OpenStreetMap 규칙), 브이월드는 등록한 서비스 주소(타볼까 웹)로 키를 확인하므로 그 주소를 Referer 로 */
    fun configure(ctx: Context) {
        Configuration.getInstance().apply {
            load(ctx, ctx.getSharedPreferences("osmdroid", Context.MODE_PRIVATE))
            userAgentValue = ctx.packageName
            additionalHttpRequestProperties["Referer"] = REFERER
            // 그림 저장은 앱 안 폴더에 (저장소 권한 없이)
            osmdroidBasePath = java.io.File(ctx.filesDir, "osmdroid")
            osmdroidTileCache = java.io.File(ctx.cacheDir, "osmdroid-tiles")
        }
    }

    fun layer(layer: String, ext: String) = object : OnlineTileSourceBase("vworld-$layer", MIN_ZOOM.toInt(), 19, 256, ".$ext", arrayOf("https://api.vworld.kr/req/wmts/1.0.0/"), "© 브이월드(국토교통부)") {
        override fun getTileURLString(index: Long): String =
            "${baseUrl}$key/$layer/${MapTileIndex.getZoom(index)}/${MapTileIndex.getY(index)}/${MapTileIndex.getX(index)}.$ext"
    }

    fun base(): ITileSource = if (key.isBlank()) TileSourceFactory.MAPNIK else layer("Base", "png")
}
