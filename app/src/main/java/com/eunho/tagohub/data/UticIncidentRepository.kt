package com.eunho.tagohub.data

import com.eunho.tagohub.BuildConfig
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.io.File
import java.io.StringReader
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.TimeUnit
import javax.xml.parsers.DocumentBuilderFactory
import kotlinx.coroutines.suspendCancellableCoroutine
import org.w3c.dom.Element
import org.xml.sax.InputSource

data class UticIncident(
    val id: String,
    val title: String,
    val address: String?,
    val startDate: String?,
    val endDate: String?,
    val lat: Double,
    val lng: Double,
    /** 유형 (1 사고, 2 공사, 5 통제) */
    val type: String? = null,
    val subType: String? = null,
) {
    /** 국가교통정보센터 종류 이름으로 (웹 서버 uticKind 와 같음). 행사 등은 null */
    private val kind: String? get() = when (type) {
        "1" -> if (subType == "8" || subType == "9") "기타돌발" else "교통사고"
        "2" -> "공사"
        "5" -> "통제"
        else -> null
    }

    /** 국가교통정보센터가 준 [f] 와 같은 일인지 (지도에 두 번 찍히지 않게) */
    fun sameAs(f: ItsRoadFeature) = kind != null && f.title.substringAfter("· ") == kind && EventTime.same(startDate, lat, lng, f.from, f.lat, f.lng)
}

