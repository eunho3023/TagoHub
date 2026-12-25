package com.eunho.tagohub

import com.eunho.tagohub.ui.theme.TextSize
import com.eunho.tagohub.ui.theme.TextSizeSettings
import org.junit.Assert.assertEquals
import org.junit.Test

class TextSizeTest {
    @Test fun multipliesPhoneScaleUpToMax() {
        assertEquals(1f, TextSizeSettings.fontScale(1f, TextSize.Normal), 1e-6f)
        assertEquals(1.3f, TextSizeSettings.fontScale(1f, TextSize.Huge), 1e-6f)
        assertEquals(1.495f, TextSizeSettings.fontScale(1.3f, TextSize.Big), 1e-4f)
        assertEquals(2f, TextSizeSettings.fontScale(1.8f, TextSize.Huge), 1e-6f)
        assertEquals(2.2f, TextSizeSettings.fontScale(2.2f, TextSize.Big), 1e-6f)   // 휴대폰에서 이미 더 키웠으면 줄이지 않음
    }
}
