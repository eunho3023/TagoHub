package com.eunho.tagohub

import com.eunho.tagohub.data.Holidays
import java.time.DayOfWeek
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HolidaysTest {
    @Test fun holidaysAndSubstituteDaysUseSundaySchedule() {
        assertTrue(Holidays.isHoliday(LocalDate.of(2026, 9, 25)))       // 추석
        assertTrue(Holidays.isHoliday(LocalDate.of(2026, 10, 5)))       // 개천절 대체공휴일
        assertTrue(Holidays.isHoliday(LocalDate.of(2027, 2, 9)))        // 설날 대체공휴일
        assertTrue(Holidays.isHoliday(LocalDate.of(2028, 5, 1)))        // 노동절(월)
        assertTrue(Holidays.isHoliday(LocalDate.of(2027, 7, 19)))       // 제헌절(토) 대체공휴일
        assertFalse(Holidays.isHoliday(LocalDate.of(2026, 12, 16)))
        assertEquals(DayOfWeek.SUNDAY, Holidays.scheduleDay(LocalDate.of(2026, 9, 25)))   // 금요일이지만 일요일 시간표
        assertEquals(DayOfWeek.WEDNESDAY, Holidays.scheduleDay(LocalDate.of(2026, 12, 16)))
    }

    @Test fun metroTrainsUseHolidayCodeOnWeekdayHolidays() {
        assertEquals("9", com.eunho.tagohub.data.MetroTrains.serviceClock(java.time.LocalDateTime.of(2026, 9, 25, 12, 0)).first)
        assertEquals("9", com.eunho.tagohub.data.MetroTrains.serviceClock(java.time.LocalDateTime.of(2026, 9, 26, 1, 0)).first)   // 새벽 = 전날 운행일
        assertEquals("8", com.eunho.tagohub.data.MetroTrains.serviceClock(java.time.LocalDateTime.of(2026, 12, 16, 12, 0)).first)
    }
}
