package com.eunho.tagohub.core

import android.location.Location
import android.location.LocationListener
import android.os.Bundle

/**
 * 위치를 받는 함수. 안드로이드 10 이하는 위치를 끄고 켤 때도 이 함수들을 부르는데,
 * [LocationListener] 를 람다로 쓰면 그 함수가 없어 앱이 튕기므로 모두 적음 (2026-12-31)
 */
class SafeLocationListener(private val onLocation: (Location) -> Unit) : LocationListener {
    override fun onLocationChanged(location: Location) = onLocation(location)
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
}
