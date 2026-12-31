package com.eunho.tagohub.data

import com.eunho.tagohub.core.Geo
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * 나의 이동 지도: 길찾기에서 「이 경로로 이동」을 누른 대중교통 경로와, 그 경로의 하차 알림을 켠 동안 실제로 지나간 길
 * (사용자 요청 2026-12-31, 웹 mytrips.js 와 같은 규칙).
 * 휴대폰 안(filesDir/my_trips)에만 최근 [KEEP] 번까지 두고 서버·계정 연동·구글 백업(backup_rules.xml)에는 넣지 않음.
 */
object MyTrips {
    /** 이동 기록을 적은 처리방침 시행일: 2027-01-08 00:00 한국 시각 (웹 newpolicy.js TRIPS_FROM). 그 전에는 개발자만 미리 써 봄 */
    const val FROM_MS = 1_799_334_000_000L
    fun open(developer: Boolean, now: Long = System.currentTimeMillis()) = developer || now >= FROM_MS

    enum class Kind(val label: String) { Bus("버스"), Subway("지하철"), Train("기차"), Walk("걷기") }
    data class Ride(val kind: Kind, val no: String, val board: String, val alight: String, val meters: Int,
        /** 버스 노선 번호표(TAGO)와 도시, 지난 정류장·역 이름들 (고치기에서 다시 찾음). 모르면 비움 */
        val routeId: String? = null, val city: String? = null, val stops: List<String> = emptyList(),
        /** 누를 때 예상한 타는 때·내리는 때(밀리초). 모르면 null */
        val boardMs: Long? = null, val alightMs: Long? = null)
    /** 고른 경로의 선. [ride] 는 몇 번째 탈것인지 (걷기는 -1) */
    data class Line(val kind: Kind, val ride: Int, val points: List<LatLng>)
    data class Place(val name: String, val lat: Double, val lng: Double)
    data class Fix(val lat: Double, val lng: Double, val atMs: Long)
    data class Trip(
        val id: Long, val atMs: Long, val from: String, val to: String, val meters: Int, val sec: Int,
        val rides: List<Ride>, val lines: List<Line>,
        /** 실제로 지나간 길. 신호가 끊겼거나 알림을 다시 켜면 새 토막 */
        val tracks: List<List<Fix>> = emptyList(),
        /** 직접 넣은 것, 손으로 고친 것, 도착 시각을 적은 것 */
        val hand: Boolean = false, val edited: Boolean = false, val real: Boolean = false,
        /** 직접 고른 [출발지, 경유지…, 목적지]. 길찾기에서 남긴 것은 비어 있음 */
        val places: List<Place> = emptyList(),
        /** 누를 때 예상한, 마지막에 내리는 곳에 닿을 때(밀리초). 실제와 견줌 ([TripCompare]). 1.21 까지의 기록은 null */
        val dueMs: Long? = null,
    ) {
        val trackMeters: Double get() = tracks.sumOf { t -> t.zipWithNext { a, b -> Geo.meters(a.lat, a.lng, b.lat, b.lng) }.sum() }
    }

    /** 1년치를 다 볼 수 있게 (2027-01-01 사용자 요청, 전에는 300. 웹 MAX_TRIPS 와 같음) */
    const val KEEP = 1000
    private const val SAME_MS = 30 * 60_000L
    private const val EXACT_MS = 5 * 60_000L
    /** 이보다 흐린 위치는 남기지 않음 */
    const val MAX_ACCURACY_M = 60.0
    const val MIN_STEP_M = 20.0
    /** 이만큼 신호가 없었으면 곧게 잇지 않고 새 토막 (지하 구간) */
    const val GAP_MS = 180_000L
    const val GAP_M = 300.0
    private const val MAX_FIXES = 6000
    private const val SAVE_EVERY_MS = 30_000L

