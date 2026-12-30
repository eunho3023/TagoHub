package com.eunho.tagohub.data

import android.app.Activity
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.eunho.tagohub.R
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthUserCollisionException
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

/**
 * 지금 로그인 상태: 이메일(또는 전화번호)이 있으면 가입한 계정, 둘 다 없으면 익명(앱을 지우면 연결이 끊김).
 * [methods] 는 이 계정에 붙은 로그인 방법(구글·이메일·전화번호) — 어느 것으로 로그인해도 같은 계정.
 */
data class AccountState(val email: String?, val signedIn: Boolean, val phone: String? = null, val methods: List<LoginMethod> = emptyList())

/**
 * 구글 계정 연결. 익명 계정이면 그 계정에 구글을 연결해서 즐겨찾기·설정이 그대로 이어지게 함.
 * 이미 다른 기기에서 쓰던 구글 계정이면 그 계정으로 바꿔 로그인하고, 클라우드에 있는 값을 받아 옴(이 기기의 익명 데이터는 대신 올라가지 않음).
 */
object CloudAccount {
    private const val TAG = "TagoAccount"
    private val _state = MutableStateFlow(read())
    val state: StateFlow<AccountState> = _state

    private fun read(): AccountState {
        val u = runCatching { FirebaseAuth.getInstance().currentUser }.getOrNull()
        val methods = u?.providerData.orEmpty().filter { it.providerId in LoginMethods.ALL }.map {
            LoginMethod(it.providerId, if (it.providerId == LoginMethods.PHONE) it.phoneNumber?.let(PhoneNumber::masked) else it.email?.takeIf { e -> e.isNotBlank() })
        }.distinctBy { it.provider }
        return AccountState(u?.email?.takeIf { it.isNotBlank() }, u != null, u?.phoneNumber?.takeIf { it.isNotBlank() }, methods)
    }

    fun refresh() { _state.value = read() }

    /** 성공하면 null, 실패하면 사용자에게 보여 줄 안내. [add] 면 로그인한 지금 계정에 구글을 로그인 방법으로 붙임 */
    suspend fun signInWithGoogle(activity: Activity, add: Boolean = false): String? {
        return try {
            val option = GetGoogleIdOption.Builder()
                .setServerClientId(activity.getString(R.string.default_web_client_id))
                .setFilterByAuthorizedAccounts(false)
                .build()
            val result = CredentialManager.create(activity).getCredential(activity, GetCredentialRequest.Builder().addCredentialOption(option).build())
            val cred = result.credential
            if (cred !is CustomCredential || cred.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) return "구글 계정을 받지 못했어요"
            val token = GoogleIdTokenCredential.createFrom(cred.data).idToken
            val switched = linkOrSignIn(GoogleAuthProvider.getCredential(token, null), add)
            refresh()
            CloudSync.restart(activity.applicationContext)
            if (switched) SWITCHED else null
        } catch (e: androidx.credentials.exceptions.GetCredentialCancellationException) {
            "취소했어요"
        } catch (e: androidx.credentials.exceptions.NoCredentialException) {
            "이 폰에 로그인할 구글 계정이 없어요. 폰 설정에서 구글 계정을 추가한 뒤 다시 해 주세요"
        } catch (e: InUseException) {
            IN_USE
        } catch (e: Exception) {
            Log.w(TAG, "구글 로그인 실패", e)
            "로그인에 실패했어요 (${e.javaClass.simpleName})"
        }
    }

