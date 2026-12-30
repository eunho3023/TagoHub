package com.eunho.tagohub.data

/** 회전 안내 한 곳: [distanceFromPrev] 는 직전 안내 지점부터의 거리(m). 모두 더하면 경로 전체 거리와 같음 */
data class DriveGuide(
    val name: String,
    val guidance: String,
    val distanceFromPrev: Int,
    /** 1 좌회전, 2 우회전, 12 고속도로 입구 …, 100 출발지, 101 목적지 */
    val type: Int,
    val lat: Double,
    val lng: Double,
) {
    val isStart: Boolean get() = type == TYPE_START
    val isDestination: Boolean get() = type == TYPE_DESTINATION
    val isWaypoint: Boolean get() = type == TYPE_WAYPOINT

    companion object {
        const val TYPE_START = 100
        const val TYPE_DESTINATION = 101
        /** 경유지 도착 안내 (경유지를 넣어 길찾기를 했을 때 각 구간의 끝) */
        const val TYPE_WAYPOINT = 1000
    }
}

/** 자동차 길찾기 옵션 ([CarRouter] 가 도로 비용으로 가림) */
enum class DriveOption(val label: String) {
    Recommend("추천"),
    Shortest("최단거리"),
    NoToll("무료도로"),
    NoMotorway("고속도로 제외"),
}

/** 도로 한 구간: [trafficState] 0 알 수 없음, 1 정체, 2 지체, 3 서행, 4 원활, 6 사고 */
data class DriveRoad(
    val name: String,
    val distance: Int,
    val duration: Int,
    val trafficState: Int,
    val points: List<LatLng>,
)

/** 자동차 경로 (공공 자료, [CarRouter]): 통행료·택시 요금은 모르고, 시간은 제한속도로 어림하고 지금 도로 속도를 넣음 ([CarLive]) */
data class DriveRoute(
    val distanceMeters: Int,
    val durationSeconds: Int,
    val points: List<LatLng>,
    val guides: List<DriveGuide> = emptyList(),
    val roads: List<DriveRoad> = emptyList(),
    /** 통행료 내는 구간을 지나는지 (모르면 null) */
    val tollRoad: Boolean? = null,
    /** 통행료 어림 ([CarToll]). 모르면 null */
    val toll: CarToll.Fare? = null,
    /** 표준노드링크에 도로가 없는 곳(섬 등)이라 도로중심선으로 찾은 길: 일방통행·회전 금지를 모르고 시속 30km 로 어림 */
    val plain: Boolean = false,
    /** 링크마다의 구간 ([CarLive] 가 지금 속도를 넣는 데 씀) */
    val parts: List<DrivePart> = emptyList(),
    /** 길의 몇 % 에 지금 도로 속도를 넣었는지 */
    val livePercent: Int = 0,
    /** 지금 속도를 넣기 전 어림 시간(초, 0 이면 아직 안 넣음)과, 넣은 링크의 시속 ([CarLive.avoidJam]) */
    val estSeconds: Int = 0,
    val speeds: Map<Long, Double> = emptyMap(),
    /** 막히는 길을 피해 빨라진 초 */
    val savedSeconds: Int = 0,
    /** 가는 길의 사고·공사·통제 */
    val events: List<OnWay.Hit> = emptyList(),
    /** 출발·도착이 고속도로에서만 닿는 곳(고속도로 위·휴게소)이면 어떻게 붙였는지 ([CarRouter.highwayNote]) */
    val hwFrom: CarRouter.HwEnd? = null,
    val hwTo: CarRouter.HwEnd? = null,
) {
    companion object {
        /** 경유지는 최대 5곳 */
        const val MAX_WAYPOINTS = 5
    }
}