    /** 떠난 때가 늦은 것부터 */
    val items = MutableStateFlow<List<Trip>>(emptyList())
    /** 마지막으로 파일에 쓰지 못했으면 true */
    val saveFailed = MutableStateFlow(false)

    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "my-trips").apply { isDaemon = true } }
    @Volatile private var dir: File? = null
    private var savedAt = 0L

    /** 앱 시작 때 한 번. 파일은 뒤에서 읽고, 그 사이 남긴 것은 그대로 둠 */
    fun init(root: File) {
        val d = File(root, "my_trips")
        dir = d
        io.execute {
            val read = d.listFiles { f -> f.name.endsWith(".tsv") }.orEmpty().mapNotNull { f -> runCatching { decode(f.readText()) }.getOrNull() }
            synchronized(this) { items.value = (items.value + read).distinctBy { it.id }.sortedByDescending { it.atMs } }
        }
    }

    private fun sig(t: Trip) = listOf(t.from, t.to) + t.rides.map { "${it.kind}|${it.no}|${it.board}|${it.alight}" }
    /**
     * 이미 남긴 같은 이동: 같은 버스·열차를 같은 곳에서 타고 내리고, 떠난 때가 걸리는 시간이나 30분 안.
     * [exact](시각을 고른 경로)면 5분 안: 앞뒤 시각의 다른 이동을 이미 남긴 것으로 보지 않게
     */
    fun findSame(list: List<Trip>, t: Trip, exact: Boolean = false): Trip? =
        list.firstOrNull { sig(it) == sig(t) && abs(it.atMs - t.atMs) < if (exact) EXACT_MS else maxOf(SAME_MS, it.sec * 1000L) }

    /** 「이 경로로 이동」을 누른 경로([key]) → 기록 번호. 오래 열어 두거나 다음 열차로 바뀌어도 남긴 것으로 보이게 */
    @Volatile private var pressed: Pair<String, Long>? = null
    /** 노선까지 견줌: 같은 정류장에서 타고 내리는 다른 버스는 다른 경로. 열차는 다음 편으로 바뀌면 번호가 달라지므로 종류(KTX…)만 */
    fun keyOf(p: TripPlan) = (listOf(p.t0, p.leaveAt) + p.legs.map { "${if (it.train) it.routeNo.takeWhile { c -> !c.isDigit() }.trim() else it.routeId + "|" + it.routeNo}|${it.boardStopId}|${it.alightStopId}|${it.boardName}|${it.alightName}" }).joinToString("\n")
    /** 이 경로로 남긴 기록. [t] 의 떠난 때는 길찾기를 한 때(시각을 골랐으면 그때) */
    fun find(list: List<Trip>, p: TripPlan, t: Trip): Trip? =
        pressed?.takeIf { it.first == keyOf(p) }?.let { k -> list.firstOrNull { it.id == k.second } } ?: findSame(list, t, p.leaveAt != null)
    fun press(p: TripPlan, t: Trip) { pressed = keyOf(p) to add(t) }

    @Synchronized
    fun add(t: Trip): Long {
        findSame(items.value, t, true)?.let { return it.id }
        var id = t.id
        while (items.value.any { it.id == id }) id++
        val all = (items.value + t.copy(id = id)).sortedByDescending { it.atMs }
        items.value = all.take(KEEP)
        save(t.copy(id = id))
        all.drop(KEEP).forEach { drop(it.id) }
        return id
    }

    /** 길 모양을 나중에 받아 선이 좋아졌으면 바꿔 둠 */
    @Synchronized
    fun refresh(id: Long, t: Trip) {
        val was = items.value.firstOrNull { it.id == id && !it.hand && !it.edited } ?: return
        // 다시 찾은 직후의 덜 자세한 선으로 되돌리지 않음
        if (t.lines.sumOf { it.points.size } > was.lines.sumOf { it.points.size }) put(was.copy(lines = t.lines, meters = t.meters), true)
    }

    /**
     * 직접 넣은 것([fresh])·고친 것을 그대로 저장하고 번호를 돌려줌 (웹 put 과 같음).
     * 남길 수 있는 만큼 꽉 차서 가장 오래된 이 기록이 밀려나면 null (전 것은 그대로)
     */
    @Synchronized
    fun store(t: Trip, fresh: Boolean): Long? {
        var id = t.id
        // 같은 시각에 떠난 다른 기록을 덮어쓰지 않게
        if (fresh) while (items.value.any { it.id == id }) id++
        // 고치는 사이 더 남은 지나간 길은 그대로
        val now = t.copy(id = id, tracks = items.value.firstOrNull { it.id == id }?.tracks ?: t.tracks)
        val all = (items.value.filterNot { it.id == id } + now).sortedByDescending { it.atMs }
        if (all.take(KEEP).none { it.id == id }) return null
        items.value = all.take(KEEP)
        save(now)
        all.drop(KEEP).forEach { drop(it.id) }
        return id
    }

    @Synchronized
    fun remove(id: Long) { items.value = items.value.filterNot { it.id == id }; drop(id) }

    /** 모두 지움 (「내 데이터 삭제」도) */
    @Synchronized
    fun clear() {
        items.value = emptyList()
        val d = dir ?: return
        io.execute { d.listFiles().orEmpty().forEach { it.delete() } }
    }

    /** 하차 알림을 켠 곳이 지금 하고 있는 이동의 내리는 곳이면 그 이동 (남긴 것이 없으면 null → 지나간 길도 남기지 않음) */
    fun going(list: List<Trip>, alight: String, now: Long): Trip? =
        list.filter { t -> !t.hand && t.rides.any { it.alight == alight } && now >= t.atMs - 60 * 60_000L && now <= t.atMs + maxOf(3 * 3600_000L, t.sec * 2000L) }.maxByOrNull { it.id }

    /** 하차 알림이 위치를 받을 때마다 (AlightService). [fresh] 면 알림을 막 켠 것이라 새 토막으로 */
    @Synchronized
    fun track(alight: String, lat: Double, lng: Double, accuracyM: Double, now: Long, fresh: Boolean): Boolean {
        if (accuracyM > MAX_ACCURACY_M) return false
        val t = going(items.value, alight, now) ?: return false
        val next = append(t.tracks, Fix(lat, lng, now), fresh, accuracyM) ?: return false
        put(t.copy(tracks = next), now - savedAt > SAVE_EVERY_MS || now < savedAt)
        if (now - savedAt > SAVE_EVERY_MS || now < savedAt) savedAt = now
        return true
    }

    /** 하차 알림이 끝남: 아직 파일에 안 쓴 것까지 */
    @Synchronized
    fun flush(alight: String, now: Long) { going(items.value, alight, now)?.takeIf { it.tracks.isNotEmpty() }?.let { save(it) } }

    /** 한 점 붙임. 조금밖에 안 움직였거나(위치 오차 [accuracyM] 안은 서 있어도 흔들림) 너무 많으면 null */
    fun append(tracks: List<List<Fix>>, f: Fix, fresh: Boolean, accuracyM: Double = 0.0): List<List<Fix>>? {
        if (tracks.sumOf { it.size } >= MAX_FIXES) return null
        val last = tracks.lastOrNull()?.lastOrNull()
        if (last == null || fresh || f.atMs < last.atMs) return tracks + listOf(listOf(f))
        val step = Geo.meters(last.lat, last.lng, f.lat, f.lng)
        if (step < maxOf(MIN_STEP_M, accuracyM)) return null
        // 오래 서 있다 다시 움직인 것은 그대로 이음 (신호가 없던 사이 멀리 갔을 때만 나눔)
        if (f.atMs - last.atMs > GAP_MS && step > GAP_M) return tracks + listOf(listOf(f))
        return tracks.dropLast(1) + listOf(tracks.last() + f)
    }

    private fun put(t: Trip, write: Boolean) {
        items.value = items.value.map { if (it.id == t.id) t else it }
        if (write) save(t)
    }

    private fun save(t: Trip) {
        val d = dir ?: return
        io.execute {
            // 그 사이 지웠으면 되살리지 않음
            if (items.value.none { it.id == t.id }) return@execute
            saveFailed.value = runCatching {
                d.mkdirs()
                val tmp = File(d, "${t.id}.tmp")
                tmp.writeText(encode(t))
                val to = File(d, "${t.id}.tsv")
                if (!tmp.renameTo(to)) { to.delete(); check(tmp.renameTo(to)) }
            }.isFailure
        }
    }

    private fun drop(id: Long) {
        val d = dir ?: return
        io.execute { File(d, "$id.tsv").delete() }
    }

    // ── 경로 → 기록 ──

    /** 지도에 그린 선: 걷는 길과 탈것마다의 길 (버스는 도로를 따라간 선, TripController.draw). [key] 는 [lineKey] */
    data class Drawn(val key: String, val walks: List<List<LatLng>>, val legs: List<List<LatLng>>)
    /** 걷는 길의 두 끝도 견줌: 같은 버스라도 떠나는 곳이 다르면 앞에 그린 걷는 선이 맞지 않음 */
    fun lineKey(p: TripPlan) = (p.legs.map { "${it.routeId}|${it.boardStopId}|${it.alightStopId}|${it.boardName}|${it.alightName}" } +
        p.walkPaths.orEmpty().filter { it.isNotEmpty() }.map { w -> listOf(w.first(), w.last()).joinToString(",") { n(it.lat) + " " + n(it.lng) } }).joinToString("\n")

    /** [fromName] 이 null 이면 내 위치에서 떠난 것: 나중에 봐도 어디였는지 알게 처음 탄 곳을 덧붙임 */
    fun of(p: TripPlan, fromName: String?, toName: String?, now: Long, drawn: Drawn? = null): Trip {
        val d = drawn?.takeIf { it.key == lineKey(p) && it.legs.size == p.legs.size }
        fun near(name: String?, stop: String?) = name?.takeIf { it != "내 위치" } ?: if (stop.isNullOrBlank()) "내 위치" else "내 위치 ($stop 근처)"
        // 찾아 두고 한참 뒤에 누르면 그때 예상한 차는 떠났을 수 있어 예상 시각을 남기지 않음
        val fresh = p.leaveAt != null || p.t0 == null || abs(now - p.t0) < 3 * 60_000L
        val clocks = if (fresh) TransitLive.clocks(p) else null
        val rides = p.legs.mapIndexed { i, it -> Ride(if (it.train) Kind.Train else if (it.subway) Kind.Subway else Kind.Bus, it.routeNo, it.boardName, it.alightName, it.meters.toInt(),
            it.liveRouteId.takeIf { _ -> !it.subway && !it.train }, null, it.pathNames, clocks?.getOrNull(i)?.first, clocks?.getOrNull(i)?.second) }
        val walks = (d?.walks ?: p.walkPaths.orEmpty()).filter { it.size >= 2 }.map { Line(Kind.Walk, -1, thin(it)) }
        val lines = p.legs.mapIndexedNotNull { i, l -> (d?.legs?.get(i) ?: l.path)?.takeIf { it.size >= 2 }?.let { Line(rides[i].kind, i, thin(it)) } }
        val at = p.leaveAt ?: now
        return Trip(at, at, near(fromName, p.legs.firstOrNull()?.boardName ?: p.origin.name), toName?.let { near(it, p.legs.lastOrNull()?.alightName) } ?: p.dest.name,
            (p.rideMeters + p.walkStartM + p.walkEndM + p.transferWalkM).toInt(), p.minutes * 60, rides, walks + lines,
            dueMs = if (fresh) (p.leaveAt ?: p.t0 ?: now) + p.minutes * 60_000L - (p.walkEndM / TripPlanner.WALK_M_PER_MIN * 60_000).toLong() else null)
    }

    /** 곧은 곳의 점을 덜어 냄 (Douglas-Peucker, 웹 thin 과 같음) */
    fun thin(pts: List<LatLng>, slackM: Double = 8.0): List<LatLng> {
        if (pts.size < 3) return pts
        val kx = 111320 * Math.cos(Math.toRadians(pts[0].lat))
        val ky = 110540.0
        val keep = BooleanArray(pts.size)
        keep[0] = true; keep[pts.lastIndex] = true
        val todo = ArrayDeque(listOf(0 to pts.lastIndex))
        while (todo.isNotEmpty()) {
            val (a, b) = todo.removeLast()
            val ax = pts[a].lng * kx; val ay = pts[a].lat * ky
            val dx = pts[b].lng * kx - ax; val dy = pts[b].lat * ky - ay
            val len2 = dx * dx + dy * dy
            var far = slackM; var at = -1
            for (i in a + 1 until b) {
                val px = pts[i].lng * kx - ax; val py = pts[i].lat * ky - ay
                val t = if (len2 > 0) ((px * dx + py * dy) / len2).coerceIn(0.0, 1.0) else 0.0
                val d = Math.hypot(px - t * dx, py - t * dy)
                if (d > far) { far = d; at = i }
            }
            if (at > 0) { keep[at] = true; todo.addLast(a to at); todo.addLast(at to b) }
        }
        return pts.filterIndexed { i, _ -> keep[i] }
    }

    // ── 저장 모양: 탭으로 나눈 줄. S 머리, R 탄 것, L 고른 경로의 선, T 지나간 길. 뒤에 붙은 칸은 없어도 읽힘 ──

    private fun clean(t: String) = t.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ')
    private const val SEP = "\u001F"
    private fun n(v: Double) = String.format(java.util.Locale.US, "%.5f", v)

    fun encode(t: Trip): String = buildString {
        append(listOf("S", t.id, t.atMs, clean(t.from), clean(t.to), t.meters, t.sec, listOfNotNull("h".takeIf { t.hand }, "e".takeIf { t.edited }, "r".takeIf { t.real }).joinToString(""), t.dueMs ?: "").joinToString("\t")).append('\n')
        t.places.forEach { append("P\t${clean(it.name)}\t${n(it.lat)}\t${n(it.lng)}\n") }
        t.rides.forEach { append(listOf("R", it.kind.name, clean(it.no), clean(it.board), clean(it.alight), it.meters, it.routeId.orEmpty(), it.city.orEmpty(), it.stops.joinToString(SEP) { s -> clean(s) }, it.boardMs ?: "", it.alightMs ?: "").joinToString("\t")).append('\n') }
        t.lines.forEach { l -> append("L\t${l.kind.name}\t${l.ride}\t").append(l.points.joinToString(" ") { "${n(it.lat)},${n(it.lng)}" }).append('\n') }
        t.tracks.forEach { s -> append("T\t").append(s.joinToString(" ") { "${n(it.lat)},${n(it.lng)},${it.atMs}" }).append('\n') }
    }

    /** [encode] 의 반대. 머리 줄이 깨졌으면 null, 다른 깨진 줄은 건너뜀 */
    fun decode(text: String): Trip? {
        val rows = text.lines().filter { it.isNotBlank() }.map { it.split('\t') }
        val h = rows.firstOrNull()?.takeIf { it.size >= 7 && it[0] == "S" } ?: return null
        fun kind(s: String) = Kind.entries.firstOrNull { it.name == s }
        fun nums(s: String, size: Int) = s.split(' ').mapNotNull { p -> p.split(',').takeIf { it.size == size } }
        return Trip(
            h[1].toLongOrNull() ?: return null, h[2].toLongOrNull() ?: return null, h[3], h[4], h[5].toIntOrNull() ?: 0, h[6].toIntOrNull() ?: 0,
            rows.filter { it[0] == "R" && it.size >= 6 }.mapNotNull { r ->
                fun opt(i: Int) = r.getOrNull(i)?.ifEmpty { null }
                kind(r[1])?.let { Ride(it, r[2], r[3], r[4], r[5].toIntOrNull() ?: 0, opt(6), opt(7), opt(8)?.split(SEP).orEmpty(), opt(9)?.toLongOrNull(), opt(10)?.toLongOrNull()) }
            },
            rows.filter { it[0] == "L" && it.size == 4 }.mapNotNull { r ->
                val pts = nums(r[3], 2).mapNotNull { (a, b) -> LatLng(a.toDoubleOrNull() ?: return@mapNotNull null, b.toDoubleOrNull() ?: return@mapNotNull null) }
                kind(r[1])?.takeIf { pts.size >= 2 }?.let { Line(it, r[2].toIntOrNull() ?: -1, pts) }
            },
            rows.filter { it[0] == "T" && it.size == 2 }.map { r ->
                nums(r[1], 3).mapNotNull { (a, b, c) -> Fix(a.toDoubleOrNull() ?: return@mapNotNull null, b.toDoubleOrNull() ?: return@mapNotNull null, c.toLongOrNull() ?: return@mapNotNull null) }
            }.filter { it.isNotEmpty() },
            hand = 'h' in h.getOrElse(7) { "" }, edited = 'e' in h.getOrElse(7) { "" }, real = 'r' in h.getOrElse(7) { "" },
            places = rows.filter { it[0] == "P" && it.size == 4 }.mapNotNull { r -> Place(r[1], r[2].toDoubleOrNull() ?: return@mapNotNull null, r[3].toDoubleOrNull() ?: return@mapNotNull null) },
            dueMs = h.getOrNull(8)?.toLongOrNull(),
        )
    }

    // ── 직접 넣기·고치기 (TripEdit.kt, 웹 mytrips.js 와 같은 규칙) ──

    /** 예상한 타고 내리는 때를 뺌: 직접 넣는 이동은 고른 뒤에 출발 시각을 바꿀 수 있어 맞지 않음 (웹도 같음) */
    fun untimed(t: Trip) = t.copy(rides = t.rides.map { it.copy(boardMs = null, alightMs = null) }, dueMs = null)

    /** 탄 것 하나와 그 선 (모르면 null) */
    data class Leg(val ride: Ride, val line: List<LatLng>?)
    fun legs(t: Trip): List<Leg> = t.rides.mapIndexed { i, r -> Leg(r, t.lines.firstOrNull { it.ride == i }?.points) }

    /** 탄 것이 바뀐 기록: 걷는 선은 맞지 않게 되므로 빼고, 거리는 탄 거리의 합. 처음 탄 곳·마지막에 내린 곳이 그대로면 출발지·도착지 이름도 그대로 */
    fun withRides(t: Trip, legs: List<Leg>): Trip {
        val a = legs.first().ride.board; val z = legs.last().ride.alight
        val was = t.rides.firstOrNull(); val end = t.rides.lastOrNull()
        // 길찾기가 남긴 지하철역 이름은 "시청(2호선)" 이라 노선 이름을 떼고 견줌
        fun same(x: Ride?, y: Ride, n: (Ride) -> String) = x != null && (n(x) == n(y) || (x.kind == Kind.Subway && y.kind == Kind.Subway && StationName.norm(n(x)) == StationName.norm(n(y))))
        // 타고 내린 곳은 그대로고 노선만 바꿨으면 걷는 길도 그대로 맞음 (웹과 같음)
        if (legs.size == t.rides.size && legs.indices.all { same(t.rides[it], legs[it].ride, Ride::board) && same(t.rides[it], legs[it].ride, Ride::alight) }) {
            val walks = t.lines.filter { it.kind == Kind.Walk }
            return t.copy(meters = (t.meters + legs.sumOf { it.ride.meters } - t.rides.sumOf { it.meters }).coerceAtLeast(0), rides = legs.map { it.ride },
                lines = walks + legs.mapIndexedNotNull { i, l -> l.line?.takeIf { it.size >= 2 }?.let { Line(l.ride.kind, i, it) } })
        }
        return t.copy(
            meters = legs.sumOf { it.ride.meters }, from = if (same(was, legs.first().ride, Ride::board)) t.from else a, to = if (same(end, legs.last().ride, Ride::alight)) t.to else z,
            rides = legs.map { it.ride }, lines = legs.mapIndexedNotNull { i, l -> l.line?.takeIf { it.size >= 2 }?.let { Line(l.ride.kind, i, it) } },
        )
    }

    /** 갈아탄 곳 한 줄: 같은 정류장이면 이름만, 걸어서 옮겼으면 두 곳 */
    fun transferText(a: Ride, b: Ride): String {
        fun bare(s: String) = s.replace(Regex("\\(.*?\\)"), "").trim()
        return if (bare(a.alight) == bare(b.board)) "환승 · ${b.board}" else "환승 · ${a.alight} → ${b.board}"
    }
    /** 지도에서 탈 때마다 보일 글: "1. 79 · 전북대학교" */
    fun rideLabel(rides: List<Ride>, i: Int) = (if (rides.size > 1) "${i + 1}. " else "") + rides[i].no.ifBlank { rides[i].kind.label } + " · " + rides[i].board

    private val KST = java.time.ZoneId.of("Asia/Seoul")
    fun whenOf(day: java.time.LocalDate, minute: Int): Long = day.atStartOfDay(KST).toInstant().toEpochMilli() + minute * 60_000L
    /** 걸린 초. 도착이 출발보다 이르면 자정을 넘긴 것 */
    fun spentSec(at: Long, day: java.time.LocalDate, arriveMinute: Int): Int {
        val from = at - at % 60_000
        val e = whenOf(day, arriveMinute)
        return ((if (e < from) e + 86_400_000L else e) - from).toInt() / 1000
    }

    /** 기점으로 되돌아오는 순환 노선 (첫 정류장과 마지막 정류장이 같은 곳) */
    fun isLoop(s: List<RouteStop>): Boolean {
        if (s.size < 4) return false
        val a = s.first(); val b = s.last()
        return a.nodeId == b.nodeId || (a.name == b.name && metersOf(a, b) < 200)
    }
    private fun metersOf(a: RouteStop, b: RouteStop) = if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) 1e9 else Geo.meters(a.lat!!, a.lng!!, b.lat!!, b.lng!!)
    /** 탄 정류장 [i] 부터 내린 정류장 [j] 까지의 자리들. 순환 노선은 종점을 지나 이어 타도 됨. 갈 수 없으면 null */
    fun cut(s: List<RouteStop>, i: Int, j: Int): List<Int>? = when {
        i == j || i !in s.indices || j !in s.indices -> null
        j > i -> (i..j).toList()
        isLoop(s) -> ((i..s.lastIndex).toList() + (1..j).toList()).takeIf { it.size > 1 }   // 종점에서 기점은 같은 곳
        else -> null
    }
    private fun bestCut(s: List<RouteStop>, isA: (RouteStop) -> Boolean, isB: (RouteStop) -> Boolean, cost: (List<Int>) -> Int): Pair<Int, Int>? {
        val js = s.indices.filter { isB(s[it]) }
        return s.indices.filter { isA(s[it]) }.flatMap { i -> js.mapNotNull { j -> cut(s, i, j)?.let { Triple(i, j, cost(it) + if (j < i) 0.5 else 0.0) } } }.minByOrNull { it.third }?.let { it.first to it.second }
    }
    /** 전에 고른 구간을 다시 찾음: 정류장 이름 차례가 같은 곳, 없으면 정류장 수가 가장 비슷한 곳 */
    fun findCut(s: List<RouteStop>, names: List<String>): Pair<Int, Int>? =
        bestCut(s, { it.name == names.first() }, { it.name == names.last() }) { c -> if (c.map { s[it].name } == names) -1 else abs(c.size - names.size) }
    /** 다른 노선에서 같은 구간: 같은 정류장이 있으면 그것, 없으면 60m 안(길 건너일 수 있음). 가장 짧은 것 */
    fun sameCut(s: List<RouteStop>, a: RouteStop, b: RouteStop): Pair<Int, Int>? {
        fun same(x: RouteStop, y: RouteStop) = TagoIds.legacy(x.nodeId) == TagoIds.legacy(y.nodeId)
        fun pick(y: RouteStop): (RouteStop) -> Boolean = if (s.any { same(it, y) }) { x -> same(x, y) } else { x -> metersOf(x, y) < 60 }
        return bestCut(s, pick(a), pick(b)) { it.size }
    }
    /** 정류장마다 어느 쪽으로 가는 길인지: 회차까지는 회차하는 곳, 그 뒤는 종점 이름 */
    fun headings(s: List<RouteStop>): List<String> {
        val out = ArrayList<String>()
        for (i in 1..s.size) {
            val turn = i < s.size && !s[i].upDown.isNullOrBlank() && !s[i - 1].upDown.isNullOrBlank() && s[i].upDown != s[i - 1].upDown
            if (i == s.size || turn) while (out.size < i) out += s[i - 1].name
        }
        return out
    }

    // ── 화면에 쓰는 셈 (웹 summary 와 같음) ──

    data class Sum(val count: Int, val meters: Long, val sec: Long, val kinds: List<Pair<Kind, Long>>)

    /** 횟수·거리·시간. 아직 떠나지 않은 것(예정)은 세지 않음 */
    fun summary(list: List<Trip>, now: Long): Sum {
        val went = list.filter { it.atMs <= now }
        val kinds = went.flatMap { it.rides }.groupBy { it.kind }.mapValues { (_, r) -> r.sumOf { it.meters.toLong() } }
        return Sum(went.size, went.sumOf { it.meters.toLong() }, went.sumOf { it.sec.toLong() }, kinds.toList().filter { it.second > 0 }.sortedByDescending { it.second })
    }
}
