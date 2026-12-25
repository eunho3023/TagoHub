package com.eunho.tagohub.ui.theme

import android.content.Context

/** 앱 글자 크기 (웹 store.js TextSize 와 같은 단계·배율, 사용자 요청 2026-12-25). 휴대폰 글자 크기에 곱함 */
enum class TextSize(val label: String, val scale: Float) {
    Normal("보통", 1f), Big("크게", 1.15f), Huge("아주 크게", 1.3f)
}

/** 고른 글자 크기. 기기마다 화면이 달라 계정에 맞추지 않고 이 휴대폰에만 저장 */
object TextSizeSettings {
    private const val PREFS = "text_size"
    private const val KEY = "size"

    /** 휴대폰에서 고를 수 있는 가장 큰 배율: 이보다 키우면 화면이 넘침 */
    const val MAX = 2f

    fun get(context: Context): TextSize {
        val saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        return TextSize.entries.firstOrNull { it.name == saved } ?: TextSize.Normal
    }

    /** 바로 다시 그리므로 저장이 끝난 뒤 돌아옴 */
    fun set(context: Context, next: TextSize) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, next.name).commit()
    }

    /** 휴대폰 배율 [phone] 에 앱 배율을 곱한 값 */
    fun fontScale(phone: Float, size: TextSize): Float = (phone * size.scale).coerceAtMost(maxOf(MAX, phone))
}
