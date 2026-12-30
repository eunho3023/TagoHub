package com.eunho.tagohub

import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.LegLive
import com.eunho.tagohub.data.SubRide
import com.eunho.tagohub.data.SubwayArrival
import com.eunho.tagohub.data.TransitRouter
import com.eunho.tagohub.data.TripLeg
import com.eunho.tagohub.data.WalkRouter
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import kotlin.math.cos
import kotlin.math.roundToInt

/** 웹 test/subride.test.js 와 같은 규칙 */
class SubRideTest {
    private fun asset(n: String) = File("src/main/assets/$n").readText()
    private val sub = SubRide.parse(asset("transit_sub.json"))!!
    private val lines = SubRide.parseLines(asset("subway_lines.json"))
    private fun idOf(n: String) = sub.names.entries.first { it.value == n }.key
    private fun at(line: String, n: String) = lines[line]!!.stations.first { it.name == n.substringBefore("(") }.at
    private fun leg(label: String, line: String, vararg names: String) = TripLeg(
        "PLAN:SUB:$label", label, "PLAN:a", names.first(), "PLAN:b", names.last(), 0, 0, names.size - 1, subway = true, rideSec = 120, waitSec = 100,
        path = names.map { at(line, it) }, pathNames = names.toList(), stopIds = names.map(::idOf), liveStopId = idOf(names.first()), liveAlightId = idOf(names.last()))
    private val now = LocalDateTime.of(2026, 12, 30, 15, 40, 30)
    private fun row(text: String, dest: String, sec: Int = 0, cur: String? = null, code: Int = 99, kind: String = "일반", at: LocalDateTime = now) =
        SubwayArrival("1002", "", text, sec, "", cur, code, dest, kind != "일반", false, null, at, null, kind)
    private fun dist(a: LatLng, b: LatLng) = TransitRouter.meters(a.lat, a.lng, b.lat, b.lng)

    @Test fun 선로_모양과_출구_자료() {
        assertTrue(sub.tracks.size >= 1130); assertTrue(sub.exits.size >= 1050)
        val l = leg("서울2호선", "1002", "신도림(2호선)", "문래", "영등포구청(2호선)", "당산(2호선)", "합정(2호선)")
        val t = SubRide.track(l, sub)
        assertTrue(t.path!!.size > 12)
        t.path!!.zipWithNext { a, b -> assertTrue(dist(a, b) < 1500) }
        assertTrue(dist(t.path!!.first(), l.path!!.first()) < 200 && dist(t.path!!.last(), l.path!!.last()) < 200)
        assertEquals(listOf(l.path!![0], l.path!![1], l.path!![4]), t.ends)
        assertTrue(SubRide.track(t, sub) === t)
    }

    /** 설치 파일에서 빼는 자료(build.gradle.kts)를 앱이 읽으면 안 됨: subway_lines.json 이 빠져 지하철만 실시간이 안 나왔음 (2026-12-30) */
    @Test fun 앱이_읽는_자료는_설치_파일에서_빼지_않음() {
        val ignored = Regex("\"!([\\w.]+)\"").findAll(File("build.gradle.kts").readLines().first { "ignoreAssetsPatterns += listOf" in it }).map { it.groupValues[1] }.toList()
        assertTrue(ignored.isNotEmpty())
        val code = File("src/main/java").walk().filter { it.extension == "kt" }.map { it.readText() }.toList()
        ignored.forEach { n -> assertTrue("$n 을 앱이 읽음", code.none { "\"$n\"" in it }) }
    }

    @Test fun 방면() {
        fun way(l: TripLeg) = SubRide.wayOf(l, sub.names)
        assertEquals("내선순환" to "시청 방면", way(leg("서울2호선", "1002", "충정로(2호선)", "시청(2호선)")))
        assertEquals("외선순환", way(leg("서울2호선", "1002", "시청(2호선)", "충정로(2호선)")).first)
        assertEquals("내선순환", way(leg("서울2호선", "1002", "충정로(2호선)", "시청(2호선)").copy(destId = idOf("신도림(2호선)"))).first)
        assertEquals("내선순환", way(leg("서울2호선", "1002", "강남(2호선)", "교대(2호선)")).first)
        val five = leg("서울5호선", "1005", "충정로(5호선)", "서대문")
        assertEquals("마천행" to "서대문 방면", way(five.copy(live = LegLive(60, dest = "마천"))))
        assertEquals("하남검단산행", way(five.copy(destId = idOf("하남검단산"))).first)
        val bus = TripLeg("PLAN:BUS:1", "1", "a", "가", "b", "나", 0, 0, 1, lineEnd = "종점")
        assertEquals("종점 방면", way(bus).second)
        assertEquals("시청 방면", way(bus.copy(live = LegLive(60, towards = "시청방면"))).second)
    }

