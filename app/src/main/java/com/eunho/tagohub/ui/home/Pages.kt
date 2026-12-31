package com.eunho.tagohub.ui.home

import com.eunho.tagohub.core.toggle
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.MyLocation
import androidx.compose.material.icons.outlined.Navigation
import androidx.compose.material.icons.outlined.NightsStay
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Policy
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AirportShuttle
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Flight
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Traffic
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.eunho.tagohub.ui.ModeJump
import com.eunho.tagohub.ui.common.ChoiceTabs
import kotlinx.coroutines.launch
import com.eunho.tagohub.ui.theme.LocalDarkTheme
import com.eunho.tagohub.ui.theme.ThemeMode
import com.eunho.tagohub.ui.theme.ThemeSettings

/** 기차·고속시외·항공·도로교통 화면의 모드색 (라이트/다크) */
fun pageColor(kind: ModeJump.Kind, dark: Boolean): Color = when (kind) {
    ModeJump.Kind.Train -> if (dark) Color(0xFF2F55B5) else Color(0xFF1B3E8A)
    ModeJump.Kind.Coach -> Color(0xFF0A7E8C)
    ModeJump.Kind.Air -> Color(0xFFA85F0E)
    ModeJump.Kind.Road -> Color(0xFF294653)
}

/**
 * 모드색 머리띠가 위에 있고 아래에 탭이 있는 한 화면. 노선도(Line Map) 방식 화면의 틀:
 * 머리띠에는 큰 제목(예: 기차), 본문은 [content].
 */
@Composable
fun PageScaffold(
    kind: ModeJump.Kind,
    tab: AppTab,
    onTab: (AppTab) -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    TabScaffold(kind.label, pageColor(kind, LocalDarkTheme.current), tab, onTab, modifier, content)
}

/** 제목 머리띠 + 본문 + 아래 탭. 버스·지하철·내비게이션 탭도 같은 틀을 씀 */
@Composable
fun TabScaffold(
    title: String,
    color: Color,
    tab: AppTab,
    onTab: (AppTab) -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Column(modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageTitleHeader(title, Modifier.windowInsetsPadding(WindowInsets.statusBars))
        // 태블릿처럼 넓으면 제목과 같은 폭(720dp)으로 가운데에 (예전엔 제목만 가운데고 내용은 왼쪽이거나 화면 끝까지 퍼졌음 2026-12-22)
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.widthIn(max = 720.dp).fillMaxSize()) { content() }
        }
        AppBottomNav(tab, onTab)
    }
}

@Composable
private fun PageTitleHeader(title: String, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Text(
            title,
            Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp),
            fontSize = 24.sp,
            lineHeight = 32.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.4).sp,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
        )
    }
}

/** 설정 → 약관 및 정책 (제목, 서버 site/legal/ 의 파일) */
internal val LEGAL_PAGES = listOf(
    "이용약관" to "terms.html",
    "개인정보 처리방침" to "privacy.html",
    "정보 제공처" to "sources.html",
    "앱과 웹의 차이" to "differences.html",
    "오픈소스 라이선스" to "licenses.html",
)

/** 사용자용 웹 주소 (Cloudflare Pages). 서버 주소(workers.dev)는 관리자용 */
const val USER_WEB = "https://tabolkka.pages.dev"

/** 약관 문서 주소: 사용자용 웹 주소 */
internal fun legalUrl(page: String): String = "$USER_WEB/legal/$page"

