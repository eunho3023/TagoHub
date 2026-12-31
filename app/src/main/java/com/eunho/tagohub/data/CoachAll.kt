package com.eunho.tagohub.data

import java.util.concurrent.ConcurrentHashMap
import kotlin.math.floor

/**
 * 지금 달리는 고속·시외버스 모두 (노선을 고르지 않아도 기차처럼 지도에, 사용자 요청 2026-12-27 "기차처럼 모든버스 다 표시해줘").
 * 웹 site/js/coachall.js 와 같은 규칙. 서버에 묻지 않고 assets 두 개로만 셈함:
 *   coach_weekday.tsv 편마다 서는 곳과 시각 (국가교통DB 2025년 3월 평일) · coach_paths.tsv 서는 곳 사이 찻길 (pipeline/build_coach_paths.mjs)
 * 전국 버스의 실시간 자리는 공개되지 않아 모두 시간표 기준. 쉬는 날에도 그리되(2026-12-27 일요일에 견주니 고속 82%, 시외 약 64%가 다님) 창에 알림.
 */
object CoachAll {
    private const val DAY = 1440
    /** 지도 레이어 이름 */
    const val LAYER = "coach"
    private const val OFF = "coach_off"
    /** 저장된 레이어 → 켜진 레이어. 나중에 넣은 레이어라 끈 표시가 없으면 켜진 것으로 (표시를 같이 저장해 다른 기기와 동기화해도 끈 것이 되살아나지 않음) */
    fun layersIn(saved: Set<String>): Set<String> = if (OFF in saved) saved - OFF - LAYER else saved + LAYER
    fun layersOut(on: Set<String>): Set<String> = if (LAYER in on) on else on + OFF

    /** [stops] 정류장번호, [dep]·[arr] 떠나는·닿는 분 (0시부터, 자정 넘으면 1440 이상) */
    class Trip(val stops: IntArray, val dep: IntArray, val arr: IntArray)
    /** [tag] 이름의 <고속>·<시외> */
    class Spot(val at: LatLng, val name: String, val tag: String = "")
    class Net(val trips: List<Trip>, val spots: Map<Int, Spot>, private val express: Set<Int>, private val intercity: Set<Int>, private val paths: Map<Long, String>) {
        private val lines = ConcurrentHashMap<Long, CoachPos.Line>()
        /** 두 정류장 사이 길 (처음 쓸 때 풂). 길을 못 찾은 구간은 곧은 선, 자리를 모르면 null */
        fun line(a: Int, b: Int): CoachPos.Line? {
            val k = key(a, b)
            lines[k]?.let { return it }
            val pts = paths[k]?.let { Polyline.decode(it, 5) }?.takeIf { it.size > 1 } ?: listOf(spots[a]?.at ?: return null, spots[b]?.at ?: return null)
            return CoachPos.measure(pts).also { lines[k] = it }
        }
        /** "고속"·"시외", 자료로 알 수 없으면 "" (서울경부-부산처럼 두 가지 터미널을 겸하는 곳이 6,336편. 웹 kindOf 와 같음) */
        fun kind(t: Trip): String {
            val a = t.stops.first()
            val b = t.stops.last()
            val tag = spots[a]?.tag.orEmpty().ifEmpty { spots[b]?.tag.orEmpty() }
            val ex = a in express && b in express
            val inter = a in intercity && b in intercity
            return tag.ifEmpty { if (ex == inter) "" else if (ex) "고속" else "시외" }
        }
        fun name(n: Int) = spots[n]?.name ?: "정류장"
    }
    /** [k] 지난 정류장 차례, [f] 다음 정류장까지 간 비율 */
    class Where(val k: Int, val f: Double, val stopped: Boolean)
    /** [day] 어제 떠난 버스면 1440 */
    class Now(val i: Int, val day: Int, val at: LatLng, val where: Where)

    private fun key(a: Int, b: Int) = a.toLong() shl 32 or b.toLong()
    private val TAGS = Regex("<.*?>|\\[.*?]")
    private val TAG = Regex("<(고속|시외)>")
    fun stopName(s: String?): String = s.orEmpty().replace(TAGS, "").trim()

