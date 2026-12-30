package com.eunho.tagohub.data

import android.content.Context
import com.eunho.tagohub.core.Geo

/**
 * 전국 기차역 목록·위치·운행 여부 (assets/train_stations.tsv).
 * 국토교통부(TAGO) 역 목록을 앱을 켤 때마다 받아오면 느려서, 미리 만들어 둔 파일을 쓴다.
 *  - 위치: 한국철도공사 역 위치 정보(공식) 우선, 없는 역은 브이월드 장소 검색
 *  - 운행 여부: 한국철도공사 열차시간표(KTX·일반열차)·KTX 노선별 역정보·일반열차 여객발착 정보 중 어디에도 안 나오는 역은 '운행하지 않음'(폐지·휴지 등)
 */
object TrainStationGeo {
    private const val FILE = "train_stations.tsv"

    data class Point(val lat: Double, val lng: Double)

    /** [served] 가 false 면 어느 열차도 서지 않는 역 */
    data class Station(val id: String, val name: String, val city: String, val point: Point?, val served: Boolean)

    private var all: List<Station> = emptyList()
    private var points: Map<String, Point> = emptyMap()
    private var unserved: Set<String> = emptySet()
    private var appContext: Context? = null
    @Volatile private var loaded = false
    /** 읽을 때 쓰던 노선 DB: 새 자료를 받으면 다시 읽음 (시간표 [TrainTimetable] 와 같은 판이어야 함) */
    private var from: StopDb? = null

    /** 앱 시작 때는 컨텍스트만 기억하고, 파일은 처음 쓸 때 읽음 (앱 여는 시간을 늘리지 않으려고) */
    fun init(context: Context) {
        if (appContext == null) appContext = context.applicationContext
    }

    private fun ensure() {
        if (loaded && from === StopDb.peek()) return
        synchronized(this) {
            val db = StopDb.peek()
            if (loaded && from === db) return
            val list = if (appContext == null) emptyList() else
                AssetText.readNewer(FILE)?.let(::parse)?.takeIf { it.size >= 200 } ?: AssetText.asset(FILE)?.let(::parse).orEmpty()
            if (list.isNotEmpty()) apply(list)
            from = db
            loaded = true
        }
    }

    private fun apply(list: List<Station>) {
        all = list
        points = list.mapNotNull { s -> s.point?.let { s.id to it } }.toMap()
        unserved = list.filter { !it.served }.map { it.id }.toSet()
    }

    internal fun set(list: List<Station>) {
        synchronized(this) {
            apply(list)
            loaded = true
        }
    }

    /** "ID \t 이름 \t 시·도 \t 위도 \t 경도 \t 운행(1/0)" 줄들 */
    fun parse(text: String): List<Station> = text.lineSequence().mapNotNull { line ->
        val f = line.split('\t')
        if (f.size < 6 || f[0].isBlank() || f[1].isBlank()) return@mapNotNull null
        val lat = f[3].toDoubleOrNull()
        val lng = f[4].toDoubleOrNull()
        Station(f[0].trim(), f[1].trim(), f[2].trim(), if (lat != null && lng != null) Point(lat, lng) else null, f[5].trim() != "0")
    }.toList()

    /** 파일에 있는 역 (운행하지 않는 역은 뺌), 이름순. 파일이 없으면 빈 목록 */
    fun stations(): List<Station> { ensure(); return all }
    fun places(): List<Place> = run { ensure(); all }.filter { it.served }.map { Place(it.id, it.name, it.city.ifBlank { null }) }.sortedBy { it.name }

    /**
     * 지하철역과 같은 자리에 있는 기차역 (열차가 서는 역만). 이름이 같고(끝의 '역' 은 무시) 가까워야 같은 곳으로 봄.
     * 같은 이름의 먼 역(예: 다른 도시의 같은 이름)은 거리로 걸러냄. 위치를 모르는 기차역은 이름만 같으면 인정.
     */
    fun matchNear(name: String, lat: Double, lng: Double, maxM: Double = 1200.0): Place? {
        fun norm(s: String) = s.removeSuffix("역").trim()
        val n = norm(name)
        return places().firstOrNull { p ->
            norm(p.name) == n && (pointOf(p.id)?.let { Geo.meters(lat, lng, it.lat, it.lng) <= maxM } ?: true)
        }
    }

    fun isUnserved(id: String): Boolean { ensure(); return id in unserved }

    fun pointOf(id: String): Point? { ensure(); return points[id] }

    /** 내 위치에서 가까운 역 [n] 개 (위치를 아는 역만, 운행하지 않는 역 제외) — (역, 거리 m) */
    fun nearest(places: List<Place>, lat: Double, lng: Double, n: Int = 2): List<Pair<Place, Double>> =
        places.mapNotNull { p -> if (isUnserved(p.id)) null else pointOf(p.id)?.let { p to Geo.meters(lat, lng, it.lat, it.lng) } }
            .sortedBy { it.second }.take(n)
}
