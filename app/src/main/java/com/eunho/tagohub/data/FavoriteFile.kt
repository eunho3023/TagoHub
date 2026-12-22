package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

/**
 * 즐겨찾기·집·회사·학교를 파일로 내보내고 가져오기. 웹 site/js/sync.js exportText·importText 와 같은 파일 (2026-12-22).
 * {"format":"tabolkka-favorites","version":1,"fields":{"bus__favorites":"…", "bus__saved_home":"…"}} — 칸 이름과 글은 계정 문서와 같음
 */
object FavoriteFile {
    private const val FORMAT = "tabolkka-favorites"
    private val FAVORITES = CloudSyncSpec.field("bus", "favorites")
    val HOME_KEYS = listOf("saved_home", "saved_work", "saved_school")
    /** 이보다 큰 파일은 우리 것이 아님 */
    const val MAX_BYTES = 1_000_000

    /** [homes]: 저장 이름(saved_home …) → 저장된 글 */
    fun export(favorites: List<Favorite>, homes: Map<String, String?>): String {
        val fields = listOf(FAVORITES to FavoriteCodec.encode(favorites)) + HOME_KEYS.map { CloudSyncSpec.field("bus", it) to homes[it].orEmpty() }
        return "{\n \"format\": ${quote(FORMAT)},\n \"version\": 1,\n \"fields\": {" +
            fields.filter { it.second.isNotBlank() }.joinToString(",") { (k, v) -> "\n  ${quote(k)}: ${quote(v)}" } + "\n }\n}"
    }

    /** [favorites] 는 합친 뒤 목록, [homes] 는 새로 넣을 집·회사·학교(저장 이름 → 글), [added] 는 더한 수 */
    class Result(val favorites: List<Favorite>, val homes: Map<String, String>, val added: Int)

    /** 파일의 즐겨찾기를 더함 (있던 것은 그대로, 집·회사·학교는 비어 있을 때만). 우리 파일이 아니면 null */
    fun import(text: String, mine: List<Favorite>, homes: Map<String, String?>): Result? {
        val root = runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *> ?: return null
        val fields = root["fields"] as? Map<*, *>
        if (root["format"] != FORMAT || fields == null) return null
        val more = FavoriteCodec.decode(fields[FAVORITES] as? String)
            .filter { f -> mine.none { it.kind == f.kind && it.id == f.id } }.distinctBy { it.kind to it.id }
        val newHomes = HOME_KEYS.filter { homes[it].isNullOrBlank() }
            .mapNotNull { k -> (fields[CloudSyncSpec.field("bus", k)] as? String)?.takeIf { SavedPlaceCodec.decode(it) != null }?.let { k to it } }.toMap()
        return Result(mine + more, newHomes, more.size + newHomes.size)
    }

    private fun quote(s: String) = buildString {
        append('"')
        for (c in s) when {
            c == '"' || c == '\\' -> append('\\').append(c)
            c == '\n' -> append("\\n")
            c < ' ' -> append("\\u%04x".format(c.code))
            else -> append(c)
        }
        append('"')
    }
}
