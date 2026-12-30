package com.eunho.tagohub.data

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * 대중교통 길찾기 요금 어림 (교통카드 성인, 원). 웹 site/js/transitfare.js 와 같은 표·규칙.
 * 노선분류는 국가교통DB GTFS 부속 자료(route_cate), 요금은 지자체·운영기관 공지로 확인한 것만.
 * 모르는 노선이 하나라도 있거나 권역이 섞이면 null (요금을 보이지 않음).
 */
object TransitFare {
    class Ride(val subway: Boolean, val name: String, val cate: String, val kind: Int, val meters: Int, val from: String = "", val to: String = "", val a: LatLng? = null, val b: LatLng? = null)

    /** 서울 2023-08-12 · 경기 2025-10-25 · 인천 2023-10-07 · 대구 2024-01-13 · 부산 · 대전 · 울산(its.ulsan.kr) (교통카드 성인).
     *  시·군 버스(2026-12-30): 한 분류의 요금이 하나로 확인된 곳만 (웹과 같은 표, test/transitfare.test.js 가 견줌) */
    val BUS = mapOf(
        "1100_1" to 1500, "1100_2" to 1500, "1100_3" to 1400, "1100_4" to 3000, "1100_5" to 2500, "1100_6" to 1200,
        "3100_01" to 1650, "3100_02" to 2650, "3100_03" to 3200,
        "2300_01" to 1500, "2300_02" to 1200,
        "2200_1" to 1950, "2200_3" to 1500, "2200_4" to 1500, "2200_5" to 1500,
        "2100_1" to 1550,
        "2500_02" to 1500,
        "2600_01" to 3900, "2600_02" to 2300, "2600_03" to 1500, "2600_04" to 1000, "2600_05" to 1000,
        // 제주 간선·지선 (bus.jeju.go.kr 요금표)
        "3900_02" to 1150, "3900_03" to 1150,
        // 전주·완주 2025-08-01, 군산 2025-09-01 (보도, 전국버스연합회 2026.9 요금표와 같음)
        "3501_01" to 1650, "3501_02" to 1650, "3501_03" to 1650, "3502_01" to 1650,
        // 남원·장수·고창·부안 단일요금 1,000원에서 카드 50원 할인 (전국버스연합회 2026.9 요금표·전북일보)
        "3505_01" to 950, "3554_01" to 950, "3557_01" to 950, "3558_01" to 950,
        // 광주 시내 (광주 버스정보 요금 안내, 2026-12-30 확인). 시계 밖은 추가요금이라 [BOX] 안에서만
        "2400_04" to 1250,
        // 세종 관내 (세종시 요금표). 대전·청주로 나가면 추가요금이라 [BOX] 안에서만
        "2901_01" to 1400, "2901_02" to 1400, "2901_03" to 1400, "2901_04" to 1400,
        // 충남 당진·천안·아산·공주·서천 (충남도 교통정보 요금표)
        "3408_02" to 1500, "3408_03" to 1500, "3401_01" to 1500, "3404_01" to 1500, "3402_01" to 1500, "3454_01" to 1400,
        // 충북 청주·영동 2024-11-23 (버스정보·군청 안내)
        "3304_03" to 1650, "3304_04" to 1650, "3304_05" to 1650, "3354_01" to 1650,
        // 경북 (경북도 지방공공요금표 2026-11). 대구권 9개 시군은 1,500원 단일 (2024-12-14)
        "3704_03" to 1400, "3703_01" to 1500, "3703_02" to 1500, "3708_01" to 1400, "3708_02" to 1400, "3710_01" to 1500, "3710_02" to 1500, "3707_02" to 1500, "3702_01" to 1450, "3701_03" to 1200, "3755_01" to 1200, "3760_01" to 1400, "3759_01" to 1500, "3757_01" to 1500, "3756_01" to 1500, "3758_01" to 1500,
        // 경남 2025-08-01 (김해 버스정보·보도), 창녕 보도, 함양 군청
        "3803_01" to 1650, "3805_01" to 1650, "3805_03" to 1100, "3806_01" to 1650, "3807_03" to 1650, "3810_02" to 1650, "3853_01" to 900, "3858_01" to 1000,
        // 전남 여수·광양·목포 2024-10-01, 나주 2023-02-01 (시 안내·보도)
        "3602_01" to 1600, "3606_01" to 1600, "3601_01" to 1600, "3601_02" to 1600, "3604_03" to 1450,
        // 강원 춘천·원주 2023-01-01 (시 안내). 원주는 시계 밖 거리요금이라 [BOX] 안에서만
        "3201_02" to 1550, "3202_01" to 1600,
    )
    /** 같은 분류 안에서 요금이 다른 노선 (울산 직행좌석 시계외) */
    private val BUS_BY_NAME = mapOf("3758_01" to mapOf("250" to 2000), "2600_02" to mapOf("1144" to 2900, "1154" to 2900, "1214" to 2900, "1224" to 2900))
    /** 같은 분류지만 요금을 모르거나 다른 노선 이름 → 모른다고 봄 */
    private val SKIP = mapOf(
        "2400_04" to Regex("^(나주|화순|담양|장성|함평|좌석|마을|공항|급행)"),
        "2901_01" to Regex("^(B7|A|M)"),
        "2901_02" to Regex("^(M|1001\$)"),
        "2901_04" to Regex("^DRT"),
        "3304_03" to Regex("^(18|100\\d|DRT.*)\$"),
        "3501_01" to Regex("^(1994|8490)\$"),
        "3502_01" to Regex("^(99|98D)\$"),
        "3202_01" to Regex("^(통학|시험|고장|공차)"),
        "3604_03" to Regex("^(급행|순환|셔틀)"),
        "3702_01" to Regex("^(1000|자율.*)\$"),
        "3704_03" to Regex("^급행"),
        "3810_02" to Regex("^(12|12-1|21|23)\$"),
        "3408_03" to Regex("마을"),
        "3707_02" to Regex("^55"),
    )
    /** 시계 밖 추가요금이 있는 곳: 타고 내리는 곳이 모두 이 안일 때만 [남, 북, 서, 동] */
    private val BOX = mapOf("2400" to doubleArrayOf(35.06, 35.235, 126.65, 126.96), "2901" to doubleArrayOf(36.42, 36.64, 127.2, 127.315), "3202" to doubleArrayOf(37.22, 37.44, 127.7, 128.1))
    /** 대구권 무료환승 시군 → 대구와 한 권역 */
    private val DAEGU = setOf("3703", "3707", "3710", "3756", "3757", "3758", "3759")
    /** 나중에 넣은 시군의 무료환승 횟수. 없는 새 시군은 한 번만 탈 때만 요금을 보임 */
    private val FREE = mapOf("3900" to 2, "2400" to 9, "2901" to 1, "3408" to 1, "3401" to 2, "3404" to 2, "3402" to 2, "3454" to 1, "3304" to 3, "3702" to 1, "3602" to 1, "3606" to 1, "3601" to 1, "3604" to 2, "3201" to 2, "3202" to 1)
    private val METRO = setOf("capital", "2100", "2200", "2500", "2600")
    private fun inBox(b: DoubleArray, p: LatLng?) = p != null && p.lat >= b[0] && p.lat <= b[1] && p.lng >= b[2] && p.lng <= b[3]
    private val WIDE = setOf("1100_4", "3100_03")
    private val CAPITAL = setOf("1100", "3100", "2300")
    private val CAPITAL_LINES = listOf("서울1호선", "서울2호선", "서울3호선", "서울4호선", "서울5호선", "서울6호선", "서울7호선", "서울8호선", "서울9호선",
        "경의중앙선", "경춘선", "경강선", "수인분당선", "공항철도", "서해선", "신림선", "우이신설경전철", "김포도시철도", "인천1호선", "인천2호선")
    /** 지하철 노선 이름 → (권역, 10km 이하, 10km 넘을 때). 수도권 전철 기본 1,550 (2025-06-28) */
    val SUBWAY: Map<String, Triple<String, Int, Int>> = CAPITAL_LINES.associateWith { Triple("capital", 1550, 1550) } +
        listOf("부산1호선", "부산2호선", "부산3호선", "부산4호선").associateWith { Triple("2100", 1600, 1800) } +
        listOf("대구1호선", "대구2호선", "대구3호선").associateWith { Triple("2200", 1500, 1500) } +
        mapOf("대전1호선" to Triple("2500", 1550, 1650), "신분당선" to Triple("capital", 1550, 1550))

