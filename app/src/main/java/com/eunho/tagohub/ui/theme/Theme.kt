package com.eunho.tagohub.ui.theme

import androidx.compose.runtime.ReadOnlyComposable
import android.app.Activity
import android.content.Context
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow

/** 화면 모드: 기기 설정을 따르거나(시스템), 항상 밝게·어둡게. 안내 중 화면도 고른 모드를 그대로 따른다. */
enum class ThemeMode(val label: String) {
    System("시스템"), Light("라이트"), Dark("다크")
}

/** 고른 화면 모드 (기기에 저장) */
object ThemeSettings {
    val mode = MutableStateFlow(ThemeMode.System)

    private const val PREFS = "ui"
    private const val KEY_MODE = "theme_mode"

    fun load(context: Context) {
        val saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_MODE, null)
        mode.value = ThemeMode.entries.firstOrNull { it.name == saved } ?: ThemeMode.System
    }

    fun set(context: Context, next: ThemeMode) {
        mode.value = next
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_MODE, next.name).apply()
    }
}

/** 지금 앱이 어두운 화면인지 (시스템 모드면 기기 설정). 지도 바탕처럼 Compose 밖에서 정하는 곳이 이걸 쓴다. */
val LocalDarkTheme = compositionLocalOf { false }

/** 안내 화면 등에서 쓰는 앰버 포인트색: 밝은 화면에서는 글자로 읽히게 진하게, 어두운 화면에서는 밝게 */
object BoardColor {
    val AmberFill = Color(0xFFFFB224)       // 경고·단속 알림 바탕 (위에 어두운 글자)
    val OnAmber = Color(0xFF0E1318)
    val Danger = Color(0xFFD1343B)
    val ArriveLight = Color(0xFF0F7B3F)
    val ArriveDark = Color(0xFF3DDC84)
    // 실시간 도착판: 짙은 남색 판·라임 강조 대신 흰 판 + 진한 글자 (목록과 같은 모양). 실시간 표시만 초록
    // 어두운 화면에서는 시트(1C1C1E)보다 한 단계 밝은 판 (웹 app.css 의 떠 있는 카드 2A2A2D 와 같게)
    val Surface: Color @Composable @ReadOnlyComposable get() = if (LocalDarkTheme.current) Color(0xFF2A2A2D) else Color(0xFFFFFFFF)   // 판 바탕
    val SurfaceAlt: Color @Composable @ReadOnlyComposable get() = if (LocalDarkTheme.current) Color(0xFF38383C) else Color(0xFFF2F2F4)   // 판 안 칸 구분 바탕
    val Line: Color @Composable @ReadOnlyComposable get() = if (LocalDarkTheme.current) Color(0xFF3A3A3F) else Color(0xFFDCDCE1)   // 판 안 구분선
    val On: Color @Composable @ReadOnlyComposable get() = if (LocalDarkTheme.current) Color(0xFFF2F2F5) else Color(0xFF1C1C1E)   // 판 위 본문
    val Muted: Color @Composable @ReadOnlyComposable get() = if (LocalDarkTheme.current) Color(0xFFA3A3A9) else Color(0xFF5E5E64)   // 판 위 보조 설명
    val Link: Color @Composable @ReadOnlyComposable get() = if (LocalDarkTheme.current) Color(0xFF6B9BFF) else Color(0xFF1F5FD1)   // 판 위 누를 수 있는 글자
    val Live = Color(0xFF1E9E5A)            // 실시간·임박 강조 (위에는 흰 글자)
    val OnLive = Color(0xFFFFFFFF)
}

