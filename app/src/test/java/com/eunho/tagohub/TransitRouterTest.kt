package com.eunho.tagohub

import com.eunho.tagohub.data.TransitPlan
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.TransitRouter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos

/** 웹 test/transitroute.test.js 와 같은 작은 노선망으로 */
class TransitRouterTest {
    @org.junit.Test fun 요일마다_다른_배차와_시간표를_씀() {
        fun ms(t: String) = java.time.OffsetDateTime.parse("$t:00+09:00").toInstant().toEpochMilli()
        org.junit.Assert.assertEquals(listOf(0, 2, 0, 1, 2, 2, 0),
            listOf("2026-12-30T12:00", "2027-01-01T12:00", "2027-01-01T01:30", "2027-01-02T12:00", "2027-01-03T12:00", "2027-01-04T01:00", "2027-01-04T02:30").map { com.eunho.tagohub.data.TransitRouter.dayKind(ms(it)) })
        val tile = com.eunho.tagohub.data.TransitRouter.parseTile("""{"stops":[["A","가",3750000,12700000],["B","나",3751000,12700000]],"pats":[["R",0,"1","",600,20000,80000,[0,1],[120],"",[1200,0]]]}""")!!
        org.junit.Assert.assertEquals(listOf(600, 1200, 600), (0..2).map { com.eunho.tagohub.data.TransitRouter.buildNet(listOf(tile), it).pats[0].head })
        val sub = """{"v":2,"ids":["A","B"],"seqs":[[0,1]],"d":{"A":[600,0],"B":[601,0]},"wk":["B"]}"""
        org.junit.Assert.assertEquals(setOf("B"), com.eunho.tagohub.data.TransitRouter.parseSubs(listOf(sub)).weekday)
        org.junit.Assert.assertEquals(setOf("A", "B"), com.eunho.tagohub.data.TransitRouter.parseSubs(listOf(sub), allWeekday = true).weekday)
    }

    private val la = 37.5
    private val lo = 127.0
    private val dLo = 1000 / (111320 * cos(la * Math.PI / 180))
    private val dLa = 1000 / 110574.0

    private fun e5(v: Double) = Math.round(v * 1e5)
    private val json = """
        {"v":1,"tile":[75,254,0.5],
         "stops":[["A0","가",${e5(la)},${e5(lo)}],["A1","나",${e5(la)},${e5(lo + dLo)}],["A2","다",${e5(la)},${e5(lo + 2 * dLo)}],
                  ["A3","라",${e5(la)},${e5(lo + 3 * dLo)}],["A4","마",${e5(la)},${e5(lo + 4 * dLo)}],
                  ["C","다역",${e5(la + 0.0015)},${e5(lo + 2 * dLo)}],["D","먼역",${e5(la + 5 * dLa)},${e5(lo + 2 * dLo)}]],
         "pats":[["SEB1",0,"1","",600,18000,82800,[0,1,2,3,4],[120,120,120,120]],
                 ["",3,"S선","",300,18000,86400,[5,6],[300]],
                 ["SEB9",0,"9","",1200,18000,21600,[0,4],[100]]]}
    """.trimIndent()
    private val tile = TransitRouter.parseTile(json)!!
    private val net = TransitRouter.buildNet(listOf(tile, tile))

    @Test fun 노선망_합치기와_가까운_정류장() {
        assertEquals(7, net.id.size)
        assertEquals(3, net.pats.size)
        assertEquals(listOf("A1"), net.near(la, lo + dLo, 200.0).map { net.id[it.first] })
    }

    @Test fun 한번에_가는_버스와_첫차막차() {
        val from = LatLng(la, lo); val to = LatLng(la, lo + 4 * dLo)
        val day = TransitRouter.plan(net, from, to, 12 * 3600)
        val ride = day[0].steps.single { it.type != "WALKING" }
        assertEquals("1", ride.vehicles[0].name)
        assertEquals(listOf("가", "나", "다", "라", "마"), ride.stops)
        assertEquals(0, day[0].transfers)
        assertTrue(Math.abs(day[0].totalTime - (300 + 480)) < 5)
        val dawn = TransitRouter.plan(net, from, to, 5 * 3600 + 1800)
        assertEquals("9", dawn[0].steps.single { it.type != "WALKING" }.vehicles[0].name)
        // 앱 경로로
        val plan = TransitPlan.toPlan(day[0], TransitRouter.SOURCE)
        assertNotNull(plan)
        assertEquals("1", plan!!.legs[0].routeNo)
        assertEquals(TransitRouter.SOURCE, plan.source)
    }

