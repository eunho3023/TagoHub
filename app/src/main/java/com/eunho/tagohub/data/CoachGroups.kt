package com.eunho.tagohub.data

/**
 * 고속버스 터미널은 노선마다 번호가 다름 (전주 5개, 동대구 7개, 센트럴시티 2개 …). 같은 이름을 한 곳으로 묶고,
 * 물을 때는 그 번호들을 모두 물음 (웹 site/js/coachweekday.js groupTerminals·codePairs·mergeTrips 와 같음).
 * 묶지 않으면 앱에서 어느 "전주"를 골랐느냐에 따라 센트럴시티가 안 나왔음 (2026-12-27 가상 폰 확인)
 */
object CoachGroups {
    const val MAX_PAIRS = 30

    /** 고속(NAEK)과 시외는 섞지 않음 */
    private fun key(p: Place) = p.name.trim() + "|" + p.id.take(4)

    /** 같은 이름은 한 줄만 (처음 나온 번호로) */
    fun merge(list: List<Place>): List<Place> = list.distinctBy(::key)

    /** [id] 와 같은 터미널의 번호 모두, [id] 가 맨 앞. 목록에 없으면 그 번호 하나 */
    fun ids(list: List<Place>, id: String): List<String> {
        val me = list.firstOrNull { it.id == id } ?: return listOf(id)
        return (listOf(id) + list.filter { key(it) == key(me) }.map { it.id }).distinct()
    }

    /** [ids] 가운데 하나라도 든 묶음의 번호 모두 */
    fun expand(list: List<Place>, ids: Set<String>): Set<String> {
        val keys = list.filter { it.id in ids }.map(::key).toSet()
        return list.filter { key(it) in keys }.map { it.id }.toSet()
    }

    /** 터미널이 아닌 줄("전주(602)_수수료", "통합단말")은 뺌 */
    fun real(p: Place): Boolean = "수수료" !in p.name && p.name != "통합단말"

    fun pairs(dep: List<String>, arr: List<String>, max: Int = MAX_PAIRS): List<Pair<String, String>> =
        dep.flatMap { d -> arr.map { d to it } }.filter { it.first != it.second }.take(max)

    /** 번호 짝마다 받은 편을 합침: 같은 출발 시각·등급은 하나 (요금·도착 시각이 있는 것을 남김), 출발 순 */
    fun mergeTrips(lists: List<List<Trip>>): List<Trip> {
        val by = LinkedHashMap<Any, Trip>()
        for (t in lists.flatten()) {
            val k: Any = t.dep?.let { it to t.kind } ?: t
            val have = by[k]
            if (have == null || (have.prices.isEmpty() && t.prices.isNotEmpty()) || (have.arr == null && t.arr != null)) by[k] = t
        }
        return by.values.sortedBy { it.dep ?: java.time.LocalDateTime.MAX }
    }
}