    /** 신분당선 역 순서와 구간 별도운임 (신분당선 운임 안내 2025-06-28: 신사~강남 700 · 강남~정자 1,000 · 정자~광교 1,000 · 강남~광교 1,500 · 신사~정자 1,700 · 신사~광교 2,200) */
    private val SBD = listOf("신사", "논현", "신논현", "강남", "양재", "양재시민의숲", "청계산입구", "판교", "정자", "미금", "동천", "수지구청", "성복", "상현", "광교중앙", "광교")
    private val SBD_EXTRA = mapOf("A" to 700, "B" to 1000, "C" to 1000, "BC" to 1500, "AB" to 1700, "ABC" to 2200)
    private fun stationKey(n: String) = n.replace(Regex("\\(.*?\\)"), "").removeSuffix("역").trim()

    /** 신분당선 탄 구간의 별도운임 (첫 역·마지막 역). 역을 모르면 null */
    fun sinbundangExtra(from: String, to: String): Int? {
        var i = SBD.indexOf(stationKey(from)); var j = SBD.indexOf(stationKey(to))
        if (i < 0 || j < 0 || i == j) return null
        if (i > j) { val x = i; i = j; j = x }
        val seg = (if (i < 3) "A" else "") + (if (i < 8 && j > 3) "B" else "") + (if (j > 8) "C" else "")
        return SBD_EXTRA[seg]
    }