    /**
     * 내 데이터 삭제: 클라우드에 올린 설정 문서(users/{내 ID})와 로그인 계정을 지우고, 이 기기에 저장된 동기화 항목
     * (즐겨찾기·집/회사·안내 설정 등)와 이 기기에만 남는 기록([LocalTraces])도 비운 뒤 새 익명 계정으로 다시 시작함. 성공하면 null, 아니면 사용자에게 보여 줄 안내.
     * 앱 제보(reports)는 읽기·삭제를 막아 두었으므로 앱에서는 지울 수 없음 — 이메일로 삭제를 요청.
     */
    suspend fun deleteMyData(activity: Activity): String? {
        val app = activity.applicationContext
        val auth = FirebaseAuth.getInstance()
        val user = auth.currentUser
        // 아이디·이메일·전화번호 기록은 우리 서버에도 있음 (2026-12-22). 계정을 지우면 토큰을 못 받으므로 먼저 받아 두고,
        // 서버에 안 닿으면 아무것도 지우지 않고 멈춤 (서버 기록만 남지 않게)
        val token = if (user == null || user.isAnonymous) null
            else IdAccount.reachableToken(user) ?: return "삭제하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요"
        try {
            if (user != null) {
                com.google.firebase.firestore.FirebaseFirestore.getInstance().collection("users").document(user.uid).delete().await()
            }
        } catch (e: Exception) {
            Log.w(TAG, "클라우드 데이터 삭제 실패", e)
            return "삭제하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요"
        }
        CloudSync.stop(app)
        for ((file, key) in CloudSyncSpec.items) app.getSharedPreferences(file, android.content.Context.MODE_PRIVATE).edit().remove(key).apply()
        LocalTraces.clear(app)
        CloudSync.applied.value++   // 화면에 남은 즐겨찾기·설정도 바로 비움 (예전엔 앱을 다시 켜야 사라졌음, 2026-12-24)
        var note: String? = null
        try {
            user?.delete()?.await()
            // 계정이 지워진 뒤에만: 먼저 지우면, 다시 로그인해야 하는 경우 아이디로 로그인할 수 없게 됨
            if (token != null && !IdAccount.forget(token)) note = "계정은 지웠지만 서버의 아이디 기록을 지우지 못했어요. 문의로 삭제를 요청해 주세요"
        } catch (e: com.google.firebase.auth.FirebaseAuthRecentLoginRequiredException) {
            // 오래 전에 로그인한 계정은 보안상 다시 로그인해야 계정 자체를 지울 수 있음. 데이터는 이미 지움
            runCatching { auth.signOut() }
            note = "데이터는 지웠어요. 계정 자체를 지우려면 다시 로그인한 뒤 한 번 더 눌러 주세요"
        } catch (e: Exception) {
            Log.w(TAG, "계정 삭제 실패", e)
            runCatching { auth.signOut() }
            note = "데이터는 지웠지만 계정을 지우지는 못했어요"
        }
        refresh()
        CloudSync.restart(app)
        return note
    }

    /**
     * 이메일 가입. 익명 계정이면 그 계정에 이메일을 이어 붙여서 지금까지의 즐겨찾기·설정이 그대로 유지됨.
     * [add] 면 로그인한 지금 계정에 이메일·비밀번호를 로그인 방법으로 붙임. 성공하면 null, 아니면 보여 줄 안내.
     */
    suspend fun signUpWithEmail(context: android.content.Context, email: String, password: String, add: Boolean = false): String? {
        EmailAuth.validate(email, password, signUp = true)?.let { return it }
        return try {
            val auth = FirebaseAuth.getInstance()
            val user = auth.currentUser
            val credential = com.google.firebase.auth.EmailAuthProvider.getCredential(email.trim(), password)
            when {
                add -> linkOrSignIn(credential, add = true)
                user != null && user.isAnonymous -> user.linkWithCredential(credential).await()
                else -> auth.createUserWithEmailAndPassword(email.trim(), password).await()
            }
            refresh()
            CloudSync.restart(context.applicationContext)
            null
        } catch (e: Exception) {
            Log.w(TAG, "이메일 가입 실패", e)
            fail(e)
        }
    }

