package com.eunho.tagohub.ui.map

import com.eunho.tagohub.data.LatLng

/** 지도 종류: 기본(NORMAL) / 위성(SKYVIEW + 도로명·지명) */
enum class BaseMap(val label: String) {
    Base("기본지도"),
    Satellite("위성지도"),
}

/** ViewModel → 지도. 구현은 VWorldCanvas (브이월드 지도). 색은 ARGB Int. */
data class StopPin(val id: String, val name: String, val lat: Double, val lng: Double, val selected: Boolean)
/** [fixed]: 지도 고치기로 손으로 옮긴 정류장 — 노선 선 위로 붙이지 않고 고친 자리 그대로 */
data class RoutePin(val id: String, val name: String, val lat: Double, val lng: Double, val focus: Boolean, val part: Int = 0, val fixed: Boolean = false)
data class StationPin(val id: String, val name: String, val lat: Double, val lng: Double, val colors: List<Int>)
data class UticIncidentPin(val id: String, val title: String, val lat: Double, val lng: Double)
data class UticRoadRiskPin(val id: String, val title: String, val lat: Double, val lng: Double)
data class UticSafetyPin(val id: String, val title: String, val category: String, val lat: Double, val lng: Double)
data class ItsCctvPin(val id: String, val title: String, val lat: Double, val lng: Double)

/** 실시간 신호가 오는 교차로(서울·울산), 또는 [plan] 이면 신호 운영계획만 있는 교차로(인천·대구) */
data class LiveSignalPin(val id: String, val name: String, val lat: Double, val lng: Double, val plan: Boolean = false)
/** 분류 단추(음식점·카페 …) 결과 점. [label] 이면 이름표도 (가까운 15곳) */
data class PlaceMark(val key: String, val name: String, val glyph: String, val lat: Double, val lng: Double, val label: Boolean, val color: Int = 0xFFE5483F.toInt())

data class ItsRoadFeaturePin(val id: String, val layer: String, val title: String, val lat: Double, val lng: Double, val path: List<LatLng>? = null, val sideHave: Double? = null)
/**
 * 움직이는 차량. path 위에서 startFrac(지금) → endFrac 까지 durationMs 동안 이동한다.
 * 정지 차량은 path 가 점 하나.
 */
data class VehiclePin(
    val id: String,
    val path: List<LatLng>,
    val startFrac: Double,
    val endFrac: Double,
    val durationMs: Long,
    val color: Int,
    /** 차 위에 쓸 노선 번호·호선 이름 */
    val routeNo: String? = null,
    /** 말풍선 ("저상 · 12가3456", "성수행") */
    val caption: String? = null,
    val kind: com.eunho.tagohub.data.VehicleKind = com.eunho.tagohub.data.VehicleKind.Bus,
    /** 자료가 알려 준 진행 방향 (도). 길을 따라 움직이는 동안은 길의 방향 */
    val dir: Double? = null,
    /** [dir] 를 모르고 아직 옮겨 간 적도 없을 때 볼 쪽 (정류장 순서로 어림) */
    val guess: Double? = null,
    /** 말풍선 앞에 빨갛게: 확실히 아는 상태만 (출발 대기, 막차) */
    val state: String? = null,
    /** 연하게: GPS 가 아니라 정류장 자리이거나 1분 넘게 지난 위치 */
    val faint: Boolean = false,
    /** [path] 가 노선 선을 따라감: 모퉁이에서 길의 방향을 그대로 봄 (도착할 곳의 방향과 크게 달라도) */
    val road: Boolean = false,
    /** 관리자가 고른 차에만 붙인 문구를 찾을 열쇠 (VehiclePhrases.busCar 등) */
    val cars: List<String> = emptyList(),
)

/** 전국 고속·시외버스처럼 아주 많은 작은 점 */
class ManyDot(val id: String, val at: LatLng, val color: Int)

/** 길찾기 경로 한 구간 (걷기는 점선) */
data class TripSegment(val points: List<LatLng>, val color: Int, val dashed: Boolean,
    /** 이미 그린 선 위에 색만 덧칠하는 구간 (자전거도로·차도·터널): 차례로 그리지 않고 바로 */
    val over: Boolean = false)

