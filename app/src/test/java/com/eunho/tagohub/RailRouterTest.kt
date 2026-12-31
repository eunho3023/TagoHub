package com.eunho.tagohub

import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.RailRouter
import com.eunho.tagohub.data.RailTrains
import com.eunho.tagohub.data.TrainTimetable
import com.eunho.tagohub.data.TransitLive
import com.eunho.tagohub.data.TransitPick
import com.eunho.tagohub.data.TransitPlan
import com.eunho.tagohub.data.TransitRouter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 대중교통 길찾기의 기차 (웹 test/railroute.test.js 와 같은 규칙, 2026-12-26) */
class RailRouterTest {
    private val coords = mapOf("가" to (37.5 to 127.0), "나" to (37.05 to 127.0), "다" to (36.6 to 127.0), "라" to (36.15 to 127.0), "마" to (37.05 to 127.6))
    private val all = "월화수목금토일"
    private val rail = RailTrains(TrainTimetable.parse(listOf(
        "101\tKTX\t$all\t가@600;다@640;라@660\t600;638;660",
        "1201\t무궁화호\t$all\t가@595;나(시청)@630;다@665;라@700\t595;628;663;700",
        "103\tKTX\t$all\t가@640;라@700\t640;700",
        "1301\t무궁화호\t$all\t나(시청)@645;마@680\t645;680",
        "9999\t임시열차\t$all\t가@590;라@600\t590;600",
        "105\tKTX\t$all\t가@1420;라@1480\t1420;1480",
    ).joinToString("\n")), coords)
    private val trains = RailRouter.dayTrains(rail, java.time.LocalDate.of(2026, 12, 23))
    private val a = LatLng(37.5, 127.0)
    private val z = LatLng(36.15, 127.0)
    private fun names(r: TransitPlan.Route) = r.steps.filter { it.type != "WALKING" }.map { it.vehicles[0].name }

    @Test fun 가장_빠른_열차_다음_열차_KTX_아닌_열차() {
        assertTrue(trains.none { it.run.no == "9999" })
        val r = RailRouter.routes(rail, trains, a, z, 580 * 60) { _, _, _ -> null }
        assertEquals(listOf("KTX 101", "KTX 103", "무궁화호 1201"), r.map { names(it).single() })
        assertEquals(80 * 60, r[0].totalTime)
        assertEquals(600 * 60, r[0].steps[0].sched)
        assertEquals(listOf("가", "나", "다", "라"), r[2].steps[0].stops)
        assertTrue(RailRouter.routes(rail, trains, a, z, 700 * 60) { _, _, _ -> null }.isEmpty())
        val got = RailRouter.reachable(trains, mapOf("가" to 580 * 60))
        assertEquals(listOf("1201", "1301"), got.getValue("마").hops.map { it.train.run.no })
    }

    /** 웹 railroute.test.js 와 같은 값 */
    @Test fun 기차_지연() {
        fun list(avg: Map<String, Map<String, Int>>, mine: Map<String, Map<String, Int>> = emptyMap()) = RailRouter.dayTrains(rail, java.time.LocalDate.of(2026, 12, 23), rail.delays(avg, mine))
        fun from(l: List<RailRouter.Train>, now: Int) = RailRouter.routes(rail, l, a, z, now) { _, _, _ -> null }
        fun text(r: TransitPlan.Route) = TransitLive.legWaitText(TransitPlan.toPlan(r, TransitRouter.SOURCE)!!.legs[0])
        // 평소 지연은 도착에만
        val r = from(list(mapOf("101" to mapOf("가" to 2, "다" to 4, "라" to 7))), 580 * 60)[0]
        assertEquals(600 * 60, r.steps[0].sched); assertEquals(87 * 60, r.totalTime)
        assertEquals("10:00 출발 → 11:00 도착 (열차 시간표) · 평소 7분 늦어 11:07쯤 도착", text(r))
        assertTrue(TransitLive.trainNote(TransitPlan.toPlan(r, TransitRouter.SOURCE)!!).contains("최근 2주 평균 지연"))
        // 오늘 20분 늦음: 떠나는 때도 늦지만, 계획 출발보다 늦게 닿으면 태우지 않음
        val b = list(mapOf("101" to mapOf("라" to 7)), mapOf("101" to mapOf("가" to 20)))
        val x = from(b, 580 * 60).first { names(it).single() == "KTX 101" }
        assertEquals("10:00 출발 → 11:00 도착 (열차 시간표) · 오늘 20분 늦게 10:20쯤 출발, 11:20쯤 도착", text(x)); assertEquals(100 * 60, x.totalTime)
        assertTrue(from(b, 605 * 60).none { names(it).single() == "KTX 101" })
        assertEquals("10:00 출발 → 11:00 도착 (열차 시간표) · 오늘 정시", text(from(list(mapOf("101" to mapOf("라" to 7)), mapOf("101" to mapOf("가" to 0))), 580 * 60)[0]))
        // 앞 기차가 평소 늦으면 갈아탈 여유가 모자란 열차는 잡지 않음
        fun ma(m: Int) = "마" in RailRouter.reachable(list(mapOf("1201" to mapOf("나" to m))), mapOf("가" to 580 * 60))
        assertTrue(ma(5)); assertTrue(!ma(10))
        // 지도에 쓰는 지연은 그대로
        assertNull(rail.liveOf(rail.runs[0]))
    }