/** 설정: 화면 모드, 길안내(안내 음성·크기·알릴 항목), 계정, 정보(공지사항·앱 제보·최근 오류), 약관 및 정책 */
@Composable
fun MorePage(
    onOpen: (ModeJump.Kind) -> Unit,
    onNotices: () -> Unit,
    onReport: () -> Unit,
    onHistory: () -> Unit = {},
    /** 설정 → 관리자 → 지도 고치기 열기 (지도에서 정류장 위치를 한꺼번에) */
    onMapFix: (() -> Unit)? = null,
    onTab: (AppTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageTitleHeader("설정", Modifier.windowInsetsPadding(WindowInsets.statusBars))
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(horizontal = 16.dp)) {
                val uri = androidx.compose.ui.platform.LocalUriHandler.current
                // 앱 로고·부제목 (홈 위 카드에서 옮겨 옴, 사용자 요청 2026-12-08)
                BrandHeader(Modifier.padding(top = 4.dp, bottom = 12.dp))

                // 화면: 보이는 것부터 (테마·야간 모드·내 위치 아이콘)
                com.eunho.tagohub.ui.common.SettingsGroup("화면", "테마와 지도 표시") {
                    com.eunho.tagohub.ui.common.SettingsField("화면 모드") { ThemeModePicker() }
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    com.eunho.tagohub.ui.common.SettingsField("글자 크기") { TextSizePicker() }
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    val developer by com.eunho.tagohub.data.IdAccount.developer.collectAsStateWithLifecycle()
                    if (developer) {
                        com.eunho.tagohub.ui.common.SettingsField("야간 주행 모드") { NightModePicker() }
                        com.eunho.tagohub.ui.common.SettingsDivider()
                    }
                    com.eunho.tagohub.ui.common.SettingsField("내 위치 아이콘") { VehiclePicker() }
                }

                // 길안내: 바로 켜고 끄는 것 → 음성 크기 → 알릴 항목 (길안내는 개발자만: 일반 사용자는 숨김)
                if (com.eunho.tagohub.data.IdAccount.developer.collectAsStateWithLifecycle().value) com.eunho.tagohub.ui.common.SettingsGroup("길안내", "안내 음성과 알릴 항목") {
                    QuickToggles()
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    GuidanceSettings()
                }

                // 기록·데이터: 기기에 쌓인 것
                var crash by remember { mutableStateOf(com.eunho.tagohub.data.CrashLog.last()) }
                var showCrash by remember { mutableStateOf(false) }
                com.eunho.tagohub.ui.common.SettingsGroup("기록·데이터", "이 기기에 쌓인 기록") {
                    com.eunho.tagohub.ui.common.SettingsRow("기록·즐겨찾기 관리", onClick = onHistory)
                    if (com.eunho.tagohub.data.MyTrips.open(com.eunho.tagohub.data.IdAccount.developer.collectAsStateWithLifecycle().value)) {
                        com.eunho.tagohub.ui.common.SettingsDivider()
                        com.eunho.tagohub.ui.common.SettingsRow("나의 이동 지도", onClick = { com.eunho.tagohub.ui.map.MyTripsPage.open.value = 0L })
                    }
                    if (crash != null) {
                        com.eunho.tagohub.ui.common.SettingsDivider()
                        com.eunho.tagohub.ui.common.SettingsRow("최근 오류", onClick = { showCrash = true })
                    }
                }

                // 관리자 칸: 관리자로 로그인했을 때만 (로그인 창의 "관리자로 로그인", 관리자 아이디면 키 없이 고칠 수 있음)
                val adminOn by com.eunho.tagohub.data.MapEdits.admin.collectAsStateWithLifecycle()
                if (adminOn) com.eunho.tagohub.ui.common.SettingsGroup("관리자", "지도 고치기") {
                    com.eunho.tagohub.ui.map.AdminKeyRow(onMapFix)
                }

                // 정보·계정: 계정 연결, 공지, 제보, 약관
                com.eunho.tagohub.ui.common.SettingsGroup("정보·계정", "계정 연결과 문서") {
                    AccountRow()
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    com.eunho.tagohub.ui.common.SettingsRow("사용법 보기", onClick = { com.eunho.tagohub.ui.common.Onboarding.show.value = true })
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    com.eunho.tagohub.ui.common.SettingsRow("뉴스", onClick = onNotices)
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    com.eunho.tagohub.ui.common.SettingsRow("앱 제보", onClick = onReport)
                    com.eunho.tagohub.ui.common.SettingsDivider()
                    com.eunho.tagohub.ui.common.AppVersionRow()
                    // 약관 및 정책: 웹 버전과 같은 문서(서버 /legal/)를 브라우저로 엶 — 플레이스토어의 개인정보 처리방침 주소와도 같음
                    LEGAL_PAGES.forEach { (title, page) ->
                        com.eunho.tagohub.ui.common.SettingsDivider()
                        com.eunho.tagohub.ui.common.SettingsRow(title, onClick = { runCatching { uri.openUri(legalUrl(page)) } })
                    }
                }

                if (showCrash) crash?.let { text ->
                    val context = androidx.compose.ui.platform.LocalContext.current
                    androidx.compose.material3.AlertDialog(
                        onDismissRequest = { showCrash = false },
                        title = { Text("최근 오류") },
                        text = { Column(Modifier.verticalScroll(rememberScrollState())) { Text(text, fontSize = 13.sp) } },
                        confirmButton = {
                            androidx.compose.material3.TextButton(onClick = {
                                context.startActivity(
                                    android.content.Intent.createChooser(
                                        android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, text),
                                        "오류 보고서 공유",
                                    ),
                                )
                            }) { Text("공유") }
                        },
                        dismissButton = {
                            androidx.compose.material3.TextButton(onClick = { com.eunho.tagohub.data.CrashLog.clear(); crash = null; showCrash = false }) { Text("지우기") }
                        },
                    )
                }

                // 자료 출처: 이용 조건이 출처 표시를 요구하는 자료 (OpenStreetMap ODbL, 지형 높이 등, 2026-12-09)
                Text(
                    DATA_SOURCES,
                    fontSize = 11.sp, lineHeight = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth().padding(top = 18.dp),
                )

                // 정류장·노선 자료를 언제 것으로 만들었는지 (웹 설정 화면과 같은 글)
                val made by androidx.compose.runtime.produceState<String?>(null) {
                    value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.eunho.tagohub.data.StopDb.madeText(runCatching { com.eunho.tagohub.data.StopDb.peek()?.version() }.getOrNull()) }
                }
                made?.let { Text(it, fontSize = 11.sp, lineHeight = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) }

                // 버전을 7번 누르면 개발자 모드(키 설정 안내·모의주행 같은 개발자용 표시)가 켜지고 꺼짐
                val devContext = LocalContext.current
                var taps by remember { mutableStateOf(0) }
                Text(
                    "앱 버전 " + com.eunho.tagohub.BuildConfig.VERSION_NAME + if (com.eunho.tagohub.core.DevMode.on) " · 개발자 모드" else "",
                    fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 8.dp).clickable {
                        taps += 1
                        if (taps >= 7) {
                            taps = 0
                            val on = com.eunho.tagohub.core.DevMode.toggle(devContext)
                            android.widget.Toast.makeText(devContext, if (on) "개발자 모드를 켰어요" else "개발자 모드를 껐어요", android.widget.Toast.LENGTH_SHORT).show()
                        }
                    },
                )
            }
        }
        AppBottomNav(AppTab.Settings, onTab)
    }
}

