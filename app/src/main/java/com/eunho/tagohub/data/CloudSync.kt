package com.eunho.tagohub.data

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await

/** 클라우드에 올릴 설정: (저장 파일 이름, 항목 이름). 위치 기록·캐시처럼 기기마다 다른 것은 넣지 않음 */
internal object CloudSyncSpec {
    val items: List<Pair<String, String>> = listOf(
        "bus" to "favorites",
        "bus" to "overlays",
        "bus" to "baseMap",
        "bus" to "cityCode",
        "bus" to "cityName",
        "bus" to "saved_home",
        "bus" to "saved_work",
        "bus" to "saved_school",
        "drive_guidance" to "off_groups",
        "ui" to "theme_mode",
        "ui" to "night_mode",
        "ui" to "vehicle_icon",
        "search_history" to "items",
        "route_history" to "items",
        "recent_items" to "items",
    )

    /** Firestore 필드 이름 (점이 들어가면 경로로 해석되니 밑줄 두 개로 잇는다) */
    fun field(prefs: String, key: String) = "${prefs}__$key"
}

/**
 * 두 기기(폰·웹·다른 폰)에서 따로 바꾼 것을 합치는 규칙 (2026-12-22 웹 연동): 지난번 맞춘 모습 [base] 과 비교해 바꾼 쪽을 따름.
 * 양쪽 다 바꿨으면 즐겨찾기·최근 기록은 더한 것·뺀 것을 모두 반영하고, 그 밖은 [AccountMerge] 규칙 (웹 site/js/syncmerge.js 와 같은 생각)
 */
internal object SyncMerge {
    private val FAVORITES = CloudSyncSpec.field("bus", "favorites")
    private val RECENT = CloudSyncSpec.field("recent_items", "items")

    fun three(base: Map<String, Any?>, mine: Map<String, Any?>, cloud: Map<String, Any?>): Map<String, Any> {
        val out = HashMap<String, Any>()
        for ((file, key) in CloudSyncSpec.items) {
            val name = CloudSyncSpec.field(file, key)
            val a = mine[name]; val b = cloud[name]; val o = base[name]
            val v: Any? = when {
                a == b || a == o -> b
                b == o -> a
                name == FAVORITES -> favorites(o as? String, a as? String, b as? String)
                name == RECENT -> recent(o as? String, a as? String, b as? String)
                else -> AccountMerge.merge(mapOf(name to a), mapOf(name to b))[name]
            }
            if (v != null) out[name] = v
        }
        return out
    }

    private fun favorites(base: String?, mine: String?, cloud: String?): String {
        fun id(f: Favorite) = f.kind to f.id
        val was = FavoriteCodec.decode(base).map(::id).toSet()
        val a = FavoriteCodec.decode(mine); val b = FavoriteCodec.decode(cloud)
        val gone = was - a.map(::id).toSet()
        val have = b.map(::id).toSet()
        return FavoriteCodec.encode(a.filter { id(it) !in was && id(it) !in have } + b.filter { id(it) !in gone })
    }

    private fun recent(base: String?, mine: String?, cloud: String?): String {
        val a = RecentLogic.decode(mine); val b = RecentLogic.decode(cloud)
        val gone = RecentLogic.decode(base).map { it.key }.toSet() - a.map { it.key }.toSet()
        val cut = RecentLogic.decode(base).map { it.key }.toSet() - b.map { it.key }.toSet()
        return RecentLogic.encode(RecentLogic.merge(a.filter { it.key !in cut }, b.filter { it.key !in gone }))
    }
}

/**
 * 즐겨찾기·집/회사·안내 설정 등을 로그인한 계정(처음엔 익명)의 Firestore 문서 users/{uid} 에 맞춰 둠. 웹도 (연동을 켜면) 같은 문서를 씀.
 * - 시작할 때, 앱으로 돌아왔을 때, 위 항목이 바뀌고 2초 뒤에 맞춤: 문서를 읽어 지난번 모습과 비교해 합치고([SyncMerge]) 바뀐 것만 양쪽에 반영
 * - 받은 것은 [applied] 로 알려 화면이 바로 다시 읽음 (예전엔 다음 실행부터 보였고, 그 전에 즐겨찾기를 누르면 받은 것을 덮어썼음)
 * 네트워크나 로그인이 안 되면 조용히 건너뜀 (앱 동작에는 영향 없음)
 */
object CloudSync {
    private const val TAG = "TagoSync"
    private const val META = "cloud_sync"
    private const val KEY_LAST = "last_sync_ms"
    private const val KEY_OK = "last_ok_ms"
    /** 지난번 맞춘 모습 (항목마다 "b_" + 이름, 있던 항목 이름들은 [KEY_BASE]) */
    private const val KEY_BASE = "base_names"
    private const val FIELD_UPDATED = "updatedAt"
    private const val AGAIN_MS = 60_000L