    /** 웹 railroute.test.js 와 같은 값 */
    @Test fun 관리자가_바로잡은_시간표로_찾음() {
        val list = TrainTimetable.parse("101\tKTX\t$all\t가@600;다@640;라@660\t600;638;660\n103\tKTX\t$all\t가@640;라@700\t640;700")
        fun first(fixes: Map<String, List<Triple<String, Int?, Int?>>>): TransitPlan.Route {
            val r = RailTrains(TrainTimetable.withFixes(list, fixes), coords)
            return RailRouter.routes(r, RailRouter.dayTrains(r, java.time.LocalDate.of(2026, 12, 23), r.delays(mapOf("101" to mapOf("라" to 7)), emptyMap())), a, z, 580 * 60) { _, _, _ -> null }
                .first { names(it).single() == "KTX 101" }
        }
        assertEquals(600 * 60, first(emptyMap()).steps[0].sched)
        val x = first(mapOf("101" to listOf(Triple("가", null, 606), Triple("라", 670, null))))
        assertEquals(606 * 60, x.steps[0].sched)
        assertEquals((677 - 580) * 60, x.totalTime)
        // 정차역이 둘이 안 되는 고침은 쓰지 않음
        assertEquals(list, TrainTimetable.withFixes(list, mapOf("101" to listOf(Triple("가", null, 606)))))
    }

    @Test fun 기차_요금() {
        fun t(no: String, kind: String, won: Int) = com.eunho.tagohub.data.Trip(kind, no, "가", "라", null, null, listOf("어른" to won))
        val table = com.eunho.tagohub.data.TrainFare.table(listOf(t("101", "KTX", 59800), t("201", "KTX-산천", 53000), t("1201", "무궁화호", 28600)))
        val fare = com.eunho.tagohub.data.TrainFare
        assertEquals(listOf(59800, 53000, 53000, null), listOf("KTX 101", "KTX 103", "KTX-산천 999", "ITX-마음 1").map { fare.fareIn(table, it) })
        val p = RailRouter.routes(rail, trains, a, z, 580 * 60) { _, _, _ -> null }.map { TransitPlan.toPlan(it, TransitRouter.SOURCE)!! }
        assertEquals(listOf(59800, 53000, 28600), p.map { fare.cost(it, mapOf("가>라" to table)).all })
        assertNull(fare.cost(p[0], emptyMap()).all)
        val far = p[0].copy(groundFare = null)
        assertEquals(com.eunho.tagohub.data.TrainFare.Cost(null, 59800, 0), fare.cost(far, mapOf("가>라" to table)))
    }

