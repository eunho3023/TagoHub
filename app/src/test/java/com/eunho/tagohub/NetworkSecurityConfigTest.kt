package com.eunho.tagohub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 앱은 기본 https 만 (network_security_config.xml). 코드에 http:// 공공기관 주소가 새로 생겼는데
 * 허용 목록에 없으면 실제 폰에서만 조용히 실패하므로 여기서 미리 잡는다 (2026-12-20).
 */
class NetworkSecurityConfigTest {
    private val root = listOf(File("src/main"), File("app/src/main")).first { it.isDirectory }
    private val xml = File(root, "res/xml/network_security_config.xml").readText()

    @Test
    fun cleartextIsOffByDefault() {
        assertTrue(Regex("""<base-config\s+cleartextTrafficPermitted="false"""").containsMatchIn(xml))
    }

    @Test
    fun everyHttpHostInCodeIsAllowed() {
        val allowed = Regex("""<domain[^>]*>\s*([^<\s]+)\s*</domain>""").findAll(xml).map { it.groupValues[1] }.toSet()
        // XML 파서 기능 이름(http://apache.org/…, http://xml.org/…)은 주소가 아님
        val notHosts = setOf("apache.org", "xml.org")
        val used = File(root, "java").walkTopDown().filter { it.extension == "kt" }
            .flatMap { f -> Regex(""""http://([A-Za-z0-9.-]+)""").findAll(f.readText()).map { it.groupValues[1] } }
            .filter { it !in notHosts }
            .toSortedSet()
        assertTrue("코드에서 http 주소를 못 찾음 (검사가 잘못됨)", used.isNotEmpty())
        assertEquals("허용 목록에 없는 http 주소", emptySet<String>(), used - allowed)
    }
}
