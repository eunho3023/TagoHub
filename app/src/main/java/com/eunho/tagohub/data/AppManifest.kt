package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

/** 새 앱 안내 파일 (GitHub Release app-latest 의 app.json, tools/app_manifest.py 가 만듦) */
data class AppManifest(val versionCode: Long, val versionName: String, val file: String, val sha256: String, val size: Long, val minSdk: Int, val notes: String) {
    /** 지금 앱보다 새것이고 이 휴대폰에 깔 수 있는지 */
    fun fits(currentCode: Long, sdk: Int): Boolean = versionCode > currentCode && sdk >= minSdk

    companion object {
        /** 이보다 크다고 적혀 있으면 잘못된 안내 파일 (지금 앱은 약 46MB) */
        const val MAX_BYTES = 200L * 1024 * 1024

        fun parse(text: String): AppManifest? {
            val m = runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *> ?: return null
            fun s(k: String) = m[k]?.toString()?.trim()?.takeIf { it.isNotEmpty() && it != "null" }
            fun n(k: String) = s(k)?.toDoubleOrNull()?.toLong()
            val code = n("versionCode")?.takeIf { it > 0 } ?: return null
            // 파일은 안내 파일 옆의 것만 (다른 주소로 보내지 못하게)
            val file = s("file")?.takeIf { Regex("[A-Za-z0-9._-]+\\.apk").matches(it) } ?: return null
            val sha = s("sha256")?.lowercase()?.takeIf { it.length == 64 && it.all { c -> c in "0123456789abcdef" } } ?: return null
            val size = n("size")?.takeIf { it in 1..MAX_BYTES } ?: return null
            return AppManifest(code, s("versionName") ?: code.toString(), file, sha, size, n("minSdk")?.toInt() ?: 26, s("notes").orEmpty())
        }
    }
}