    /** 고속·시외버스 표 값과 가까운 터미널 짝, 이름이 같은 두 판교역 (웹 railroute.test.js 와 같음) */
    @Test fun 고속_시외버스_요금() {
        val fare = com.eunho.tagohub.data.TrainFare
        val step = TransitPlan.Step("BUS", null, 90000, 3600, listOf("가", "나"), listOf(TransitPlan.Vehicle("시외·고속 가-나", "시외·고속")), listOf(LatLng(37.0, 127.0), LatLng(36.0, 127.0)), listOf("G1", "G2"), waitSec = 600)
        val p = TransitPlan.toPlan(TransitPlan.Route("BUS", 90000, 4200, 0, null, listOf(step), groundFare = 0), TransitRouter.SOURCE)!!
        assertEquals(com.eunho.tagohub.data.TrainFare.Cost(13300, 0, 13300), fare.cost(p, mapOf("G1>G2" to com.eunho.tagohub.data.TrainFare.Table(emptyMap(), emptyMap(), 13300))))
        assertNull(fare.cost(p, emptyMap()).ticket)
        val rows = mapOf("NAEK1" to (37.0 to 127.0), "NAI11" to (37.0 to 127.0), "NAG1" to (37.0 to 127.0), "NAEK9" to (37.01 to 127.0), "NAEK2" to (36.002 to 127.0), "NAI22" to (36.0 to 127.0))
        assertEquals(listOf("NAI11" to "NAI22", "NAEK1" to "NAEK2"), fare.terminalPairs(rows, LatLng(37.0, 127.0), LatLng(36.0, 127.0)))
        val st = com.eunho.tagohub.data.TrainStationGeo.parse("g\t판교(경기)\t경기도\t37.39\t127.11\t1\nc\t판교(충남)\t충청남도\t36.16\t126.68\t1")
        assertEquals("c", fare.stationAt(st, "판교", 36.15, 126.68)?.id)
        assertEquals("g", fare.stationAt(st, "판교(경기)", 37.4, 127.1)?.id)
        fun ride(name: String, kind: Int, cate: String) = com.eunho.tagohub.data.TransitFare.Ride(false, name, cate, kind, 3000, "", "")
        val F = com.eunho.tagohub.data.TransitFare
        assertEquals(0, F.groundOf(listOf(ride("가-나", TransitRouter.EXPRESS, ""))))
        assertNull(F.groundOf(listOf(ride("1", 0, "없는곳"), ride("가-나", TransitRouter.EXPRESS, ""))))
    }

    @Test fun 앞_버스가_늦으면_다음_열차로() {
        val from = LatLng(37.6, 127.0)
        val now = 570 * 60
        val r = RailRouter.routes(rail, trains, from, z, now) { p, _, _ ->
            if (p != from) null else TransitPlan.Route("BUS", 9000, 900, 0, null, listOf(
                TransitPlan.Step("BUS", null, 9000, 700, listOf("집앞", "가역앞"), listOf(TransitPlan.Vehicle("1", "0")), listOf(from, a), listOf("S1", "S2"), "R1", waitSec = 200, headSec = 400)))
        }[0]
        assertEquals(listOf("1", "KTX 101"), names(r))
        val p = TransitPlan.toPlan(r, TransitRouter.SOURCE)!!
        assertEquals(90, p.minutes)
        assertEquals("KTX 101", p.legs[1].routeNo)
        assertTrue(p.legs[1].train && !p.legs[1].intercity)
        assertEquals("10:00 출발 → 11:00 도착 (열차 시간표)", TransitLive.legWaitText(p.legs[1]))
        assertNull(p.fare)
        assertNull(p.groundFare)   // 버스 요금을 모름
        // 버스가 25분 뒤에 옴 → 첫 기차를 놓침
        val begun = TransitLive.begin(p, 1_000_000L)
        val late = begun.copy(now0 = now, legs = begun.legs.mapIndexed { i, l -> if (i > 0) l else TransitLive.withLives(l, com.eunho.tagohub.data.LegLives(1_000_000L, TransitLive.busLives(listOf(BusArrival("R1", "1", null, null, 9, 1500)), l))) })
        val q = TransitLive.retime(late, now, { null }, null)!!
        assertEquals("KTX 103", q.legs[1].routeNo)
        assertEquals(130.0, q.minutes.toDouble(), 1.0)   // 분 올림
        assertEquals(TransitPick.Basis.Live, TransitPick.basisOf(q))
        assertEquals(1, RailRouter.dropSame(listOf(q, q)).size)
        // 탈 기차가 없으면 못 가는 경로
        assertNull(TransitLive.retime(p, 650 * 60, { null }, null))
    }

