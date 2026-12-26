package com.eunho.tagohub

import com.eunho.tagohub.data.SubwayTransfer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SubwayTransferTest {
    private val table = SubwayTransfer.parse(File("src/main/assets/subway_transfer.json").readText())!!
    private fun find(line: String, stops: List<String>, to: String, next: List<String>) = SubwayTransfer.find(table, line, stops, to, next)

    @Test fun names() = assertEquals(listOf("시청", "서울", "서울", "총신대입구", "당고개"),
        listOf("시청(부산1호선)", "서울역", "서울(4호선)", "이수", "불암산(당고개)").map(SubwayTransfer::name))

    @Test fun byDirection() {
        val to = listOf("사당(2호선)", "방배")
        assertEquals(listOf("1-1"), find("서울4호선", listOf("총신대입구(4호선)", "사당(4호선)"), "서울2호선", to)!!.doors)
        val up = find("서울4호선", listOf("남태령", "사당(4호선)"), "서울2호선", to)!!
        assertEquals("10번째 칸 4번 문(10-4)", SubwayTransfer.doorText(up.doors))
        assertTrue(up.lift.any { "엘리베이터" in it })
    }

    @Test fun unknown() {
        assertNull(find("없는선", listOf("가", "나"), "부산2호선", listOf("나", "다")))
        assertNull(SubwayTransfer.parse("깨짐"))
    }
}