/** 설정 화면 아래 자료 출처 (출처 표시가 이용 조건인 자료) */
internal const val DATA_SOURCES =
    "자료 출처: 공공데이터포털·국토교통부(TAGO)·각 지자체 버스정보시스템 · 서울특별시 공공데이터 · 대중교통 길찾기 국가교통DB(한국교통연구원) · 고속·시외버스 평일 시간표 국가교통DB(2025년 3월) · 버스 위치·도착 한국교통안전공단(tsbis.kr) · 지도 브이월드(국토교통부) · " +
        "철도 선로·지하철 선 © OpenStreetMap contributors (ODbL)·국토지리정보원 · 노선 도로 모양 국가교통정보센터 표준노드링크·국토지리정보원 · " +
        "지형 높이 Mapzen Terrain Tiles (SRTM, NASA) · 날씨 기상청 · 대기질·전기차 충전소 한국환경공단(에어코리아) · 고속도로 한국도로공사 · " +
        "국도·CCTV 국가교통정보센터 · 돌발·신호 경찰청 도시교통정보센터 · 주유소 한국석유공사 오피넷 · 철도 KRIC·한국철도공사"

/** 자주 바꾸는 켜기/끄기: 안내 음성 · 단속 안내 · 보호구역 안내 */
@Composable
private fun QuickToggles() {
    val context = LocalContext.current
    val voiceOn by com.eunho.tagohub.guidance.DriveGuidance.voiceOn.collectAsStateWithLifecycle()
    val groups by com.eunho.tagohub.guidance.DriveGuidance.zoneGroups.collectAsStateWithLifecycle()
    com.eunho.tagohub.ui.common.SettingsToggleRow("안내 음성", voiceOn, { com.eunho.tagohub.guidance.DriveGuidance.voiceOn.value = it })
    QUICK_ZONES.forEach { g ->
        com.eunho.tagohub.ui.common.SettingsDivider()
        com.eunho.tagohub.ui.common.SettingsToggleRow(g.label, g in groups, { com.eunho.tagohub.guidance.DriveGuidance.setZoneGroup(context, g, it) })
    }
}