    /** 공항철도에서 청라국제도시를 지난 공항 쪽 역: 따로 정한 운임이라 모른다고 봄 (웹 AREX_FAR 와 같음) */
    private val AREX_FAR = Regex("^(영종|운서|공항화물청사|인천공항[12]?(여객)?(터미널)?|인천국제공항)")

    /** 수도권 거리 추가: free km 까지 기본, 50km 까지 5km마다 100원, 그 뒤 8km마다 100원 */
    fun capitalExtra(km: Double, free: Int = 10): Int {
        if (km <= free) return 0
        val mid = max(0.0, min(km, 50.0) - free)
        val far = max(0.0, km - max(50, free))
        return ceil(mid / 5).toInt() * 100 + ceil(far / 8).toInt() * 100
    }

    /** 표를 사지 않는 버스·지하철 요금: 고속·시외버스([TransitRouter.EXPRESS])에서 나눠 따로 셈 (그 앞뒤로는 환승 할인이 없음). 하나라도 모르면 null */
    fun groundOf(rides: List<Ride>): Int? {
        var sum = 0; var part = ArrayList<Ride>()
        for (s in rides + null) {
            if (s != null && (s.subway || s.kind != TransitRouter.EXPRESS)) { part += s; continue }
            if (part.isNotEmpty()) sum += fareOf(part) ?: return null
            part = ArrayList()
        }
        return sum
    }

    fun fareOf(rides: List<Ride>): Int? {
        if (rides.isEmpty()) return null
        var area: String? = null; var base = 0; var wide = false; var km = 0.0; var extra = 0
        for (s in rides) {
            val a: String; val f: Int
            if (s.subway) {
                val t = SUBWAY[s.name] ?: return null
                if (s.name == "공항철도" && listOf(s.from, s.to).any { AREX_FAR.containsMatchIn(stationKey(it)) }) return null
                a = t.first; f = if (s.meters > 10000) t.third else t.second
                if (s.name == "신분당선") extra += sinbundangExtra(s.from, s.to) ?: return null
            } else {
                f = BUS_BY_NAME[s.cate]?.get(s.name) ?: BUS[s.cate] ?: return null
                if (s.kind != 0 || SKIP[s.cate]?.containsMatchIn(s.name) == true) return null
                val region = s.cate.substringBefore("_")
                BOX[region]?.let { b -> if (!inBox(b, s.a) || !inBox(b, s.b)) return null }
                a = if (region in CAPITAL) "capital" else if (region in DAEGU) "2200" else region
                if (s.cate in WIDE) wide = true
            }
            if (area != null && area != a) return null
            area = a
            base = max(base, f)
            km += s.meters / 1000.0
        }
        if (area !in METRO && rides.size - 1 > (FREE[area] ?: 0)) return null
        if (area != "capital") return base
        if (rides.size == 1 && !rides[0].subway) return base
        return base + capitalExtra(km, if (wide) 30 else 10) + extra
    }
}