    /** 공식 환승 시간 (웹 transitroute.test.js 와 같음): 좌표가 300m 넘게 떨어진 잠실 2↔8호선도 표의 시간으로 갈아탐 */
    @Test fun 지하철_공식_환승_시간() {
        val p = "RS_ACC1_S-1-"
        val far = TransitRouter.parseTile("""{"stops":[["X","가",3750000,12700000],["${p}0216","잠실",3750000,12705000],["${p}2815","잠실",3750500,12705000],["Y","나",3755000,12705000]],
            "pats":[["",3,"서울2호선","",300,18000,86400,[0,1],[300],""],["",3,"서울8호선","",300,18000,86400,[2,3],[300],""]]}""")!!
        val r = TransitRouter.plan(TransitRouter.buildNet(listOf(far)), LatLng(37.5, 127.0), LatLng(37.55, 127.05), 12 * 3600).first()
        assertEquals(listOf("서울2호선", "서울8호선"), r.steps.filter { it.type == "SUBWAY" }.map { it.vehicles[0].name })
        val sec = com.eunho.tagohub.data.TransferWalk.of(p + "0216").first { it.first == p + "2815" }.second
        assertEquals(sec.toDouble(), r.steps.single { it.type == "WALKING" && it.guidance!!.contains("갈아타기") }.time.toDouble(), 2.0)
    }

    /** 직선은 166m 지만 하천·선로 건너편이라 900m 걸어야 하는 짝 (웹 transitroute.test.js 와 같음) */
    @Test fun 돌아가야_하는_갈아타기() {
        val far = TransitRouter.TileData(tile.stops, tile.pats, intArrayOf(5, 2, 900))
        val r = TransitRouter.plan(TransitRouter.buildNet(listOf(far)), LatLng(la, lo), LatLng(la + 5 * dLa, lo + 2 * dLo), 12 * 3600)[0]
        assertEquals(900, r.steps[1].distance); assertEquals(810, r.steps[1].time)
        assertEquals(listOf(0, 1, 70), TransitRouter.parseTile("""{"stops":[],"pats":[],"far":[0,1,70]}""")!!.far.toList())
    }

    @Test fun 걸어서_갈아타기() {
        val r = TransitRouter.plan(net, LatLng(la, lo), LatLng(la + 5 * dLa, lo + 2 * dLo), 12 * 3600)[0]
        assertEquals(listOf("BUS", "WALKING", "SUBWAY"), r.steps.map { it.type })
        assertEquals(1, r.transfers)
        assertTrue(r.steps[1].guidance!!.contains("다에서 다역까지 걸어서 갈아타기"))
        val plan = TransitPlan.toPlan(r, TransitRouter.SOURCE)!!
        assertEquals(2, plan.legs.size)
        assertTrue(plan.legs[1].subway)
    }

    @Test fun 정류장이_없으면_없음_조각고르기_운행시간() {
        assertTrue(TransitRouter.plan(net, LatLng(36.0, 127.0), LatLng(la, lo), null).isEmpty())
        assertEquals(listOf("74_253", "74_254", "75_253", "75_254"), TransitRouter.tilesFor(LatLng(37.55, 126.97), LatLng(37.49, 127.02)).sorted())
        assertEquals(listOf("70_258", "75_253"), TransitRouter.tilesFor(LatLng(37.55, 126.97), LatLng(35.11, 129.04)).sorted())
        val p = TransitRouter.Pat("", 0, "x", 600, 3600, 7200, intArrayOf(0, 1), intArrayOf(0, 100))
        assertTrue(TransitRouter.runs(p, 1, 3800.0))
        assertTrue(!TransitRouter.runs(p, 1, 9000.0))
        val late = TransitRouter.Pat("", 0, "x", 600, 86400 + 600, 86400 + 1800, intArrayOf(0), intArrayOf(0))
        assertTrue(TransitRouter.runs(late, 0, 900.0))
        // 거꾸로 가도 같은 조각
        val a = LatLng(37.5045, 127.049); val b = LatLng(37.266, 127.001)
        assertEquals(TransitRouter.tilesFor(b, a).sorted(), TransitRouter.tilesFor(a, b).sorted())
        assertTrue("75_253" in TransitRouter.tilesFor(a, b))
        assertEquals(0, TransitRouter.kstDaySec(15L * 3600 * 1000))   // UTC 15시 = 한국 자정
    }