    private val handler = Handler(Looper.getMainLooper())
    private var started = false
    private var app: Context? = null
    private var uid: String? = null
    private var busy = false
    private var again = false
    private var lastAt = 0L
    /** 멈추거나 계정이 바뀌면 올라감: 그 전에 물어본 답은 버림 */
    private var turn = 0

    /** 다른 기기에서 바꾼 것을 이 기기 저장값에 반영할 때마다 1씩 늘어남 */
    val applied = kotlinx.coroutines.flow.MutableStateFlow(0)

    /** 맞추는 중인지, 마지막으로 맞춘 때(밀리초, 없으면 0), 마지막에 실패했는지 (즐겨찾기 관리 화면에 보임) */
    data class State(val busy: Boolean = false, val at: Long = 0L, val failed: Boolean = false)
    val state = kotlinx.coroutines.flow.MutableStateFlow(State())

    fun start(context: Context) {
        if (started) return
        started = true
        val c = context.applicationContext
        app = c
        val my = turn
        state.value = State(at = c.getSharedPreferences(META, Context.MODE_PRIVATE).getLong(KEY_OK, 0L))
        runCatching {
            val auth = FirebaseAuth.getInstance()
            val user = auth.currentUser
            if (user != null) begin(c, user.uid, my) else auth.signInAnonymously()
                .addOnSuccessListener { r -> r.user?.uid?.let { begin(c, it, my) } }
                .addOnFailureListener { Log.w(TAG, "익명 로그인 실패", it) }
        }.onFailure { Log.w(TAG, "Firebase 시작 실패", it) }
    }

    private fun begin(c: Context, id: String, my: Int) {
        if (my != turn || !started) return
        uid = id
        watch(c)
        sync()
    }

    /** 앱 화면으로 돌아왔을 때: 1분 넘게 지났으면 다시 맞춤 */
    fun resume() { if (started && uid != null && System.currentTimeMillis() - lastAt > AGAIN_MS) sync() }

