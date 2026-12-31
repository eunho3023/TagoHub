package com.eunho.tagohub.ui.map

import android.animation.ValueAnimator
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.BitmapDrawable
import android.view.MotionEvent
import com.eunho.tagohub.data.VehicleKind
import com.eunho.tagohub.data.VehicleLook
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.Projection
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import kotlin.math.abs

/** 차량 층: 한 번 그릴 때마다 말풍선 자리를 새로 셈 (겹치는 말풍선은 먼저 그린 차 것만) */
class VehicleLayer : FolderOverlay() {
    internal val bubbles = ArrayList<RectF>()
    override fun draw(canvas: Canvas, pj: Projection) { bubbles.clear(); super.draw(canvas, pj) }
}

/**
 * 달리는 차량 한 대: 진행 방향으로 돌아간 입체 차 + 똑바로 선 노선 번호 + 위쪽 말풍선(상태는 빨강).
 * 멀리서 보면 차가 작아지고 글자는 줄어듦. 누르는 자리는 그림 크기와 관계없이 [TOUCH_DP].
 */
class VehicleMarker(map: MapView, private val art: VehicleArt, private val layer: VehicleLayer, private val density: Float) : Marker(map) {
    var kind = VehicleKind.Bus
    var color = 0
    var no: String? = null
    var caption: String? = null
    /** 우리가 확실히 아는 상태만 (출발 대기, 막차) */
    var state: String? = null
    /** 연하게 (GPS 가 아니라 정류장 자리, 오래된 위치) */
    var faint = false
    var selected = false
    /** 이 축척부터 말풍선 (고른 차는 언제나) */
    var bubbleZoom = 14.0
    /** 새로 생길 때 서서히 나타남. 계속 다시 그리지 않는 지도(고속버스 위치)에서는 끔: 흐린 채로 멈춰 안 보였음 */
    var appear = true
    // 마지막에 그린 말풍선·간판 자리: 여기를 눌러도 이 차를 누른 것
    private val bubbleAt = RectF()
    private val signAt = RectF()

    private var deg = 0.0
    private var aim: Double? = null
    private val born = System.currentTimeMillis()

    init {
        val n = (TOUCH_DP * density).toInt()
        icon = BitmapDrawable(map.resources, Bitmap.createBitmap(n, n, Bitmap.Config.ALPHA_8))
        setAnchor(ANCHOR_CENTER, ANCHOR_CENTER)
        infoWindow = null
        setPanToView(false)
    }

    /** 볼 방향. 처음 알게 된 방향은 바로, 그 뒤로는 부드럽게 돎 */
    fun steer(to: Double?) {
        if (to == null) return
        val d = VehicleLook.norm360(to)
        if (aim == null) deg = d
        aim = d
    }

    /** [ms] 만큼 돌림. 아직 움직일 것이 남았으면 true */
    fun step(now: Long, ms: Long): Boolean {
        val to = aim
        if (to != null && deg != to) deg = if (ValueAnimator.areAnimatorsEnabled()) VehicleLook.ease(deg, to, ms) else to
        return (to != null && deg != to) || now - born < APPEAR_MS
    }

    override fun hitTest(event: MotionEvent, mapView: MapView): Boolean =
        super.hitTest(event, mapView) || bubbleAt.contains(event.x, event.y) || signAt.contains(event.x, event.y)

    override fun draw(canvas: Canvas, pj: Projection) {
        bubbleAt.setEmpty(); signAt.setEmpty()
        super.draw(canvas, pj)   // 투명한 그림: 누르는 자리만 정함
        val x = mPositionPixels.x.toFloat()
        val y = mPositionPixels.y.toFloat()
        val far = 90 * density
        if (x < -far || y < -far || x > canvas.width + far || y > canvas.height + far) return
        val zoom = pj.zoomLevel
        val seen = if (appear && ValueAnimator.areAnimatorsEnabled()) ((System.currentTimeMillis() - born).toFloat() / APPEAR_MS).coerceIn(0f, 1f) else 1f
        val k = VehicleLook.scaleAt(zoom) * (if (selected) 1.2f else 1f)
        val (b, s) = art.body(kind, color, deg, aim != null, k)
        PIC.alpha = (255 * seen * (if (faint) 0.5f else 1f)).toInt()
        val half = b.width / 2f * s * (0.7f + 0.3f * seen)
        BOX.set(x - half, y - half, x + half, y + half)
        canvas.drawBitmap(b, null, BOX, PIC)
        if (seen < 1f) return
        no?.let { number(canvas, it, x, y, zoom) }
        if (selected || zoom >= bubbleZoom) bubble(canvas, x, y - VehicleLook.halfHeight(kind, deg) * k * density - 5 * density)
    }