    /** 이메일 로그인. 다른 계정으로 바뀌면 그 계정의 즐겨찾기·설정을 받아 옴. 성공하면 null(또는 안내), 실패하면 안내 */
    suspend fun signInWithEmail(context: android.content.Context, email: String, password: String): String? {
        EmailAuth.validate(email, password, signUp = false)?.let { return it }
        return try {
            FirebaseAuth.getInstance().signInWithEmailAndPassword(email.trim(), password).await()
            refresh()
            CloudSync.restart(context.applicationContext)
            null
        } catch (e: Exception) {
            Log.w(TAG, "이메일 로그인 실패", e)
            EmailAuth.message((e as? com.google.firebase.auth.FirebaseAuthException)?.errorCode ?: if (e is java.io.IOException) "ERROR_NETWORK_REQUEST_FAILED" else null)
        }
    }

    /** 비밀번호 재설정 메일 보내기. 성공하면 null */
    suspend fun sendPasswordReset(email: String): String? {
        if (EmailAuth.validate(email, "x".repeat(EmailAuth.MIN_PASSWORD), signUp = false) != null) return "이메일 주소를 확인해 주세요"
        return try {
            FirebaseAuth.getInstance().sendPasswordResetEmail(email.trim()).await()
            null
        } catch (e: Exception) {
            Log.w(TAG, "비밀번호 재설정 실패", e)
            EmailAuth.message((e as? com.google.firebase.auth.FirebaseAuthException)?.errorCode ?: if (e is java.io.IOException) "ERROR_NETWORK_REQUEST_FAILED" else null)
        }
    }

    /** Firebase 오류에서 오류 코드를 뽑음 (문자 보내기 한도 초과·네트워크 오류 포함) */
    private fun codeOf(e: Exception): String? = when (e) {
        is com.google.firebase.auth.FirebaseAuthException -> e.errorCode
        is com.google.firebase.FirebaseTooManyRequestsException -> "ERROR_TOO_MANY_REQUESTS"
        is com.google.firebase.FirebaseNetworkException, is java.io.IOException -> "ERROR_NETWORK_REQUEST_FAILED"
        else -> null
    }

    private const val SWITCHED = "로그인했어요. 이 계정에 저장된 즐겨찾기와 설정을 불러올게요"

    /** 로그인 방법을 추가하려는데 그 방법이 이미 다른 계정에 붙어 있을 때 돌려주는 안내 (화면은 계정을 바꿀지 묻는 창을 띄움) */
    const val IN_USE = "이 로그인 방법은 이미 다른 계정에서 쓰고 있어요"

    /** 추가하려던 로그인 방법이 다른 계정의 것일 때, 원하면 그 계정으로 바꿀 수 있게 남겨 둔 인증 정보. 값이 있으면 화면이 물어봄 */
    val pendingSwitch = MutableStateFlow<com.google.firebase.auth.AuthCredential?>(null)

    private class InUseException : Exception()

    private fun fail(e: Exception): String = if (e is InUseException) IN_USE else EmailAuth.message(codeOf(e))

