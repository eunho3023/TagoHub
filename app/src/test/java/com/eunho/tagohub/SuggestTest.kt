package com.eunho.tagohub

import com.eunho.tagohub.data.Suggest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** 웹 test/suggest.test.js 와 같은 값 */
class SuggestTest {
    @Test fun 영어_자판으로_친_한글() {
        for ((q, k) in listOf("rkdska" to "강남", "tjdnfdur" to "서울역", "wjswn dur" to "전주 역", "RKDSKA" to "강남", "ghkwjdtk" to "화정사", "ekfrrhrl" to "닭고기"))
            assertEquals(k, Suggest.toKorean(q))
        for (q in listOf("starbucks", "coex", "cgv", "KTX", "M4108", "강남", "gs25", "")) assertNull(q, Suggest.toKorean(q))
    }

    @Test fun 낱자와_고칠_수() {
        assertEquals("ㄱㅏㅇㄴㅏㅁ", Suggest.jamo("강 남"))
        assertEquals("ㅇㅗㅏㅇ", Suggest.jamo("왕"))
        assertEquals(1, Suggest.distance("abc", "abd", 2))
        assertEquals(2, Suggest.distance("abc", "xyz", 1))
        assertEquals(2, Suggest.distance("abc", "abcdefgh", 1))
        assertEquals(0, Suggest.distance("abc", "abcdefgh", 1, true))
    }

    @Test fun 결과가_시원찮으면_비슷한_이름도_권함() {
        assertEquals(true, Suggest.weak("전주욕", listOf("전주욕실타일")))
        assertEquals(true, Suggest.weak("전주욕", emptyList()))
        assertFalse(Suggest.weak("전주 역", listOf("전주역")))
        assertFalse(Suggest.weak("전주욕", listOf("가"), 1))
        assertFalse(Suggest.weak("스타벅스", listOf("가", "나", "다", "라")))
    }

    @Test fun 비슷한_이름() {
        val names = listOf("강남", "강남역", "강동", "신도림", "서울시청", "전북대학교정문", "사당", "이수")
        assertEquals("강남역", Suggest.similar("강남억", names).first())
        assertEquals(listOf("신도림"), Suggest.similar("신도람", names))
        assertEquals(listOf("서울시청"), Suggest.similar("서울시철", names))
        assertEquals(listOf("전북대학교정문"), Suggest.similar("전북대햑교", names))
        assertEquals(emptyList<String>(), Suggest.similar("사", names))
        assertFalse("강남역" in Suggest.similar("강남", names))
        assertEquals(emptyList<String>(), Suggest.similar("부산타워", names))
    }
}
