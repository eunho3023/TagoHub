package com.eunho.tagohub

import com.eunho.tagohub.core.MiniJson
import com.eunho.tagohub.data.DriveGuide
import com.eunho.tagohub.data.DriveRoad
import com.eunho.tagohub.data.DriveRoute
import com.eunho.tagohub.data.LatLng
import com.eunho.tagohub.data.NavRoute
import java.io.File

/** 시험에 쓰는 실제 자동차 경로: 국토교통부 표준노드링크로 찾은 강남역 → 대전시청 (154km) */
object TestRoutes {
    private fun num(v: Any?) = v.toString().toDouble()

    fun drive(): DriveRoute {
        val f = listOf("src/test/resources/fixtures/public_drive_gangnam_daejeon.json", "app/src/test/resources/fixtures/public_drive_gangnam_daejeon.json")
            .map { File(it) }.first { it.exists() }
        val m = MiniJson.parse(f.readText(Charsets.UTF_8)) as Map<*, *>
        val roads = (m["roads"] as List<*>).map { r ->
            r as List<*>
            DriveRoad(r[0].toString(), num(r[1]).toInt(), num(r[2]).toInt(), 0, (r[3] as List<*>).chunked(2).map { LatLng(num(it[0]), num(it[1])) })
        }
        val points = ArrayList<LatLng>()
        roads.forEach { r -> r.points.forEach { if (points.lastOrNull() != it) points += it } }
        val guides = (m["guides"] as List<*>).map { g ->
            g as List<*>
            DriveGuide(g[2].toString(), g[1].toString(), num(g[3]).toInt(), num(g[0]).toInt(), num(g[4]), num(g[5]))
        }
        return DriveRoute(num(m["m"]).toInt(), num(m["sec"]).toInt(), points, guides, roads)
    }

    fun nav(): NavRoute = NavRoute.from(drive())
}