    /** 실제 시간표로 웹 railRoutes 와 같은 답인지. 기댓값은 웹 코드로 만든 것 (시간표를 바꾸면 다시 만듦): 총 초:열차@타는 역~내리는 역/역 수/출발 초 */
    @Test fun 웹과_같은_답() {
        val dir = listOf(File("src/main/assets"), File("app/src/main/assets")).first { it.exists() }
        fun f(n: String) = File(dir, "$n.tsv").readText()
        val real = RailTrains(TrainTimetable.parse(f("train_timetable")), RailTrains.parseStations(f("train_stations")), RailTrains.parseTracks(f("rail_paths")))
        val spot = mapOf("서울" to LatLng(37.5547, 126.9707), "부산" to LatLng(35.1152, 129.0415), "전주" to LatLng(35.8498, 127.1618), "용산" to LatLng(37.5299, 126.9648),
            "목포" to LatLng(34.7936, 126.3886), "대전" to LatLng(36.3324, 127.4346), "강릉" to LatLng(37.7637, 128.8995), "익산" to LatLng(35.9403, 126.9459), "여수" to LatLng(34.7527, 127.7460))
        for (line in WEB) {
            val (head, want) = line.split("=", limit = 2)
            val (o, d, h, day) = head.split(",")
            val got = RailRouter.routes(real, RailRouter.dayTrains(real, java.time.LocalDate.of(2026, 12, 20).plusDays(day.toLong())), spot.getValue(o), spot.getValue(d), h.toInt() * 3600) { p, q, _ ->
                val m = TransitRouter.meters(p.lat, p.lng, q.lat, q.lng); val s = (m / 5.5).toInt() + 300
                TransitPlan.Route("BUS", m.toInt(), s, 0, null, listOf(TransitPlan.Step("BUS", null, m.toInt(), s, listOf("a", "b"), listOf(TransitPlan.Vehicle("1", null)), listOf(p, q), waitSec = 0)))
            }
            fun rides(r: TransitPlan.Route) = r.steps.filter { it.type != "WALKING" }.joinToString("+") { s ->
                if (s.type == "BUS") "버스" else "${s.vehicles[0].name}@${s.stops.first()}~${s.stops.last()}/${s.stops.size}/${s.sched}"
            }
            val w = want.split(" | ").filter { it.isNotEmpty() }
            assertEquals(head, w.map { it.substringAfter(":") }, got.map(::rides))
            // 걷기 반올림 차이만
            w.zip(got).forEach { (x, r) -> assertEquals(head, x.substringBefore(":").toDouble(), r.totalTime.toDouble(), 5.0) }
        }
    }

    private val WEB = listOf(
        "서울,부산,8,3=11279:KTX-산천 19@서울~부산/5/30900 | 11999:KTX-청룡 21@서울~부산/4/32280 | 20519:ITX-마음 1007@서울~부산/16/31740",
        "전주,용산,23,6=6241:KTX-산천 534@전주~용산/4/83460",
        "목포,부산,10,1=18119:KTX-산천 416@목포~천안아산/6/38580+KTX-산천 33@천안아산~부산/6/46620 | 23939:KTX-산천 456@목포~오송/10/40740+KTX 41@오송~부산/5/53280 | 31233:무궁화호 1992@목포~순천/11/43020+무궁화호 1964@순천~사상/22/54600+버스",
        "전주,익산,10,1=2783:ITX-새마을 1502@전주~익산/2/37680 | 4943:KTX 664@전주~익산/2/39660",
        "강릉,대전,7,7=14563:KTX-이음 806@강릉~서울/8/26880+KTX 25@서울~대전/4/35880 | 17563:KTX-이음 808@강릉~서울/8/29400+KTX-산천 213@서울~대전/5/38580 | 32803:누리로 1864@강릉~동대구/26/32100+무궁화호 1160@동대구~대전/9/51000",
        "여수,서울,18,5=14411:KTX 672@여수엑스포~오송/8/67140+KTX 68@오송~서울/4/75840 | 16871:KTX-산천 530@여수엑스포~서울/12/69840 | 21147:무궁화호 1576@여수엑스포~용산/24/65520+버스",
        "서울,부산,23,5=",
    )
}