/** 휴대폰 기본 앱처럼 회색 바탕 + 흰 목록 + 진한 글자. 색은 링크·선택 파랑만 (웹 app.css 와 같은 값) */
private val Light = lightColorScheme(
    primary = Color(0xFF1F5FD1),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE8EEF9),
    onPrimaryContainer = Color(0xFF0F2E66),
    secondary = Color(0xFF1F5FD1),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE8EEF9),
    onSecondaryContainer = Color(0xFF0F2E66),
    background = Color(0xFFF2F2F4),
    onBackground = Color(0xFF1C1C1E),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1C1C1E),
    surfaceVariant = Color(0xFFEBEBEE),
    onSurfaceVariant = Color(0xFF5E5E64),
    outline = Color(0xFF8A8A90),
    outlineVariant = Color(0xFFDCDCE1),
    error = Color(0xFFD11F2A),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF6B9BFF),
    onPrimary = Color(0xFF0B0B0C),
    primaryContainer = Color(0xFF1E2A40),
    onPrimaryContainer = Color(0xFFDCE6FF),
    secondary = Color(0xFF6B9BFF),
    onSecondary = Color(0xFF0B0B0C),
    secondaryContainer = Color(0xFF1E2A40),
    onSecondaryContainer = Color(0xFFDCE6FF),
    background = Color(0xFF0B0B0C),
    onBackground = Color(0xFFF2F2F5),
    surface = Color(0xFF1C1C1E),
    onSurface = Color(0xFFF2F2F5),
    surfaceVariant = Color(0xFF2A2A2D),
    onSurfaceVariant = Color(0xFFA3A3A9),
    outline = Color(0xFF6E6E74),
    outlineVariant = Color(0xFF333337),
    error = Color(0xFFFF5A5F),
)

/** 읽기 쉬운 글자 크기: 본문 15~16, 보조 설명 14, 작은 레이블도 13sp 이상. 숫자·제목은 굵게 */
private val AppTypography = Typography().let { d ->
    d.copy(
        bodyLarge = d.bodyLarge.copy(fontSize = 16.sp, lineHeight = 22.sp),
        bodyMedium = d.bodyMedium.copy(fontSize = 15.sp, lineHeight = 21.sp),
        bodySmall = d.bodySmall.copy(fontSize = 14.sp, lineHeight = 20.sp),
        labelLarge = d.labelLarge.copy(fontSize = 14.sp, lineHeight = 20.sp),
        labelMedium = d.labelMedium.copy(fontSize = 14.sp, lineHeight = 19.sp),
        labelSmall = d.labelSmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
        titleSmall = d.titleSmall.copy(fontSize = 16.sp, lineHeight = 22.sp),
        titleMedium = d.titleMedium.copy(fontSize = 18.sp, lineHeight = 24.sp),
        titleLarge = d.titleLarge.copy(fontSize = 24.sp, lineHeight = 30.sp),
        headlineSmall = d.headlineSmall.copy(fontSize = 26.sp, lineHeight = 32.sp),
        headlineMedium = d.headlineMedium.copy(fontSize = 30.sp, lineHeight = 36.sp),
    )
}

/** 화면 제목 머리띠 색 (지금은 흰 머리 + 진한 글자라 거의 안 씀) */
@Composable
fun headerColor(): Color = if (LocalDarkTheme.current) Color(0xFF101B2B) else Color(0xFF0B1220)

/** 모서리는 살짝만 둥글게 (8~14dp) */
private val AppShapes = Shapes().copy(
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(10.dp),
    large = RoundedCornerShape(12.dp),
    extraLarge = RoundedCornerShape(14.dp),
)

/** 바로가기 칸: 파스텔 대신 모두 같은 흰 칸 + 진한 아이콘 (이름은 예전 그대로 둠) */
object Pastel {
    @Composable
    fun bg(i: Int): Color = MaterialTheme.colorScheme.surface

    @Composable
    fun icon(i: Int): Color = MaterialTheme.colorScheme.onSurface
}

/** 지도 위에 뜨는 카드·시트 바탕: 비치지 않는 흰 칸 */
@Composable
fun glassColor(): Color = MaterialTheme.colorScheme.surface

@Composable
fun TagoTheme(content: @Composable () -> Unit) {
    val mode by ThemeSettings.mode.collectAsStateWithLifecycle()
    val dark = when (mode) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    // 앱 모드가 기기 설정과 달라도 상태 표시줄·내비게이션 막대 아이콘이 배경에서 읽히게
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = !dark
            controller.isAppearanceLightNavigationBars = !dark
        }
    }
    CompositionLocalProvider(LocalDarkTheme provides dark) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, shapes = AppShapes, typography = AppTypography, content = content)
    }
}
