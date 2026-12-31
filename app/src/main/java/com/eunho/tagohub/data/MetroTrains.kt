package com.eunho.tagohub.data

import java.time.DayOfWeek
import java.time.LocalDateTime

/**
 * 실시간 위치 API 가 없는 도시철도(대구·대전·광주·부산·부산김해경전철·양산선)의 열차별 시각표 (assets/metro_trains.tsv,
 * pipeline/build_metro_trains.mjs 가 KRIC 역별 시각표로, 부산 1~4호선·양산선은 build_busan_trains.py 가 역별 시간표를 이어서 만듦). 지도에 열차의 "시간표상 위치"를 그린다.
 *   P 운영기관 노선 노선이름 역코드 역이름 위도 경도
 *   T 운영기관 노선 요일(8 평일·7 토·9 휴일) 열차번호 역코드@도착@출발;… (운행일 0시부터 초, 36진수, 새벽 4시 전은 +24시간)
 */
object MetroTrains {
    data class Station(val op: String, val line: String, val lineName: String, val code: String, val name: String, val lat: Double, val lng: Double) {
        val lineKey: String get() = "$op:$line"
    }

    class Stop(val code: String, val arr: Int, val dep: Int)

    class Train(val op: String, val line: String, val no: String, val stops: List<Stop>) {
        val lineKey: String get() = "$op:$line"
    }

    class Data(
        /** "운영기관:노선:역코드" → 역 */
        val stations: Map<String, Station>,
        /** 요일 코드 → 열차 */
        val trains: Map<String, List<Train>>,
        /** "운영기관:노선:역코드A\t역코드B" → 역 사이 선로 모양 [(위도, 경도)…] (metro_paths.tsv, A→B 차례) */
        val tracks: Map<String, List<Pair<Double, Double>>> = emptyMap(),
        /** 운영기관 → 시간표를 받은 날 "20261207" */
        val made: Map<String, String> = emptyMap(),
    ) {
        /** "운영기관:노선" → 그 노선의 역 */
        val lines: Map<String, List<Station>> = stations.values.groupBy { it.lineKey }
    }

    /**
     * 지금 시각의 열차 하나. 역에 서 있으면 [from] = [to], [frac] = 0.
     * 달리는 중이면 [from] 을 떠나 [to] 로 가는 중이고 [frac] 만큼 왔으며 [toArriveSec] 초 뒤 [to] 에 닿는다.
     */
    data class Planned(
        val lineKey: String,
        val trainNo: String,
        val lineName: String,
        val from: Station,
        val to: Station,
        val frac: Double,
        val toArriveSec: Int,
        val dest: Station,
        /** 역에 서 있을 때 방향을 볼 구간: 이 역→다음 역, 종점이면 앞 역→이 역 */
        val leg: Pair<Station, Station>? = null,
    ) {
        val stopped: Boolean get() = from == to
    }

    /** 노선 이름 앞에 붙일 도시 (색과 표시용: "대구 1호선") */
    fun city(op: String): String = when (op) {
        "BS" -> "부산"
        "DG" -> "대구"
        "DJ" -> "대전"
        "GJ" -> "광주"
        else -> ""
    }

    fun displayLine(s: Station): String = city(s.op).let { c -> if (c.isEmpty() || c in s.lineName) s.lineName else "$c ${s.lineName}" }

    /** 운행일 기준 새벽 4시 전은 전날 운행 (자정 넘은 막차) */
    private const val SERVICE_START_SEC = 4 * 3600

    /** (요일 코드, 운행일 0시부터 초). 공휴일은 일요일 시간표 ([Holidays], 역 시간표 화면과 같음) */
    fun serviceClock(now: LocalDateTime): Pair<String, Int> {
        var sec = now.toLocalTime().toSecondOfDay()
        var date = now.toLocalDate()
        if (sec < SERVICE_START_SEC) {
            date = date.minusDays(1)
            sec += 86_400
        }
        val day = when (Holidays.scheduleDay(date)) {
            DayOfWeek.SATURDAY -> "7"
            DayOfWeek.SUNDAY -> "9"
            else -> "8"
        }
        return day to sec
    }

    /** metro_paths.tsv (pipeline/build_metro_paths.mjs, OSM 선로): 노선열쇠 \t 역코드A \t 역코드B \t 위도,경도;… */
    fun parseTracks(text: String): Map<String, List<Pair<Double, Double>>> {
        val out = HashMap<String, List<Pair<Double, Double>>>()
        for (raw in text.lineSequence()) {
            val f = raw.trimEnd('\r').split('\t')
            if (f.size < 4) continue
            val pts = f[3].split(';').mapNotNull { p ->
                val q = p.split(',')
                val la = q.getOrNull(0)?.toDoubleOrNull()
                val ln = q.getOrNull(1)?.toDoubleOrNull()
                if (la == null || ln == null) null else la to ln
            }
            if (pts.size >= 2) out["${f[0]}:${f[1]}\t${f[2]}"] = pts
        }
        return out
    }

    /** 노선 [key] 역 [a] → [b] 선로 모양 (없으면 두 역 직선): 지도에 노선 색으로 그려진 선을 따라 움직이게 */
    fun track(data: Data, key: String, a: Station, b: Station): List<Pair<Double, Double>> =
        data.tracks["$key:${a.code}\t${b.code}"]
            ?: data.tracks["$key:${b.code}\t${a.code}"]?.asReversed()
            ?: listOf(a.lat to a.lng, b.lat to b.lng)

