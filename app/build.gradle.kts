import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.gms.google-services")
    id("com.google.firebase.crashlytics")
}

val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// 배포용 서명 정보: 저장소 루트의 keystore.properties (git 에 올리지 않음). 없으면 서명 없이 빌드됨
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// 공공데이터 중계 서버(server/tago-proxy)를 쓰면 아래 키들은 앱에 넣지 않고 자리표시("TAGOHUB_<이름>")만 넣음.
// 앱은 그 자리표시로 요청하고(Http 가 서버로 돌림), 서버가 같은 이름의 비밀 값으로 바꿔 넣는다. 서버를 안 쓰면 예전처럼 진짜 키.
val proxyOn = localProps.getProperty("TAGO_PROXY_URL", "").trim().startsWith("https://") &&
    localProps.getProperty("TAGO_PROXY_TOKEN", "").isNotBlank()
fun apiKey(name: String, fallback: String? = null): String {
    val v = localProps.getProperty(name, fallback?.let { localProps.getProperty(it, "") } ?: "").trim()
    return if (proxyOn && v.isNotEmpty()) "TAGOHUB_$name" else v
}

/**
 * 폰으로 바로 보낼 가벼운 앱: ./gradlew :app:assembleFast -Pslim
 * 정류장 자료(bus_stops.db, 압축 약 20MB)를 빼고 처음 열 때 데이터 저장소(DATA_MANIFEST_URL)에서 받음,
 * 지도 라이브러리(.so)는 압축해서 넣음. 일반 앱(약 60MB)은 파일 공유 한도(30MB)를 넘어 폰으로 못 보냈음
 */
val slim = project.hasProperty("slim")

/**
 * 출시용 앱에는 자동차 길안내(내비게이션: 안내 시작·자유주행·안내 음성)를 넣지 않음. 위치기반서비스 신고 전이라 경로 찾기만.
 * release 는 늘 뺌, 개발용(debug·fast)은 넣음. 개발용에서 출시판 모습을 보려면 -Pstore (예: ./gradlew :app:assembleFast -Pstore)
 */
val store = project.hasProperty("store")

/**
 * 앱에 넣는 기차·항공·지하철 시간표를 마지막으로 고친 때 (한국 시간 "202612281103", git 기록). 휴대폰에 있는 노선 자료(매주)가
 * 이보다 오래됐으면 앱 안 시간표를 씀 (data/AssetText.readNewer). git 이 없으면 0 = 늘 노선 자료
 */
val timesAt: String = providers.exec {
    commandLine(listOf("git", "log", "-1", "--first-parent", "-m", "--format=%ct", "--") +
        listOf("train_timetable.tsv", "train_stations.tsv", "air_schedule.tsv", "air_airlines.tsv", "air_airports.tsv", "subway_schedule.tsv", "metro_trains.tsv").map { "app/src/main/assets/$it" })
    workingDir = rootDir
    isIgnoreExitValue = true
}.standardOutput.asText.orNull?.trim()?.toLongOrNull()?.let {
    Instant.ofEpochSecond(it).atZone(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("yyyyMMddHHmm"))
} ?: "0"

/**
 * 광고(AdMob): local.properties 에 ADMOB_APP_ID·ADMOB_BANNER_ID 가 둘 다 있을 때만 켬. 없으면 광고 없는 앱
 * (배너·광고 준비를 하지 않고, 광고 ID 권한도 뺌: src/noads/AndroidManifest.xml). 2026-12-09 광고 없이 출시
 */
val admobAppId = localProps.getProperty("ADMOB_APP_ID", "").trim()
val admobBannerId = localProps.getProperty("ADMOB_BANNER_ID", "").trim()
val adsOn = admobAppId.isNotEmpty() && admobBannerId.isNotEmpty()

