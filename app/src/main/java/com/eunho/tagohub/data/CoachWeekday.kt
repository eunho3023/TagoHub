package com.eunho.tagohub.data

import java.time.LocalDate

/**
 * 고속·시외버스 평일 기준 시간표 (assets/coach_weekday.tsv, pipeline/build_coach_weekday.py 가
 * 한국교통연구원 국가교통DB 대중교통 GTFS 2025년 3월 평일 자료에서 만듦). 웹 site/js/coachweekday.js 와 같은 규칙.
 *
 * 국토교통부 API 가 0편일 때만 쓴다 (시외는 당일만, 고속은 3일만 주고, 전주시외 출발편처럼 빠진 터미널도 있음).
 *   V  202503
 *   M  터미널ID  정류장번호,…
 *   T  노선 이름  정류장번호@출발분@도착분;…   (분은 0시부터, 자정 넘으면 1440 이상)
 *   S  정류장번호  위도,경도  R   (중간에 서는 정류장, R 은 고속도로 휴게소)
 *   L  터미널ID  터미널ID,…      (이 표보다 나중에 생긴 노선: 시각은 국토교통부 API 에만 있고 여기엔 이어진다는 것만. 양쪽 방향)
 */
object CoachWeekday {
    const val SOURCE = "국가교통DB 2025년 3월 평일"
    const val KIND = "평일 기준"

    /** 평일 기준표를 보여 줄 때 목록 위 안내 (웹 coachweekday.js weekdayNote 와 같음). [failed]: 국토교통부 시간표를 못 받음 */
    fun notice(date: LocalDate, today: LocalDate, suburb: Boolean, failed: Boolean): String {
        val later = date.isAfter(today)
        val why = if (failed) "국토교통부 시간표를 받지 못해" else if (later && suburb) "시외버스는 당일 시간표만 공개돼서" else if (later) "국토교통부 시간표에서 이 날 편을 찾지 못해" else "국토교통부 시간표에 오늘 편이 없어"
        val day = Holidays.scheduleDay(date).value
        return "$why $SOURCE 시간표를 보여 드려요. 오래된 자료라 지금은 없어지거나 바뀐 편이 있을 수 있어요. " +
            (if (day > 5) "이 날은 ${if (day == 6) "토요일" else "일요일·공휴일"}이라 평일과 더 많이 다를 수 있어요. " else "") + "타기 전에 터미널에 꼭 확인하세요."
    }

    /**
     * 국토교통부에도 평일 기준표에도 편이 없을 때의 말. [ahead]: 며칠 뒤인지. 국토교통부는 시외는 당일만, 고속은 3일 안팎만 줌
     * (웹 coachweekday.js emptyNote 와 같음)
     */
    fun emptyNote(dep: String, arr: String, ahead: Int, suburb: Boolean): String =
        if (ahead > (if (suburb) 0 else 3)) "$dep → $arr 이 날 시간표는 아직 공개되지 않았어요. 터미널에 확인하세요."
        else "$dep → $arr 공개된 시간표에서 버스를 찾지 못했어요. 터미널에 확인하세요."

    data class Spot(val at: LatLng, val rest: Boolean)
    data class Db(val term: Map<String, Set<Int>>, val trips: List<Pair<String, String>>, val spots: Map<Int, Spot> = emptyMap(), val links: Map<String, Set<String>> = emptyMap())
    data class Run(val depMin: Int, val arrMin: Int?, val route: String)

    fun parse(text: String): Db {
        val term = HashMap<String, Set<Int>>()
        val trips = ArrayList<Pair<String, String>>()
        val spots = HashMap<Int, Spot>()
        val links = HashMap<String, Set<String>>()
        text.lineSequence().forEach { line ->
            val f = line.split('\t')
            when {
                f[0] == "M" && f.size >= 3 -> term[f[1]] = f[2].split(',').mapNotNull { it.toIntOrNull() }.toSet()
                f[0] == "T" && f.size >= 3 -> trips += f[1] to f[2]
                f[0] == "L" && f.size >= 3 -> f[2].trim().split(',').forEach { b ->
                    links[f[1]] = links[f[1]].orEmpty() + b
                    links[b] = links[b].orEmpty() + f[1]
                }
                f[0] == "S" && f.size >= 3 -> {
                    val p = f[2].split(',').mapNotNull { it.toDoubleOrNull() }
                    val n = f[1].toIntOrNull()
                    if (n != null && p.size == 2) spots[n] = Spot(LatLng(p[0], p[1]), f.getOrNull(3)?.trim() == "R")
                }
            }
        }
        return Db(term, trips, spots, links)
    }

