package com.eunho.tagohub.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** 검색 결과의 기준 자리: 「내 위치 중심」(기본) / 「지도 중심」 (2026-12-23 사용자, 웹 site/js/searchbase.js). 고른 것은 이 기기에 기억 */
object SearchBase {
    private const val KEY = "map"
    private var prefs: SharedPreferences? = null
    private val _map = MutableStateFlow(false)
    /** 지도 중심인지 */
    val map: StateFlow<Boolean> = _map

    fun load(context: Context) {
        prefs = context.getSharedPreferences("search_base", Context.MODE_PRIVATE).also { _map.value = it.getBoolean(KEY, false) }
    }

    fun set(map: Boolean) {
        _map.value = map
        prefs?.edit()?.putBoolean(KEY, map)?.apply()
    }

    /** 내 위치 중심일 때 (약 1km 로 뭉뚱그린) 내 위치를 서버에 묻는 자리로 쓰기 시작하는 때: 개인정보 처리방침 2026-12-31 시행분 (웹 newpolicy.js) */
    const val POLICY_FROM_MS = 1_798_642_800_000L

    /** 서버에 보낼 자리: 지도 가운데. 내 위치 중심이면 새 방침이 시행된 뒤부터 내 위치 ([PublicGeo] 가 약 1km 로 뭉뚱그려 보냄) */
    fun ask(base: RoughSpot.Base?, center: LatLng?, now: Long = System.currentTimeMillis()): LatLng? =
        if (base != null && base.mine && now >= POLICY_FROM_MS) LatLng(base.lat, base.lng) else center
}