    fun parse(weekday: String, pathText: String): Net {
        val trips = ArrayList<Trip>()
        val spots = HashMap<Int, Spot>()
        val express = HashSet<Int>()
        val intercity = HashSet<Int>()
        val filled = HashSet<Int>()
        weekday.lineSequence().forEach { line ->
            val f = line.split('\t')
            when {
                f[0] == "S" && f.size >= 3 -> {
                    val p = f[2].split(',')
                    spots[f[1].toInt()] = Spot(LatLng(p[0].toDouble(), p[1].toDouble()), stopName(f.getOrNull(4)), TAG.find(f.getOrNull(4).orEmpty())?.groupValues?.get(1).orEmpty())
                }
                // "+" 는 시외로도 고르게 덧붙인 번호: 고속 터미널과 겹치면 고속·시외를 가릴 때 세지 않음 (아래 filled)
                f[0] == "M" && f.size >= 3 -> (if (f[1].startsWith("NAEK")) express else if (f.getOrNull(3)?.trim() == "+") filled else intercity) += f[2].split(',').mapNotNull { it.toIntOrNull() }
                f[0] == "T" && f.size >= 3 -> {
                    val legs = f[2].split(';').map { it.split('@') }
                    trips += Trip(IntArray(legs.size) { legs[it][0].toInt() }, IntArray(legs.size) { legs[it][1].toInt() }, IntArray(legs.size) { legs[it][2].toInt() })
                }
            }
        }
        intercity += filled - express
        val paths = HashMap<Long, String>()
        pathText.lineSequence().forEach { line ->
            val t = line.indexOf('\t')
            val d = line.indexOf('-')
            if (t > 0 && d in 1 until t) paths[key(line.substring(0, d).toInt(), line.substring(d + 1, t).toInt())] = line.substring(t + 1)
        }
        return Net(trips, spots, express, intercity, paths)
    }

    @Volatile private var loaded: Net? = null
    fun peek(): Net? = loaded
    /** 한 번만 읽음 (글 자료가 커서 배경에서 부를 것) */
    @Synchronized fun load(): Net? = loaded ?: runCatching {
        parse(AssetText.read("coach_weekday.tsv") ?: return null, AssetText.read("coach_paths.tsv").orEmpty())
    }.getOrNull()?.also { loaded = it }

    /** 이 편이 [min](0시부터 분, 소수)에 어디쯤인지, 안 달리면 null */
    fun legAt(t: Trip, min: Double): Where? {
        val n = t.stops.size - 1
        if (min < t.dep[0] || min >= t.arr[n]) return null
        var k = 0
        while (k < n - 1 && min >= t.arr[k + 1]) k++
        if (min < t.dep[k]) return Where(k, 0.0, true)
        val span = t.arr[k + 1] - t.dep[k]
        return Where(k, if (span > 0) ((min - t.dep[k]) / span).coerceAtMost(1.0) else 1.0, false)
    }

    /** 지금 화면 안([box] 남·서·북·동, 없으면 전국)에서 달리는 버스 */
    fun now(net: Net, min: Double, box: DoubleArray? = null): List<Now> {
        val out = ArrayList<Now>()
        net.trips.forEachIndexed { i, t ->
            for (day in intArrayOf(0, DAY)) {
                val w = legAt(t, min + day) ?: continue
                val l = net.line(t.stops[w.k], t.stops[w.k + 1]) ?: continue
                val p = CoachPos.pointAt(l, l.len * w.f)
                if (box != null && (p.lat < box[0] || p.lng < box[1] || p.lat > box[2] || p.lng > box[3])) continue
                out += Now(i, day, p, w)
            }
        }
        return out
    }

    /** 지도 버스 그림의 간판 [no] 과 말풍선 [caption](14 배율부터) */
    data class Mark(val no: String, val caption: String?)

    /** 실시간 버스로 보이지 않게 간판이 늘 "예상"으로 시작. [off]: 떠난 날이 쉬는 날 (웹 coachall.js coachMark 와 같음) */
    fun mark(net: Net, i: Int, zoom: Double, off: Boolean): Mark {
        val t = net.trips[i]
        val to = net.spots[t.stops.last()]?.name.orEmpty().take(6)
        return Mark("예상" + (if (to.isEmpty()) "" else " · $to"), if (zoom >= 14) net.name(t.stops.first()) + " 출발" + (if (off) " · 평일 시간표" else "") else null)
    }

    /** 멀리 볼 때 겹치는 점은 하나만 ([m] 미터 칸마다 하나) */
    fun thin(list: List<Now>, m: Double): List<Now> {
        val dLat = m / 111_000
        val dLng = dLat / 0.8
        val seen = HashSet<Pair<Int, Int>>()
        return list.filter { seen.add(floor(it.at.lat / dLat).toInt() to floor(it.at.lng / dLng).toInt()) }
    }
}
