package com.eunho.tagohub.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * 경로 안내·자유주행이 달리는 동안 알려 줄 도로 위험·시설의 전국 목록.
 * 상습 결빙구간(앱에 든 자료), 도로 위험 예보·교통안전 지점(UTIC), 재난·주의운전(ITS), 톨게이트(한국도로공사).
 * 어느 쪽이 받아지지 않아도 그 종류만 빠지고 나머지는 그대로 쓴다. 한 번 받은 목록은 메모리에 두고 다시 쓴다.
 */
object RoadHazards {
    @Volatile private var cache: Pair<Long, List<RoadHazard>>? = null
    private const val TTL_MS = 30 * 60_000L
    private const val PART_TIMEOUT_MS = 45_000L

    private fun fresh(): List<RoadHazard>? = cache?.takeIf { System.currentTimeMillis() - it.first < TTL_MS }?.second

    suspend fun load(context: Context): List<RoadHazard> {
        fresh()?.let { return it }
        val app = context.applicationContext
        val list = coroutineScope {
            val parts = listOf(
                async { part { ice(app) } },
                async { part { tolls() } },
                async { part { risks() } },
                async { part { itsLayer("its_disasters", RoadAlertKind.Disaster, "재난 정보") } },
                async { part { itsLayer("its_safe_driving", RoadAlertKind.Caution, "주의운전 구간") } },
                async { part { safety(app) } },
                async { part { exLayer(ExMapLayers.BURST, RoadAlertKind.Incident) } },
                async { part { exLayer(ExMapLayers.SAFE, RoadAlertKind.Caution) } },
                async { part { exLayer(ExMapLayers.CONGEST, RoadAlertKind.Congest) } },
                async { part { exLayer(ExMapLayers.REST, RoadAlertKind.Rest) } },
                async { part { SeoulTopis.accidentHazards() } },
                async { part { incidents() } },
            )
            val all = parts.flatMap { it.await() }
            // 서울 안에서는 TOPIS 와 같은 일이 두 번 들어옴 → 200m 안이면 TOPIS 것만
            val city = all.filter { it.kind == RoadAlertKind.CityIncident }
            all.filterNot { x -> x.kind == RoadAlertKind.RoadIncident && city.any { com.eunho.tagohub.core.Geo.meters(it.lat, it.lng, x.lat, x.lng) < 200 } }
        }
        // 모두 비면(네트워크 등) 저장하지 않아 다음에 다시 시도
        if (list.isNotEmpty()) cache = System.currentTimeMillis() to list
        return list
    }

    private suspend fun part(block: suspend () -> List<RoadHazard>): List<RoadHazard> =
        runCatching { withTimeoutOrNull(PART_TIMEOUT_MS) { block() } }.getOrNull().orEmpty()

    /** 국도·시내 도로의 사고·통제·돌발 (며칠씩 하는 공사는 통제일 때만). 고속도로는 도로공사가 알려 줌 */
    private suspend fun incidents(): List<RoadHazard> =
        OnWay.events().filter { x ->
            !x.road.startsWith("고속도로") &&
                (x.kind != "공사" || x.mayBlock) && EventTime.on(x.kind, x.from, x.to)
        }.map { RoadHazard(RoadAlertKind.RoadIncident, if (it.mayBlock) "통제 안내" else it.label, it.msg.ifBlank { null }, it.lat, it.lng, "way:${it.lat},${it.lng}") }

    private suspend fun ice(app: Context): List<RoadHazard> = withContext(Dispatchers.IO) {
        app.assets.open("its_ice_sections.csv").bufferedReader(java.nio.charset.Charset.forName("MS949")).use {
            ItsRoadParser.iceSections(it.readText())
        }.map { RoadHazard(RoadAlertKind.Ice, "상습 결빙 구간", null, it.lat, it.lng, it.id) }
    }

    private suspend fun tolls(): List<RoadHazard> =
        ExMapLayers.features(ExMapLayers.TOLL).map { f ->
            val t = f.title.trim()
            RoadHazard(RoadAlertKind.Toll, if (t.endsWith("톨게이트") || t.endsWith("영업소")) t else "$t 톨게이트", null, f.lat, f.lng, f.id)
        }

    /** 한국도로공사 지도 레이어를 안내용 위험·시설로 (제목이 곧 이름, 본문 첫 줄이 설명) */
    private suspend fun exLayer(layer: String, kind: RoadAlertKind): List<RoadHazard> =
        ExMapLayers.features(layer).map { f ->
            RoadHazard(kind, f.title.trim().ifBlank { kind.label }, f.details.lineSequence().firstOrNull { it.isNotBlank() }, f.lat, f.lng, f.id)
        }

    private suspend fun risks(): List<RoadHazard> =
        UticRoadRiskRepository().roadRisks().map {
            RoadHazard(RoadAlertKind.Risk, "도로 위험 예보 구간", it.grade?.let { g -> "위험 등급 $g" }, it.lat, it.lng, it.id)
        }

    private suspend fun safety(app: Context): List<RoadHazard> =
        UticSafetyRepository(app.cacheDir).safetyPoints().map {
            RoadHazard(RoadAlertKind.Safety, "교통안전 지점", it.description.takeIf { d -> d.any(Char::isLetter) }, it.lat, it.lng, it.id)
        }

    /** ITS 레이어를 전국 범위로 (집 PC 가 모아 둔 저장본이 있으면 그것, 없으면 ITS 호출) */
    private suspend fun itsLayer(layer: String, kind: RoadAlertKind, name: String): List<RoadHazard> =
        ItsRoadRepository().features(layer, 33.0, 124.5, 38.7, 131.9).map {
            RoadHazard(kind, name, it.title.takeIf { t -> t.isNotBlank() && t != name }, it.lat, it.lng, it.id)
        }
}
