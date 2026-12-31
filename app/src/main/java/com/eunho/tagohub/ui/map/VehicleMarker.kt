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
import com.eunho.tagohub.data.VehiclePhrases
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.views.Projection
import org.osmdroid.views.overlay.FolderOverlay
import org.osmdroid.views.overlay.Marker
import kotlin.math.abs

/** 차량 층: 한 번 그릴 때마다 말풍선 자리를 새로 셈 (겹치는 말풍선은 먼저 그린 차 것만) */
class VehicleLayer : FolderOverlay() {
    internal val bubbles = ArrayList<RectF>()
    /** 새해 글: 차와 말풍선을 다 그린 뒤 맨 위에 (말풍선 자리를 뺏거나 다음 차에 덮이지 않게) */
    internal val after = ArrayList<(Canvas) -> Unit>()

    // 지도는 MapView 를 받는 쪽을 부름. Projection 쪽만 고쳐 두어 자리 목록이 안 비워졌고, 첫 화면 뒤로 말풍선이 모두 사라졌음 (1.18~1.19)
    override fun draw(canvas: Canvas, osmv: MapView, shadow: Boolean) { if (!shadow) fresh(canvas) { super.draw(canvas, osmv, false) } }
    override fun draw(canvas: Canvas, pj: Projection) = fresh(canvas) { super.draw(canvas, pj) }
    private inline fun fresh(canvas: Canvas, all: () -> Unit) {
        bubbles.clear(); after.clear()
        all()
        after.forEach { it(canvas) }
    }
}

