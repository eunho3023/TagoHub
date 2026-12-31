package com.eunho.tagohub.ui.map

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.animation.ValueAnimator
import android.view.animation.OvershootInterpolator
import android.view.animation.DecelerateInterpolator
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import com.eunho.tagohub.core.Geo
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.PathMath
import com.eunho.tagohub.data.Shapes
import com.eunho.tagohub.data.VehicleKind
import com.eunho.tagohub.data.VehicleLook
import org.osmdroid.events.MapListener
import org.osmdroid.events.ScrollEvent
import org.osmdroid.events.ZoomEvent
import org.osmdroid.tileprovider.MapTileProviderBasic
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.MapEventsOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Overlay
import org.osmdroid.views.overlay.Polyline
import org.osmdroid.views.overlay.TilesOverlay
import org.osmdroid.events.MapEventsReceiver
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import kotlin.math.atan2
import kotlin.math.roundToInt

/**
 * 브이월드(국토교통부 공간정보 오픈플랫폼) 지도 — 웹(tabolkka.pages.dev)과 같은 지도 그림 (사용자 요청 2026-11-30, 예전엔 카카오맵).
 * 그리는 도구는 osmdroid, 그림은 브이월드 WMTS(기본 Base, 위성 Satellite + 글자 Hybrid). 키가 없거나 그림이 안 오면 OpenStreetMap.
 * 브이월드 그림에는 없어서, 정류장(StopPin)·지하철역(StationPin)을 직접 그림.
 * MapCanvas 는 구현 (ViewModel 은 그대로).
 */