    /** 올리기·받기를 멈춤 (데이터 삭제 때: 지운 직후에 비운 값이 다시 올라가거나 옛 값이 되돌아오지 않게. [restart] 로 다시 시작) */
    fun stop(context: Context) {
        turn++
        handler.removeCallbacksAndMessages(null)
        for ((file, l) in listeners) runCatching { context.applicationContext.getSharedPreferences(file, Context.MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(l) }
        listeners.clear()
        started = false; uid = null; busy = false; again = false
    }

    /** 계정이 바뀐 뒤(구글 연결·로그아웃) 새 계정 기준으로 다시 맞춤. 클라우드에 값이 있으면 그것이 이기도록 기록을 지움 */
    fun restart(context: Context) {
        stop(context)
        context.applicationContext.getSharedPreferences(META, Context.MODE_PRIVATE).edit().clear().apply()
        start(context)
    }

    /**
     * 다른 계정의 클라우드 설정 [other] 를 지금 계정 [uid] 에 합침 ([AccountMerge] 규칙). 이 기기 저장값을 바꾸고 클라우드에도 바로 올림.
     * 올리지 못하면 예외 (그때는 다른 계정을 지우면 안 됨).
     */
    suspend fun mergeIn(context: Context, uid: String, other: Map<String, Any?>) {
        val app = context.applicationContext
        stop(app)
        try {
            val merged = AccountMerge.merge(snapshot(app), other)
            applyToLocal(app, merged)
            val now = System.currentTimeMillis()
            doc(uid).set(merged + (FIELD_UPDATED to now)).await()
            saveBase(app, merged, now)
            applied.value++
        } finally {
            start(app)
        }
    }

    private fun doc(uid: String) = FirebaseFirestore.getInstance().collection("users").document(uid)

    private class Result(val cloudAt: Long, val merged: Map<String, Any>)

    private fun sync() {
        val c = app ?: return
        val id = uid ?: return
        if (busy) { again = true; return }
        busy = true
        state.value = state.value.copy(busy = true)
        val my = turn
        val mine = snapshot(c)
        val base = loadBase(c)
        val last = c.getSharedPreferences(META, Context.MODE_PRIVATE).getLong(KEY_LAST, 0L)
        val ref = doc(id)
        // 읽고 쓰는 사이 다른 기기가 바꾸면 Firestore 가 다시 읽어 되풀이함
        FirebaseFirestore.getInstance().runTransaction { tx ->
            val snap = tx.get(ref)
            val cloudAt = snap.getLong(FIELD_UPDATED) ?: 0L
            val cloud = cloudItems(snap.data.orEmpty())
            val merged = when {
                !snap.exists() -> mine
                base != null -> SyncMerge.three(base, mine, cloud)
                // 처음(또는 예전 판에서 올라옴): 더 새것을 따르고, 한쪽에만 있는 것은 남김
                cloudAt > last -> mine + cloud
                else -> cloud + mine
            }
            if (!snap.exists() || merged != cloud) {
                val now = maxOf(System.currentTimeMillis(), cloudAt + 1)
                tx.set(ref, merged + (FIELD_UPDATED to now))
                Result(now, merged)
            } else Result(cloudAt, merged)
        }.addOnSuccessListener { r ->
            if (my != turn) return@addOnSuccessListener
            busy = false
            lastAt = System.currentTimeMillis()
            // 맞추는 사이 이 기기에서 바뀌었으면 덮어쓰지 않고 한 번 더 (지난번 모습을 그대로 둬서 바뀐 것이 남음)
            if (snapshot(c) != mine) { again = false; sync(); return@addOnSuccessListener }
            saveBase(c, r.merged, r.cloudAt)
            state.value = State(at = lastAt)
            if (r.merged != mine) { applyToLocal(c, r.merged); applied.value++ }
            if (again) { again = false; sync() }
        }.addOnFailureListener {
            if (my != turn) return@addOnFailureListener
            busy = false; again = false
            state.value = state.value.copy(busy = false, failed = true)
            Log.w(TAG, "클라우드 맞추기 실패", it)
        }
    }

    /** 문서에서 동기화 항목만 (목록은 차례에 뜻이 없어 정렬) */
    private fun cloudItems(data: Map<String, Any?>): Map<String, Any> {
        val out = HashMap<String, Any>()
        for ((file, key) in CloudSyncSpec.items) {
            val name = CloudSyncSpec.field(file, key)
            when (val v = data[name]) {
                is String -> out[name] = v
                is List<*> -> out[name] = v.filterIsInstance<String>().sorted()
            }
        }
        return out
    }

    private fun saveBase(c: Context, v: Map<String, Any>, at: Long) {
        val ed = c.getSharedPreferences(META, Context.MODE_PRIVATE).edit().clear().putLong(KEY_LAST, at).putLong(KEY_OK, System.currentTimeMillis()).putStringSet(KEY_BASE, v.keys.toSet())
        for ((k, x) in v) if (x is String) ed.putString("b_$k", x) else if (x is List<*>) ed.putStringSet("b_$k", x.filterIsInstance<String>().toSet())
        ed.apply()
    }

    private fun loadBase(c: Context): Map<String, Any>? {
        val p = c.getSharedPreferences(META, Context.MODE_PRIVATE)
        val names = p.getStringSet(KEY_BASE, null) ?: return null
        val all = p.all
        return names.mapNotNull { k ->
            when (val x = all["b_$k"]) {
                is String -> k to x
                is Set<*> -> k to x.filterIsInstance<String>().sorted()
                else -> null
            }
        }.toMap()
    }

    private fun applyToLocal(app: Context, data: Map<String, Any?>) {
        val now = snapshot(app)
        for ((file, key) in CloudSyncSpec.items) {
            val name = CloudSyncSpec.field(file, key)
            if (data[name] == now[name]) continue
            val ed = app.getSharedPreferences(file, Context.MODE_PRIVATE).edit()
            when (val v = data[name]) {
                is String -> ed.putString(key, v)
                is List<*> -> ed.putStringSet(key, v.filterIsInstance<String>().toSet())
                else -> ed.remove(key)
            }
            ed.apply()
        }
    }

    private fun snapshot(app: Context): Map<String, Any> {
        val out = HashMap<String, Any>()
        for ((file, key) in CloudSyncSpec.items) {
            val all = app.getSharedPreferences(file, Context.MODE_PRIVATE).all
            when (val v = all[key]) {
                is String -> out[CloudSyncSpec.field(file, key)] = v
                is Set<*> -> out[CloudSyncSpec.field(file, key)] = v.filterIsInstance<String>().sorted()
            }
        }
        return out
    }

    /** 바뀌면 잠시 모았다가 한 번에 맞춤 (참조를 들고 있어야 해서 보관) */
    private val listeners = ArrayList<Pair<String, SharedPreferences.OnSharedPreferenceChangeListener>>()

    private fun watch(app: Context) {
        val wanted = CloudSyncSpec.items.groupBy({ it.first }, { it.second })
        val later = Runnable { if (snapshot(app) != loadBase(app)) sync() }
        for ((file, keys) in wanted) {
            val l = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
                if (key in keys) {
                    handler.removeCallbacks(later)
                    handler.postDelayed(later, 2000)
                }
            }
            listeners += file to l
            app.getSharedPreferences(file, Context.MODE_PRIVATE).registerOnSharedPreferenceChangeListener(l)
        }
    }
}
