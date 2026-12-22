package com.eunho.tagohub

import com.eunho.tagohub.data.Favorite
import com.eunho.tagohub.data.FavoriteFile
import com.eunho.tagohub.data.SavedPlace
import com.eunho.tagohub.data.SavedPlaceCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FavoriteFileTest {
    private val a = Favorite(Favorite.Kind.Stop, "JJB1", "전주역 \"앞\" | \\ 정류장", "101", "35010", 35.8, 127.1, "101")
    private val b = Favorite(Favorite.Kind.Route, "JJR1", "1", "가 ↔ 나", "35010", extra = "간선")
    private val home = SavedPlaceCodec.encode(SavedPlace("우리 집", 35.8, 127.1))

    @Test fun 내보낸_파일을_다시_가져옴() {
        val text = FavoriteFile.export(listOf(a, b), mapOf("saved_home" to home))
        val r = FavoriteFile.import(text, emptyList(), emptyMap())!!
        assertEquals(listOf(a, b), r.favorites)
        assertEquals(mapOf("saved_home" to home), r.homes)
        assertEquals(3, r.added)
    }

    @Test fun 있던_것은_그대로() {
        val text = FavoriteFile.export(listOf(b, a), mapOf("saved_home" to home))
        val mine = a.copy(name = "내가 둔 이름")
        val r = FavoriteFile.import(text, listOf(mine), mapOf("saved_home" to "x|1|2"))!!
        assertEquals(listOf(mine, b), r.favorites)
        assertEquals(emptyMap<String, String>(), r.homes)
        assertEquals(1, r.added)
    }

    @Test fun 웹에서_내보낸_파일() {
        val web = """{"format":"tabolkka-favorites","version":1,"fields":{"bus__favorites":"Stop|JJB305000285|전주역첫마중길|||35.8485|127.159|\nStop|JJB305000171|전북대학교|||35.8451|127.129|"}}"""
        assertEquals(listOf("전주역첫마중길", "전북대학교"), FavoriteFile.import(web, emptyList(), emptyMap())!!.favorites.map { it.name })
    }

    @Test fun 다른_파일은_받지_않음() {
        for (t in listOf("", "{}", "[1]", "그냥 글", """{"format":"other","fields":{}}""", """{"format":"tabolkka-favorites"}""")) assertNull(t, FavoriteFile.import(t, listOf(a), emptyMap()))
    }

    @Test fun 순서_바꾸기는_보고_있는_종류끼리() {
        val c = a.copy(id = "JJB2")
        val all = listOf(a, b, c)
        assertEquals(listOf(b, a, c), com.eunho.tagohub.data.FavoriteCodec.move(all, b, -1))
        assertEquals(listOf(c, a, b), com.eunho.tagohub.data.FavoriteCodec.move(all, c, -1, Favorite.Kind.Stop))
        assertEquals(listOf(b, c, a), com.eunho.tagohub.data.FavoriteCodec.move(all, a, 1, Favorite.Kind.Stop))
        assertEquals(all, com.eunho.tagohub.data.FavoriteCodec.move(all, a, -1))
        assertEquals(all, com.eunho.tagohub.data.FavoriteCodec.move(all, c, 1))
    }
}