    /**
     * 두 계정을 하나로 합침: [pendingSwitch] 의 로그인 방법을 가진 다른 계정의 즐겨찾기·설정을 지금 계정에 합치고([CloudSync.mergeIn]),
     * 그 계정을 지운 뒤 그 로그인 방법(예: 전화번호)을 지금 계정에 붙임. 지금 계정의 로그인을 건드리지 않으려고
     * 다른 계정에는 따로 만든 Firebase 인스턴스로 로그인함. 성공하면 안내, 실패하면 오류 안내.
     * 지운 계정에만 있던 다른 로그인 방법(예: 그 계정의 이메일)은 함께 사라지므로 안내에 적어 다시 추가하게 함.
     */
    suspend fun mergePending(context: android.content.Context): String {
        val credential = pendingSwitch.value ?: return "합칠 계정이 없어요"
        val me = FirebaseAuth.getInstance().currentUser
        if (me == null || me.isAnonymous) { pendingSwitch.value = null; return "먼저 로그인해 주세요" }
        val app = context.applicationContext
        val main = com.google.firebase.FirebaseApp.getInstance()
        val second = runCatching { com.google.firebase.FirebaseApp.getInstance(MERGE_APP) }.getOrNull()
            ?: com.google.firebase.FirebaseApp.initializeApp(app, main.options, MERGE_APP)
        val auth2 = FirebaseAuth.getInstance(second)
        val db2 = com.google.firebase.firestore.FirebaseFirestore.getInstance(second)
        return try {
            val other = auth2.signInWithCredential(credential).await().user ?: return "다른 계정에 로그인하지 못했어요"
            if (other.uid == me.uid) return "이미 같은 계정이에요"
            val dropped = other.providerData.map { it.providerId }
                .filter { it in LoginMethods.ALL && it != credential.provider && me.providerData.none { p -> p.providerId == it } }
                .distinct()
            val otherDoc = db2.collection("users").document(other.uid)
            val data = otherDoc.get().await().data.orEmpty()
            // 먼저 지금 계정에 합쳐 올린 뒤에 지움 (중간에 실패해도 데이터가 사라지지 않게)
            CloudSync.mergeIn(app, me.uid, data)
            val otherToken = runCatching { other.getIdToken(true).await().token }.getOrNull()
            otherDoc.delete().await()
            other.delete().await()
            // 지운 계정의 아이디 기록도 서버에서 지움
            if (otherToken != null && !IdAccount.forget(otherToken)) Log.w(TAG, "합친 계정의 아이디 기록을 지우지 못함")
            val linked = runCatching { me.linkWithCredential(credential).await() }
                .onFailure { Log.w(TAG, "합친 뒤 로그인 방법 붙이기 실패", it) }.isSuccess
            refresh()
            buildString {
                append("두 계정을 하나로 합쳤어요")
                if (!linked) append(". ${LoginMethods.label(credential.provider)} 로그인은 '로그인 방법 추가'에서 한 번 더 인증해 주세요")
                if (dropped.isNotEmpty()) append(". 합쳐진 계정의 ${dropped.joinToString("·") { LoginMethods.label(it) }} 로그인은 '로그인 방법 추가'에서 다시 붙여 주세요")
            }
        } catch (e: Exception) {
            Log.w(TAG, "계정 합치기 실패", e)
            "합치지 못했어요. " + EmailAuth.message(codeOf(e))
        } finally {
            pendingSwitch.value = null
            runCatching { auth2.signOut() }
            runCatching { db2.terminate() }
            runCatching { second.delete() }
        }
    }

    private const val MERGE_APP = "account_merge"

    /** [pendingSwitch] 의 계정으로 바꿔 로그인함 (지금 계정의 데이터는 지금 계정에 그대로 남음). 성공하면 안내, 실패하면 오류 안내 */
    suspend fun switchToPending(context: android.content.Context): String {
        val credential = pendingSwitch.value ?: return "바꿀 계정이 없어요"
        return try {
            FirebaseAuth.getInstance().signInWithCredential(credential).await()
            refresh()
            CloudSync.restart(context.applicationContext)
            SWITCHED
        } catch (e: Exception) {
            Log.w(TAG, "계정 바꾸기 실패", e)
            fail(e)
        } finally {
            pendingSwitch.value = null
        }
    }

    /**
     * 새 로그인 수단을 지금 계정에 붙임. 익명 계정이면 그 계정에 이어 붙여서 즐겨찾기·설정이 그대로 유지되고,
     * 이미 다른 계정에서 쓰는 수단이면 그 계정으로 바꿔 로그인함. 바꿨으면 true.
     * [add] 면 로그인한 계정에도 이어 붙여서(같은 사람의 구글·이메일·전화번호를 한 계정으로) 계정이 둘로 갈라지지 않게 하고,
     * 그 수단이 이미 다른 계정의 것이면 바로 바꾸지 않고 [pendingSwitch] 에 남긴 뒤 [InUseException] 을 던짐.
     */
    private suspend fun linkOrSignIn(credential: com.google.firebase.auth.AuthCredential, add: Boolean = false): Boolean {
        val auth = FirebaseAuth.getInstance()
        val user = auth.currentUser
        if (add && user != null && !user.isAnonymous) {
            try {
                user.linkWithCredential(credential).await()
            } catch (e: FirebaseAuthUserCollisionException) {
                pendingSwitch.value = e.updatedCredential ?: credential
                throw InUseException()
            }
            return false
        }
        if (user == null || !user.isAnonymous) {
            auth.signInWithCredential(credential).await()
            return true
        }
        return try {
            user.linkWithCredential(credential).await()
            false
        } catch (e: FirebaseAuthUserCollisionException) {
            auth.signInWithCredential(e.updatedCredential ?: credential).await()
            true
        }
    }

