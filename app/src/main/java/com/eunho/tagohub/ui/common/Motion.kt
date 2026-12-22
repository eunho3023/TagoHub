package com.eunho.tagohub.ui.common

import androidx.compose.ui.semantics.clearAndSetSemantics
import android.provider.Settings
import androidx.compose.ui.graphics.luminance
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.animation.core.animateFloat
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.background
import androidx.compose.animation.togetherWith
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.sp
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.StarBorder
import kotlinx.coroutines.delay

/** 기기의 "애니메이션 제거"(개발자 옵션·접근성)가 켜져 있으면 true: 이때는 움직임 없이 바로 바뀜 */
@Composable
fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    return remember {
        runCatching { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }.getOrDefault(false)
    }
}

/**
 * 화면에 처음 들어올 때 14dp 위로 올라오며 나타남 (240ms). [index] 번째는 40ms 씩 늦게 시작해 차례로 보임.
 * 한 번 보인 뒤에는 다시 움직이지 않음 (스크롤로 다시 그려져도 그대로).
 */
fun Modifier.riseIn(index: Int = 0): Modifier = composed {
    val reduce = rememberReduceMotion()
    val shown = remember { Animatable(if (reduce) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (shown.value < 1f) {
            delay(index * 40L)
            shown.animateTo(1f, tween(240, easing = FastOutSlowInEasing))
        }
    }
    val rise = with(LocalDensity.current) { 14.dp.toPx() }
    graphicsLayer {
        alpha = shown.value
        translationY = (1f - shown.value) * rise
    }
}

/**
 * 화면·패널이 바뀌어 새로 들어올 때: 아래에서 24dp 떠오르며 나타남 (340ms, 감속).
 * 사용법 안내의 쪽 넘김과 같은 움직임. 화면이 바뀔 때마다 새로 그려지도록 key(화면) 안에서 씀.
 */
fun Modifier.screenEnter(): Modifier = composed {
    val reduce = rememberReduceMotion()
    val shown = remember { Animatable(if (reduce) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (shown.value < 1f) shown.animateTo(1f, tween(340, easing = androidx.compose.animation.core.LinearOutSlowInEasing))
    }
    val rise = with(LocalDensity.current) { 24.dp.toPx() }
    graphicsLayer {
        alpha = (shown.value * 1.6f).coerceAtMost(1f)
        translationY = (1f - shown.value) * rise
    }
}

/** 누르는 동안 97% 로 살짝 작아졌다 돌아옴 (90ms). [source] 는 클릭 가능한 쪽과 같은 것을 넘겨야 함 */
fun Modifier.pressScale(source: MutableInteractionSource): Modifier = composed {
    val reduce = rememberReduceMotion()
    val pressed by source.collectIsPressedAsState()
    val scale = androidx.compose.animation.core.animateFloatAsState(
        targetValue = if (pressed && !reduce) 0.97f else 1f,
        animationSpec = tween(90),
        label = "press",
    )
    graphicsLayer {
        scaleX = scale.value
        scaleY = scale.value
    }
}

/** 불러오는 동안 빈 틀: 회색 막대 위로 밝은 띠가 1.4초마다 지나감 (토스·넷플릭스 불러오기처럼, 웹 .skel 과 같음) */
@Composable
fun SkeletonRows(count: Int = 5, modifier: Modifier = Modifier) {
    val reduce = rememberReduceMotion()
    val base = androidx.compose.material3.MaterialTheme.colorScheme.surfaceVariant
    // 반짝임은 바탕보다 밝게: 밝은 화면은 흰 바탕 쪽, 어두운 화면은 글자색(밝은 회색) 쪽으로 조금
    val cs = androidx.compose.material3.MaterialTheme.colorScheme
    val dark = cs.surface.luminance() < 0.5f
    val hi = if (dark) androidx.compose.ui.graphics.lerp(base, cs.onSurface, 0.25f) else cs.surface
    val t = androidx.compose.animation.core.rememberInfiniteTransition(label = "skel")
    val x by t.animateFloat(
        initialValue = -1f, targetValue = 2f,
        animationSpec = androidx.compose.animation.core.infiniteRepeatable(tween<Float>(1400, easing = androidx.compose.animation.core.LinearEasing)),
        label = "skelx",
    )
    val brush = androidx.compose.ui.graphics.Brush.linearGradient(
        colors = if (reduce) listOf(base, base) else listOf(base, androidx.compose.ui.graphics.lerp(base, hi, 0.6f), base),
        start = androidx.compose.ui.geometry.Offset(x * 900f - 300f, 0f),
        end = androidx.compose.ui.geometry.Offset(x * 900f + 300f, 0f),
    )
    val widths = listOf(0.62f, 0.48f, 0.7f, 0.55f, 0.4f)
    androidx.compose.foundation.layout.Column(modifier.fillMaxWidth().semantics { contentDescription = "불러오는 중" }) {
        repeat(count) { i ->
            androidx.compose.foundation.layout.Row(
                Modifier.fillMaxWidth().riseIn(i).padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
            ) {
                Bar(brush, Modifier.size(46.dp, 26.dp), 7.dp)
                androidx.compose.foundation.layout.Spacer(Modifier.width(12.dp))
                androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                    Bar(brush, Modifier.fillMaxWidth(widths[i % 5]).height(12.dp))
                    androidx.compose.foundation.layout.Spacer(Modifier.height(7.dp))
                    Bar(brush, Modifier.fillMaxWidth(widths[(i + 2) % 5] * 0.6f).height(11.dp))
                }
                androidx.compose.foundation.layout.Spacer(Modifier.width(12.dp))
                Bar(brush, Modifier.size(52.dp, 16.dp))
            }
        }
    }
}

@Composable
private fun Bar(brush: androidx.compose.ui.graphics.Brush, modifier: Modifier, r: androidx.compose.ui.unit.Dp = 4.dp) {
    androidx.compose.foundation.layout.Box(modifier.clip(androidx.compose.foundation.shape.RoundedCornerShape(r)).background(brush))
}

/**
 * 숫자가 바뀌면 바뀐 글자만 아래에서 굴러 올라옴 ("3분 20초" → "3분 19초"는 끝자리만, 토스 금액 숫자처럼).
 * 글자 자리는 오른쪽부터 맞춤 (자릿수가 줄어도 같은 자리끼리 비교). 애니메이션 제거면 그냥 글자
 */
@Composable
fun RollingText(
    text: String,
    style: androidx.compose.ui.text.TextStyle,
    color: androidx.compose.ui.graphics.Color,
    modifier: Modifier = Modifier,
    fontWeight: androidx.compose.ui.text.font.FontWeight? = null,
) {
    if (rememberReduceMotion()) {
        androidx.compose.material3.Text(text, modifier, style = style, color = color, fontWeight = fontWeight, maxLines = 1, softWrap = false)
        return
    }
    val n = text.length
    // 한 글자씩 나눠 그리므로, 화면 읽기(톡백)는 "4", "분"처럼 끊지 않고 전체를 한 번에 읽게
    androidx.compose.foundation.layout.Row(modifier.clearAndSetSemantics { contentDescription = text }) {
        text.forEachIndexed { i, ch ->
            androidx.compose.runtime.key(n - i) {
                androidx.compose.animation.AnimatedContent(
                    targetState = ch,
                    modifier = Modifier.clipToBounds(),
                    transitionSpec = {
                        if (initialState.isDigit() && targetState.isDigit()) {
                            (androidx.compose.animation.slideInVertically(tween(300, easing = RollEase)) { it } + androidx.compose.animation.fadeIn(tween(160))) togetherWith
                                (androidx.compose.animation.slideOutVertically(tween(260, easing = RollEase)) { -it } + androidx.compose.animation.fadeOut(tween(160)))
                        } else androidx.compose.animation.EnterTransition.None togetherWith androidx.compose.animation.ExitTransition.None
                    },
                    label = "roll",
                ) { c ->
                    androidx.compose.material3.Text(c.toString(), style = style, color = color, fontWeight = fontWeight, maxLines = 1, softWrap = false)
                }
            }
        }
    }
}

private val RollEase = androidx.compose.animation.core.CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

/**
 * 즐겨찾기 별 (사용법 안내 4쪽처럼): 켜는 순간 작게 비틀린 별이 튀며 커지고 금색으로. 끌 때는 그냥 빈 별.
 * 처음 그릴 때(이미 켜져 있던 별)는 움직이지 않음.
 */
@Composable
fun FavoriteStar(favorite: Boolean, onClick: () -> Unit) {
    val reduce = rememberReduceMotion()
    val pop = remember { Animatable(1f) }
    var first by remember { mutableStateOf(true) }
    LaunchedEffect(favorite) {
        if (first) { first = false; return@LaunchedEffect }
        if (favorite && !reduce) {
            pop.snapTo(0f)
            pop.animateTo(1f, androidx.compose.animation.core.spring(dampingRatio = 0.42f, stiffness = 380f))
        }
    }
    androidx.compose.material3.IconButton(onClick = onClick) {
        androidx.compose.material3.Icon(
            if (favorite) androidx.compose.material.icons.Icons.Filled.Star else androidx.compose.material.icons.Icons.Outlined.StarBorder,
            contentDescription = if (favorite) "즐겨찾기에서 빼기" else "즐겨찾기에 넣기",
            tint = if (favorite) androidx.compose.ui.graphics.Color(0xFFFFB224) else androidx.compose.material3.MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.graphicsLayer {
                val p = pop.value
                scaleX = 0.4f + 0.6f * p; scaleY = scaleX
                rotationZ = -40f * (1f - p).coerceAtLeast(0f)
                alpha = (0.3f + 0.7f * p).coerceIn(0f, 1f)
            },
        )
    }
}

/** 검색창 안내 글: 예시가 2.5초마다 아래에서 올라오며 바뀜 (사용법 안내 2쪽처럼). 움직임 끄기면 첫 글만 */
@Composable
fun RollingHint(hints: List<String>, color: androidx.compose.ui.graphics.Color, modifier: Modifier = Modifier) {
    val reduce = rememberReduceMotion()
    var at by remember { mutableIntStateOf(0) }
    LaunchedEffect(hints, reduce) {
        if (reduce || hints.size < 2) return@LaunchedEffect
        while (true) { delay(2500); at = (at + 1) % hints.size }
    }
    androidx.compose.animation.AnimatedContent(
        hints.getOrElse(at) { "" }, modifier,
        transitionSpec = {
            (androidx.compose.animation.slideInVertically(tween(320, easing = FastOutSlowInEasing)) { it / 2 } + androidx.compose.animation.fadeIn(tween(240))) togetherWith
                (androidx.compose.animation.slideOutVertically(tween(260)) { -it / 2 } + androidx.compose.animation.fadeOut(tween(180)))
        },
        label = "hint",
    ) { h ->
        androidx.compose.material3.Text(h, fontSize = 16.sp, color = color, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
    }
}
