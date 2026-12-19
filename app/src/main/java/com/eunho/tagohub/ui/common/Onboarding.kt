package com.eunho.tagohub.ui.common

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * 처음 사용 안내: 처음 열면 한 번, 설정 > 사용법 보기에서 다시. 웹 site/js/onboard.js 와 같은 4쪽·같은 그림·같은 움직임.
 * 그림은 그림 파일 없이 Compose 로 (지도 앱 화면을 줄여 그린 모양). 기기의 "애니메이션 제거"가 켜져 있으면 멈춘 그림
 */
object Onboarding {
    private const val PREFS = "ui"
    private const val KEY = "onboard_v1"

    /** 지금 안내를 보이는지 (설정에서 다시 열 때 true) */
    val show = MutableStateFlow(false)

    /** 처음 여는 것이면 안내를 켬 (MainActivity 시작 때 한 번) */
    fun checkFirstRun(context: Context) {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, false)) show.value = true
    }

    fun done(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY, true).apply()
        show.value = false
    }
}

private val Bus = Color(0xFF2F7CF6)
private val Subway = Color(0xFF1E9E5A)
private val Walk = Color(0xFF8A8A90)
private val Danger = Color(0xFFE5484D)
private val Star = Color(0xFFFFB224)

private data class Page(val title: String, val body: String)

private val PAGES = listOf(
    Page("지도에서 정류장을 눌러 보세요", "버스가 몇 분 뒤에 오는지, 지금 어디쯤 오고 있는지 바로 보여요."),
    Page("찾고 싶은 건 검색창 하나로", "정류장 이름이나 번호, 버스 번호, 지하철역, 장소를 한 번에 찾아요."),
    Page("길찾기는 대중교통도 자동차도", "출발과 도착만 고르면 갈아타는 곳, 걸리는 시간, 요금까지 알려 줘요."),
    Page("자주 타는 건 즐겨찾기에", "정류장 화면의 별을 누르면 홈에서 바로 보여요. 위치를 허용하면 가까운 정류장부터 알려 줘요."),
)

/** 끝에서 천천히 멈추는 곡선 (웹 --ease-out 과 같은 값) */
private val EaseOut = androidx.compose.animation.core.CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

@Composable
fun OnboardingScreen(onDone: () -> Unit) {
    val reduce = rememberReduceMotion()
    val pager = rememberPagerState { PAGES.size }
    val scope = rememberCoroutineScope()
    val last = pager.currentPage == PAGES.lastIndex
    BackHandler { if (pager.currentPage > 0) scope.launch { pager.animateScrollToPage(pager.currentPage - 1) } else onDone() }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        Column(Modifier.fillMaxSize().systemBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("${pager.currentPage + 1} / ${PAGES.size}", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                Text("건너뛰기", fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onDone).padding(horizontal = 8.dp, vertical = 10.dp))
            }
            HorizontalPager(pager, Modifier.weight(1f)) { i ->
                val active = pager.settledPage == i
                // 쪽이 보일 때마다 0 → 1 (그림·글이 차례로 들어옴)
                val enter = remember { Animatable(if (reduce) 1f else 0f) }
                LaunchedEffect(active) {
                    if (active && !reduce) { enter.snapTo(0f); enter.animateTo(1f, tween(900, easing = LinearEasing)) }
                }
                val t = if (reduce) 1f else enter.value
                Column(Modifier.fillMaxSize().padding(horizontal = 28.dp), verticalArrangement = Arrangement.Center) {
                    Box(Modifier.fillMaxWidth().widthIn(max = 340.dp).height(300.dp).align(Alignment.CenterHorizontally).rise(t, 0f)) {
                        when (i) {
                            0 -> ArtStop(t, active && !reduce)
                            1 -> ArtSearch(t, active && !reduce)
                            2 -> ArtRoute(t)
                            else -> ArtFavorite(t, active && !reduce)
                        }
                    }
                    Spacer(Modifier.height(28.dp))
                    Text(PAGES[i].title, fontSize = 24.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp,
                        color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.rise(t, 0.12f))
                    Spacer(Modifier.height(10.dp))
                    Text(PAGES[i].body, fontSize = 16.sp, lineHeight = 25.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.rise(t, 0.18f))
                }
            }
            Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 20.dp, top = 8.dp)) {
                Row(Modifier.fillMaxWidth().padding(bottom = 18.dp), horizontalArrangement = Arrangement.Center) {
                    repeat(PAGES.size) { k ->
                        val w by animateDpAsState(if (k == pager.currentPage) 22.dp else 7.dp, tween(350, easing = EaseOut), label = "dot")
                        Box(Modifier.padding(horizontal = 3.dp).size(w, 7.dp).clip(RoundedCornerShape(4.dp))
                            .background(if (k == pager.currentPage) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outlineVariant))
                    }
                }
                val src = remember { MutableInteractionSource() }
                Box(
                    Modifier.fillMaxWidth().height(54.dp).pressScale(src).clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.primary)
                        .clickable(interactionSource = src, indication = null) {
                            if (last) onDone() else scope.launch { pager.animateScrollToPage(pager.currentPage + 1, animationSpec = tween(460, easing = EaseOut)) }
                        }
                        .semantics { contentDescription = if (last) "시작하기" else "다음" },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(if (last) "시작하기" else "다음", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimary)
                }
            }
        }
    }
}