/**
 * 달리는 차량 한 대: 진행 방향으로 돌아간 입체 차 + 똑바로 선 노선 번호 + 위쪽 말풍선(상태는 빨강).
 * 확대 정도에 맞춰 차·번호·말풍선이 함께 커지고 작아짐. 누르는 자리는 그림 크기와 관계없이 [TOUCH_DP].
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
    /** 차 아래에 예약한 문구를 보일 때 쓸 차 이름 (VehiclePhrases). 비면 안 보임 */
    var wishId = ""
    var wishCars = emptyList<String>()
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
        val (b, s, more) = art.body(kind, color, deg, aim != null, k)
        PIC.alpha = (255 * seen * (if (faint) 0.5f else 1f)).toInt()
        val half = b.width / 2f * s * (0.7f + 0.3f * seen)
        BOX.set(x - half, y - half, x + half, y + half)
        canvas.save()
        canvas.rotate(more, x, y)
        canvas.drawBitmap(b, null, BOX, PIC)
        canvas.restore()
        if (seen < 1f) return
        val reach = VehicleLook.halfHeight(kind, deg) * k * density + 5 * density
        // 차가 길 너비로 작으면 번호는 지붕이 아니라 차 위 번호표에
        val tag = zoom < VehicleLook.TAG_ZOOM
        no?.let { if (!tag) number(canvas, it, x, y, zoom, k) }
        bubble(canvas, x, y - reach, y + reach, k, no?.takeIf { tag && numberSeen(it, zoom) }, selected || zoom >= bubbleZoom)
        if (wishId.isNotEmpty() && (selected || zoom >= 12.5)) VehiclePhrases.textFor(wishId, kind, cars = wishCars)?.let { text ->
            layer.after += { greet(it, text, x, y + reach, k) }
        }
    }

    /** 멀리서는 번호가 차보다 커져 지도를 덮음: 차만 (웹 app.css data-vz 와 같음) */
    private fun numberSeen(text: String, zoom: Double): Boolean {
        val bus = kind == VehicleKind.Bus
        return selected || (bus && VehicleLook.isSign(text)) || zoom >= (if (bus) 9.5 else 12.5)
    }

    /** 차 아래 예약한 문구 (위쪽 [top]). 겹치면 먼저 그린 차 것만 */
    private fun greet(c: Canvas, wish: String, x: Float, top: Float, k: Float) {
        val u = density * k.coerceIn(.8f, 1.1f)
        CAP.textSize = 11 * u
        CAP.isFakeBoldText = true
        val w = CAP.measureText(wish) / 2 + 8 * u
        val r = RectF(x - w, top, x + w, top + 19 * u)
        if (!selected && layer.bubbles.any { RectF.intersects(it, r) }) return
        layer.bubbles += r
        FILL.color = 0xFFB3261E.toInt()
        c.drawRoundRect(r, 10 * u, 10 * u, FILL)
        CAP.color = Color.WHITE
        c.drawText(wish, r.left + 8 * u, r.centerY() - (CAP.ascent() + CAP.descent()) / 2, CAP)
    }

    private fun number(c: Canvas, text: String, x: Float, y: Float, zoom: Double, k: Float) {
        val bus = kind == VehicleKind.Bus
        val sign = bus && VehicleLook.isSign(text)
        if (!numberSeen(text, zoom)) return
        // 글자도 차와 같이: 너무 작아 못 읽게는 안 함
        val u = density * k.coerceIn(.62f, 1.25f)
        TEXT.textSize = 12 * u
        if (sign) {
            val w = TEXT.measureText(text) / 2 + 6 * u
            BOX.set(x - w, y - 9 * u, x + w, y + 9 * u)
            signAt.set(BOX)
            FILL.color = Color.WHITE
            c.drawRoundRect(BOX, 9 * u, 9 * u, FILL)
            BOX.inset(1.2f * u, 1.2f * u)
            FILL.color = color
            c.drawRoundRect(BOX, 8 * u, 8 * u, FILL)
            TEXT.color = Color.WHITE
            c.drawText(text, x, y - (TEXT.ascent() + TEXT.descent()) / 2, TEXT)
            return
        }
        val by = y - 4 * k * density - (TEXT.ascent() + TEXT.descent()) / 2
        HALO.textSize = TEXT.textSize
        HALO.strokeWidth = 2.6f * u
        HALO.color = if (bus) Color.argb(190, 0, 0, 0) else Color.WHITE
        TEXT.color = if (bus) Color.WHITE else VehicleArt.shade(color, 0.82f)
        c.drawText(text, x, by, HALO)
        c.drawText(text, x, by, TEXT)
    }

    /**
     * 차 위 말풍선(뾰족한 끝이 [tip]): 번호 [chip] + 상태·설명([full] 일 때).
     * 다른 차 것과 겹치면 번호만, 그래도 겹치면 차 아래([low]), 거기도 막히면 안 그림
     */
    private fun bubble(c: Canvas, x: Float, tip: Float, low: Float, k: Float, chip: String?, full: Boolean) {
        val u = density * k.coerceIn(.8f, 1.1f)
        val st = state?.takeIf { full && it.isNotBlank() }
        val cap = caption?.takeIf { full && it.isNotBlank() }
        val bare = st == null && cap == null
        if (bare && chip == null) return
        CAP.textSize = 11 * u
        fun wide(t: String?, bold: Boolean): Float { CAP.isFakeBoldText = bold; return t?.let { CAP.measureText(it) } ?: 0f }
        val nw = if (chip != null) wide(chip, true) + 8 * u else 0f
        val sw = wide(st, true)
        val cw = wide(cap, false)
        val gap = 4 * u
        fun free(r: RectF) = selected || layer.bubbles.none { RectF.intersects(it, r) }
        fun above(w: Float) = RectF(x - w / 2, tip - 23 * u, x + w / 2, tip - 4 * u)
        val words = listOf(nw, sw, cw).filter { it > 0 }
        var plain = bare
        var r = if (bare) above(nw + 4 * u) else above(words.sum() + gap * (words.size - 1) + (if (chip != null) 9 else 14) * u)
        if (!free(r)) {
            if (chip == null) return
            plain = true
            r = above(nw + 4 * u)
            if (!free(r)) r = RectF(r.left, low, r.right, low + 19 * u)
            if (!free(r)) return
        }
        layer.bubbles += r
        bubbleAt.set(r)
        FILL.color = Color.argb(60, 0, 0, 0)
        c.drawRoundRect(RectF(r.left - u * 0.5f, r.top + u, r.right + u * 0.5f, r.bottom + u * 1.5f), 7 * u, 7 * u, FILL)
        FILL.color = Color.WHITE
        c.drawRoundRect(r, 7 * u, 7 * u, FILL)
        if (r.top < low) c.drawPath(Path().apply { moveTo(x - 4 * u, r.bottom - 1); lineTo(x + 4 * u, r.bottom - 1); lineTo(x, tip); close() }, FILL)
        val base = r.centerY() - (CAP.ascent() + CAP.descent()) / 2
        var at = r.left + (if (chip != null) 2 else 7) * u
        if (chip != null) {
            FILL.color = color
            c.drawRoundRect(RectF(at, r.top + 2 * u, at + nw, r.bottom - 2 * u), 5 * u, 5 * u, FILL)
            CAP.color = Color.WHITE; CAP.isFakeBoldText = true
            c.drawText(chip, at + 4 * u, base, CAP)
            at += nw + gap
        }
        if (plain) return
        if (st != null) { CAP.color = ALERT; CAP.isFakeBoldText = true; c.drawText(st, at, base, CAP); at += sw + gap }
        if (cap != null) { CAP.color = INK; CAP.isFakeBoldText = false; c.drawText(cap, at, base, CAP) }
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