    @Test fun 막차가_지나면_못_타고_첫차_전이면_첫차까지() {
        val p = TransitRouter.Pat("", 0, "x", 1200, 3600, 7200, intArrayOf(0), intArrayOf(0))
        assertTrue(TransitRouter.runs(p, 0, 7200.0)); assertTrue(!TransitRouter.runs(p, 0, 7201.0))
        assertEquals(600.0 to false, TransitRouter.hoursWait(3600, 7200, 5000.0, 600.0))
        assertEquals(200.0 to false, TransitRouter.hoursWait(3600, 7200, 7000.0, 600.0))
        assertEquals(5400.0 to true, TransitRouter.hoursWait(19800, 82800, 14400.0, 300.0))
        assertEquals(null, TransitRouter.hoursWait(19800, 82800, 7200.0, 300.0))
        assertEquals(9600.0 to true, TransitRouter.hoursWait(19200, 82800, 96000.0, 300.0))
        assertEquals(300.0 to false, TransitRouter.hoursWait(19800, 88200, 900.0, 300.0))
        // 04:30 에 찾으면 05:00 첫차 버스 9 를 기다리는 길
        val r = TransitRouter.plan(net, LatLng(la, lo), LatLng(la, lo + 4 * dLo), 4 * 3600 + 1800)[0]
        val bus = r.steps.single { it.type == "BUS" }
        assertEquals("9", bus.vehicles[0].name); assertEquals(18000, bus.sched)
        assertEquals(1800.0, r.steps.takeWhile { it.type == "WALKING" }.sumOf { it.time } + bus.waitSec!!.toDouble(), 5.0)
        // 다시 맞출 때: 막차가 지나면 뺌
        val plan = TransitPlan.toPlan(r, "")!!
        assertEquals(null, com.eunho.tagohub.data.TransitLive.retime(plan, 21700, { null }, null))
        assertEquals(null, com.eunho.tagohub.data.TransitLive.retime(plan, 20000, { null }, null)!!.legs[0].schedSec)
    }

    @Test fun 지하철_시간표로_기다림() {
        // S선 C → D. 12:03 급행(D 안 섬), 12:07 완행(D 섬), 24:10(=새벽 0:10)
        val tt = TransitRouter.parseSubs(listOf("""{"v":2,"ids":["C","D","E"],"seqs":[[0,2],[0,1]],"d":{"C":[723,0,727,1,1450,1]}}"""))
        assertEquals(727 * 60, TransitRouter.nextTrain(tt, "C", "D", 12 * 3600))
        assertEquals(87000, TransitRouter.nextTrain(tt, "C", "D", 23 * 3600 + 3540))
        assertEquals(-1, TransitRouter.nextTrain(tt, "X", "D", 0))
        assertEquals(null, TransitRouter.nextTrain(tt, "C", "D", 14 * 3600))   // 3시간 안에 없음 (막차 뒤)
        val from = LatLng(la + 0.0015, lo + 2 * dLo); val to = LatLng(la + 5 * dLa, lo + 2 * dLo)
        val plain = TransitRouter.plan(net, from, to, 12 * 3600)[0]
        val timed = TransitRouter.plan(net, from, to, 12 * 3600, tt)[0]
        val ride = timed.steps.single { it.type == "SUBWAY" }
        val walk = timed.steps.filter { it.type == "WALKING" }.takeWhile { true }.firstOrNull()?.time ?: 0
        assertTrue(Math.abs(ride.waitSec!! - (727 * 60 - 12 * 3600 - walk)) <= 2)
        assertTrue(Math.abs((timed.totalTime - plain.totalTime) - (ride.waitSec!! - 150)) <= 2)
        // 모두 막차가 지났으면 길은 주되 표시함 (웹 missed 와 같음)
        assertTrue(!timed.missed)
        val gone = TransitRouter.plan(net, from, to, 13 * 3600, TransitRouter.parseSubs(listOf("""{"v":2,"ids":["C","D"],"seqs":[[0,1]],"d":{"C":[400,0]}}""")))
        assertTrue(gone.isNotEmpty() && gone.all { it.missed })
    }
}
