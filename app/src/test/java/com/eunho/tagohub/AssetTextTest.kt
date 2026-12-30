package com.eunho.tagohub

import com.eunho.tagohub.data.AssetText
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 앱을 새로 깔았을 때 휴대폰의 오래된 노선 자료가 앱 안 새 시간표를 덮지 않는지 */
class AssetTextTest {
    @Test fun newerWins() {
        assertTrue(AssetText.newer("202701032130", "202612301658"))
        assertFalse(AssetText.newer("202612272139", "202612301658"))
        assertFalse(AssetText.newer(null, "0"))
        assertTrue(AssetText.newer("20261227", "0"))
        assertTrue("git 기록에서 읽은 때: " + BuildConfig.TIMES_AT, Regex("0|20\\d{10}").matches(BuildConfig.TIMES_AT))
    }
}