android {
    namespace = "com.eunho.tagohub"
    compileSdk = 37

    defaultConfig {
        // 스토어(Play Console) 패키지 이름. 코드 이름(namespace)은 com.eunho.tagohub 그대로
        applicationId = "com.tabolkka"
        minSdk = 26
        targetSdk = 36
        versionCode = 33
        versionName = "1.22"
        // 오류 자동 보고(Crashlytics): 디버그 빌드(개발 중)는 끄고 release·fast(실제로 쓰는 빌드)만 보냄
        manifestPlaceholders["crashlyticsEnabled"] = "false"
        // 사용 통계(Google Analytics)도 같은 기준: 개발 중 실행은 통계에 섞지 않음
        manifestPlaceholders["analyticsEnabled"] = "false"
        // 광고(AdMob, adsOn 일 때만): 개발 중에는 Google 시험 광고 ID (실제 광고를 누르면 무효 트래픽), release 는 실제 ID.
        // 광고 라이브러리는 앱 ID 가 없으면 시작할 때 멈추므로 광고가 꺼져 있어도 시험 앱 ID 를 넣어 둠 (광고는 요청하지 않음)
        manifestPlaceholders["admobAppId"] = "ca-app-pub-3940256099942544~3347511713"
        buildConfigField("String", "ADMOB_BANNER_ID", "\"ca-app-pub-3940256099942544/9214589741\"")
        buildConfigField("String", "TIMES_AT", "\"$timesAt\"")
        buildConfigField("boolean", "ADS_ON", adsOn.toString())
        buildConfigField("String", "TAGO_SERVICE_KEY", "\"${apiKey("TAGO_SERVICE_KEY")}\"")
        buildConfigField("String", "KLID_BUS_KEY", "\"${apiKey("KLID_BUS_KEY", "TAGO_SERVICE_KEY")}\"")
        // 한국공항공사 항공 스케줄 API (공공데이터포털 flight-schedule). 비우면 TAGO_SERVICE_KEY 를 대신 씀
        buildConfigField("String", "KAC_API_KEY", "\"${apiKey("KAC_API_KEY", "TAGO_SERVICE_KEY")}\"")
        buildConfigField("String", "KRIC_SUBWAY_KEY", "\"${apiKey("KRIC_SUBWAY_KEY")}\"")
        // 도시교통정보센터는 등록한 IP(집 PC 국내 중계)에서만 응답함 → 서버가 중계를 거쳐 물음
        buildConfigField("String", "UTIC_API_KEY", "\"${apiKey("UTIC_API_KEY")}\"")
        // 서울 교통빅데이터 플랫폼(T Data) 실시간 교차로 신호 인증키. 비우면 서울 실시간 신호는 지도에 나오지 않음
        buildConfigField("String", "SEOUL_SIGNAL_KEY", "\"${apiKey("SEOUL_SIGNAL_KEY")}\"")
        // 한국도로공사 고속도로 공공데이터(data.ex.co.kr) 인증키
        buildConfigField("String", "EX_API_KEY", "\"${apiKey("EX_API_KEY")}\"")
        // 기상청 API허브 인증키 (해양 관측: 여객선 출항지 근처 파고·바람)
        buildConfigField("String", "KMA_HUB_KEY", "\"${apiKey("KMA_HUB_KEY")}\"")
        // 한국전력 전력데이터 개방포털 인증키 (전기차 충전소 위치·상태)
        buildConfigField("String", "KEPCO_API_KEY", "\"${apiKey("KEPCO_API_KEY")}\"")
        // 국가교통정보센터는 9443 포트라 Cloudflare 가 못 부름 → 서버가 국내 중계를 거쳐 물음
        buildConfigField("String", "ITS_API_KEY", "\"${apiKey("ITS_API_KEY")}\"")
        // CCTV 영상 중계 서버 (집 PC, tools/cctv_proxy.py). 비워 두면 원래 영상 주소로 직접 재생
        // 공공데이터 중계 서버 (server/tago-proxy, Cloudflare Workers). 둘 다 있으면 공공데이터를 서버로 묻고 앱에는 키를 넣지 않음, 비우면 예전처럼 직접
        buildConfigField("String", "TAGO_PROXY_URL", "\"${localProps.getProperty("TAGO_PROXY_URL", "")}\"")
        buildConfigField("String", "TAGO_PROXY_TOKEN", "\"${localProps.getProperty("TAGO_PROXY_TOKEN", "")}\"")
        buildConfigField("String", "CCTV_PROXY_URL", "\"${localProps.getProperty("CCTV_PROXY_URL", "")}\"")
        buildConfigField("String", "CCTV_PROXY_KEY", "\"${localProps.getProperty("CCTV_PROXY_KEY", "")}\"")
        // 서울 열린데이터광장 실시간 지하철 인증키 (swopenapi)
        buildConfigField("String", "SEOUL_SUBWAY_KEY", "\"${apiKey("SEOUL_SUBWAY_KEY")}\"")
        // 브이월드 지도 키 (웹과 같은 키, 타볼까 웹 주소로 등록: 지도 그림을 받을 때 Referer 로 그 주소를 보냄)
        buildConfigField("String", "VWORLD_KEY", "\"${localProps.getProperty("VWORLD_KEY", "")}\"")
        // 정류장·노선 데이터 저장소 안내 파일 (GitHub Release data-latest 의 manifest.json, pipeline/README.md). local.properties 로 바꿀 수 있음
        buildConfigField("String", "DATA_MANIFEST_URL", "\"${localProps.getProperty("DATA_MANIFEST_URL", "https://github.com/eunho3023/TagoHub/releases/download/data-latest/manifest.json")}\"")
        // 앱 업데이트 안내 파일 (data/AppUpdate.kt). 공개용(release)만: 시험용은 서명이 달라 공개용으로 덮어쓸 수 없음
        buildConfigField("String", "APP_UPDATE_URL", "\"\"")
        // 같은 자리 타 시·군 정류장 표(stop_companions.tsv)를 Firebase Storage·Hosting 등에 올렸을 때의 주소.
        // 비우면 앱에 넣은 표(assets)만 쓰고, 있으면 하루 한 번·와이파이에서 바뀐 것만 받아 씀
        buildConfigField("String", "STOP_COMPANIONS_URL", "\"${localProps.getProperty("STOP_COMPANIONS_URL", "")}\"")
    }

    signingConfigs {
        if (keystoreProps.isNotEmpty()) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // 코드·리소스를 줄이고 난독화 (앱 크기와 역공학 부담을 줄임). 규칙은 proguard-rules.pro
            isMinifyEnabled = true
            isShrinkResources = true
            manifestPlaceholders["crashlyticsEnabled"] = "true"
            manifestPlaceholders["analyticsEnabled"] = "true"
            if (adsOn) {
                manifestPlaceholders["admobAppId"] = admobAppId
                buildConfigField("String", "ADMOB_BANNER_ID", "\"$admobBannerId\"")
            }
            buildConfigField("boolean", "NAVI", "false")
            buildConfigField("String", "APP_UPDATE_URL", "\"https://github.com/eunho3023/TagoHub/releases/download/app-latest/app.json\"")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystoreProps.isNotEmpty()) signingConfig = signingConfigs.getByName("release")
        }
        // 내 폰에서 실제 속도로 써 볼 때: release 와 같은 최적화(코드 줄이기·난독화·기준 프로파일)에 디버그 키로 서명.
        // 스토어에 올리는 용도가 아님(올리려면 위 release 를 키스토어로 서명). 디버그 빌드 위에 그대로 덮어 설치됨.
        create("fast") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
            isDebuggable = false
            buildConfigField("String", "APP_UPDATE_URL", "\"\"")
            buildConfigField("boolean", "NAVI", (!store).toString())
            // 내 폰에 깔아 볼 APK 라 64비트 ARM(요즘 폰 전부)만.
            // 스토어용 release 는 그대로 두 가지 모두 (AAB 로 올리면 플레이가 폰에 맞는 것만 내려줌)
            ndk { abiFilters += "arm64-v8a" }
        }
    }

    // 광고가 꺼져 있으면 광고 ID·광고 측정 권한을 뺌 (Analytics·광고 라이브러리가 넣는 것). 빌드 종류마다 덧씌우는 매니페스트
    if (!adsOn) listOf("debug", "release", "fast").forEach { sourceSets.getByName(it).manifest.srcFile("src/noads/AndroidManifest.xml") }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    defaultConfig {
        // 가벼운 앱: 정류장 자료가 앱 안에 없음 → 처음 열 때 데이터 요금 제한 없이 받음 (DataUpdater)
        buildConfigField("boolean", "SLIM", slim.toString())
        buildConfigField("boolean", "NAVI", (!store).toString())
    }
    // 웹 자료를 만들 때만 쓰고 앱은 읽지 않는 파일 (이용 조건을 확인할 자료도 줄어듦, 2026-12-25)
    androidResources { ignoreAssetsPatterns += listOf("!bus_route_shapes_fix.tsv", "!subway_official.tsv") }
    if (slim) {
        androidResources { ignoreAssetsPatterns += "!bus_stops.db" }
        packaging { jniLibs { useLegacyPackaging = true } }
    }
}

