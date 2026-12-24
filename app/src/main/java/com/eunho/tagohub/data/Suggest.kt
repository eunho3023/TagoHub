package com.eunho.tagohub.data

import kotlin.math.max
import kotlin.math.min

/**
 * 찾는 말이 없을 때 비슷한 이름 추천: 영어 자판으로 친 한글("rkdska" → "강남"), 한두 글자 틀린 이름("강남억" → "강남역").
 * 웹 site/js/suggest.js 와 같은 규칙. 모두 휴대폰 안에서 (검색어를 보내지 않음)
 */
object Suggest {
    private const val CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
    private const val JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
    private const val JONG = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"
    private val SPLIT = mapOf('ㅘ' to "ㅗㅏ", 'ㅙ' to "ㅗㅐ", 'ㅚ' to "ㅗㅣ", 'ㅝ' to "ㅜㅓ", 'ㅞ' to "ㅜㅔ", 'ㅟ' to "ㅜㅣ", 'ㅢ' to "ㅡㅣ",
        'ㄳ' to "ㄱㅅ", 'ㄵ' to "ㄴㅈ", 'ㄶ' to "ㄴㅎ", 'ㄺ' to "ㄹㄱ", 'ㄻ' to "ㄹㅁ", 'ㄼ' to "ㄹㅂ", 'ㄽ' to "ㄹㅅ", 'ㄾ' to "ㄹㅌ", 'ㄿ' to "ㄹㅍ", 'ㅀ' to "ㄹㅎ", 'ㅄ' to "ㅂㅅ")
    private val JOIN = SPLIT.entries.associate { (k, v) -> v to k }
    private const val KEYS = "rRseEfaqQtTdwWczxvgkoiOjpuPhynbml"
    private const val LETTERS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎㅏㅐㅑㅒㅓㅔㅕㅖㅗㅛㅜㅠㅡㅣ"
    private val KEY = KEYS.indices.associate { KEYS[it] to LETTERS[it] }

    /** 영어 자판으로 친 글자를 한글로. 두 글자 넘게 모두 온전한 한글 글자가 될 때만 (영어 이름은 그대로 두게 null) */
    fun toKorean(query: String): String? {
        val q = query.trim()
        if (!Regex("[A-Za-z ]{4,}").matches(q)) return null
        val words = (if (q == q.uppercase()) q.lowercase() else q).split(Regex(" +")).map { word(it) ?: return null }   // 대문자 잠금이면 쌍자음이 아님
        return if (words.sumOf { it.length } < 2) null else words.joinToString(" ")
    }

    private fun word(w: String): String? {
        val js = w.map { KEY[it] ?: KEY[it.lowercaseChar()] ?: return null }
        fun vowel(i: Int) = i < js.size && js[i] in JUNG
        fun free(i: Int) = i < js.size && !vowel(i) && !vowel(i + 1)   // 다음 글자의 첫소리가 아님
        val out = StringBuilder()
        var i = 0
        while (i < js.size) {
            val c = CHO.indexOf(js[i])
            if (c < 0 || !vowel(i + 1)) return null
            var v = js[i + 1]
            i += 2
            if (vowel(i)) JOIN["$v${js[i]}"]?.let { v = it; i++ }
            var t: Char? = null
            if (free(i) && js[i] in JONG) {
                t = js[i++]
                if (free(i)) JOIN["$t${js[i]}"]?.let { t = it; i++ }
            }
            out.append((0xAC00 + (c * 21 + JUNG.indexOf(v)) * 28 + (t?.let { JONG.indexOf(it) } ?: 0)).toChar())
        }
        return out.toString()
    }

    /** 낱자로 풀기 (빈칸 빼고, 겹모음·겹받침도 하나씩): 한 글자를 잘못 치면 낱자 하나만 다름 */
    fun jamo(s: String): String = buildString {
        for (ch in s.lowercase()) {
            if (ch.isWhitespace()) continue
            val n = ch.code - 0xAC00
            if (n !in 0 until 11172) { append(SPLIT[ch] ?: ch); continue }
            append(CHO[n / 588])
            val v = JUNG[n % 588 / 28]; append(SPLIT[v] ?: v)
            if (n % 28 > 0) { val t = JONG[n % 28]; append(SPLIT[t] ?: t) }
        }
    }

    /** a 를 b 로 (또는 b 의 앞부분으로, prefix) 바꾸는 데 고칠 낱자 수. max 를 넘으면 max + 1 */
    fun distance(a: String, b: String, limit: Int, prefix: Boolean = false): Int {
        if (a.length - b.length > limit || (!prefix && b.length - a.length > limit)) return limit + 1
        val n = min(b.length, a.length + limit)
        var row = IntArray(n + 1) { it }
        for (i in 1..a.length) {
            val next = IntArray(n + 1); next[0] = i
            var low = i
            for (j in 1..n) {
                next[j] = min(min(row[j] + 1, next[j - 1] + 1), row[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
                if (next[j] < low) low = next[j]
            }
            if (low > limit) return limit + 1
            row = next
        }
        return min(limit + 1, if (prefix) row.min() else row[n])
    }

    /**
     * 비슷한 이름을 권할 만큼 결과가 시원찮은지: 역·정류장·노선([others])이 없고 장소도 세 곳 이하인데 이름이 꼭 맞는 곳이 없음.
     * "전주욕"(전주역)에 「전주욕실타일」 하나가 잡혀 추천이 안 나오던 것 (2026-12-24)
     */
    fun weak(query: String, places: List<String>, others: Int = 0): Boolean {
        fun bare(s: String) = s.filterNot { it.isWhitespace() }.lowercase()
        return others == 0 && places.size <= 3 && places.none { bare(it) == bare(query) }
    }

    /** 아무것도 못 찾았을 때 */
    const val TIP = "이름을 짧게 줄이거나, 정류장 번호·버스 번호·도로명 주소로도 찾아보세요."

    /** 이름들 중 검색어와 비슷한 것 (많아야 n개): 낱자 5개까지는 하나, 더 길면 둘까지 틀린 것. 이미 든 이름(부분 일치)은 뺌 */
    fun similar(query: String, names: Iterable<String>, n: Int = 4): List<String> {
        val q = jamo(query)
        if (q.length < 4) return emptyList()
        val limit = if (q.length <= 5) 1 else 2
        val plain = query.filterNot { it.isWhitespace() }.lowercase()
        val out = ArrayList<Pair<String, Int>>()
        for (name in names.toSet()) {
            if (name.isEmpty() || name.filterNot { it.isWhitespace() }.lowercase().contains(plain)) continue
            val j = jamo(name)
            val whole = distance(q, j, limit)
            // 통째로 비슷한 것 먼저, 그다음 앞부분이 비슷한 긴 이름 (반 점씩이라 두 배로)
            val d = if (whole <= limit) whole * 2 else distance(q, j, limit, true) * 2 + 1
            if (d < (limit + 1) * 2) out += name to d
        }
        return out.sortedWith(compareBy({ it.second }, { it.first.length }, { it.first })).take(max(0, n)).map { it.first }
    }
}
