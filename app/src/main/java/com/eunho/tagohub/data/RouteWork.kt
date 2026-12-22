package com.eunho.tagohub.data

import kotlinx.coroutines.sync.Mutex

/**
 * 길찾기 화면은 자동차·대중교통·걷기·자전거를 한꺼번에 찾음. 받기는 함께 하되, 메모리를 많이 쓰는
 * 도로망 만들기와 찾기는 이 잠금으로 하나씩만 (겹치면 폰의 앱 메모리 한도를 넘겨 꺼졌음, 2026-12-22).
 * 다시 들어갈 수 없는 잠금이라 안에서 또 잡으면 멈춤.
 */
internal object RouteWork {
    val lock = Mutex()
}
