package com.eunho.tagohub.data

import com.eunho.tagohub.core.MiniJson

/**
 * 서버(GitHub Release data-latest)의 정류장·노선 데이터 안내 파일 (pipeline/build_data.py 가 만듦).
 * {"version":"202610200300","file":"bus_stops.db.gz","sha256":"…","size":…,"dbSize":…,"complete":true}
 */
data class DataManifest(val version: String, val file: String, val sha256: String, val size: Long, val dbSize: Long, val complete: Boolean) {
    /**
     * 받아서 바꿔도 되는 자료인지. 수집이 하루 한도 등으로 중간에 끊긴 자료(complete=false)는 노선·정류장이 빠져 있을 수 있어
     * 지금 자료를 그대로 둠. 자료가 하나도 없을 때([hasData] = false, 가벼운 앱을 처음 열 때)만 없는 것보다 나으니 받음
     */
    fun installable(hasData: Boolean): Boolean = complete || !hasData

    companion object {
        fun parse(text: String): DataManifest? {
            val m = runCatching { MiniJson.parse(text) }.getOrNull() as? Map<*, *> ?: return null
            fun s(k: String) = m[k]?.toString()?.trim()?.takeIf { it.isNotEmpty() && it != "null" }
            val version = s("version") ?: return null
            val file = s("file") ?: return null
            val sha = s("sha256")?.lowercase()?.takeIf { it.length == 64 && it.all { c -> c in "0123456789abcdef" } } ?: return null
            return DataManifest(version, file, sha, s("size")?.toLongOrNull() ?: 0, s("dbSize")?.toLongOrNull() ?: 0, s("complete") != "false")
        }

        /**
         * remote 가 current 보다 새 데이터인지. 버전 앞 8자리 = 날짜(앱 안 데이터 '20261013c', 서버 '202610200300').
         * 날짜가 더 늦으면 새것. 같은 날이면 둘 다 서버 버전(숫자 12자리)일 때만 시각으로 비교 (앱 안 데이터는 그날 손으로 넣은 게 우선).
         */
        fun isNewer(remote: String?, current: String?): Boolean {
            if (remote.isNullOrBlank()) return false
            if (current.isNullOrBlank()) return true
            val rd = remote.take(8).toLongOrNull() ?: return false
            val cd = current.take(8).toLongOrNull() ?: return true
            if (rd != cd) return rd > cd
            val rn = remote.toLongOrNull()
            val cn = current.toLongOrNull()
            return rn != null && cn != null && rn > cn
        }

        /** 잘 확인했으면 20시간 뒤, 실패했으면 10분·20분·40분 … 으로 늘려 가며 다시 (가장 길어도 20시간) */
        const val CHECK_MS = 20 * 3600_000L
        private const val RETRY_MS = 10 * 60_000L
        fun waitMs(fails: Int): Long = if (fails <= 0) CHECK_MS else (RETRY_MS shl (fails - 1).coerceAtMost(7)).coerceAtMost(CHECK_MS)

        /** 지금 확인할 때인지. [lastMs] 마지막으로 해 본 때, [fails] 그때까지 이어서 실패한 수. 시계가 뒤로 갔으면 바로 */
        fun due(nowMs: Long, lastMs: Long, fails: Int): Boolean = nowMs < lastMs || nowMs - lastMs >= waitMs(fails)

        /** 안내 파일 주소 옆의 데이터 파일 주소 */
        fun fileUrl(manifestUrl: String, file: String) = manifestUrl.substringBeforeLast('/') + "/" + file
    }
}
