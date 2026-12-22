package com.eunho.tagohub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/** 구글 계정 백업·새 휴대폰으로 옮기기에 들어가는 파일. 늘리려면 docs/privacy-policy.md 4번도 같이 고칠 것 */
class BackupRulesTest {
    private val allowed = listOf("bus.xml", "drive_guidance.xml", "reminders.xml")

    private fun file(path: String) = listOf(File(path), File("app/$path")).first { it.isFile }
    private fun root(name: String) = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file("src/main/res/xml/$name.xml")).documentElement
    private fun Element.children() = (0 until childNodes.length).mapNotNull { childNodes.item(it) as? Element }
    private fun Element.files() = children().map {
        assertEquals("include", it.tagName)   // include 가 하나라도 있으면 적은 것만 백업됨
        assertEquals("sharedpref", it.getAttribute("domain"))
        it.getAttribute("path")
    }

    @Test
    fun onlyChosenSettingsAreBackedUp() {
        assertEquals(allowed, root("backup_rules").files())
        val parts = root("data_extraction_rules").children()
        assertEquals(listOf("cloud-backup", "device-transfer"), parts.map { it.tagName })
        parts.forEach { assertEquals(allowed, it.files()) }
    }

    @Test
    fun manifestUsesTheRules() {
        val m = file("src/main/AndroidManifest.xml").readText()
        assertTrue("@xml/backup_rules" in m && "@xml/data_extraction_rules" in m)
    }
}