class VWorldCanvas(
    ctx: Context,
    private val vm: MapViewModel,
) : MapEngine {

    private val res = ctx.resources
    private val density = res.displayMetrics.density
    private val main = Handler(Looper.getMainLooper())
    private val icons = MarkerBitmaps(density)
    // 브이월드 키: init 에서 처음 지도 그림을 고를 때 바로 쓰므로 init 보다 위에 (아래에 두면 그때 아직 null 이라 앱이 켜지자마자 튕김)
    private val vworldKey = VWorldTiles.key
    private val mapView: MapView

    override val view get() = mapView

    // ── 받은 내용 ──
    private var stops: List<StopPin> = emptyList()
    private var stations: List<StationPin> = emptyList()
    private var selectedStation: String? = null
    private var selectedTrain: String? = null
    private var routeArgs: RouteArgs? = null
    private var trip: Pair<List<TripSegment>, List<TripMark>> = emptyList<TripSegment>() to emptyList()
    private var me: LatLng? = null
    private var meHeadingDeg: Double? = null
    private var vehicle = com.eunho.tagohub.data.VehicleIcon.Default
    private var base: BaseMap = BaseMap.Base
    private var overlays: Set<String> = emptySet()
    private var pin: LatLng? = null
    private var uticIncidents: List<UticIncidentPin> = emptyList()
    private var uticRoadRisks: List<UticRoadRiskPin> = emptyList()
    private var uticSafetyPoints: List<UticSafetyPin> = emptyList()
    private var itsCctvs: List<ItsCctvPin> = emptyList()
    private var trafficLights: List<com.eunho.tagohub.data.TrafficLightPoint> = emptyList()
    private var liveSignals: List<LiveSignalPin> = emptyList()
    private var itsRoadFeatures: List<ItsRoadFeaturePin> = emptyList()
    private var busPins: List<VehiclePin> = emptyList()
    private var klidBusPins: List<VehiclePin> = emptyList()
    private var trainPins: List<VehiclePin> = emptyList()

    private data class RouteArgs(val color: Int?, val stops: List<RoutePin>, val shape: List<LatLng>?, val parts: List<List<LatLng>>?, val strong: Int?)

    // ── 층 (아래 → 위) ──
    private val newRoadLayer = PassLayer()  // 배경 지도 그림에 아직 없는 새 도로 (NewRoads)
    private val itsLineLayer = FolderOverlay()
    private val tripLineLayer = FolderOverlay()
    private val routeLineLayer = FolderOverlay()
    private val coachDotLayer = object : org.osmdroid.views.overlay.Overlay() {
        var dots: List<ManyDot> = emptyList()
        // 예상 위치라 속을 비움 (웹 manydots.js hollow 와 같음)
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
        private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
        private val pt = android.graphics.Point()
        private val geo = GeoPoint(0.0, 0.0)
        // 하나씩 Marker 로 올리면 전국 2,800대에 지도가 멈춤
        override fun draw(c: Canvas, p: org.osmdroid.views.Projection) {
            if (dots.isEmpty()) return
            val r = px(if (p.zoomLevel < 9) 2.5f else 4f)
            ring.strokeWidth = px(1.6f)
            for (d in dots) {
                geo.setCoords(d.at.lat, d.at.lng); p.toPixels(geo, pt)
                ring.color = d.color
                c.drawCircle(pt.x.toFloat(), pt.y.toFloat(), r, fill)
                c.drawCircle(pt.x.toFloat(), pt.y.toFloat(), r, ring)
            }
        }
        override fun onSingleTapConfirmed(e: android.view.MotionEvent, map: MapView): Boolean {
            if (dots.isEmpty() || vm.mapEdit.value != null) return false
            var best: ManyDot? = null
            var far = px(14f).let { it * it }
            for (d in dots) {
                geo.setCoords(d.at.lat, d.at.lng); map.projection.toPixels(geo, pt)
                val dx = pt.x - e.x; val dy = pt.y - e.y
                if (dx * dx + dy * dy <= far) { far = dx * dx + dy * dy; best = d }
            }
            vm.onCoachClick(best?.id ?: return false)
            return true
        }
    }
    private val stationLayer = FolderOverlay()
    private val stopLayer = FolderOverlay()
    private val routePinLayer = FolderOverlay()
    private val tripMarkLayer = FolderOverlay()
    private val markLayer = FolderOverlay()     // 신호등·돌발·CCTV·도로 정보
    private val placeLayer = FolderOverlay()    // 분류 단추(음식점·카페 …) 결과
    private val vehicleLayer = VehicleLayer()
    private val vehicleArt = VehicleArt(density)
    private val pinLayer = FolderOverlay()
    private val calloutLayer = FolderOverlay()
    /**
     * 보여 주기만 하는 층: 누르기를 지도로 넘김. 내 위치(전에는 그림 둘레까지 가로채, 서 있는 자리를 눌러도 아무 반응이 없었음 2026-12-27),
     * 새 도로·새 도시철도의 이름 (역 이름을 누르면 그 역이 나오게 2026-12-31)
     */
    private class PassLayer : FolderOverlay() {
        override fun onSingleTapConfirmed(e: MotionEvent?, mapView: MapView?) = false
        override fun onSingleTapUp(e: MotionEvent?, mapView: MapView?) = false
        override fun onLongPress(e: MotionEvent?, mapView: MapView?) = false
    }
    private val meLayer = PassLayer()

    private var hybrid: TilesOverlay? = null
    private var lastZoom = -1
    private var touchMoved = false

    /** 움직이는 차량 (버스·열차) */
    private class Mover(
        val marker: VehicleMarker, var path: List<LatLng>, var startFrac: Double, var endFrac: Double, var durMs: Long,
        var glideFrom: LatLng?, var glideMs: Long, var t0: Long, var told: Double?, var road: Boolean = false,
    ) {
        private var headPath: List<LatLng>? = null
        private var headLen = 0.0
        private var headFrac = 0.0
        private var head: Double? = null

        /** 길 위 [frac] 자리의 방향. 길이 길면(고속버스) 계산이 커서 4m 넘게 갔을 때만 다시 셈 */
        fun heading(frac: Double): Double? {
            if (headPath === path && kotlin.math.abs(frac - headFrac) * headLen < 4.0) return head
            if (headPath !== path) { headPath = path; headLen = if (path.size < 2) 0.0 else Shapes.length(path) }
            headFrac = frac
            head = VehicleLook.headingAt(path, frac)
            return head
        }
    }
    private val buses = HashMap<String, Mover>()
    private val klidBuses = HashMap<String, Mover>()
    private val trains = HashMap<String, Mover>()
    private val coaches = HashMap<String, Mover>()

    private var meMarker: Marker? = null
    private var meHeadingMarker: Marker? = null

    // ───── 사용법 안내의 움직임을 실제 지도에: 핀이 톡 튀어나옴(1쪽), 길이 출발부터 차례로 그려짐(3쪽) ─────
    // 기기 「애니메이션 끄기」(배율 0)면 ValueAnimator 가 바로 끝 값이라 저절로 멈춘 그림

    /** 아이콘을 [s] 배로 (기준점 ax·ay 를 중심으로) 그리는 껍데기: 0 → 1 로 키우며 튀어나오게 */
    private class PopDrawable(private val base: Drawable, private val ax: Float, private val ay: Float) : Drawable() {
        var s = 0f
        override fun getIntrinsicWidth() = base.intrinsicWidth
        override fun getIntrinsicHeight() = base.intrinsicHeight
        override fun onBoundsChange(b: android.graphics.Rect) { base.bounds = b }
        override fun draw(c: Canvas) {
            val b = bounds
            c.save(); c.scale(s, s, b.left + b.width() * ax, b.top + b.height() * ay); base.draw(c); c.restore()
        }
        override fun setAlpha(alpha: Int) { base.alpha = alpha }
        override fun setColorFilter(cf: android.graphics.ColorFilter?) { base.colorFilter = cf }
        @Deprecated("Drawable") override fun getOpacity() = android.graphics.PixelFormat.TRANSLUCENT
    }

    private fun popIn(m: Marker, ax: Float, ay: Float, delayMs: Long = 0L) {
        val base = m.icon ?: return
        val pd = PopDrawable(base, ax, ay)
        m.icon = pd
        ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 480; startDelay = delayMs; interpolator = OvershootInterpolator(2.2f)
            addUpdateListener { pd.s = it.animatedValue as Float; mapView.invalidate() }
            start()
        }
    }

    /** 선을 앞에서부터 [delayMs] 뒤에 그려 나감. 점선(걷기)은 살며시 나타남 */
    private fun drawIn(lines: List<Overlay>, full: List<GeoPoint>, delayMs: Long, dashed: Boolean) {
        val polys = lines.filterIsInstance<Polyline>()
        if (polys.isEmpty() || full.size < 2) return
        if (dashed) {
            val alphas = polys.map { it.outlinePaint.alpha }
            polys.forEach { it.outlinePaint.alpha = 0 }
            ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 350; startDelay = delayMs
                addUpdateListener { v -> val f = v.animatedValue as Float; polys.forEachIndexed { i, p -> p.outlinePaint.alpha = (alphas[i] * f).toInt() }; mapView.invalidate() }
                start()
            }
            return
        }
        val cum = DoubleArray(full.size)
        for (i in 1 until full.size) cum[i] = cum[i - 1] + full[i - 1].distanceToAsDouble(full[i])
        val total = cum.last()
        if (total <= 0) return
        fun upTo(f: Float): List<GeoPoint> {
            val goal = total * f
            var i = 1
            while (i < full.size && cum[i] < goal) i++
            if (i >= full.size) return full
            val a = full[i - 1]; val b = full[i]
            val t = if (cum[i] > cum[i - 1]) (goal - cum[i - 1]) / (cum[i] - cum[i - 1]) else 0.0
            return full.subList(0, i) + GeoPoint(a.latitude + (b.latitude - a.latitude) * t, a.longitude + (b.longitude - a.longitude) * t)
        }
        polys.forEach { it.setPoints(listOf(full[0], full[0])) }
        ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 650; startDelay = delayMs; interpolator = DecelerateInterpolator(1.6f)
            addUpdateListener { v -> val pts = upTo(v.animatedValue as Float); polys.forEach { it.setPoints(pts) }; mapView.invalidate() }
            start()
        }
    }
    private var tripAnimated: Any? = null
    private var routeAnimated: Any? = null
    private var popStop: String? = null
    private var popPin: LatLng? = null
    private var popPlaces: Any? = null

    private val bitmapCache = HashMap<String, BitmapDrawable>()
    private fun drawable(key: String, make: () -> Bitmap): BitmapDrawable = bitmapCache.getOrPut(key) { BitmapDrawable(res, make()) }

    private var tickAt = 0L
    private val ticker = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            val since = now - tickAt
            tickAt = now
            var moving = false
            for (m in buses.values + klidBuses.values + trains.values + coaches.values) {
                val elapsed = now - m.t0
                val p = PathMath.vehicleAt(m.path, m.startFrac, m.endFrac, m.durMs, m.glideFrom, m.glideMs, elapsed)
                m.marker.moveTo(p.lat, p.lng)
                // 차 머리를 길을 따라 돌림
                val way = m.heading(PathMath.fracAt(m.startFrac, m.endFrac, m.durMs, m.glideFrom, m.glideMs, elapsed))
                m.marker.steer(if (m.road) way ?: m.told else VehicleLook.pickDir(m.told, way))
                if (m.marker.step(now, since) || elapsed < m.glideMs + m.durMs) moving = true
            }
            mapView.invalidate()
            if (moving) main.postDelayed(this, FRAME_MS)
        }
    }

    private val reportLater = Runnable { onMoveEnd() }

    init {
        VWorldTiles.configure(ctx)
        mapView = MapView(ctx).apply {
            setMultiTouchControls(true)
            zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
            isTilesScaledToDpi = true
            minZoomLevel = MIN_ZOOM
            maxZoomLevel = MAX_ZOOM
            isHorizontalMapRepetitionEnabled = false
            isVerticalMapRepetitionEnabled = false
            setScrollableAreaLimitLatitude(39.5, 32.5, 0)
            setScrollableAreaLimitLongitude(123.5, 132.5, 0)
            setTileSource(baseSource())
            controller.setZoom(7.0)
            controller.setCenter(GeoPoint(36.3, 127.8))
        }
        // 빈 곳 누르기·꾹 누르기 (표시를 누른 것은 표시가 먼저 받음 → 맨 아래 층)
        mapView.overlays.add(MapEventsOverlay(object : MapEventsReceiver {
            override fun singleTapConfirmedHelper(p: GeoPoint): Boolean {
                vm.onMapTouched()
                clearCallout()
                if (vm.mapEdit.value != null) vm.editTap(p.latitude, p.longitude) else vm.onMapTap(p.latitude, p.longitude)
                return true
            }
            override fun longPressHelper(p: GeoPoint): Boolean {
                vm.onMapTouched()
                vm.onMapLongPress(p.latitude, p.longitude)
                return true
            }
        }))
        listOf(newRoadLayer, itsLineLayer, tripLineLayer, routeLineLayer, coachDotLayer, stationLayer, stopLayer, routePinLayer, tripMarkLayer,
            markLayer, placeLayer, vehicleLayer, pinLayer, calloutLayer, meLayer).forEach { mapView.overlays.add(it) }
        // 지도 출처 (브이월드 이용약관: 오픈플랫폼으로 만든 것임을 표기, 키가 없을 때 OpenStreetMap 도 출처 표시 필요). 지도 그림 출처를 오른쪽 아래에
        mapView.overlays.add(org.osmdroid.views.overlay.CopyrightOverlay(ctx).apply { setAlignRight(true); setTextSize(9) })
        mapView.addMapListener(object : MapListener {
            override fun onScroll(event: ScrollEvent?): Boolean { scheduleReport(); return false }
            override fun onZoom(event: ZoomEvent?): Boolean { scheduleReport(); return false }
        })
        // 손으로 지도를 움직이면 안내 중 자동 따라가기를 잠시 멈춤
        mapView.setOnTouchListener { _, ev ->
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> { touchMoved = false; vm.onMapTouched() }
                MotionEvent.ACTION_MOVE -> if (!touchMoved) { touchMoved = true; vm.onUserMovedMap() }
            }
            false
        }
        applyBase()
        // 지도가 자리를 잡은 뒤 처음 범위를 알림
        mapView.addOnFirstLayoutListener { _, _, _, _, _ ->
            vm.onMapMode("map")   // MapScreen 은 "지도 준비됨" 뜻으로 이 값을 봄 (지도 종류 메뉴 등)
            lastZoom = mapView.zoomLevelDouble.roundToInt()
            redrawAll()
            main.postDelayed({ onMoveEnd() }, 300)
        }
    }

    // ───────────────────────── 지도 그림 ─────────────────────────


    private fun baseSource() = if (vworldKey.isNotBlank() && base == BaseMap.Satellite) VWorldTiles.layer("Satellite", "jpeg") else VWorldTiles.base()

    override fun setBase(type: BaseMap) {
        if (base == type) return
        base = type
        applyBase()
    }

    /** 기본: 브이월드 Base, 위성: Satellite + 도로명·지명(Hybrid) 겹쳐 그림 */
    private fun applyBase() {
        mapView.setTileSource(baseSource())
        hybrid?.let { mapView.overlays.remove(it); it.onDetach(mapView) }
        hybrid = null
        if (base == BaseMap.Satellite && vworldKey.isNotBlank()) {
            val provider = MapTileProviderBasic(mapView.context, VWorldTiles.layer("Hybrid", "png"))
            hybrid = TilesOverlay(provider, mapView.context).apply {
                loadingBackgroundColor = Color.TRANSPARENT
                loadingLineColor = Color.TRANSPARENT
            }
            mapView.overlays.add(1, hybrid)   // 눌러 받기 층(0) 바로 위, 표시들 아래
        }
        mapView.invalidate()
    }

    // ───────────────────────── 화면 범위 → ViewModel ─────────────────────────

    private fun scheduleReport() {
        main.removeCallbacks(reportLater)
        main.postDelayed(reportLater, 200)
    }

    private fun onMoveEnd() {
        val z = mapView.zoomLevelDouble.roundToInt()
        if (z != lastZoom) {
            lastZoom = z
            // 배율에 따라 보이는 글자·점이 달라지고, 노선 선을 오른쪽으로 비키는 거리(화면 dp → 실제 m)도 다시
            drawNewRoads(); drawStops(); drawStations(); drawRoute(); drawMarks()
        }
        report()
    }

    private fun report() {
        if (mapView.width <= 0) return
        val bb = mapView.boundingBox ?: return
        val c = mapView.mapCenter
        val z = mapView.zoomLevelDouble
        val level = when {
            z >= 15.0 -> 2
            z >= 12.0 -> 1
            else -> 0
        }
        val scaleM = metersPerPx() * 100f * density
        vm.onMoveEnd(c.latitude, c.longitude, z, level, bb.latSouth, bb.lonWest, bb.latNorth, bb.lonEast,
            trainsVisible = scaleM in 1.0..TRAIN_MAX_SCALE_M)
    }

    /** 지금 배율의 1px 이 몇 m 인지 */
    private fun metersPerPx(): Double {
        val w = mapView.width
        if (w <= 0) return 0.0
        val y = mapView.height / 2
        val l = mapView.projection.fromPixels(0, y)
        val r = mapView.projection.fromPixels(w, y)
        return PathMath.metersPerPixel(LatLng(l.latitude, l.longitude), LatLng(r.latitude, r.longitude), w)
    }

    private fun zoom() = mapView.zoomLevelDouble

    // ───────────────────────── 표시 만들기 ─────────────────────────

    private fun px(dp: Float) = dp * density

    /** 아이콘 아래에 이름 글자를 붙인 그림. 기준점 y 는 아이콘 가운데 */
    private fun withName(icon: Bitmap, name: String, sp: Float = 11f): Pair<Bitmap, Float> {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = sp * density; color = Color.rgb(34, 34, 34); isFakeBoldText = true }
        val halo = Paint(paint).apply { style = Paint.Style.STROKE; strokeWidth = 3 * density; color = Color.WHITE; strokeJoin = Paint.Join.ROUND }
        val tw = paint.measureText(name)
        val fm = paint.fontMetrics
        val th = fm.descent - fm.ascent
        val w = maxOf(icon.width.toFloat(), tw + 6 * density).toInt()
        val h = (icon.height + th + 2 * density).toInt()
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        c.drawBitmap(icon, (w - icon.width) / 2f, 0f, null)
        val x = (w - tw) / 2f
        val y = icon.height + 1 * density - fm.ascent
        c.drawText(name, x, y, halo)
        c.drawText(name, x, y, paint)
        return b to (icon.height / 2f) / h
    }

    private fun marker(at: LatLng, d: BitmapDrawable, ax: Float = Marker.ANCHOR_CENTER, ay: Float = Marker.ANCHOR_CENTER, onTap: (() -> Unit)? = null): Marker =
        Marker(mapView).apply {
            position = GeoPoint(at.lat, at.lng)
            icon = d
            setAnchor(ax, ay)
            infoWindow = null
            setPanToView(false)
            setOnMarkerClickListener { _, _ ->
                if (onTap == null) return@setOnMarkerClickListener false
                main.post(onTap)
                true
            }
        }

    /** 지도 고치기 중이면 표시를 눌러도 그 자리를 누른 것으로  */
    private fun tapOr(at: LatLng, action: () -> Unit): () -> Unit = {
        if (vm.mapEdit.value != null) vm.editTap(at.lat, at.lng) else action()
    }

    /** 버스 정류장: 둥근 파란 네모 + 흰 버스 (웹 지도와 같은 모양). 고른 것은 빨강·크게 */
    private fun busStopIcon(selected: Boolean): Bitmap {
        val s = px(if (selected) 26f else 20f)
        val b = Bitmap.createBitmap(s.toInt() + 2, s.toInt() + 2, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val r = RectF(1f, 1f, s, s)
        p.color = Color.WHITE
        c.drawRoundRect(r, s * 0.28f, s * 0.28f, p)
        p.color = if (selected) STOP_SELECTED else STOP_COLOR
        val inner = RectF(r.left + px(1.5f), r.top + px(1.5f), r.right - px(1.5f), r.bottom - px(1.5f))
        c.drawRoundRect(inner, s * 0.24f, s * 0.24f, p)
        // 흰 버스 (몸통 + 창 + 바퀴)
        p.color = Color.WHITE
        val bw = s * 0.46f
        val bh = s * 0.5f
        val bx = (s + 2 - bw) / 2f
        val by = (s + 2 - bh) / 2f - s * 0.02f
        c.drawRoundRect(RectF(bx, by, bx + bw, by + bh), bw * 0.18f, bw * 0.18f, p)
        p.color = if (selected) STOP_SELECTED else STOP_COLOR
        c.drawRect(RectF(bx + bw * 0.14f, by + bh * 0.16f, bx + bw * 0.86f, by + bh * 0.5f), p)
        c.drawCircle(bx + bw * 0.25f, by + bh * 0.78f, bw * 0.08f, p)
        c.drawCircle(bx + bw * 0.75f, by + bh * 0.78f, bw * 0.08f, p)
        return b
    }

    /** 노선 진행 방향 화살표 (위쪽이 진행 방향) */
    private fun arrowIcon(): Bitmap {
        val w = px(11f)
        val h = px(8f)
        val b = Bitmap.createBitmap(w.toInt() + 2, h.toInt() + 2, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Color.WHITE; strokeWidth = px(2f); strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
        c.drawPath(Path().apply { moveTo(1f + px(1f), h - px(1f)); lineTo(1f + w / 2f, px(1.5f)); lineTo(w - px(1f), h - px(1f)) }, p)
        return b
    }

    private fun line(pts: List<LatLng>, color: Int, widthDp: Float, casing: Int? = Color.WHITE, dash: Boolean = false): List<Overlay> {
        val geo = pts.map { GeoPoint(it.lat, it.lng) }
        val out = ArrayList<Overlay>()
        if (casing != null) out += Polyline(mapView).apply {
            setPoints(geo)
            outlinePaint.apply { this.color = casing; strokeWidth = px(widthDp + 3f); strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
            infoWindow = null
            setOnClickListener { _, _, _ -> false }
        }
        out += Polyline(mapView).apply {
            setPoints(geo)
            outlinePaint.apply {
                this.color = color; strokeWidth = px(widthDp); strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
                if (dash) pathEffect = DashPathEffect(floatArrayOf(px(2f), px(7f)), 0f)
            }
            infoWindow = null
            setOnClickListener { _, _, _ -> false }
        }
        return out
    }

    private fun FolderOverlay.clearAll() {
        items.toList().forEach { remove(it); if (it is Marker) it.onDetach(mapView) }
    }

    private var newRoads: List<com.eunho.tagohub.data.NewRoads.Road>? = null
    private var newRails: List<com.eunho.tagohub.data.NewRoads.Rail> = emptyList()
    private var newRoadsAsked = false

    /** 배경 지도 그림에 아직 없는 새 도로 (웹 newroads.js 와 같은 색·굵기). 아직 못 받았으면 받고 나서 다시 그림 */
    private fun drawNewRoads() {
        val roads = newRoads
        if (roads == null) {
            if (newRoadsAsked) return
            newRoadsAsked = true
            vm.viewModelScope.launch {
                newRails = com.eunho.tagohub.data.NewRoads.loadRails().orEmpty()
                newRoads = com.eunho.tagohub.data.NewRoads.load()
                newRoadsAsked = false
                if (newRoads != null) drawNewRoads()
            }
            return
        }
        newRoadLayer.clearAll()
        val z = zoom()
        val edge = if (z > 10.5) 2f else 1f
        roads.forEach { r ->
            val w = com.eunho.tagohub.data.NewRoads.mainWidth(z) * (if (r.national) 0.8f else 1f)
            val ls = (if (z >= com.eunho.tagohub.data.NewRoads.RAMP_ZOOM) r.ramp.map { it to w * 0.6f } else emptyList()) + r.main.map { it to w }
            // 테두리를 모두 먼저 그려야 만나는 곳이 매끈함
            ls.forEach { (pts, ww) -> line(pts, if (r.national) NEW_ROAD_NATIONAL_EDGE else NEW_ROAD_EDGE, ww + edge, casing = null).forEach(newRoadLayer::add) }
            ls.forEach { (pts, ww) -> line(pts, if (r.national) NEW_ROAD_NATIONAL else NEW_ROAD, ww, casing = null).forEach(newRoadLayer::add) }
            if (z >= com.eunho.tagohub.data.NewRoads.NAME_ZOOM) r.ics.forEach { ic ->
                val (b, ay) = nameCache.getOrPut(ic.name) { withName(icons.letterBadge(if (ic.name.endsWith("JC")) NEW_ROAD_JC else NEW_ROAD_IC, if (ic.name.endsWith("JC")) "JC" else "IC"), ic.name.removeSuffix("IC").removeSuffix("JC")) }
                newRoadLayer.add(marker(ic.at, BitmapDrawable(res, b), 0.5f, ay))
            }
        }
        // 새로 개통한 도시철도 (양산선): 노선 색 선, 13단계부터 역
        newRails.forEach { r ->
            val w = com.eunho.tagohub.data.NewRoads.railWidth(z)
            if (z >= 9.5) r.main.forEach { line(it, Color.WHITE, w + 2f, casing = null).forEach(newRoadLayer::add) }
            r.main.forEach { line(it, r.color, w, casing = null).forEach(newRoadLayer::add) }
            if (z >= com.eunho.tagohub.data.NewRoads.STATION_ZOOM) r.stations.forEach { s ->
                val (b, ay) = nameCache.getOrPut("역:${s.name}") { withName(icons.station(r.color, 0.7f, false), s.name) }
                newRoadLayer.add(marker(s.at, BitmapDrawable(res, b), 0.5f, ay))
            }
        }
        mapView.invalidate()
    }
    private val nameCache = HashMap<String, Pair<Bitmap, Float>>()

    private fun redrawAll() {
        drawNewRoads()
        drawStops(); drawStations(); drawRoute(); drawTrip(); drawMe(); drawPin(); drawMarks()
        drawVehicles(busPins, buses, false, null)
        drawVehicles(klidBusPins, klidBuses, false, null)
        drawVehicles(trainPins, trains, true, selectedTrain)
    }

    // ───────────────────────── 정류장·역 ─────────────────────────

    override fun setStops(list: List<StopPin>) {
        if (stops == list) return
        stops = list
        drawStops()
    }

    /** 그려 둔 정류장 점 (열쇠: id·자리·골랐는지): 지도를 옮겨 목록이 바뀌어도 같은 점은 지우지 않고 그대로 (웹 map.js 와 같게) */
    private val stopMarks = HashMap<String, Marker>()

    private fun drawStops() {
        if (stops.none { it.selected }) popStop = null
        // 브이월드 그림에는 없어서 직접 그림 (웹처럼 15단계부터, 고른 것은 늘)
        val z = zoom()
        val shown = stops.filter { z >= STOP_ZOOM || it.selected }
        val keyOf = { s: StopPin -> "${s.id}|${s.lat}|${s.lng}|${s.selected}|${if (s.selected) s.name else ""}" }
        val want = shown.associateBy(keyOf)
        stopMarks.keys.filter { it !in want }.forEach { k -> stopMarks.remove(k)?.let { stopLayer.remove(it); it.onDetach(mapView) } }
        for ((k, s) in want) {
            if (k in stopMarks) continue
            val at = LatLng(s.lat, s.lng)
            val d = if (s.selected) drawable("stopSel|${s.name}") { withName(busStopIcon(true), s.name, 12f).first }
                else drawable("stop") { busStopIcon(false) }
            val ay = if (s.selected) withNameAnchor(busStopIcon(true), s.name, 12f) else 0.5f
            val m = marker(at, d, 0.5f, ay, tapOr(at) { vm.onStopClick(s.id) })
            if (s.selected && popStop != s.id) { popStop = s.id; popIn(m, 0.5f, ay) }
            stopLayer.add(m)
            stopMarks[k] = m
        }
        mapView.invalidate()
    }

    private val anchorCache = HashMap<String, Float>()
    private fun withNameAnchor(icon: Bitmap, name: String, sp: Float): Float =
        anchorCache.getOrPut("$name|$sp|${icon.height}") { withName(icon, name, sp).second }

    override fun setStations(list: List<StationPin>) {
        if (stations == list) return
        stations = list
        drawStations()
    }

    override fun selectStation(id: String?) {
        selectedStation = id
        drawStations()
    }

    private fun drawStations() {
        stationLayer.clearAll()
        // 지하철역도 직접 (12단계부터 점, 15단계부터 이름)
        val z = zoom()
        for (p in stations) {
            val sel = p.id == selectedStation
            if (!sel && z < STATION_ZOOM) continue
            val ring = if (p.colors.size > 1) TRANSFER_RING else p.colors.firstOrNull() ?: TRANSFER_RING
            val named = sel || z >= STATION_NAME_ZOOM
            val key = "st|$ring|$sel|${if (named) p.name else ""}"
            val icon = icons.station(ring, if (sel) 1.4f else 1f, sel)
            val d = drawable(key) { if (named) withName(icon, p.name, if (sel) 12f else 11f).first else icon }
            val ay = if (named) withNameAnchor(icon, p.name, if (sel) 12f else 11f) else 0.5f
            val at = LatLng(p.lat, p.lng)
            stationLayer.add(marker(at, d, 0.5f, ay, tapOr(at) { vm.onStationClick(p.id) }))
        }
        mapView.invalidate()
    }

    // ───────────────────────── 도로·안전 정보 표시 ─────────────────────────

    override fun setUticIncidents(list: List<UticIncidentPin>) { if (uticIncidents != list) { uticIncidents = list; drawMarks() } }
    override fun setUticRoadRisks(list: List<UticRoadRiskPin>) { if (uticRoadRisks != list) { uticRoadRisks = list; drawMarks() } }
    override fun setUticSafetyPoints(list: List<UticSafetyPin>) { if (uticSafetyPoints != list) { uticSafetyPoints = list; drawMarks() } }
    override fun setItsCctvs(list: List<ItsCctvPin>) { if (itsCctvs != list) { itsCctvs = list; drawMarks() } }
    override fun setItsRoadFeatures(list: List<ItsRoadFeaturePin>) { if (itsRoadFeatures != list) { itsRoadFeatures = list; drawMarks() } }
    override fun setTrafficLights(list: List<com.eunho.tagohub.data.TrafficLightPoint>) { if (trafficLights != list) { trafficLights = list; drawMarks() } }
    override fun setLiveSignals(list: List<LiveSignalPin>) { if (liveSignals != list) { liveSignals = list; drawMarks() } }

    override fun setPlaceMarks(list: List<PlaceMark>) {
        placeLayer.clearAll()
        val pop = list.isNotEmpty() && list != popPlaces
        popPlaces = list
        // 이름표를 먼저 깔고 점을 위에 (점이 가려지지 않게). 가까운 것이 위로 오게 먼 것부터
        list.asReversed().forEach { p ->
            val at = LatLng(p.lat, p.lng)
            if (p.label) placeLayer.add(marker(at, drawable("placeTag:${p.name}:${p.color}") { icons.routeTag(p.name, p.color) }, 0.5f, -0.35f) { vm.onPlaceMarkTap(p.key) })
        }
        list.asReversed().forEach { p ->
            val m = marker(LatLng(p.lat, p.lng), drawable("placeDot:${p.glyph}:${p.color}") { icons.letterBadge(p.color, p.glyph) }) { vm.onPlaceMarkTap(p.key) }
            // 검색 결과 점: 가까운 것부터 차례로 톡톡
            if (pop) popIn(m, 0.5f, 0.5f, (list.indexOf(p).coerceAtMost(10) * 45).toLong())
            placeLayer.add(m)
        }
        mapView.invalidate()
    }

    override fun setOverlays(ids: Set<String>) {
        if (overlays == ids) return
        overlays = ids
        drawMarks()
    }

    private val AMBER = 0xFFFFC107.toInt()

    /** 눌렀을 때 말풍선 → 말풍선을 누르면 자세히  */
    private var callout: Marker? = null

    private fun clearCallout() {
        callout?.let { calloutLayer.remove(it); it.onDetach(mapView) }
        callout = null
        mapView.invalidate()
    }

    private fun showCallout(title: String, at: LatLng, open: () -> Unit) {
        clearCallout()
        val d = BitmapDrawable(res, icons.callout(title.ifBlank { "정보" }))
        callout = marker(at, d, 0.5f, 1f) { clearCallout(); open() }.also { calloutLayer.add(it) }
        mapView.invalidate()
    }

    private fun drawMarks() {
        markLayer.clearAll()
        itsLineLayer.clearAll()
        val z = zoom()
        fun add(at: LatLng, key: String, minZoom: Double, make: () -> Bitmap, onTap: (() -> Unit)?) {
            if (z < minZoom) return
            markLayer.add(marker(at, drawable(key, make), onTap = onTap?.let { tapOr(at, it) }))
        }
        if ("utic_incidents" in overlays) uticIncidents.forEach { p ->
            val at = LatLng(p.lat, p.lng)
            add(at, "uticIncident", 10.0, { icons.triangleBadge(AMBER) }) { showCallout(p.title, at) { vm.onUticIncidentClick(p.id) } }
        }
        if ("utic_road_risk" in overlays) uticRoadRisks.forEach { p ->
            val at = LatLng(p.lat, p.lng)
            add(at, "uticRoadRisk", 10.0, { icons.triangleBadge(UTIC_ORANGE) }) { showCallout(p.title, at) { vm.onUticRoadRiskClick(p.id) } }
        }
        if ("utic_safety" in overlays) uticSafetyPoints.forEach { p ->
            val at = LatLng(p.lat, p.lng)
            add(at, "uticSafety", 11.0, { icons.letterBadge(UTIC_BLUE, "안") }) { showCallout(p.title, at) { vm.onUticSafetyPointClick(p.id) } }
        }
        if ("its_cctv" in overlays) itsCctvs.forEach { p ->
            val at = LatLng(p.lat, p.lng)
            add(at, "itsCctv", 11.0, { icons.cameraBadge() }) { showCallout(p.title, at) { vm.onItsCctvClick(p.id) } }
        }
        if ("traffic_lights" in overlays) {
            trafficLights.forEach { p -> add(LatLng(p.lat, p.lng), "trafficLight${p.timer}", 0.0, { icons.trafficLight(p.timer) }, null) }
            liveSignals.forEach { p ->
                add(LatLng(p.lat, p.lng), "liveSignal${p.plan}", 0.0, { icons.trafficLight(timer = !p.plan, live = true) }) { vm.onLiveSignalClick(p.id) }
            }
        }
        // 도로 정보: 선(고속도로 소통)은 소통 등급 색 선, 나머지는 점·배지
        val (lines, points) = itsRoadFeatures.partition { it.path != null && it.path.size >= 2 }
        val mPerDp = metersPerPx() * density
        lines.forEach { f ->
            val color = when (f.id.split(':').getOrNull(1)) {
                "3" -> 0xFFD32F2F.toInt()
                "2" -> 0xFFF9A825.toInt()
                // 고속도로 소통 정보 없음 (검지기 자료 없는 구간, ExMapLayers.flowLines)
                "0" -> if (f.layer == "ex_flow") 0xFF9E9E9E.toInt() else 0xFF2E9E4F.toInt()
                else -> 0xFF2E9E4F.toInt()
            }
            // 한 방향 소통 선: 확대하면 자료 그대로(제 차로), 멀리서는 상·하행이 겹치지 않을 만큼만 오른쪽으로. 굵기는 웹과 같고 흰 테두리 없이
            val have = f.sideHave
            (if (have == null) line(f.path!!, color, 5f)
            else line(PathMath.offsetMeters(f.path!!, PathMath.flowSide(mPerDp, have)), color, if (f.layer == com.eunho.tagohub.data.RoadFlow.LAYER) 3f else 4f, casing = null))
                .forEach(itsLineLayer::add)
        }
        points.forEach { f ->
            val grade = when {
                f.layer in com.eunho.tagohub.data.AlertLayers.LAYERS || f.layer == "ex_flow" || f.layer == "seoul_bike" || f.layer == "ev" || f.layer == com.eunho.tagohub.data.BuildingShops.LAYER -> f.id.split(':').getOrNull(1)
                f.layer == "parking" && f.id.startsWith("parking:live:") -> f.id.split(':').getOrNull(2)
                else -> null
            }
            val at = LatLng(f.lat, f.lng)
            add(at, "itsRoad:${f.layer}${grade.orEmpty()}", if (f.layer in com.eunho.tagohub.data.AlertLayers.LAYERS) layerMinZoom(f.layer) else 10.0, { roadBadge(f.layer, grade) }) { showCallout(f.title, at) { vm.onItsRoadFeatureClick(f.id) } }
        }
        mapView.invalidate()
    }

    private fun roadBadge(layer: String, grade: String?): Bitmap = when (layer) {
        "ex_flow" -> icons.routeDot(when (grade) { "3" -> 0xFFD32F2F.toInt(); "2" -> 0xFFF9A825.toInt(); else -> 0xFF2E9E4F.toInt() }, true)
        "its_events", "its_safe_driving", "ex_safe" -> icons.triangleBadge(AMBER)
        "its_disasters" -> icons.letterBadge(0xFF7B1FA2.toInt(), "재")
        "its_vsl" -> icons.letterBadge(0xFF00897B.toInt(), "V")
        "its_vms" -> icons.letterBadge(0xFF1565C0.toInt(), "전")
        "its_vds" -> icons.letterBadge(0xFF546E7A.toInt(), "D")
        "its_ice_sections" -> icons.letterBadge(0xFF00ACC1.toInt(), "빙")
        in com.eunho.tagohub.data.AlertLayers.LAYERS -> icons.letterBadge(com.eunho.tagohub.data.AlertLayers.color(layer, grade).toInt(), com.eunho.tagohub.data.AlertLayers.label(layer))
        "ex_rest" -> icons.letterBadge(0xFF2E7D32.toInt(), "휴")
        "ex_toll" -> icons.letterBadge(0xFF1565C0.toInt(), "톨")
        "ex_ic" -> icons.letterBadge(0xFF6D4C41.toInt(), "IC")
        "ex_vms" -> icons.letterBadge(0xFFEF6C00.toInt(), "전광")
        "ex_congest" -> icons.letterBadge(0xFFD32F2F.toInt(), "정체")
        "ex_burst" -> icons.letterBadge(0xFFE65100.toInt(), "돌발")
        "seoul_acc" -> icons.triangleBadge(0xFFD32F2F.toInt())
        "seoul_bike" -> icons.letterBadge(when (grade) { "0" -> 0xFF9E9E9E.toInt(); "-" -> 0xFF607D8B.toInt(); else -> 0xFF2E7D32.toInt() }, grade ?: "따")
        "parking" -> when (grade) {
            null, "-" -> icons.letterBadge(0xFF1565C0.toInt(), "P")
            "0" -> icons.letterBadge(0xFFD32F2F.toInt(), "만")
            else -> icons.letterBadge(0xFF1565C0.toInt(), grade)
        }
        "ev" -> icons.letterBadge(if (grade == "0") 0xFF9E9E9E.toInt() else 0xFF00897B.toInt(), grade ?: "충")
        // 건물 가게: 가게 수 (한 곳이면 "가") — 웹 건물 점과 같은 보라
        com.eunho.tagohub.data.BuildingShops.LAYER -> icons.letterBadge(0xFF5E35B1.toInt(), grade?.takeIf { it != "1" } ?: "가")
        in com.eunho.tagohub.data.Amenity.KINDS -> com.eunho.tagohub.data.Amenity.KINDS.getValue(layer).let { icons.letterBadge(it.color, it.label) }
        else -> icons.letterBadge(ITS_CCTV_COLOR, "I")
    }

    // ───────────────────────── 노선 ─────────────────────────

    override fun setRoute(color: Int?, stops: List<RoutePin>, shape: List<LatLng>?, parts: List<List<LatLng>>?, strong: Int?) {
        routeArgs = RouteArgs(color, stops, shape, parts, strong)
        drawRoute()
    }

    private fun drawRoute() {
        routeLineLayer.clearAll()
        routePinLayer.clearAll()
        val a = routeArgs
        val color = a?.color
        if (a == null || color == null) { mapView.invalidate(); return }
        val roadShape = (a.shape?.size ?: 0) >= 2 || (a.parts?.size ?: 0) >= 2
        // 오른쪽 통행이라 진행 방향 오른쪽으로 띄워 그림 (상·하행이면 각자 → 나란히 두 줄, 고른 방향은 진하게)
        val d = ROUTE_LINE_WIDTH_DP * 0.9 * density * metersPerPx()
        val lines: List<Pair<List<LatLng>, Boolean>> = if ((a.parts?.size ?: 0) >= 2) {
            // 비켜 그리면 급한 꺾임에서 작은 매듭이 생겨 없앰 (Shapes.removeKnots)
            a.parts!!.mapIndexed { i, p -> com.eunho.tagohub.data.Shapes.removeKnots(PathMath.offsetTwoWay(p, d, a.parts.filterIndexed { j, _ -> j != i })) to (a.strong == null || a.strong == i) }
        } else if ((a.shape?.size ?: 0) >= 2) {
            listOf(com.eunho.tagohub.data.Shapes.removeKnots(PathMath.offsetTwoWay(a.shape!!, d)) to true)
        } else {
            listOf(a.stops.map { LatLng(it.lat, it.lng) } to true)
        }
        val arrow = drawable("arrow") { arrowIcon() }
        val mpp = metersPerPx()
        // 새 노선을 열었을 때만 선이 그려지며 나타남 (확대·축소로 다시 그릴 때는 그대로)
        val animKey = listOf(color, a.shape?.size, a.parts?.size, a.stops.firstOrNull()?.id, a.stops.size, a.strong)
        val animate = animKey != routeAnimated
        routeAnimated = animKey
        var lineNo = 0
        for ((pts0, strong) in lines) {
            if (pts0.size < 2) continue
            val pts = if (roadShape) Shapes.smooth(pts0) else pts0
            val c = if (strong) color else (color and 0x00FFFFFF) or (0x5A shl 24)
            // 길 모양을 받기 전(정류장끼리 곧게 이은 선)은 가는 점선 (웹과 같게, 진짜 길처럼 보이지 않게)
            val drawnLine = if (roadShape) line(pts, c, ROUTE_LINE_WIDTH_DP, if (strong) Color.WHITE else 0x78FFFFFF) else line(pts, c, 3f, null, dash = true)
            drawnLine.forEach(routeLineLayer::add)
            if (animate) drawIn(drawnLine, pts.map { GeoPoint(it.lat, it.lng) }, (lineNo++ * 200).toLong(), !roadShape)
            // 진행 방향 화살표: 화면에서 약 90px 마다
            if (roadShape && strong && mpp > 0) arrowsAlong(pts, mpp * px(90f)).forEach { (at, deg) ->
                routeLineLayer.add(marker(at, arrow).apply { rotation = -deg.toFloat(); isFlat = true; setOnMarkerClickListener { _, _ -> false } })
            }
        }
        val drawn = lines.map { it.first }
        val z = zoom()
        for (p in a.stops) {
            if (z < ROUTE_PIN_ZOOM && !p.focus) continue
            val at = snapToLine(drawn, p)
            val dot = icons.routeDot(color, p.focus)
            val named = p.focus || z >= ROUTE_NAME_ZOOM
            val key = "rp|$color|${p.focus}|${if (named) p.name else ""}"
            val dr = drawable(key) { if (named) withName(dot, p.name, if (p.focus) 12f else 11f).first else dot }
            val ay = if (named) withNameAnchor(dot, p.name, if (p.focus) 12f else 11f) else 0.5f
            routePinLayer.add(marker(at, dr, 0.5f, ay, tapOr(at) { vm.onStopClick(p.id) }))
        }
        mapView.invalidate()
    }

    /** 선 위 [stepM] m 마다 (자리, 방위°) */
    private fun arrowsAlong(pts: List<LatLng>, stepM: Double): List<Pair<LatLng, Double>> {
        if (stepM <= 0) return emptyList()
        val out = ArrayList<Pair<LatLng, Double>>()
        var next = stepM / 2
        var walked = 0.0
        for (i in 0 until pts.size - 1) {
            val a = pts[i]
            val b = pts[i + 1]
            val seg = Geo.meters(a.lat, a.lng, b.lat, b.lng)
            if (seg <= 0) continue
            while (next <= walked + seg) {
                val t = (next - walked) / seg
                val at = LatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t)
                val deg = Math.toDegrees(atan2((b.lng - a.lng) * Math.cos(Math.toRadians(a.lat)), b.lat - a.lat))
                out += at to deg
                next += stepM
                if (out.size > 400) return out
            }
            walked += seg
        }
        return out
    }

    /** 정류장 점을 자기 방향 선 위 가장 가까운 자리로. 선과 60m 넘게 멀면 원래 좌표  */
    private fun snapToLine(lines: List<List<LatLng>>, p: RoutePin): LatLng {
        val line = (if (lines.size >= 2) lines.getOrNull(p.part) else lines.firstOrNull()) ?: return LatLng(p.lat, p.lng)
        if (line.size < 2 || p.fixed) return LatLng(p.lat, p.lng)
        val here = LatLng(p.lat, p.lng)
        val (frac, dist) = Shapes.project(line, here)
        return if (dist <= 60.0) Shapes.along(line, frac) else here
    }

    // ───────────────────────── 길찾기 ─────────────────────────

    override fun setTrip(segments: List<TripSegment>, marks: List<TripMark>) {
        trip = segments to marks
        drawTrip()
    }

    private fun drawTrip() {
        tripLineLayer.clearAll()
        tripMarkLayer.clearAll()
        val (segs, marks) = trip
        // 새 경로를 골랐을 때만: 걷기 → 버스 → 지하철 순서로 차례로 그려지고, 다 그려질 즈음 도착 핀이 튀어나옴
        val animate = segs.isNotEmpty() && trip != tripAnimated
        tripAnimated = trip
        var delay = 0L
        for (s in segs) {
            if (s.points.size < 2) continue
            val ov = if (s.dashed) line(s.points, s.color, 4f, null, dash = true) else line(s.points, s.color, 6f)
            ov.forEach(tripLineLayer::add)
            if (s.over) continue
            if (animate) { drawIn(ov, s.points.map { GeoPoint(it.lat, it.lng) }, delay, s.dashed); delay += if (s.dashed) 220L else 420L }
        }
        for (m in marks) {
            val at = LatLng(m.lat, m.lng)
            if (m.tag) {
                tripMarkLayer.add(marker(at, drawable("tg${m.color}${m.label}") { icons.routeTag(m.label, m.color) }))
                continue
            }
            val icon = icons.tripMark(m.color)
            val d = drawable("tm${m.color}|${m.label}") { withName(icon, m.label, 12f).first }
            val key = m.key
            val ay = withNameAnchor(icon, m.label, 12f)
            val mk = marker(at, d, 0.5f, ay, if (key != null) ({ if (vm.mapEdit.value != null) vm.editMarkClick(key) }) else null)
            // 출발 핀은 바로, 나머지(도착 등)는 길이 다 그려질 즈음
            if (animate) popIn(mk, 0.5f, ay, if (m === marks.firstOrNull { !it.tag }) 0L else delay)
            tripMarkLayer.add(mk)
        }
        mapView.invalidate()
    }

    // ───────────────────────── 버스·열차 ─────────────────────────

    override fun setBuses(list: List<VehiclePin>) { busPins = list; drawVehicles(list, buses, false, null) }
    override fun setKlidBuses(list: List<VehiclePin>) { klidBusPins = list; drawVehicles(list, klidBuses, false, null) }
    override fun setCoaches(dots: List<ManyDot>, pins: List<VehiclePin>) {
        if (dots.isEmpty() && pins.isEmpty() && coachDotLayer.dots.isEmpty() && coaches.isEmpty()) return
        coachDotLayer.dots = dots
        drawVehicles(pins, coaches, false, null)
        mapView.invalidate()
    }
    override fun setTrains(list: List<VehiclePin>) { trainPins = list; drawVehicles(list, trains, true, selectedTrain) }
    override fun selectTrain(id: String?) { selectedTrain = id; drawVehicles(trainPins, trains, true, id) }

    private fun VehicleMarker.look(v: VehiclePin, sel: Boolean) {
        kind = v.kind; color = v.color; no = v.routeNo?.takeIf { it.isNotBlank() }; caption = v.caption; state = v.state; faint = v.faint; selected = sel
        wishId = v.id
        wishCars = v.cars
        // 기차 이름표는 축척을 따로 정해 보냄 (TRAIN_LABEL_ZOOM)
        bubbleZoom = if (v.kind == VehicleKind.Rail) 0.0 else 14.0
    }

    private fun drawVehicles(list: List<VehiclePin>, movers: HashMap<String, Mover>, isTrain: Boolean, selected: String?) {
        val want = list.associateBy { it.id }
        movers.keys.filter { it !in want }.forEach { id -> movers.remove(id)?.let { vehicleLayer.remove(it.marker); it.marker.onDetach(mapView) } }
        val now = System.currentTimeMillis()
        for (v in list) {
            if (v.path.isEmpty()) continue
            val sel = v.id == selected
            val start = Shapes.along(v.path, v.startFrac)
            val m = movers[v.id]
            if (m == null) {
                val mk = VehicleMarker(mapView, vehicleArt, vehicleLayer, density).apply {
                    position = GeoPoint(start.lat, start.lng)
                    val tap = tapOr(start) { if (isTrain) vm.onTrainClick(v.id) else if (v.id.startsWith("c:")) vm.onCoachClick(v.id) else vm.onBusPinClick(v.id) }
                    setOnMarkerClickListener { _, _ -> main.post(tap); true }
                    look(v, sel)
                }
                vehicleLayer.add(mk)
                movers[v.id] = Mover(mk, v.path, v.startFrac, v.endFrac, v.durationMs, null, 0, now, v.dir ?: v.guess, v.road)
                continue
            }
            m.marker.look(v, sel)
            // 지금 보이는 자리에서 이어서 (뒤로 순간이동 없음)
            val shown = LatLng(m.marker.position.latitude, m.marker.position.longitude)
            var startFrac = v.startFrac
            var dur = v.durationMs
            var glide: LatLng? = null
            if (Geo.meters(shown.lat, shown.lng, start.lat, start.lng) > 3.0) {
                val (f, dist) = if (v.path.size >= 2) Shapes.project(v.path, shown) else (0.0 to Double.MAX_VALUE)
                val end = maxOf(v.endFrac, v.startFrac)
                if (dist < 15.0 && f > v.startFrac) {
                    val span = end - v.startFrac
                    dur = if (span <= 0 || f >= end) 0L else (v.durationMs * (end - f) / span).toLong()
                    startFrac = minOf(f, end)
                } else glide = shown
                // 방향을 안 주는 자료: 옮겨 간 쪽 (GPS 흔들림은 뺌)
                if (v.dir == null && v.path.size < 2 && Geo.meters(shown.lat, shown.lng, start.lat, start.lng) >= 15.0) m.told = Geo.bearing(shown.lat, shown.lng, start.lat, start.lng)
            }
            if (v.dir != null) m.told = v.dir else if (m.told == null) m.told = v.guess
            m.road = v.road
            m.path = v.path
            m.startFrac = startFrac
            m.endFrac = maxOf(v.endFrac, startFrac)
            m.durMs = dur
            m.glideFrom = glide
            m.glideMs = if (glide != null) GLIDE_MS else 0
            m.t0 = now
        }
        main.removeCallbacks(ticker)
        main.post(ticker)
    }

    // ───────────────────────── 내 위치·고른 자리 ─────────────────────────

    override fun setMe(lat: Double, lng: Double) {
        me = LatLng(lat, lng)
        drawMe()
    }

    override fun setVehicle(kind: com.eunho.tagohub.data.VehicleIcon) {
        if (vehicle == kind) return
        vehicle = kind
        meMarker?.let { meLayer.remove(it); it.onDetach(mapView) }
        meMarker = null
        drawMe()
    }

    override fun setMeHeading(deg: Double?) {
        meHeadingDeg = deg
        drawMe()
    }

    private fun drawMe() {
        val p = me ?: return
        val v = vehicle
        val mk = meMarker ?: marker(p, drawable("me_${v.code}") { if (v.isVehicle) icons.vehicle(v) else icons.me() }).also {
            it.isFlat = true
            meMarker = it
            meLayer.add(it)
        }
        mk.position = GeoPoint(p.lat, p.lng)
        if (v.isVehicle) mk.rotation = -(meHeadingDeg ?: 0.0).toFloat()
        // 내 위치 점 뒤 방향 부채꼴 (탈것 아이콘은 그 자체가 방향을 보여 줌)
        val deg = meHeadingDeg
        if (deg == null || v.isVehicle) {
            meHeadingMarker?.let { meLayer.remove(it); it.onDetach(mapView) }
            meHeadingMarker = null
        } else {
            val h = meHeadingMarker ?: marker(p, drawable("meHeading") { icons.meHeading() }, 0.5f, 1f).also {
                it.isFlat = true
                meHeadingMarker = it
                meLayer.items.add(0, it)
            }
            h.position = GeoPoint(p.lat, p.lng)
            h.rotation = -deg.toFloat()
        }
        mapView.invalidate()
    }

    override fun setPin(lat: Double?, lng: Double?) {
        pin = if (lat != null && lng != null) LatLng(lat, lng) else null
        drawPin()
    }

    private fun drawPin() {
        pinLayer.clearAll()
        val p = pin ?: run { popPin = null; return mapView.invalidate() }
        val m = marker(p, drawable("pin") { icons.pin() }, 0.5f, 1f)
        if (p != popPin) { popPin = p; popIn(m, 0.5f, 1f) }
        pinLayer.add(m)
        mapView.invalidate()
    }

    // ───────────────────────── 카메라 ─────────────────────────

    override fun moveTo(lat: Double, lng: Double, zoom: Double?) {
        mapView.controller.animateTo(GeoPoint(lat, lng), zoom ?: mapView.zoomLevelDouble, 400L)
    }

    override fun centerOn(lat: Double, lng: Double, panelFrac: Float) {
        // 아래 패널이 화면 아래쪽을 가리므로 지도 중심을 그 절반만큼 아래로
        val h = mapView.height
        val span = if (h > 0) mapView.projection.fromPixels(mapView.width / 2, 0).latitude - mapView.projection.fromPixels(mapView.width / 2, h).latitude else 0.0
        mapView.controller.animateTo(GeoPoint(lat - span * panelFrac / 2, lng), mapView.zoomLevelDouble, 350L)
    }

    override fun follow(lat: Double, lng: Double, zoom: Int, bearingDeg: Double?, aheadM: Double) {
        val (la, ln) = if (bearingDeg != null && aheadM > 0) Geo.offset(lat, lng, bearingDeg, aheadM) else lat to lng
        mapView.controller.animateTo(GeoPoint(la, ln), zoom.toDouble(), 800L)
    }

    override fun focus(lat: Double, lng: Double) = moveTo(lat, lng, maxOf(mapView.zoomLevelDouble, 16.0))

    override fun fitTo(points: List<LatLng>) {
        if (points.size < 2) return
        val box = BoundingBox.fromGeoPointsSafe(points.map { GeoPoint(it.lat, it.lng) })
        val go = { mapView.zoomToBoundingBox(box, true, (56 * density).toInt()) }
        if (mapView.width > 0) go() else mapView.addOnFirstLayoutListener { _, _, _, _, _ -> go() }
    }

    // ───────────────────────── 생명주기 ─────────────────────────

    override fun resume() = mapView.onResume()
    override fun pause() = mapView.onPause()

    override fun release() {
        main.removeCallbacksAndMessages(null)
        runCatching { mapView.onDetach() }
    }

    companion object {
        // 버스·열차 움직임 한 칸 (33ms ≈ 초당 30번: 66ms 일 때 끊겨 보였음, 사용자 보고 2026-12-20)
        private const val FRAME_MS = 33L
        // 브이월드 고속도로 색에 맞춤 (웹 newroads.js)
        private val NEW_ROAD = 0xFFF1C878.toInt()
        private val NEW_ROAD_EDGE = 0xFFCF9538.toInt()
        private val NEW_ROAD_NATIONAL = 0xFFEFE0B3.toInt()
        private val NEW_ROAD_NATIONAL_EDGE = 0xFFC9B684.toInt()
        private val NEW_ROAD_IC = 0xFFB87514.toInt()
        private val NEW_ROAD_JC = 0xFFC8502D.toInt()
        private const val GLIDE_MS = 1_200L
        private const val MIN_ZOOM = VWorldTiles.MIN_ZOOM
        private const val MAX_ZOOM = VWorldTiles.MAX_ZOOM
        private const val TRAIN_MAX_SCALE_M = 499.0
        private const val ROUTE_LINE_WIDTH_DP = 8f
        /** 정류장 점이 보이는 배율 (웹 지도와 같게 15) */
        private const val STOP_ZOOM = 15.0
        private const val STATION_ZOOM = 12.0
        private const val STATION_NAME_ZOOM = 15.0
        private const val ROUTE_PIN_ZOOM = 12.0
        private const val ROUTE_NAME_ZOOM = 16.0
        private val STOP_COLOR = 0xFF2563EB.toInt()
        private val STOP_SELECTED = 0xFFD7262E.toInt()
        private val TRANSFER_RING = 0xFF333F4F.toInt()
        private val UTIC_ORANGE = 0xFFF57C00.toInt()
        private val UTIC_BLUE = 0xFF1976D2.toInt()
        private val ITS_CCTV_COLOR = 0xFF673AB7.toInt()
    }
}