    // ── 이메일 링크 로그인 (비밀번호 없이, 메일로 온 링크를 누르면 로그인) ──────────────────────────

    private const val LINK_PREFS = "ui"
    private const val LINK_EMAIL_KEY = "email_link_pending"
    private const val LINK_ADD_KEY = "email_link_add"

    /** 앱이 받은 이메일 로그인 링크. 처리되면 비움 */
    val emailLink = MutableStateFlow<String?>(null)

    fun isEmailLink(link: String?): Boolean =
        link != null && runCatching { FirebaseAuth.getInstance().isSignInWithEmailLink(link) }.getOrDefault(false)

    /** 링크를 보낼 때 적어 둔 이메일 (같은 폰에서 링크를 열면 다시 묻지 않으려고). 없으면 null */
    fun pendingLinkEmail(context: android.content.Context): String? =
        context.getSharedPreferences(LINK_PREFS, android.content.Context.MODE_PRIVATE).getString(LINK_EMAIL_KEY, null)?.takeIf { it.isNotBlank() }

    /** 로그인 링크를 메일로 보냄. [add] 면 링크를 눌렀을 때 지금 계정에 로그인 방법으로 붙임. 성공하면 null, 아니면 보여 줄 안내 */
    suspend fun sendEmailLink(context: android.content.Context, email: String, add: Boolean = false): String? {
        EmailAuth.validateEmail(email)?.let { return it }
        return try {
            val projectId = com.google.firebase.FirebaseApp.getInstance().options.projectId ?: return "이메일 링크를 아직 쓸 수 없어요"
            val settings = com.google.firebase.auth.ActionCodeSettings.newBuilder()
                .setUrl("https://$projectId.firebaseapp.com/finishSignUp")
                .setHandleCodeInApp(true)
                .setAndroidPackageName(context.packageName, false, null)
                .build()
            FirebaseAuth.getInstance().sendSignInLinkToEmail(email.trim(), settings).await()
            context.getSharedPreferences(LINK_PREFS, android.content.Context.MODE_PRIVATE).edit().putString(LINK_EMAIL_KEY, email.trim()).putBoolean(LINK_ADD_KEY, add).apply()
            null
        } catch (e: Exception) {
            Log.w(TAG, "이메일 링크 보내기 실패", e)
            EmailAuth.message(codeOf(e))
        }
    }

    /** 받은 링크로 로그인을 마침. [email] 을 생략하면 링크를 보낼 때 적어 둔 이메일을 씀. 성공하면 null(또는 안내), 실패하면 안내 */
    suspend fun completeEmailLink(context: android.content.Context, link: String, email: String? = null): String? {
        val address = (email ?: pendingLinkEmail(context)).orEmpty().trim()
        EmailAuth.validateEmail(address)?.let { return it }
        val prefs = context.getSharedPreferences(LINK_PREFS, android.content.Context.MODE_PRIVATE)
        return try {
            if (!FirebaseAuth.getInstance().isSignInWithEmailLink(link)) return EmailAuth.message("ERROR_INVALID_ACTION_CODE")
            val add = prefs.getBoolean(LINK_ADD_KEY, false)
            val switched = try {
                linkOrSignIn(com.google.firebase.auth.EmailAuthProvider.getCredentialWithLink(address, link), add)
            } finally {
                if (add) prefs.edit().remove(LINK_ADD_KEY).apply()
            }
            prefs.edit().remove(LINK_EMAIL_KEY).apply()
            emailLink.value = null
            refresh()
            CloudSync.restart(context.applicationContext)
            if (switched) SWITCHED else null
        } catch (e: Exception) {
            Log.w(TAG, "이메일 링크 로그인 실패", e)
            fail(e)
        }
    }