/** 길찾기 표시점 (출발·환승·도착) */
/** 길찾기 표시점. [tag] 면 점 대신 노선 이름표(알약: 예 "146", "2호선")를 선 위에 그림 */
data class TripMark(val lat: Double, val lng: Double, val label: String, val color: Int, val tag: Boolean = false, val key: String? = null)

interface MapCanvas {
    /** 지도 겹쳐 보기: 레이어 버튼에서 켠 id 들 (utic_incidents, its_cctv, traffic_lights …) */
    fun setOverlays(ids: Set<String>) {}
    /** 지도에서 꾹 누르거나 고른 곳 표시 (null 이면 지움) */
    fun setPin(lat: Double?, lng: Double?) {}
    /** 길찾기 경로 (빈 목록이면 지움) */
    fun setTrip(segments: List<TripSegment>, marks: List<TripMark>)
    /** 이 점들이 다 보이게 */
    fun fitTo(points: List<LatLng>)

    fun setStops(list: List<StopPin>)
    /**
     * shape: 도로 선형 (없으면 정류소를 직선으로 잇는다).
     * parts: 상·하행처럼 방향별로 나눈 선. 2개 이상이면 각 선을 진행 방향 오른쪽으로 조금 띄워 나란히 그린다.
     * strong: 진하게 그릴 방향 (나머지는 흐리게). null 이면 모두 진하게
     */
    fun setRoute(color: Int?, stops: List<RoutePin>, shape: List<LatLng>?, parts: List<List<LatLng>>? = null, strong: Int? = null)
    fun setBuses(list: List<VehiclePin>)
    fun setKlidBuses(list: List<VehiclePin>) {}
    /** 달리는 고속·시외버스: 멀거나 많으면 작은 점([dots], 그림 한 장), 가까이 보면 버스 모양([pins]) */
    fun setCoaches(dots: List<ManyDot>, pins: List<VehiclePin>) {}
    fun setStations(list: List<StationPin>)
    fun setUticIncidents(list: List<UticIncidentPin>) {}
    fun setUticRoadRisks(list: List<UticRoadRiskPin>) {}
    fun setUticSafetyPoints(list: List<UticSafetyPin>) {}
    fun setItsCctvs(list: List<ItsCctvPin>) {}
    /** 신호등 위치 (지도를 크게 확대했을 때 화면 안 것만). 실시간 신호 상태는 아님 */
    fun setTrafficLights(list: List<com.eunho.tagohub.data.TrafficLightPoint>) {}
    /** 실시간 신호가 오는 교차로 (울산, 눌러서 신호 상태를 봄) */
    fun setLiveSignals(list: List<LiveSignalPin>) {}
    fun setItsRoadFeatures(list: List<ItsRoadFeaturePin>) {}
    /** 분류 단추 결과 점 (빈 목록이면 지움) */
    fun setPlaceMarks(list: List<PlaceMark>) {}
    fun setTrains(list: List<VehiclePin>)
    fun selectStation(id: String?)
    fun selectTrain(id: String?)
    fun setMe(lat: Double, lng: Double)
    /** 내 위치가 향하는 방위(도, 북 0 · 동 90). null 이면 방향 표시를 지움 */
    fun setMeHeading(deg: Double?) {}
    /** 내 위치를 나타내는 아이콘 (기본 점 또는 세단·트럭·버스·오토바이·자전거). 탈것은 진행 방향으로 돌아감 */
    fun setVehicle(kind: com.eunho.tagohub.data.VehicleIcon) {}
    /** zoom 이 null 이면 현재 배율 유지 */
    fun moveTo(lat: Double, lng: Double, zoom: Double?)
    /** 배율은 그대로, 아래 패널(화면의 panelFrac)에 가리지 않는 자리 가운데에 오도록 이동 */
    fun centerOn(lat: Double, lng: Double, panelFrac: Float)

    /**
     * 경로 안내 중 내 위치를 따라감: 화면 가운데를 [lat],[lng] 에서 [bearingDeg] 방향으로 [aheadM] 미터 앞에 두어
     * 차가 화면 아래쪽에 보이게 한다. 배율은 [zoom] 으로 맞춘다.
     */
    fun follow(lat: Double, lng: Double, zoom: Int, bearingDeg: Double?, aheadM: Double) {}

    /** 정류소·역이 보이는 배율까지 확대하며 이동 */
    fun focus(lat: Double, lng: Double)
    fun setBase(type: BaseMap)
}