/** t(0~1) 가운데 [start] 부터 0.45 동안 14dp 아래에서 올라오며 나타남 */
private fun Modifier.rise(t: Float, start: Float): Modifier = graphicsLayer {
    val p = EaseOut.transform(((t - start) / 0.45f).coerceIn(0f, 1f))
    alpha = p
    translationY = (1f - p) * 14.dp.toPx()
}

/** t 가운데 [start] 부터 [len] 동안의 진행 (0~1, 곡선 적용) */
private fun part(t: Float, start: Float, len: Float = 0.4f) = EaseOut.transform(((t - start) / len).coerceIn(0f, 1f))

/** 튀어나오듯 커짐 (넘쳤다 돌아옴) */
private fun pop(p: Float): Float {
    if (p <= 0f) return 0f
    if (p >= 1f) return 1f
    val c1 = 1.70158f; val c3 = c1 + 1f
    val x = p - 1f
    return 1f + c3 * x * x * x + c1 * x * x
}

@Composable
private fun mapColors(): Triple<Color, Color, Color> =
    if (LocalDarkTheme.current) Triple(Color(0xFF1F2226), Color(0xFF2E3237), Color(0xFF272A2F)) else Triple(Color(0xFFEEF1F4), Color.White, Color(0xFFE2E6EB))

/** 지도 바탕 (280×220 기준 좌표를 칸 크기에 맞춰 늘림) */
private fun DrawScope.mapBg(bg: Color, road: Color, block: Color) {
    val sx = size.width / 280f; val sy = size.height / 220f
    drawRoundRect(bg, cornerRadius = CornerRadius(18.dp.toPx()))
    listOf(70f, 150f).forEach { y -> drawLine(road, Offset(0f, y * sy), Offset(size.width, y * sy), 14f * sy) }
    listOf(80f, 200f).forEach { x -> drawLine(road, Offset(x * sx, 0f), Offset(x * sx, size.height), 14f * sx) }
    listOf(Triple(96f, 86f, Size(88f, 48f)), Triple(216f, 10f, Size(54f, 44f)), Triple(10f, 166f, Size(54f, 44f))).forEach { (x, y, s) ->
        drawRoundRect(block, Offset(x * sx, y * sy), Size(s.width * sx, s.height * sy), CornerRadius(6f * sx))
    }
}

@Composable
private fun Card(modifier: Modifier, content: @Composable () -> Unit) {
    val dark = LocalDarkTheme.current
    Column(modifier.shadow(12.dp, RoundedCornerShape(16.dp), clip = false).clip(RoundedCornerShape(16.dp))
        .background(if (dark) Color(0xFF2A2A2D) else Color.White).padding(vertical = 6.dp)) { content() }
}