private val QUICK_ZONES = listOf(com.eunho.tagohub.data.ZoneGroup.Camera, com.eunho.tagohub.data.ZoneGroup.Protect)

/** 길안내 설정: 음성 크기, 안내받을 항목 (자주 쓰는 4개 먼저, 나머지는 펼쳐서) */
@Composable
private fun GuidanceSettings() {
    val context = LocalContext.current
    val voiceOn by com.eunho.tagohub.guidance.DriveGuidance.voiceOn.collectAsStateWithLifecycle()
    val volume by com.eunho.tagohub.guidance.DriveGuidance.voiceVolume.collectAsStateWithLifecycle()
    val groups by com.eunho.tagohub.guidance.DriveGuidance.zoneGroups.collectAsStateWithLifecycle()
    var more by remember { mutableStateOf(false) }
    val main = listOf(com.eunho.tagohub.data.ZoneGroup.Parking, com.eunho.tagohub.data.ZoneGroup.Bump)
    val rest = com.eunho.tagohub.data.ZoneGroup.entries - main.toSet() - QUICK_ZONES.toSet()
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp)) {
        Text("음성 크기", fontSize = 15.sp, fontWeight = FontWeight.Bold)
        androidx.compose.material3.Slider(
            value = volume,
            onValueChange = { com.eunho.tagohub.guidance.DriveGuidance.voiceVolume.value = it },
            enabled = voiceOn,
        )
    }
    (main + if (more) rest else emptyList()).forEach { g ->
        com.eunho.tagohub.ui.common.SettingsDivider()
        com.eunho.tagohub.ui.common.SettingsToggleRow(g.label, g in groups, { com.eunho.tagohub.guidance.DriveGuidance.setZoneGroup(context, g, it) })
    }
    com.eunho.tagohub.ui.common.SettingsDivider()
    Text(
        if (more) "접기" else "그 밖의 안내 항목 " + rest.size + "개 보기",
        Modifier.fillMaxWidth().clickable { more = !more }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 14.dp),
        fontSize = 14.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary,
    )
}

