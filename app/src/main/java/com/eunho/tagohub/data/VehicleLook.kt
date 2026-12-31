package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.sin

/** 지도 위 달리는 차량의 모양: 버스, 지하철, 기차 */
enum class VehicleKind(val w: Float, val l: Float, val r: Float, val nose: Float) {
    Bus(20f, 38f, 4.8f, 0f),
    Metro(17f, 43f, 5.5f, 0f),
    Rail(15f, 46f, 5f, 11f),
}

/**
 * 차량 그림의 계산 (화면 없음, 웹 site/js/vehicle3d.js 와 같은 값): 도는 방향, 크기, 말풍선 자리.
 * 그리는 것은 ui/map/VehicleArt.kt.
 */
object VehicleLook {
    /** 바닥에서 지붕까지 층 수 (층마다 위로 1) */
    const val LAYERS = 9
    /** 자료의 방향과 이보다 크게 다르게 움직이면(자리를 바로잡느라 미끄러짐) 자료 쪽을 봄 */
    private const val TRUST_DEG = 75.0
    private const val TURN_MS = 140.0

    fun norm360(d: Double): Double = ((d % 360) + 360) % 360

    /** a 에서 b 로 가까운 쪽으로 돌 각도 (-180~180) */
    fun turnBy(a: Double, b: Double): Double = norm360(b - a + 180) - 180

    /** 지금 각도 [deg] 에서 [aim] 으로 [ms] 동안 부드럽게 돈 각도 */
    fun ease(deg: Double, aim: Double, ms: Long): Double {
        val gap = turnBy(deg, aim)
        return if (abs(gap) < 1) aim else norm360(deg + gap * (1 - exp(-ms.coerceIn(0, 100) / TURN_MS)))
    }

    fun pickDir(told: Double?, move: Double?): Double? =
        if (move == null) told else if (told != null && abs(turnBy(told, move)) > TRUST_DEG) told else move

    /** 길 위 [frac] 자리의 진행 방향. 길이 너무 짧으면(서 있는 차) null */
    fun headingAt(path: List<LatLng>, frac: Double): Double? {
        if (path.size < 2) return null
        val len = Shapes.length(path)
        if (len < 3.0) return null
        val d = (12.0 / len).coerceAtMost(0.5)
        val a = Shapes.along(path, (frac - d).coerceAtLeast(0.0))
        val b = Shapes.along(path, (frac + d).coerceAtMost(1.0))
        return if (Geo.meters(a.lat, a.lng, b.lat, b.lng) < 1.0) null else Geo.bearing(a.lat, a.lng, b.lat, b.lng)
    }

    /** 버스가 있는 정류장의 차례 (모르면 -1) */
    fun stopIndex(stops: List<RouteStop>, bus: BusLocation): Int {
        var i = if (bus.nodeId != null) stops.indexOfFirst { it.ord == bus.ord && it.nodeId == bus.nodeId } else -1
        if (i < 0 && bus.nodeId != null) i = stops.indexOfFirst { it.nodeId == bus.nodeId }
        if (i < 0 && bus.ord != null) i = stops.indexOfFirst { it.ord == bus.ord }
        return i
    }

    /**
     * 지도 버스가 노선을 거꾸로 가지 않게: 늦은 자료를 받아 정류장 차례가 조금([BACK_STOPS]) 줄면 앞서 받은 위치를 [BACK_HOLD_MS] 동안 그대로.
     * 더 많이 줄거나(새 운행) 오래 이어지면 받아들임 (웹 busdata.js onwardTracker 와 같음, 사용자 보고 2026-12-31)
     */
    class Onward {
        private class Seen(val i: Int, val bus: BusLocation, val at: Long)
        private val last = HashMap<String, Seen>()
        @Synchronized fun of(routeId: String, stops: List<RouteStop>, bus: BusLocation, now: Long = System.currentTimeMillis()): BusLocation {
            val i = stopIndex(stops, bus)
            if (i < 0 || bus.vehicleNo == null) return bus
            val key = routeId + "|" + bus.vehicleNo
            val p = last[key]
            if (p != null && i < p.i && p.i - i <= BACK_STOPS && now - p.at < BACK_HOLD_MS) return p.bus
            last[key] = Seen(i, bus, now)
            if (last.size > 600) last.values.removeAll { now - it.at > BACK_HOLD_MS }
            return bus
        }
    }
    private const val BACK_STOPS = 3
    private const val BACK_HOLD_MS = 45_000L

