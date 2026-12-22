package com.eunho.tagohub.ui.common

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp

/** 이 배율부터 "큰 글씨" 배치로 바꿈 (휴대폰 설정 → 글자 크기) */
const val BIG_TEXT_SCALE = 1.3f

/** 휴대폰 글자 크기를 크게 해 둔 사람인지: 좌우로 나눈 칸을 위아래로 쌓을 때 씀 */
@Composable
fun isBigText(): Boolean = LocalDensity.current.fontScale >= BIG_TEXT_SCALE

/** 큰 글씨일 때 내용 높이를 칸 높이의 몇 배로 잡을지 (글자 배율 1.3 → 1.24배, 2.0 → 1.8배, 많아야 2배) */
internal fun roomyFactor(fontScale: Float): Float =
    if (fontScale < BIG_TEXT_SCALE) 1f else (1f + (fontScale - 1f) * 0.8f).coerceAtMost(2f)

/**
 * 위에 고정된 칸 + 아래 목록으로 된 화면. 큰 글씨면 위 칸이 높이를 다 차지해 목록이 안 보였음(2026-12-22)
 * → 큰 글씨일 때만 전체를 더 길게 잡고, 위로 밀면 위 칸이 먼저 올라가고 그다음 목록이 넘어감. 보통 글씨는 그냥 [Column].
 */
@Composable
fun RoomyColumn(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val scale = LocalDensity.current.fontScale
    if (scale < BIG_TEXT_SCALE) {
        Column(modifier, content = content)
        return
    }
    val scroll = rememberScrollState()
    val headFirst = remember(scroll) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
                if (available.y < 0f) Offset(0f, -scroll.dispatchRawDelta(-available.y)) else Offset.Zero
        }
    }
    BoxWithConstraints(modifier) {
        val tall = maxOf(maxHeight * roomyFactor(scale), 360.dp * scale)
        Column(Modifier.nestedScroll(headFirst).verticalScroll(scroll).fillMaxWidth().height(tall), content = content)
    }
}