    @Test fun 가는_방향이고_내릴_역까지_가는_열차만() {
        val l = leg("서울2호선", "1002", "충정로(2호선)", "시청(2호선)")
        val got = SubRide.trainsFor(l, listOf(
            row("성수행 - 아현방면", "성수", 180, "을지로입구"),
            row("성수행 - 시청방면", "성수", 410, "합정", at = now.minusSeconds(10)),
            row("성수행 - 시청방면", "성수", 90, "아현", 5),
            row("성수행 - 시청방면", "성수", 0, "충정로", 2)), lines["1002"], now = now, names = sub.names)
        assertEquals(listOf(Triple(90, 1, "성수"), Triple(400, 5, "성수")), got.map { Triple(it.sec, it.prev, it.dest) })
    }

    @Test fun 초가_없으면_있는_역에서_어림하고_오래된_것은_뺌() {
        val l = leg("서울1호선", "1001", "신도림(1호선)", "구로", "가산디지털단지(1호선)")
        val got = SubRide.trainsFor(l, listOf(
            row("인천행 - 구로방면", "인천", 0, "영등포"), row("서동탄행 - 구로방면", "서동탄", 0, "신길"),
            row("서동탄행 - 구로방면", "서동탄", 0, "노량진", at = now.minusMinutes(20)), row("용산행 - 영등포방면", "용산", 0, "개봉")), lines["1001"], now = now, names = sub.names)
        assertEquals(1, got.size)
        assertTrue(got[0].guess); assertEquals(2, got[0].prev)
        assertTrue(got[0].sec in 151..419)
    }

    @Test fun 급행은_시간표에_내릴_역에_설_때만() {
        val l = leg("서울1호선", "1001", "신도림(1호선)", "구로", "가산디지털단지(1호선)")
        val (a, b, z) = l.stopIds
        val rows = listOf(row("신창행 - 구로방면 (급행)", "신창", 0, "영등포", kind = "급행"), row("춘천행 - 구로방면 (ITX)", "신창", 0, "영등포", kind = "ITX"))
        fun get(vararg seq: String) = SubRide.trainsFor(l, rows, lines["1001"], listOf(56500 to seq.toList()), 56430, now, sub.names + ("END" to "신창(순천향대)")).size
        assertEquals(1, get(a, z, "END")); assertEquals(0, get(a, "END")); assertEquals(0, get(a, b, z, "END"))
    }

    @Test fun 역으로_걷는_길은_가까운_출구까지() = runBlocking {
        val l = leg("서울2호선", "1002", "충정로(2호선)", "시청(2호선)")
        val find: suspend (LatLng, LatLng) -> WalkRouter.Ride? = { a, b -> WalkRouter.Ride(listOf(a, b), (dist(a, b) * 1.2).roundToInt(), 1) }
        val into = SubRide.byExit(sub, null, l, LatLng(37.5625, 126.9668), l.path!!.first(), find)!!
        assertTrue(into.exitIn!!.matches(Regex("\\d+"))); assertNull(into.exitOut)
        assertEquals((into.meters / TransitRouter.WALK_MPS).roundToInt(), into.seconds)
        val out = SubRide.byExit(sub, l, null, l.path!!.last(), LatLng(37.5663, 126.9779), find)!!
        assertEquals("${out.exitOut}번 출구로 나가세요", SubRide.exitText(out.exitOut, out.exitIn))
        assertNull(SubRide.byExit(sub, null, null, l.path!!.first(), l.path!!.last(), find))
        assertNull(SubRide.byExit(sub, null, l, LatLng(37.5625, 126.9668), l.path!!.first()) { _, _ -> null })
    }

    @Test fun 걷는_방향과_꺾는_곳() {
        val x = 1 / (111000 * cos(Math.toRadians(37.5)))
        fun p(n: Int, e: Int) = LatLng(37.5 + n / 111000.0, 127 + e * x)
        val g = SubRide.walkGuide(listOf(p(0, 0), p(100, 0), p(103, 4), p(103, 80), p(40, 80)))
        assertEquals(listOf(null to "북쪽", "오른쪽" to "동쪽", "오른쪽" to "남쪽"), g.map { it.turn to it.dir })
        assertTrue(SubRide.guideText(g[1]).matches(Regex("오른쪽으로 꺾어 \\d+m \\(동쪽\\)")))
        assertTrue(SubRide.walkGuide(listOf(p(0, 0), p(5, 0))).isEmpty())
        val near = SubRide.walkGuide(listOf(p(0, 0), p(100, 0)) + (1..6).map { p(100, it * 10) } + p(100, 80))
        assertEquals(listOf(null to 100, "오른쪽" to 80), near.map { it.turn to it.m })
        assertEquals(1, SubRide.walkGuide(listOf(p(0, 0), p(100, 0), p(100, 8), p(200, 8))).size)
    }

    @Test fun 서지_않는_지점() {
        assertTrue(TransitRouter.passOnly("한남대교(가상)")); assertTrue(TransitRouter.passOnly("(가상)양산JC"))
        assertEquals(false, TransitRouter.passOnly("범계역(가상정류소)"))
    }
}