    /**
     * 진행 방향을 모르는 버스가 볼 쪽: 앞 정류장에서 온 방향과 다음 정류장으로 갈 방향을 가까운 정류장 쪽에 더 맞춰 섞음 (끝이면 한쪽만). 모르면 null.
     * 정류장 자리만 오는 지역(전주 등)은 버스가 옮겨 가기 전까지 모두 위를 보고 서 있었음 (웹 busdata.js aheadDir 과 같음)
     */
    fun aheadDir(stops: List<RouteStop>, bus: BusLocation): Double? {
        val i = stopIndex(stops, bus)
        if (i < 0) return null
        fun dir(a: RouteStop?, b: RouteStop?): Double? {
            val la = a?.lat ?: return null
            val lo = a.lng ?: return null
            val lb = b?.lat ?: return null
            val lp = b.lng ?: return null
            return if (Geo.meters(la, lo, lb, lp) < 15) null else Geo.bearing(la, lo, lb, lp)
        }
        val p = stops.getOrNull(i - 1)
        val b = stops.getOrNull(i + 1)
        val go = dir(stops[i], b)
        val came = dir(p, stops[i])
        if (go == null || came == null) return go ?: came
        // 다음 정류장만 보면 사거리 앞에 선 버스가 옆으로 누웠음 (2026-12-31)
        val turn = ((go - came + 540) % 360 + 360) % 360 - 180
        if (kotlin.math.abs(turn) > 120) return go   // 되돌아가는 곳은 갈 쪽
        val dp = Geo.meters(p!!.lat!!, p.lng!!, stops[i].lat!!, stops[i].lng!!)
        val dn = Geo.meters(stops[i].lat!!, stops[i].lng!!, b!!.lat!!, b.lng!!)
        return ((came + turn * dp / (dp + dn)) % 360 + 360) % 360
    }

    /** 지붕에 넣기엔 긴 이름(행선지·시각)은 간판처럼 */
    fun isSign(no: String): Boolean = no.length > 5 || (no.length > 3 && SIGN.containsMatchIn(no))
    private val SIGN = Regex("[가-힣]{4}|:")

    /** 그 방향으로 놓았을 때 가운데에서 위쪽 끝까지 (말풍선 자리) */
    fun halfHeight(kind: VehicleKind, deg: Double): Float {
        val a = Math.toRadians(deg)
        return ((abs(cos(a)) * kind.l + abs(sin(a)) * kind.w) / 2 + LAYERS / 2.0).toFloat()
    }

    /** 그림 한 변 (어느 쪽으로 돌아도 다 들어감) */
    fun boxOf(kind: VehicleKind): Float = 2 * ceil(hypot(kind.w, kind.l) / 2 + LAYERS / 2f + 4)

    /** 새해 인사: 2027년 1월 1일 0시(한국 시각)부터 그날 하루, 달리는 차 아래에 (웹 vehicle3d.js NEW_YEAR 와 같음) */
    val WISHES = listOf(
        "새해 복 많이 받으세요", "올해도 응원할게요", "당신의 하루가 빛나길", "천천히 가도 괜찮아요", "2027년도 잘 부탁해요", "오늘도 수고했어요",
        "좋은 일이 오고 있어요", "건강이 최고예요", "잘하고 있어요", "웃는 날이 더 많기를", "꿈꾸던 일 이루세요", "당신은 소중한 사람",
        "새 출발을 응원해요", "행복이 곧 도착해요", "걱정은 내려놓고 가요", "작은 걸음도 앞으로", "가족 모두 건강하세요", "포기하지 않은 당신, 멋져요",
        "따뜻한 한 해 되세요", "오늘이 가장 좋은 날", "하는 일마다 술술", "당신 편이 여기 있어요", "늦어도 꽃은 피어요", "올해는 더 행복하기",
        "안전하게 모실게요", "힘내요, 할 수 있어요", "고마운 마음 전해요", "쉬어 가도 좋아요", "소원 꼭 이루세요", "내일은 더 좋을 거예요",
        "함께라서 든든해요", "새해엔 좋은 소식만", "당신의 길을 믿어요", "웃으면 복이 와요", "지금 그대로 충분해요", "시작이 반이에요",
        "행운이 함께 타요", "오늘도 좋은 여행을", "마음까지 따뜻하게", "2027년, 당신의 해",
    )
    private val wishOf = HashMap<String, Int>()
    /** 차 [id] 의 글: 처음 본 차례대로 나눠 줘서 서로 다르고, 같은 차는 그대로 (화면 스레드에서만) */
    fun wish(id: String): String = WISHES[wishOf.getOrPut(id) { wishOf.size % WISHES.size }]
    fun isNewYear(now: Long = System.currentTimeMillis()) = now >= 1_798_729_200_000L && now < 1_798_815_600_000L

    /** 축척에 따른 크기: 지도를 줄이면 차도 이어서 작아짐 (한 단계에 약 1.2~1.3배, 웹 vehicle3d.js vehicleScale 과 같은 값) */
    fun scaleAt(zoom: Double): Float {
        val z = doubleArrayOf(7.0, 9.0, 11.0, 13.0, 15.0, 17.0, 19.0)
        val k = floatArrayOf(.22f, .3f, .42f, .64f, .95f, 1.3f, 1.6f)
        if (zoom <= z[0]) return k[0]
        for (i in 1 until z.size) if (zoom <= z[i]) return k[i - 1] + (k[i] - k[i - 1]) * ((zoom - z[i - 1]) / (z[i] - z[i - 1])).toFloat()
        return k.last()
    }
}