    /**
     * 출발 → 도착 버스가 사이에 서는 곳, 차례로. 편마다 다르면 가장 많은 편이 서는 차례 (웹 coachweekday.js weekdayVias 와 같음,
     * 전주→센트럴시티는 호남제일문을 거침, 사용자 보고 2026-12-27)
     */
    fun vias(db: Db, depIds: Collection<String>, arrIds: Collection<String>): List<Spot> {
        val a = depIds.flatMap { db.term[it].orEmpty() }.toSet()
        val b = arrIds.flatMap { db.term[it].orEmpty() }.toSet()
        if (a.isEmpty() || b.isEmpty() || db.spots.isEmpty()) return emptyList()
        val count = LinkedHashMap<List<Int>, Int>()
        for ((_, legs) in db.trips) {
            val s = legs.split(';').map { it.substringBefore('@').toInt() }
            val i = s.indexOfFirst { it in a }
            if (i < 0) continue
            val j = (i + 1 until s.size).firstOrNull { s[it] in b } ?: continue
            count.merge(s.subList(i + 1, j).toList(), 1, Int::plus)
        }
        return count.maxByOrNull { it.value }?.key.orEmpty().mapNotNull { db.spots[it] }
    }

    /** [depIds] 에서 타고 갈 수 있는 터미널 번호들. 표에 없는 터미널이면 null (웹 coachweekday.js reachable 과 같음) */
    fun reachable(db: Db, depIds: List<String>): Set<String>? {
        val a = depIds.flatMap { db.term[it].orEmpty() }.toSet()
        val linked = depIds.flatMap { db.links[it].orEmpty() }.toSet()
        if (a.isEmpty()) return linked.ifEmpty { null }
        val stops = HashSet<Int>()
        for ((_, legs) in db.trips) {
            val s = legs.split(';').map { it.substringBefore('@').toInt() }
            val i = s.indexOfFirst { it in a }
            if (i >= 0) stops += s.subList(i + 1, s.size)
        }
        return db.term.filter { (id, t) -> id !in depIds && t.any { it in stops } }.keys + linked
    }

    /** 이 터미널에 서는 편이 표에 하나도 없는지: 국토교통부에도 0편이면 다니는지 알 수 없는 곳 (웹 coachweekday.js noTimetable 과 같음) */
    fun noTimetable(db: Db, ids: Collection<String>): Boolean {
        if (ids.any { it in db.links }) return false
        val set = ids.flatMap { db.term[it].orEmpty() }.toSet()
        return set.isEmpty() || db.trips.none { (_, legs) -> legs.split(';').any { it.substringBefore('@').toInt() in set } }
    }

    /** 출발 터미널에서 타서 도착 터미널에서 내리는 편, 출발 순 */
    fun runs(db: Db, depId: String, arrId: String): List<Run> = runs(db, listOf(depId), listOf(arrId))

    fun runs(db: Db, depIds: List<String>, arrIds: List<String>): List<Run> {
        val a = depIds.flatMap { db.term[it].orEmpty() }.toSet()
        val b = arrIds.flatMap { db.term[it].orEmpty() }.toSet()
        if (a.isEmpty() || b.isEmpty()) return emptyList()
        val seen = HashSet<String>()
        val out = ArrayList<Run>()
        for ((name, legsText) in db.trips) {
            val legs = legsText.split(';').map { leg -> leg.split('@').map { it.toInt() } }
            val i = legs.indexOfFirst { it[0] in a }
            if (i < 0) continue
            val j = (i + 1 until legs.size).firstOrNull { legs[it][0] in b } ?: continue
            var d = legs[i][1]
            var r = legs[j][2]
            if (d >= 1440) { d -= 1440; r -= 1440 }
            val arr = r.takeIf { it >= d }
            if (seen.add("$d|$arr")) out += Run(d, arr, name)
        }
        return out.sortedWith(compareBy<Run> { it.depMin }.thenBy { it.arrMin ?: Int.MAX_VALUE })
    }

    fun trips(db: Db, depIds: List<String>, arrIds: List<String>, depName: String, arrName: String, date: LocalDate, banner: String? = null, missed: Boolean = false): List<Trip> =
        runs(db, depIds, arrIds).map { r ->
            val start = date.atStartOfDay()
            Trip(
                kind = KIND, number = null, depName = depName, arrName = arrName,
                dep = start.plusMinutes(r.depMin.toLong()), arr = r.arrMin?.let { start.plusMinutes(it.toLong()) },
                prices = emptyList(), depId = depIds.first(), arrId = arrIds.first(),
                note = "${r.route} · 평일 시간표라 실제와 다를 수 있어요", banner = banner, missed = missed,
            )
        }

    @Volatile private var cache: Pair<String, Db>? = null

    /** 앱 파일(또는 DB 판)에서 읽어 둔 것. 없으면 null */
    fun db(): Db? {
        val stamp = AssetText.stamp(FILE)
        cache?.takeIf { it.first == stamp }?.let { return it.second }
        val text = AssetText.read(FILE) ?: return null
        return parse(text).also { cache = stamp to it }
    }

    const val FILE = "coach_weekday.tsv"
}
