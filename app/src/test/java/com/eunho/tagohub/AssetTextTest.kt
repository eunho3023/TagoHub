package com.eunho.tagohub

import com.eunho.tagohub.data.AssetText
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 앱을 새로 깔았을 때 휴대폰의 오래된 노선 자료가 앱 안 새 시간표를 덮지 않는지 */
class AssetTextTest {
    @Test fun newerWins() {
        assertTrue(AssetText.newer("202701032130", "202612301658"))
        assertFalse(AssetText.newer("202612272139", "202612301658"))
        assertFalse(AssetText.newer(null, "0"))
        assertTrue(AssetText.newer("20261227", "0"))
        assertTrue("git 기록에서 읽은 때: " + BuildConfig.TIMES_AT, Regex("0|20\\d{10}").matches(BuildConfig.TIMES_AT))
    }

    /** readNewer 로 읽는 파일은 고친 때(TIMES_AT)를 재는 목록에 다 있어야 함: 없으면 앱을 새로 깔아도 지난주 자료가 이김 */
    @Test fun filesReadByAgeAreInTheTimesList() {
        val root = listOf(File("."), File("..")).first { File(it, "app/build.gradle.kts").exists() }
        val listed = Regex("listOf\\((\"train_timetable.tsv\"[^)]*)\\)").find(File(root, "app/build.gradle.kts").readText())!!.groupValues[1]
        val names = File(root, "app/src/main/java/com/eunho/tagohub/data").walk().filter { it.extension == "kt" }.flatMap { f ->
            val s = f.readText()
            Regex("readNewer\\((\"[^\"]+\"|[A-Z]+)\\)").findAll(s).map { m ->
                val a = m.groupValues[1]
                if (a.startsWith("\"")) a.trim('"') else Regex("const val $a = \"([^\"]+)\"").find(s)!!.groupValues[1]
            }
        }.toSet()
        assertTrue(names.toString(), "subway_schedule.tsv" in names && "metro_trains.tsv" in names && names.size >= 6)
        names.forEach { assertTrue("$it 가 timesAt 목록에 없음", "\"$it\"" in listed) }
    }
}