// 공개용은 중계 서버 주소가 없으면 만들지 않음: 없으면 기관 인증키가 앱에 그대로 들어가 누구나 꺼낼 수 있음 (2026-12-25)
tasks.configureEach {
    if (name == "preReleaseBuild") doFirst {
        require(proxyOn) { "local.properties 에 TAGO_PROXY_URL·TAGO_PROXY_TOKEN 이 없어 공개용을 만들지 않아요 (인증키가 앱에 들어감)" }
    }
}

dependencies {
    // 폰·웹·PC 공용 코드 (shared/)
    implementation(project(":shared"))
    val composeBom = platform("androidx.compose:compose-bom:2026.06.01")
    implementation(composeBom)
    implementation("androidx.compose.animation:animation")
    // CCTV 실시간 영상(HLS): 빨리 시작하는 ExoPlayer
    implementation("androidx.media3:media3-exoplayer:1.11.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.11.1")
    implementation("androidx.media3:media3-ui:1.11.1")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.11.0")

    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")

    // 브이월드 지도 그리기 (2026-11-30)
    implementation("org.osmdroid:osmdroid-android:6.1.20")

    // 광고: 아래 메뉴(내비게이션 바) 바로 위 배너 (2026-12-09)
    implementation("com.google.android.gms:play-services-ads:25.5.0")
    // 광고 라이브러리가 끌고 오는 WorkManager 2.7.0(Room 2.2.5)은 코드 줄이기(R8) 뒤 시작할 때 WorkDatabase 를 못 만들어 앱이 바로 꺼졌음 (2026-12-09)
    implementation("androidx.work:work-runtime:2.10.0")

    // Firebase: 익명 로그인 + Firestore 로 즐겨찾기·설정 동기화
    implementation(platform("com.google.firebase:firebase-bom:34.12.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("com.google.firebase:firebase-firestore")
    // 앱이 죽으면 원인을 Firebase 콘솔로 자동 보고 (Crashlytics). 키가 섞인 오류 문구는 CrashLog 가 지운 뒤 넘김
    implementation("com.google.firebase:firebase-crashlytics")
    // 사용 통계(화면·이벤트). Crashlytics 보고에 "죽기 직전 본 화면"이 붙음. 광고 ID 는 쓰지 않음 (AndroidManifest)
    implementation("com.google.firebase:firebase-analytics")
    // 구글 로그인 (Credential Manager) 과 Task.await()
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.11.0")

    testImplementation("junit:junit:4.13.2")
}
