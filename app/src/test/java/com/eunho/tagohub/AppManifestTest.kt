package com.eunho.tagohub

import com.eunho.tagohub.data.AppManifest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppManifestTest {
    private fun json(code: String = "12", file: String = "Tabolkka.apk", sha: String = "A".repeat(64), size: String = "46629310") =
        """{"versionCode": $code, "versionName": "1.1", "file": "$file", "sha256": "$sha", "size": $size, "minSdk": 26, "notes": "고친 것"}"""

    @Test
    fun parse_fileFromTool() {
        val m = AppManifest.parse(json())!!
        assertEquals(12L, m.versionCode)
        assertEquals("1.1", m.versionName)
        assertEquals("a".repeat(64), m.sha256)
        assertEquals(46629310L, m.size)
        assertEquals("고친 것", m.notes)
    }

    @Test
    fun rejectsStrangeFiles() {
        assertEquals(null, AppManifest.parse("<html>404</html>"))
        assertEquals(null, AppManifest.parse(json(sha = "짧음")))
        assertEquals(null, AppManifest.parse(json(file = "../x.apk")))
        assertEquals(null, AppManifest.parse(json(file = "https://other.example/x.apk")))
        assertEquals(null, AppManifest.parse(json(size = "0")))
        assertEquals(null, AppManifest.parse(json(size = "999999999999")))
        assertEquals(null, AppManifest.parse(json(code = "0")))
    }

    @Test
    fun onlyNewerAndSupported() {
        val m = AppManifest.parse(json())!!
        assertTrue(m.fits(11, 36))
        assertFalse(m.fits(12, 36))   // 같은 버전
        assertFalse(m.fits(13, 36))   // 옛 버전으로 돌아가지 않음
        assertFalse(m.fits(11, 25))   // 못 쓰는 휴대폰
    }
}
