package com.eunho.tagohub

import com.eunho.tagohub.data.CloudSyncSpec
import com.eunho.tagohub.data.Favorite
import com.eunho.tagohub.data.FavoriteCodec
import com.eunho.tagohub.data.RecentItem
import com.eunho.tagohub.data.RecentLogic
import com.eunho.tagohub.data.SyncMerge
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 폰과 웹에서 따로 바꾼 것 합치기 (웹 test/sync.test.js 와 같은 경우들) */
class SyncMergeTest {
    private val fav = CloudSyncSpec.field("bus", "favorites")
    private val home = CloudSyncSpec.field("bus", "saved_home")
    private val rec = CloudSyncSpec.field("recent_items", "items")
    private val overlays = CloudSyncSpec.field("bus", "overlays")

    private fun favs(vararg ids: String) = FavoriteCodec.encode(ids.map { Favorite(Favorite.Kind.Stop, it, it, null, "25") })
    private fun ids(m: Map<String, Any>) = FavoriteCodec.decode(m[fav] as String).map { it.id }

    @Test
    fun changedSideWins() {
        assertEquals(listOf("A", "W"), ids(SyncMerge.three(mapOf(fav to favs("A")), mapOf(fav to favs("A")), mapOf(fav to favs("A", "W")))))
        assertEquals(listOf("P", "A"), ids(SyncMerge.three(mapOf(fav to favs("A")), mapOf(fav to favs("P", "A")), mapOf(fav to favs("A")))))
        assertEquals("새집|1.0|2.0", SyncMerge.three(mapOf(home to "집|1.0|2.0"), mapOf(home to "집|1.0|2.0"), mapOf(home to "새집|1.0|2.0"))[home])
        // 한쪽에서 없앤 값은 되살아나지 않음
        assertNull(SyncMerge.three(mapOf(home to "집|1.0|2.0"), emptyMap(), mapOf(home to "집|1.0|2.0"))[home])
    }

    @Test
    fun bothChangedFavoritesKeepAddsAndRemoves() {
        // 지난번 A·B. 폰에서 B 를 빼고 P 를 더함, 웹에서 A 를 빼고 W 를 더함
        val m = SyncMerge.three(mapOf(fav to favs("A", "B")), mapOf(fav to favs("P", "A")), mapOf(fav to favs("B", "W")))
        assertEquals(listOf("P", "W"), ids(m))
    }

    @Test
    fun bothChangedRecentAndOverlays() {
        fun items(vararg q: Pair<String, Long>) = RecentLogic.encode(q.map { RecentItem.query(it.first, it.second) })
        val m = SyncMerge.three(
            mapOf(rec to items("전주역" to 1L, "시청" to 2L), overlays to "a"),
            mapOf(rec to items("터미널" to 5L, "시청" to 2L), overlays to "a,b"),
            mapOf(rec to items("공항" to 4L, "시청" to 2L, "전주역" to 1L), overlays to "a,c"),
        )
        assertEquals(listOf("터미널", "공항", "시청"), RecentLogic.decode(m[rec] as String).map { it.title })
        assertEquals("a,b,c", m[overlays])
    }
}