    // ── 전화번호 로그인 (문자로 온 인증번호) ───────────────────────────────────────────────────────

    private var phoneVerificationId: String? = null
    private var phoneResendToken: com.google.firebase.auth.PhoneAuthProvider.ForceResendingToken? = null
    private var phoneAdd = false

    /**
     * 인증번호 문자를 보냄 ([e164] 는 +82… 형식). 문자를 보내면 [onSent], 끝나면 [onDone]: 실패하면 안내,
     * 기기가 문자를 알아서 읽어 바로 로그인된 경우엔 null(또는 계정이 바뀐 안내). [resend] 가 true 면 같은 번호로 다시 보냄.
     * [add] 면 인증이 끝났을 때 지금 계정에 전화번호를 로그인 방법으로 붙임.
     */
    fun sendPhoneCode(activity: Activity, e164: String, resend: Boolean, add: Boolean = false, onSent: () -> Unit, onDone: (String?) -> Unit) {
        phoneAdd = add
        val auth = FirebaseAuth.getInstance()
        auth.useAppLanguage()
        val callbacks = object : com.google.firebase.auth.PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
            override fun onVerificationCompleted(credential: com.google.firebase.auth.PhoneAuthCredential) {
                kotlinx.coroutines.MainScope().launch { onDone(signInWithPhone(activity.applicationContext, credential)) }
            }

            override fun onVerificationFailed(e: com.google.firebase.FirebaseException) {
                Log.w(TAG, "전화번호 인증 실패", e)
                onDone(EmailAuth.message(codeOf(e)))
            }

            override fun onCodeSent(verificationId: String, token: com.google.firebase.auth.PhoneAuthProvider.ForceResendingToken) {
                phoneVerificationId = verificationId
                phoneResendToken = token
                onSent()
            }
        }
        val builder = com.google.firebase.auth.PhoneAuthOptions.newBuilder(auth)
            .setPhoneNumber(e164)
            .setTimeout(60L, java.util.concurrent.TimeUnit.SECONDS)
            .setActivity(activity)
            .setCallbacks(callbacks)
        if (resend) phoneResendToken?.let { builder.setForceResendingToken(it) }
        com.google.firebase.auth.PhoneAuthProvider.verifyPhoneNumber(builder.build())
    }

    /** 문자로 받은 인증번호로 로그인을 마침. 성공하면 null(또는 안내), 실패하면 안내 */
    suspend fun confirmPhoneCode(context: android.content.Context, code: String): String? {
        val id = phoneVerificationId ?: return "인증번호를 먼저 받아 주세요"
        if (!PhoneNumber.isCode(code)) return "인증번호 ${PhoneNumber.CODE_LENGTH}자리를 입력해 주세요"
        return signInWithPhone(context, com.google.firebase.auth.PhoneAuthProvider.getCredential(id, code.trim()))
    }

    private suspend fun signInWithPhone(context: android.content.Context, credential: com.google.firebase.auth.PhoneAuthCredential): String? = try {
        val switched = linkOrSignIn(credential, phoneAdd)
        phoneVerificationId = null
        phoneResendToken = null
        refresh()
        CloudSync.restart(context.applicationContext)
        if (switched) SWITCHED else null
    } catch (e: Exception) {
        Log.w(TAG, "전화번호 로그인 실패", e)
        fail(e)
    }

    fun signOut(activity: Activity) {
        runCatching { FirebaseAuth.getInstance().signOut() }
        CloudSync.restart(activity.applicationContext)
        refresh()
    }
}