    fun parse(text: String, pathsText: String = ""): Data {
        val stations = HashMap<String, Station>()
        val trains = HashMap<String, ArrayList<Train>>()
        val made = HashMap<String, String>()
        for (raw in text.lineSequence()) {
            val p = raw.trimEnd('\r').split('\t')
            when (p[0]) {
                "V" -> if (p.size >= 3) made[p[1]] = p[2]
                "P" -> if (p.size >= 8) {
                    val lat = p[6].toDoubleOrNull() ?: continue
                    val lng = p[7].toDoubleOrNull() ?: continue
                    stations["${p[1]}:${p[2]}:${p[4]}"] = Station(p[1], p[2], p[3], p[4], p[5], lat, lng)
                }
                "T" -> if (p.size >= 6) {
                    val stops = p[5].split(';').mapNotNull { s ->
                        val q = s.split('@')
                        if (q.size < 3) return@mapNotNull null
                        val a = q[1].toIntOrNull(36) ?: return@mapNotNull null
                        val d = q[2].toIntOrNull(36) ?: return@mapNotNull null
                        Stop(q[0], a, d)
                    }
                    if (stops.size >= 2) trains.getOrPut(p[3]) { ArrayList() } += Train(p[1], p[2], p[4], stops)
                }
            }
        }
        // 토요일 시각표가 따로 없는 노선(대전 1호선·부산김해경전철)은 휴일 시각표로: 토요일마다 지도에서 열차가 사라졌음 (2026-12-31, 웹 metroData 와 같음)
        val sat = trains["7"].orEmpty().map { it.lineKey }.toSet()
        val rest = trains["9"].orEmpty().filter { it.lineKey !in sat }
        if (rest.isNotEmpty()) trains.getOrPut("7") { ArrayList() } += rest
        return Data(stations, trains, parseTracks(pathsText), made)
    }

    /** 노선의 시간표를 언제 받았는지: "2026년 12월에 받은 시간표예요" (모르면 null, 웹 madeText 와 같음) */
    fun madeText(data: Data, lineKey: String): String? = data.made[lineKey.substringBefore(':')]?.takeIf { it.length >= 6 && it.all(Char::isDigit) }
        ?.let { "${it.take(4)}년 ${it.substring(4, 6).toInt()}월에 받은 시간표예요" }

    /**
     * [day] 요일 시각표에서 운행일 [sec] 초에 달리고 있는 열차들. [lines] 가 있으면 그 노선("운영기관:노선")만.
     * 첫 역 도착 전·종착역 출발 뒤 열차는 뺀다.
     */
    fun positions(data: Data, day: String, sec: Int, lines: Set<String>? = null): List<Planned> {
        val out = ArrayList<Planned>()
        for (t in data.trains[day].orEmpty()) {
            if (lines != null && t.lineKey !in lines) continue
            val first = t.stops.first()
            val last = t.stops.last()
            if (sec < first.arr || sec > last.dep) continue
            fun st(s: Stop) = data.stations["${t.lineKey}:${s.code}"]
            val dest = st(last) ?: continue
            val lineName = displayLine(dest)
            for (i in t.stops.indices) {
                val s = t.stops[i]
                if (sec in s.arr..s.dep) {
                    val here = st(s) ?: break
                    out += Planned(t.lineKey, t.no, lineName, here, here, 0.0, 0, dest,
                        t.stops.getOrNull(i + 1)?.let(::st)?.let { n -> here to n } ?: t.stops.getOrNull(i - 1)?.let(::st)?.let { b -> b to here })
                    break
                }
                val n = t.stops.getOrNull(i + 1) ?: break
                if (sec > s.dep && sec < n.arr) {
                    val a = st(s) ?: break
                    val b = st(n) ?: break
                    val span = (n.arr - s.dep).coerceAtLeast(1)
                    out += Planned(t.lineKey, t.no, lineName, a, b, (sec - s.dep).toDouble() / span, n.arr - sec, dest)
                    break
                }
            }
        }
        return out
    }

    /** [day] 요일 [sec] 초에 달리는 [lineKey] 노선 [no] 열차 (열차를 누르면 보이는 정차역 시각표) */
    fun running(data: Data, day: String, sec: Int, lineKey: String, no: String): Train? =
        data.trains[day]?.firstOrNull { it.lineKey == lineKey && it.no == no && sec >= it.stops.first().arr && sec <= it.stops.last().dep }

    /** 이 범위(남·서·북·동) 안에 역이 있는 노선 */
    fun linesIn(data: Data, south: Double, west: Double, north: Double, east: Double): Set<String> =
        data.lines.filterValues { list -> list.any { it.lat in south..north && it.lng in west..east } }.keys

    @Volatile private var data: Data? = null
    /** 테스트용: 파일 글자를 바로 넣기 */
    @Volatile var source: () -> String? = { AssetText.readNewer(NAME) }
        set(v) { field = v; data = null }
    private const val NAME = "metro_trains.tsv"
    private const val PATHS = "metro_paths.tsv"

    /** 이미 읽어 둔 것만 (파일을 읽지 않음: 화면 스레드에서 부름) */
    fun peek(): Data? = data

    /** 처음 부를 때 파일을 읽음 (약 1.7MB, 화면 스레드 밖에서). 파일이 없으면 null */
    fun load(): Data? {
        data?.let { return it }
        return synchronized(this) {
            data ?: source()?.let { parse(it, AssetText.read(PATHS).orEmpty()) }?.takeIf { it.stations.isNotEmpty() }?.also { data = it }
        }
    }
}
