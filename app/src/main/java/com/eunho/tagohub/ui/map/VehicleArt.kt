package com.eunho.tagohub.ui.map

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.util.LruCache
import com.eunho.tagohub.data.VehicleKind
import com.eunho.tagohub.data.VehicleLook
import kotlin.math.roundToInt

/**
 * 지도 위 달리는 차량 그림: 위에서 비스듬히 본 버스·전철·기차 (웹 site/js/vehicle3d.js 와 같은 모양).
 * 바닥부터 지붕까지 얇은 층을 조금씩 위로 올려 쌓아 그려서, 어느 쪽으로 돌아도 옆면 창과 두께가 보임.
 * 각도를 칸으로 나눠([STEP]도, 아주 작게 그릴 때는 두 배) 그림을 기억해 두고, 칸 사이 남은 각도는 그릴 때 돌림: 1도씩 이어서 꺾임.
 */
class VehicleArt(private val density: Float) {
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shine = Paint(Paint.ANTI_ALIAS_FLAG)
    private val cache = object : LruCache<String, Bitmap>(CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    /** 가운데가 차 가운데인 그림. [scale] 로 그릴 때 흐려지지 않을 크기로 만들어 줌 → (그림, 그림 1px 이 몇 px 인지, 더 돌릴 각도) */
    fun body(kind: VehicleKind, color: Int, deg: Double, known: Boolean, scale: Float): Triple<Bitmap, Float, Float> {
        val tier = if (scale <= TINY) TINY else if (scale <= SMALL) SMALL else if (scale <= MID) MID else LARGE
        // 앞뒤를 모르면 그림도 위아래로만 (각도 0)
        val turn = if (tier == TINY) STEP * 2 else STEP
        val near = (deg / turn).roundToInt() * turn
        val step = near % 360
        val b = cache.get("$kind|$color|$step|$known|$tier") ?: make(kind, color, step.toFloat(), known, tier * density)
            .also { cache.put("$kind|$color|$step|$known|$tier", it) }
        return Triple(b, scale / tier, (deg - near).toFloat())
    }

    private fun make(s: VehicleKind, color: Int, deg: Float, known: Boolean, q: Float): Bitmap {
        val n = (VehicleLook.boxOf(s) * q).roundToInt().coerceAtLeast(1)
        val b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        c.translate(n / 2f, n / 2f)
        c.scale(q, q)
        val bus = s == VehicleKind.Bus
        val layers = VehicleLook.LAYERS
        val top = layers / 2f
        fun at(dx: Float, dy: Float, draw: () -> Unit) { c.save(); c.translate(dx, dy); c.rotate(deg); draw(); c.restore() }
        fun paint(p: Path, col: Int) { fill.color = col; c.drawPath(p, fill) }
        val shape = outline(s, 0f)
        val edge = outline(s, 1.3f)
        // 바닥 그림자
        at(2f, top + 1.5f) { paint(outline(s, 2.2f), Color.argb(26, 0, 0, 0)) }
        at(2f, top + 1.5f) { paint(outline(s, 0.8f), Color.argb(41, 0, 0, 0)) }
        // 흰 테두리 (위성 사진·어두운 지도에서도 또렷하게)
        for (i in 0..layers) at(0f, top - i) { paint(edge, Color.WHITE) }
        val side = if (bus) shade(color, 0.72f) else SHELL
        val wins = if (s == VehicleKind.Rail) 7 else 5
        for (i in 0 until layers) at(0f, top - i) {
            val glass = i in 4..6
            paint(shape, when {
                i == 0 -> UNDER
                i == 1 -> if (bus) shade(color, 0.5f) else SKIRT
                i == 2 && !bus -> color
                glass -> GLASS
                else -> side
            })
            // 창 사이 기둥 (옆면에서만 보임: 위층이 가운데를 덮음)
            if (glass) {
                fill.color = side
                for (k in 1 until wins) { val y = -s.l / 2 + 5 + (s.l - 9) * k / wins; c.drawRect(-s.w / 2, y - 0.6f, s.w / 2, y + 0.6f, fill) }
            }
        }
        // 지붕
        at(0f, top - layers) {
            paint(shape, if (bus) color else Color.WHITE)
            c.save()
            c.clipPath(shape)
            if (!bus) { fill.color = color; c.drawRect(-s.w * 0.27f, -s.l / 2, s.w * 0.27f, s.l / 2, fill) }
            shine.shader = LinearGradient(-s.w / 2, 0f, s.w / 2, 0f, intArrayOf(Color.argb(87, 255, 255, 255), Color.argb(0, 255, 255, 255), Color.argb(41, 0, 0, 0)), floatArrayOf(0f, 0.35f, 1f), Shader.TileMode.CLAMP)
            c.drawRect(-s.w / 2, -s.l / 2, s.w / 2, s.l / 2, shine)
            c.restore()
            // 지붕 위 에어컨
            fill.color = if (bus) shade(color, 1.28f) else ROOF_BOX
            c.drawRoundRect(RectF(-s.w * 0.25f, s.l / 2 - 10, s.w * 0.25f, s.l / 2 - 4), 1.2f, 1.2f, fill)
            if (!bus) c.drawRoundRect(RectF(-s.w * 0.25f, -s.l / 2 + s.nose + 8, s.w * 0.25f, -s.l / 2 + s.nose + 13), 1.2f, 1.2f, fill)
            if (known) {
                // 앞유리와 전조등
                val y = -s.l / 2 + if (s.nose > 0) 4f else 1.4f
                val w = s.w * if (s.nose > 0) 0.24f else 0.4f
                paint(Path().apply { moveTo(-w, y + 4.4f); lineTo(-w * 0.86f, y); lineTo(w * 0.86f, y); lineTo(w, y + 4.4f); close() }, GLASS)
                fill.color = LAMP
                for (x in intArrayOf(-1, 1)) c.drawCircle(x * s.w * 0.36f, -s.l / 2 + if (s.nose > 0) s.nose - 2 else 0.9f, 1.1f, fill)
            }
        }
        return b
    }

    /** 차 테두리 (앞이 위). [grow] 만큼 넓힘 */
    private fun outline(s: VehicleKind, grow: Float) = Path().apply {
        val x = s.w / 2 + grow
        val y = s.l / 2 + grow
        val r = s.r + grow
        if (s.nose > 0) {
            moveTo(-x, -y + s.nose); quadTo(-x * 0.8f, -y, 0f, -y); quadTo(x * 0.8f, -y, x, -y + s.nose)
        } else {
            moveTo(-x, -y + r); quadTo(-x, -y, -x + r, -y); lineTo(x - r, -y); quadTo(x, -y, x, -y + r)
        }
        lineTo(x, y - r); quadTo(x, y, x - r, y); lineTo(-x + r, y); quadTo(-x, y, -x, y - r)
        close()
    }

    companion object {
        private const val STEP = 5
        private const val TINY = 0.35f
        private const val SMALL = 0.6f
        private const val MID = 0.9f
        private const val LARGE = 1.6f
        // 도시 전체가 보일 때 수백 대가 저마다 다른 쪽을 봄: 모자라면 프레임마다 그림을 새로 만들어 버벅임
        private const val CACHE_BYTES = 40 * 1024 * 1024
        private val GLASS = 0xFF1D2733.toInt()
        private val SKIRT = 0xFF59626D.toInt()
        private val SHELL = 0xFFF5F7F9.toInt()
        private val UNDER = 0xFF22282F.toInt()
        private val ROOF_BOX = 0xFFDFE5EA.toInt()
        private val LAMP = 0xFFFFF3B0.toInt()

        /** 색을 어둡게(k<1)·밝게(k>1, 흰색 쪽으로) */
        fun shade(color: Int, k: Float): Int {
            fun f(v: Int) = (if (k <= 1) v * k else v + (255 - v) * (k - 1)).roundToInt().coerceIn(0, 255)
            return Color.rgb(f(Color.red(color)), f(Color.green(color)), f(Color.blue(color)))
        }
    }
}