/** 구글 계정 연결: 연결하면 즐겨찾기·설정이 계정에 이어져서 앱을 지우거나 폰을 바꿔도 유지됨 */
@Composable
private fun AccountRow() {
    val context = LocalContext.current
    val account by com.eunho.tagohub.data.CloudAccount.state.collectAsStateWithLifecycle()
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val activity = remember(context) {
        var c = context
        while (c is android.content.ContextWrapper && c !is android.app.Activity) c = c.baseContext
        c as? android.app.Activity
    }
    val email = account.email ?: account.phone
    val me by com.eunho.tagohub.data.IdAccount.me.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxWidth().padding(14.dp)) {
        me.username?.let {
            Text("아이디: $it" + if (me.dev) " · 관리자" else "", style = MaterialTheme.typography.titleSmall)
            Spacer(Modifier.height(4.dp))
        }
        Text(
            if (email != null) "$email 연결됨 · 즐겨찾기와 설정이 계정에 저장돼요" else "구글 계정을 연결하면 앱을 지우거나 폰을 바꿔도 즐겨찾기와 설정이 이어져요",
            fontSize = 13.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(8.dp))
        androidx.compose.material3.OutlinedButton(
            enabled = !busy && activity != null,
            onClick = {
                val a = activity ?: return@OutlinedButton
                if (email != null) {
                    com.eunho.tagohub.data.CloudAccount.signOut(a)
                } else {
                    busy = true
                    scope.launch {
                        val msg = com.eunho.tagohub.data.CloudAccount.signInWithGoogle(a)
                        busy = false
                        if (msg != null) android.widget.Toast.makeText(a, msg, android.widget.Toast.LENGTH_LONG).show()
                    }
                }
            },
        ) { Text(if (email != null) "로그아웃" else if (busy) "연결 중…" else "구글 계정 연결") }
        // 로그인한 계정에 다른 로그인 방법(구글·이메일·전화번호)을 더 붙여서, 같은 사람의 계정이 둘로 갈라지지 않게
        if (email != null) {
            if (account.methods.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    "로그인 방법: " + account.methods.joinToString(" · ") { it.label },
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (com.eunho.tagohub.data.LoginMethods.missing(account.methods).isNotEmpty()) {
                var showAdd by remember { mutableStateOf(false) }
                androidx.compose.material3.TextButton(enabled = !busy, onClick = { showAdd = true }) { Text("로그인 방법 추가") }
                if (showAdd) com.eunho.tagohub.ui.common.EmailAuthDialog(
                    onDismiss = { showAdd = false },
                    onSuccess = { showAdd = false; android.widget.Toast.makeText(context, "로그인 방법을 추가했어요", android.widget.Toast.LENGTH_SHORT).show() },
                    add = true,
                )
            }
        }
        // 아이디 로그인·회원가입 (아이디 찾기·비밀번호 찾기 포함)
        if (email == null) {
            var showId by remember { mutableStateOf(false) }
            androidx.compose.material3.TextButton(onClick = { showId = true }) { Text("아이디로 로그인·회원가입") }
            if (showId) com.eunho.tagohub.ui.common.IdAuthDialog(onDismiss = { showId = false })
        }
        // 이메일 회원가입·로그인 (가입하면 지금 저장된 즐겨찾기·설정이 그대로 이어짐)
        if (email == null) {
            var showEmail by remember { mutableStateOf(false) }
            androidx.compose.material3.TextButton(onClick = { showEmail = true }) { Text("이메일·전화번호로 가입·로그인") }
            if (showEmail) com.eunho.tagohub.ui.common.EmailAuthDialog(
                onDismiss = { showEmail = false },
                onSuccess = { showEmail = false; android.widget.Toast.makeText(context, "로그인했어요", android.widget.Toast.LENGTH_SHORT).show() },
            )
        }
        // 계정·데이터 삭제 (Play 요구: 앱 안에서 지울 수 있어야 함)
        var confirmDelete by remember { mutableStateOf(false) }
        androidx.compose.material3.TextButton(enabled = !busy && activity != null, onClick = { confirmDelete = true }) { Text("내 데이터 삭제") }
        if (confirmDelete) androidx.compose.material3.AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("내 데이터를 삭제할까요?") },
            text = { Text("클라우드에 저장된 즐겨찾기·집/회사·안내 설정과 계정(아이디·이메일·전화번호)을 지우고, 이 기기의 즐겨찾기·집/회사·안내 설정, 최근 기록, 방문 장소, 지난 주행, 막차·출근 알림도 비워요. 되돌릴 수 없어요. 앱 제보는 앱에서 지울 수 없으니 문의로 요청해 주세요.") },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    confirmDelete = false
                    val a = activity ?: return@TextButton
                    busy = true
                    scope.launch {
                        val msg = com.eunho.tagohub.data.CloudAccount.deleteMyData(a)
                        busy = false
                        android.widget.Toast.makeText(a, msg ?: "삭제했어요", android.widget.Toast.LENGTH_LONG).show()
                    }
                }) { Text("삭제") }
            },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { confirmDelete = false }) { Text("취소") } },
        )
    }
}

/** 글자 크기 고르기: 보통 · 크게 · 아주 크게 (웹 설정과 같음). 화면을 다시 만들어 바로 적용 */
@Composable
fun TextSizePicker(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val now = remember { com.eunho.tagohub.ui.theme.TextSizeSettings.get(context) }
    ChoiceTabs(
        labels = com.eunho.tagohub.ui.theme.TextSize.entries.map { it.label },
        selectedIndex = now.ordinal,
        onSelect = {
            val next = com.eunho.tagohub.ui.theme.TextSize.entries[it]
            if (next != now) {
                com.eunho.tagohub.ui.theme.TextSizeSettings.set(context, next)
                generateSequence(context) { c -> (c as? android.content.ContextWrapper)?.baseContext }.filterIsInstance<android.app.Activity>().firstOrNull()?.recreate()
            }
        },
        modifier = modifier,
    )
}

/** 화면 모드 고르기: 시스템(기본) · 라이트 · 다크. 고르면 바로 적용되고 기기에 저장됨 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThemeModePicker(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val mode by ThemeSettings.mode.collectAsStateWithLifecycle()
    ChoiceTabs(
        labels = ThemeMode.entries.map { it.label },
        selectedIndex = mode.ordinal,
        onSelect = { ThemeSettings.set(context, ThemeMode.entries[it]) },
        modifier = modifier,
    )
}
