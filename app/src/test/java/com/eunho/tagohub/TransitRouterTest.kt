package com.eunho.tagohub

import com.eunho.tagohub.data.KakaoTransit
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.TransitRouter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos

/** 웹 test/transitroute.test.js 와 같은 작은 노선망으로 */
class TransitRouterTest {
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
        val plan = KakaoTransit.toPlan(day[0], TransitRouter.SOURCE)
        assertNotNull(plan)
        assertEquals("1", plan!!.legs[0].routeNo)
        assertEquals(TransitRouter.SOURCE, plan.source)
    }

    @Test fun 걸어서_갈아타기() {
        val r = TransitRouter.plan(net, LatLng(la, lo), LatLng(la + 5 * dLa, lo + 2 * dLo), 12 * 3600)[0]
        assertEquals(listOf("BUS", "WALKING", "SUBWAY"), r.steps.map { it.type })
        assertEquals(1, r.transfers)
        assertTrue(r.steps[1].guidance!!.contains("다에서 다역까지 걸어서 갈아타기"))
        val plan = KakaoTransit.toPlan(r, TransitRouter.SOURCE)!!
        assertEquals(2, plan.legs.size)
        assertTrue(plan.legs[1].subway)
    }

    @Test fun 정류장이_없으면_없음_조각고르기_운행시간() {
        assertTrue(TransitRouter.plan(net, LatLng(36.0, 127.0), LatLng(la, lo), null).isEmpty())
        assertEquals(listOf("75_253", "75_254"), TransitRouter.tilesFor(LatLng(37.55, 126.97), LatLng(37.49, 127.02)).sorted())
        assertEquals(listOf("70_258", "75_253"), TransitRouter.tilesFor(LatLng(37.55, 126.97), LatLng(35.11, 129.04)).sorted())
        val p = TransitRouter.Pat("", 0, "x", 600, 3600, 7200, intArrayOf(0, 1), intArrayOf(0, 100))
        assertTrue(TransitRouter.runs(p, 1, 3800.0))
        assertTrue(!TransitRouter.runs(p, 1, 9000.0))
        val late = TransitRouter.Pat("", 0, "x", 600, 86400 + 600, 86400 + 1800, intArrayOf(0), intArrayOf(0))
        assertTrue(TransitRouter.runs(late, 0, 900.0))
        assertEquals(0, TransitRouter.kstDaySec(15L * 3600 * 1000))   // UTC 15시 = 한국 자정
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
    }
}
