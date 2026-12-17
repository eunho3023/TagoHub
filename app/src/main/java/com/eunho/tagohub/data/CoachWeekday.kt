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
 */
object CoachWeekday {
    const val SOURCE = "국가교통DB 2025년 3월 평일"
    const val KIND = "평일 기준"

    data class Db(val term: Map<String, Set<Int>>, val trips: List<Pair<String, String>>)
    data class Run(val depMin: Int, val arrMin: Int?, val route: String)

    fun parse(text: String): Db {
        val term = HashMap<String, Set<Int>>()
        val trips = ArrayList<Pair<String, String>>()
        text.lineSequence().forEach { line ->
            val f = line.split('\t')
            when {
                f[0] == "M" && f.size >= 3 -> term[f[1]] = f[2].split(',').mapNotNull { it.toIntOrNull() }.toSet()
                f[0] == "T" && f.size >= 3 -> trips += f[1] to f[2]
            }
        }
        return Db(term, trips)
    }

    /** 출발 터미널에서 타서 도착 터미널에서 내리는 편, 출발 순 */
    fun runs(db: Db, depId: String, arrId: String): List<Run> {
        val a = db.term[depId] ?: return emptyList()
        val b = db.term[arrId] ?: return emptyList()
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

    fun trips(db: Db, depId: String, arrId: String, depName: String, arrName: String, date: LocalDate): List<Trip> =
        runs(db, depId, arrId).map { r ->
            val start = date.atStartOfDay()
            Trip(
                kind = KIND, number = null, depName = depName, arrName = arrName,
                dep = start.plusMinutes(r.depMin.toLong()), arr = r.arrMin?.let { start.plusMinutes(it.toLong()) },
                prices = emptyList(), depId = depId, arrId = arrId,
                note = "$SOURCE 시간표 · ${r.route} · 도착은 대략이고 실제와 다를 수 있어요",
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