object UticIncidentParser {
    private val jsonCode = Regex(""""resultCode"\s*:\s*"?([^",}\s]+)""")
    private val jsonMsg = Regex(""""resultMsg"\s*:\s*"([^"]*)"""")

    /** JSON 오류 응답이면 "(코드) 메시지", 아니면 null */
    internal fun jsonError(body: String): String? {
        val text = body.trim().removePrefix("\uFEFF")
        if (!text.startsWith("[") && !text.startsWith("{")) return null
        val code = jsonCode.find(text)?.groupValues?.get(1)
        val msg = jsonMsg.find(text)?.groupValues?.get(1)
        return "(${code ?: "미상"}) ${msg ?: text.take(120)}"
    }

    @Throws(IOException::class)
    fun parse(xml: String): List<UticIncident> {
        // 키·접속 IP 가 맞지 않으면 XML 이 아니라 JSON 오류가 옴: [{"resultCode":"02","resultMsg":"유효한 KEY값이 아닙니다."}]
        jsonError(xml)?.let { throw IOException("UTIC 돌발정보 오류 $it") }
        val document = try {
            DocumentBuilderFactory.newInstance().apply {
                runCatching { setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
                runCatching { setFeature("http://xml.org/sax/features/external-general-entities", false) }
                runCatching { setFeature("http://xml.org/sax/features/external-parameter-entities", false) }
                isExpandEntityReferences = false
            }.newDocumentBuilder().apply {
                setEntityResolver { _, _ -> InputSource(StringReader("")) }
            }.parse(InputSource(StringReader(xml.trim().removePrefix("\uFEFF"))))
        } catch (e: Exception) {
            throw IOException("UTIC 돌발정보 XML을 읽지 못했습니다: ${e.message ?: e.javaClass.simpleName}", e)
        }

        val records = document.getElementsByTagName("record")
        if (records.length == 0) {
            val code = document.getElementsByTagName("resultCode").item(0)?.textContent?.trim()
            val message = document.getElementsByTagName("resultMsg").item(0)?.textContent?.trim()
            if (!message.isNullOrBlank() && code !in setOf("00", "04")) {
                throw IOException("UTIC 응답 오류${code?.let { " ($it)" }.orEmpty()}: $message")
            }

        }

        fun Element.text(tag: String): String? =
            getElementsByTagName(tag).item(0)?.textContent?.trim()?.takeIf(String::isNotEmpty)

        return (0 until records.length).mapNotNull { index ->
            val record = records.item(index) as? Element ?: return@mapNotNull null
            val lng = record.text("locationDataX")?.toDoubleOrNull() ?: return@mapNotNull null
            val lat = record.text("locationDataY")?.toDoubleOrNull() ?: return@mapNotNull null
            if (lat !in -90.0..90.0 || lng !in -180.0..180.0) return@mapNotNull null
            UticIncident(
                id = record.text("incidentId") ?: record.text("linkId") ?: "incident-$index",
                title = record.text("incidentTitle") ?: "교통 돌발정보",
                address = record.text("addressNew") ?: record.text("addressJibun"),
                startDate = record.text("startDate"),
                endDate = record.text("endDate"),
                type = record.text("incidenteTypeCd"),
                subType = record.text("incidenteSubTypeCd"),
                lat = lat,
                lng = lng,
            )
        }.distinctBy(UticIncident::id)
    }
}

class UticIncidentRepository(
    private val key: String = BuildConfig.UTIC_API_KEY.trim(),
) {
    suspend fun incidents(): List<UticIncident> {
        // 집 PC 가 받아 둔 저장본이 있으면 그것 (공공 API 를 직접 부르지 않음)
        OverlaySnapshot.get("ov_utic_incidents.xml") { UticIncidentParser.parse(it) }?.let { return it.filter(::now) }
        if (key.isBlank()) throw IOException(com.eunho.tagohub.core.DevMode.msg("local.properties에 UTIC_API_KEY를 설정하세요."))
        val request = Request.Builder().url(UticFeeds.incidents.url(key)).build()
        return UticHttp.get(request).let(UticIncidentParser::parse).filter(::now)
    }

    /** 끝난 것은 뺌 ([EventTime]) */
    private fun now(i: UticIncident) = EventTime.on(i.title, i.startDate, i.endDate)
}

internal object UticHttp {
    private val client = Http.builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    suspend fun get(request: Request, providerName: String = "UTIC"): String = suspendCancellableCoroutine { continuation ->
        val call = client.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                continuation.resumeWith(Result.failure(e))
            }

            override fun onResponse(call: Call, response: Response) {
                try {
                    val body = response.use {
                        val responseBody = it.body?.string().orEmpty()
                        if (!it.isSuccessful) {
                            val detail = responseBody
                                .replace(Regex("\\s+"), " ")
                                .trim()
                                .take(240)
                            val message = if (providerName == "ITS CCTV" && it.code == 401) {
                                com.eunho.tagohub.core.DevMode.msg("ITS CCTV 인증 실패 (HTTP 401). local.properties의 ITS_API_KEY가 ITS 오픈API CCTV 키인지, CCTV 서비스 활용신청이 승인됐는지 확인하세요.")
                            } else {
                                "$providerName 요청 실패 (HTTP ${it.code})."
                            }
                            throw IOException(message + detail.takeIf(String::isNotBlank)?.let { " 응답: $it" }.orEmpty())
                        }
                        responseBody.takeIf(String::isNotBlank)
                            ?: throw IOException("$providerName 응답 본문이 비어 있습니다.")
                    }
                    continuation.resumeWith(Result.success(body))
                } catch (e: IOException) {
                    continuation.resumeWith(Result.failure(e))
                }
            }
        })
    }

    suspend fun download(request: Request, destination: File) = suspendCancellableCoroutine<Unit> { continuation ->
        val temporary = File(destination.parentFile, "${destination.name}.download")
        val call = client.newCall(request)
        continuation.invokeOnCancellation {
            call.cancel()
            temporary.delete()
        }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                temporary.delete()
                continuation.resumeWith(Result.failure(e))
            }

            override fun onResponse(call: Call, response: Response) {
                try {
                    response.use {
                        if (!it.isSuccessful) throw IOException("UTIC 요청 실패 (HTTP ${it.code}).")
                        val body = it.body ?: throw IOException("UTIC 응답 본문이 비어 있습니다.")
                        body.byteStream().use { input ->
                            temporary.outputStream().use { output -> input.copyTo(output) }
                        }
                    }
                    Files.move(temporary.toPath(), destination.toPath(), StandardCopyOption.REPLACE_EXISTING)
                    continuation.resumeWith(Result.success(Unit))
                } catch (e: IOException) {
                    temporary.delete()
                    continuation.resumeWith(Result.failure(e))
                }
            }
        })
    }
}