@Composable
private fun RideRow(no: String, color: Color, title: String, sub: String, modifier: Modifier = Modifier, right: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        if (no.isNotEmpty()) Text(no, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White, textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(min = 30.dp).clip(RoundedCornerShape(6.dp)).background(color).padding(horizontal = 7.dp, vertical = 3.dp))
        else Box(Modifier.size(10.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            if (title.isNotEmpty()) Text(title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            Text(sub, fontSize = 12.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        right()
    }
}

/** 1쪽: 정류장 점이 튀어나오고, 버스가 노선을 따라 오고, 도착 카드가 올라오며 남은 시간이 3분 → 2분으로 굴러 바뀜 */
@Composable
private fun BoxScope.ArtStop(t: Float, moving: Boolean) {
    val (bg, road, block) = mapColors()
    val loop = rememberInfiniteTransition(label = "bus")
    val bus by loop.animateFloat(0f, 1f, infiniteRepeatable(keyframes { durationMillis = 5000; 0f at 0; 0.62f at 2750 using FastOutSlowInEasing; 0.62f at 4000; 1f at 5000 using FastOutSlowInEasing }), label = "busPos")
    val tick by loop.animateFloat(0f, 1f, infiniteRepeatable(tween(4000, easing = LinearEasing), RepeatMode.Restart), label = "tick")
    val pin = pop(part(t, 0.15f, 0.4f))
    Canvas(Modifier.fillMaxWidth().height(220.dp)) {
        mapBg(bg, road, block)
        val sx = size.width / 280f; val sy = size.height / 220f
        val line = Path().apply { moveTo(80 * sx, 230 * sy); lineTo(80 * sx, 150 * sy); lineTo(200 * sx, 150 * sy); lineTo(200 * sx, -10 * sy) }
        drawPath(line, Bus, style = Stroke(5f * sx, cap = StrokeCap.Round, join = StrokeJoin.Round))
        val m = PathMeasure().apply { setPath(line, false) }
        val p = m.getPosition(m.length * (if (moving) bus else 0.62f))
        drawCircle(Bus, 9f * sx, p)
        drawRoundRect(Color.White, Offset(p.x - 4.5f * sx, p.y - 4f * sx), Size(9f * sx, 7f * sx), CornerRadius(2f * sx))
        val c = Offset(200 * sx, 70 * sy)
        drawCircle(Bus, 13f * sx * pin, c)
        if (pin > 0.5f) drawRoundRect(Color.White, Offset(c.x - 5f * sx, c.y - 5f * sx), Size(10f * sx, 9f * sx), CornerRadius(2f * sx))
    }
    val up = part(t, 0.35f, 0.5f)
    Card(Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp).graphicsLayer { translationY = (1 - up) * 30.dp.toPx(); alpha = up }) {
        RideRow("102", Bus, "시청 방면", "3정거장 전") {
            val two = moving && (tick % 1f) in 0.45f..0.95f
            AnimatedContent(two, transitionSpec = { slideInVertically(tween(350, easing = EaseOut)) { it } togetherWith slideOutVertically(tween(350, easing = EaseOut)) { -it } }, label = "min") { b ->
                Text(if (b) "2분" else "3분", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Subway)
            }
        }
        RideRow("급행1", Subway, "대전역 방면", "7정거장 전") { Text("9분", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface) }
    }
}

/** 2쪽: 검색어가 시청역 → 102 → 대전역 으로 바뀌고, 결과가 차례로 올라옴 */
@Composable
private fun BoxScope.ArtSearch(t: Float, moving: Boolean) {
    val words = listOf("시청역", "102", "대전역")
    val word by androidx.compose.runtime.produceState(0, moving) { while (moving) { delay(2000); value = (value + 1) % words.size } }
    val loop = rememberInfiniteTransition(label = "caret")
    val caret by loop.animateFloat(1f, 0f, infiniteRepeatable(keyframes { durationMillis = 1000; 1f at 0; 1f at 499; 0f at 500; 0f at 999 }), label = "caretA")
    val dark = LocalDarkTheme.current
    Row(
        Modifier.align(Alignment.TopCenter).padding(top = 20.dp, start = 12.dp, end = 12.dp).fillMaxWidth().height(50.dp)
            .shadow(8.dp, RoundedCornerShape(14.dp)).clip(RoundedCornerShape(14.dp)).background(if (dark) Color(0xFF2A2A2D) else Color.White).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Canvas(Modifier.size(18.dp)) {
            val w = 2.2.dp.toPx()
            drawCircle(Walk, size.width * 0.32f, Offset(size.width * 0.45f, size.height * 0.45f), style = Stroke(w))
            drawLine(Walk, Offset(size.width * 0.7f, size.height * 0.7f), Offset(size.width * 0.92f, size.height * 0.92f), w, StrokeCap.Round)
        }
        Spacer(Modifier.width(10.dp))
        AnimatedContent(word, transitionSpec = { (slideInVertically(tween(300, easing = EaseOut)) { it / 2 } + fadeIn()) togetherWith (slideOutVertically(tween(300)) { -it / 2 } + fadeOut()) }, label = "word") { w ->
            Text(words[w], fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurface)
        }
        Box(Modifier.padding(start = 3.dp).size(2.dp, 20.dp).graphicsLayer { alpha = if (moving) caret else 1f }.background(MaterialTheme.colorScheme.primary))
    }
    Card(Modifier.align(Alignment.TopCenter).padding(top = 86.dp, start = 12.dp, end = 12.dp)) {
        listOf(Triple(Subway, "시청역", "지하철 1호선"), Triple(Bus, "시청 정류장", "정류장 번호 34120"), Triple(Bus, "102번", "간선 · 대전역 ↔ 유성온천")).forEachIndexed { k, (c, a, b) ->
            RideRow("", c, a, b, Modifier.rise(t, 0.3f + k * 0.08f)) {}
        }
    }
}

/** 3쪽: 걷기 → 버스 → 지하철 순서로 길이 그려지고, 도착 점이 튀어나옴 */
@Composable
private fun BoxScope.ArtRoute(t: Float) {
    val (bg, road, block) = mapColors()
    val text = MaterialTheme.colorScheme.onSurface
    val walk = part(t, 0.3f, 0.2f); val bus = part(t, 0.4f, 0.35f); val sub = part(t, 0.65f, 0.35f); val end = pop(part(t, 0.85f, 0.3f))
    Canvas(Modifier.fillMaxWidth().height(220.dp)) {
        mapBg(bg, road, block)
        val sx = size.width / 280f; val sy = size.height / 220f
        fun seg(pts: List<Offset>, color: Color, w: Float, p: Float, dash: Boolean = false) {
            val path = Path().apply { moveTo(pts[0].x * sx, pts[0].y * sy); pts.drop(1).forEach { lineTo(it.x * sx, it.y * sy) } }
            val m = PathMeasure().apply { setPath(path, false) }
            val out = Path(); m.getSegment(0f, m.length * p, out, true)
            drawPath(if (dash) path else out, color.copy(alpha = if (dash) p else 1f), style = Stroke(w * sx, cap = StrokeCap.Round, join = StrokeJoin.Round,
                pathEffect = if (dash) PathEffect.dashPathEffect(floatArrayOf(2f * sx, 7f * sx)) else null))
        }
        seg(listOf(Offset(30f, 196f), Offset(80f, 150f)), Walk, 4f, walk, dash = true)
        seg(listOf(Offset(80f, 150f), Offset(200f, 150f)), Bus, 6f, bus)
        seg(listOf(Offset(200f, 150f), Offset(200f, 70f), Offset(250f, 30f)), Subway, 6f, sub)
        drawCircle(Color.White, 7f * sx, Offset(30 * sx, 196 * sy))
        drawCircle(text, 7f * sx, Offset(30 * sx, 196 * sy), style = Stroke(3f * sx))
        drawCircle(Danger, 9f * sx * end, Offset(250 * sx, 30 * sy))
        drawCircle(Color.White, 3.5f * sx * end, Offset(250 * sx, 30 * sy))
    }
    val up = part(t, 0.35f, 0.5f)
    Card(Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp).graphicsLayer { translationY = (1 - up) * 30.dp.toPx(); alpha = up }) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
            Text("38분", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            Text("버스 1번 · 지하철 1번 갈아타기 · 1,750원", fontSize = 12.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(Modifier.padding(top = 8.dp).fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Box(Modifier.weight(1f).fillMaxSize().background(Walk))
                Box(Modifier.weight(4f).fillMaxSize().background(Bus))
                Box(Modifier.weight(3f).fillMaxSize().background(Subway))
            }
        }
    }
}

/** 4쪽: 별이 돌며 켜지고, 아래에 내 위치가 퍼져 나감 */
@Composable
private fun BoxScope.ArtFavorite(t: Float, moving: Boolean) {
    val star = pop(part(t, 0.3f, 0.45f))
    val loop = rememberInfiniteTransition(label = "me")
    val ring by loop.animateFloat(0f, 1f, infiniteRepeatable(tween(2000, easing = EaseOut)), label = "ring")
    Card(Modifier.align(Alignment.TopCenter).padding(top = 30.dp, start = 12.dp, end = 12.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
            Canvas(Modifier.size(26.dp).graphicsLayer { scaleX = 0.4f + 0.6f * star; scaleY = 0.4f + 0.6f * star; rotationZ = -40f * (1 - star); alpha = 0.3f + 0.7f * star }) {
                val s = size.width / 24f
                val pts = listOf(12f to 3.5f, 14.6f to 8.8f, 20.5f to 9.7f, 16.2f to 13.8f, 17.2f to 19.6f, 12f to 16.9f, 6.8f to 19.6f, 7.8f to 13.8f, 3.5f to 9.7f, 9.4f to 8.8f)
                drawPath(Path().apply { pts.forEachIndexed { k, (x, y) -> if (k == 0) moveTo(x * s, y * s) else lineTo(x * s, y * s) }; close() }, Star)
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text("집 앞 정류장", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                Text("둔산동 · 34120", fontSize = 12.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        RideRow("102", Bus, "", "시청 방면", Modifier.rise(t, 0.4f)) { Text("곧 도착", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Subway) }
        RideRow("301", Bus, "", "대전역 방면", Modifier.rise(t, 0.48f)) { Text("6분", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface) }
    }
    Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp).size(18.dp), contentAlignment = Alignment.Center) {
        if (moving) Box(Modifier.size(18.dp).graphicsLayer { scaleX = 1f + 3f * ring; scaleY = 1f + 3f * ring; alpha = 0.7f * (1 - ring) }.border(2.dp, Bus, CircleShape))
        Box(Modifier.size(18.dp).shadow(2.dp, CircleShape).clip(CircleShape).background(Color.White).padding(3.dp).clip(CircleShape).background(Bus))
    }
}