    private fun number(c: Canvas, text: String, x: Float, y: Float, zoom: Double) {
        val bus = kind == VehicleKind.Bus
        if (!bus && zoom < 12.5) return
        TEXT.textSize = (if (zoom < 12.5) 10f else 12f) * density
        if (bus && VehicleLook.isSign(text)) {
            val w = TEXT.measureText(text) / 2 + 6 * density
            BOX.set(x - w, y - 9 * density, x + w, y + 9 * density)
            signAt.set(BOX)
            FILL.color = Color.WHITE
            c.drawRoundRect(BOX, 9 * density, 9 * density, FILL)
            BOX.inset(1.2f * density, 1.2f * density)
            FILL.color = color
            c.drawRoundRect(BOX, 8 * density, 8 * density, FILL)
            TEXT.color = Color.WHITE
            c.drawText(text, x, y - (TEXT.ascent() + TEXT.descent()) / 2, TEXT)
            return
        }
        val by = y - 4 * density - (TEXT.ascent() + TEXT.descent()) / 2
        HALO.textSize = TEXT.textSize
        HALO.strokeWidth = 2.6f * density
        HALO.color = if (bus) Color.argb(190, 0, 0, 0) else Color.WHITE
        TEXT.color = if (bus) Color.WHITE else VehicleArt.shade(color, 0.82f)
        c.drawText(text, x, by, HALO)
        c.drawText(text, x, by, TEXT)
    }

    /** 말풍선: 뾰족한 끝이 ([x], [tip]) */
    private fun bubble(c: Canvas, x: Float, tip: Float) {
        val st = state?.takeIf { it.isNotBlank() }
        val cap = caption?.takeIf { it.isNotBlank() }
        if (st == null && cap == null) return
        CAP.textSize = 11 * density
        CAP.isFakeBoldText = true
        val sw = st?.let { CAP.measureText(it) } ?: 0f
        CAP.isFakeBoldText = false
        val cw = cap?.let { CAP.measureText(it) } ?: 0f
        val gap = if (st != null && cap != null) 4 * density else 0f
        val w = (sw + gap + cw) / 2 + 7 * density
        val r = RectF(x - w, tip - 23 * density, x + w, tip - 4 * density)
        if (!selected && layer.bubbles.any { RectF.intersects(it, r) }) return
        layer.bubbles += r
        bubbleAt.set(r)
        FILL.color = Color.argb(60, 0, 0, 0)
        c.drawRoundRect(RectF(r.left - density * 0.5f, r.top + density, r.right + density * 0.5f, r.bottom + density * 1.5f), 7 * density, 7 * density, FILL)
        FILL.color = Color.WHITE
        c.drawRoundRect(r, 7 * density, 7 * density, FILL)
        c.drawPath(Path().apply { moveTo(x - 4 * density, r.bottom - 1); lineTo(x + 4 * density, r.bottom - 1); lineTo(x, tip); close() }, FILL)
        val base = r.centerY() - (CAP.ascent() + CAP.descent()) / 2
        if (st != null) { CAP.color = ALERT; CAP.isFakeBoldText = true; c.drawText(st, r.left + 7 * density, base, CAP) }
        if (cap != null) { CAP.color = INK; CAP.isFakeBoldText = false; c.drawText(cap, r.left + 7 * density + sw + gap, base, CAP) }
    }

    /** 움직였는지 (다시 그릴 만큼) */
    fun moveTo(lat: Double, lng: Double) {
        if (abs(position.latitude - lat) > 1e-9 || abs(position.longitude - lng) > 1e-9) position = GeoPoint(lat, lng)
    }

    private companion object {
        const val TOUCH_DP = 38
        const val APPEAR_MS = 300L
        val ALERT = 0xFFD7262E.toInt()
        val INK = 0xFF222222.toInt()
        // 지도는 화면 스레드에서만 그려서 함께 씀
        val PIC = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        val FILL = Paint(Paint.ANTI_ALIAS_FLAG)
        val BOX = RectF()
        val TEXT = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER; isFakeBoldText = true }
        val HALO = Paint(TEXT).apply { style = Paint.Style.STROKE; strokeJoin = Paint.Join.ROUND }
        val CAP = Paint(Paint.ANTI_ALIAS_FLAG)
    }
}
