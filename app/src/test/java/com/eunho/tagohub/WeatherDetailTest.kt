package com.eunho.tagohub

import com.eunho.tagohub.data.BusArrival
import com.eunho.tagohub.data.HomeWeather
import com.eunho.tagohub.data.JeonjuMappers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 홈 날씨 버튼을 눌렀을 때 보일 자세한 값 */
class WeatherDetailTest {
    private val w = HomeWeather

    @Test
    fun obsSkyWindFeels() {
        val o = w.parseObs("""{"response":{"body":{"items":{"item":[{"category":"PTY","obsrValue":"0"},{"category":"T1H","obsrValue":"2.5"},
            {"category":"REH","obsrValue":"61"},{"category":"RN1","obsrValue":"0"},{"category":"WSD","obsrValue":"3.2"},{"category":"VEC","obsrValue":"315"}]}}}}""")
        assertEquals(2.5, o.temp!!, 1e-9)
        assertNull(o.rain)
        assertEquals(61, o.humidity)
        assertNull(o.rain1h)   // 0mm 는 안 보임
        assertEquals("북서풍", w.windName(o.windDeg))
        assertEquals("북풍", w.windName(355))
        assertEquals(-0.7, w.feelsLike(2.5, 3.2)!!, 0.1)
        assertNull(w.feelsLike(15.0, 3.0))   // 따뜻하면 체감온도 안 씀
        assertEquals("구름많음", w.parseSky("""{"response":{"body":{"items":{"item":[
            {"category":"SKY","fcstDate":"20261208","fcstTime":"2100","fcstValue":"4"},
            {"category":"SKY","fcstDate":"20261208","fcstTime":"2000","fcstValue":"3"},
            {"category":"T1H","fcstDate":"20261208","fcstTime":"2000","fcstValue":"2"}]}}}}"""))
    }

    @Test
    fun stationAirDetail() {
        val a = w.parseStationAirDetail("""{"response":{"body":{"items":[{"pm10Value":"95","pm25Value":"20","dataTime":"2026-12-08 19:00"}]}}}""", "중구")!!
        assertEquals("나쁨", a.grade)
        assertEquals("나쁨", a.pm10Grade)
        assertEquals("보통", a.pm25Grade)
        assertEquals("중구", a.station)
        assertEquals("2026-12-08 19:00", a.time)
    }

    @Test
    fun jeonjuTrunkFromTago() {
        val a = BusArrival("JUB305000123", "6001", "일반버스", null, 3, 120)
        assertEquals("간선", JeonjuMappers.normalizeType(a).routeType)
        assertEquals("일반버스", JeonjuMappers.normalizeType(a.copy(routeNo = "165")).routeType)
    }
}
