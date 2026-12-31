package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

/**
 * 지도 위 달리는 차 아래에 보이는 글: 관리자가 웹에서 시각을 정해 예약한 문구(서버 /w/phrases)와 처음부터 든 새해 글 (웹 vehicle3d.js 와 같음).
 * 화면 스레드에서만 씀
 */
object VehiclePhrases {
    data class Phrase(val id: Int, val start: Long, val end: Long, val target: String, val texts: List<String>)

    val WISHES = listOf(
        "새해 복 많이 받으세요", "올해도 응원할게요", "당신의 하루가 빛나길", "천천히 가도 괜찮아요", "2027년도 잘 부탁해요", "오늘도 수고했어요",
        "좋은 일이 오고 있어요", "건강이 최고예요", "잘하고 있어요", "웃는 날이 더 많기를", "꿈꾸던 일 이루세요", "당신은 소중한 사람",
        "새 출발을 응원해요", "행복이 곧 도착해요", "걱정은 내려놓고 가요", "작은 걸음도 앞으로", "가족 모두 건강하세요", "포기하지 않은 당신, 멋져요",
        "따뜻한 한 해 되세요", "오늘이 가장 좋은 날", "하는 일마다 술술", "당신 편이 여기 있어요", "늦어도 꽃은 피어요", "올해는 더 행복하기",
        "안전하게 모실게요", "힘내요, 할 수 있어요", "고마운 마음 전해요", "쉬어 가도 좋아요", "소원 꼭 이루세요", "내일은 더 좋을 거예요",
        "함께라서 든든해요", "새해엔 좋은 소식만", "당신의 길을 믿어요", "웃으면 복이 와요", "지금 그대로 충분해요", "시작이 반이에요",
        "행운이 함께 타요", "오늘도 좋은 여행을", "마음까지 따뜻하게", "2027년, 당신의 해",
    )
    /** 2027년 1월 1일 0시(한국 시각)부터 그날 하루 */
    val NEW_YEAR = Phrase(0, 1_798_729_200_000L, 1_798_815_600_000L, "all", WISHES)

    private var plans = listOf(NEW_YEAR)
    fun set(list: List<Phrase>) { plans = listOf(NEW_YEAR) + list }

    /** 서버 답. 목록이 아니면 null (있던 것 그대로), 틀린 줄만 버림 */
    fun parse(text: String): List<Phrase>? {
        val list = runCatching { MiniJson.parse(text) }.getOrNull() as? List<*> ?: return null
        return list.mapNotNull { r ->
            val m = r as? Map<*, *> ?: return@mapNotNull null
            fun num(k: String) = m[k]?.toString()?.toDoubleOrNull()?.toLong()
            val id = num("id")?.toInt() ?: return@mapNotNull null
            val start = num("start") ?: return@mapNotNull null
            val end = num("end") ?: return@mapNotNull null
            val texts = (m["texts"] as? List<*>).orEmpty().mapNotNull { it?.toString()?.trim()?.takeIf(String::isNotEmpty) }
            if (id <= 0 || end <= start || texts.isEmpty()) null else Phrase(id, start, end, m["target"]?.toString() ?: "all", texts)
        }
    }

    /** 지금 [kind] 차에 나올 것: 관리자 것 먼저, 겹치면 늦게 시작한 것 */
    fun now(kind: VehicleKind, at: Long = System.currentTimeMillis()): Phrase? {
        val name = when (kind) { VehicleKind.Bus -> "bus"; VehicleKind.Metro -> "metro"; VehicleKind.Rail -> "rail" }
        var best: Phrase? = null
        for (p in plans) if (at >= p.start && at < p.end && (p.target == "all" || p.target == name)) {
            val b = best
            if (b == null || (b.id == 0 && p.id > 0) || ((b.id == 0) == (p.id == 0) && (p.start > b.start || (p.start == b.start && p.id > b.id)))) best = p
        }
        return best
    }

    private val turn = HashMap<String, Int>()
    /** 차 [id] 의 글: 처음 본 차례대로 나눠 줘서 서로 다르고, 같은 차는 그대로. 지금 나올 것이 없으면 null */
    fun textFor(id: String, kind: VehicleKind, at: Long = System.currentTimeMillis()): String? {
        val p = now(kind, at) ?: return null
        return p.texts[turn.getOrPut(id) { turn.size } % p.texts.size]
    }
}
