package com.lich13.studio

import android.app.Activity
import android.app.NotificationManager
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import android.view.View
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.*
import app.tauri.plugin.*
import java.io.File
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

@InvokeArg
class MobileArgs {
    var id: String = ""
    var value: String = ""
    var path: String = ""
    var name: String = ""
    var url: String = ""
    var request: Boolean = false
    var html: String = ""
    var fileName: String = ""
    var dark: Boolean = false
    var backgroundColor: String = ""
}

@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "taskNotifications")])
class MobileRuntimePlugin(private val activity: Activity) : Plugin(activity) {
    private val appContext = activity.applicationContext
    @Volatile private var resumedActivity: Activity? = null
    private val alias = "lich13studio.credentials.v1"
    private val credentialLock = Any()
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val notificationRequests = mutableListOf<Invoke>()
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private fun currentActivity(): Activity = resumedActivity ?: PluginManager.activity ?: activity
    override fun onResume(activity: AppCompatActivity) { resumedActivity = activity }
    override fun onDestroy(activity: AppCompatActivity) { if (resumedActivity === activity) resumedActivity = null }
    private fun notificationsGranted() = appContext.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
    @Command fun notificationPermission(invoke: Invoke) {
        val request = invoke.parseArgs(MobileArgs::class.java).request
        currentActivity().runOnUiThread {
            // Always resolve already-granted requests, including concurrent callers.
            if (!request || Build.VERSION.SDK_INT < 33 || appContext.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                invoke.resolve(JSObject().put("granted", notificationsGranted()))
            } else {
                val shouldRequest = synchronized(notificationRequests) {
                    notificationRequests.add(invoke)
                    notificationRequests.size == 1
                }
                if (shouldRequest) {
                    try { requestPermissionForAlias("taskNotifications", invoke, "notificationPermissionResult") }
                    catch (_: Exception) { finishNotificationRequests() }
                }
            }
        }
    }
    @PermissionCallback fun notificationPermissionResult(invoke: Invoke) { finishNotificationRequests() }
    private fun finishNotificationRequests() {
        val pending = synchronized(notificationRequests) {
            notificationRequests.toList().also { notificationRequests.clear() }
        }
        val result = JSObject().put("granted", notificationsGranted())
        pending.forEach { it.resolve(result) }
    }
    private fun file() = AtomicFile(File(appContext.noBackupFilesDir, "credentials-v1.json"))
    private fun secret(create: Boolean): SecretKey {
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).setRandomizedEncryptionRequired(true).build())
        }.generateKey()
    }
    @Command fun readCredentials(invoke: Invoke) {
        try {
            val value = synchronized(credentialLock) {
                val file = file()
                if (!file.baseFile.exists()) "{}" else {
                    val saved = JSONObject(file.openRead().use { it.readBytes().toString(Charsets.UTF_8) })
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.DECRYPT_MODE, secret(false), GCMParameterSpec(128, Base64.decode(saved.getString("iv"), Base64.NO_WRAP)))
                    cipher.updateAAD(alias.toByteArray())
                    cipher.doFinal(Base64.decode(saved.getString("ciphertext"), Base64.NO_WRAP)).toString(Charsets.UTF_8)
                }
            }
            invoke.resolve(JSObject().put("value", value))
        } catch (_: Exception) { invoke.reject("安全存储读取失败") }
    }
    @Command fun writeCredentials(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(MobileArgs::class.java)
            require(args.value.length <= 4 * 1024 * 1024)
            JSONObject(args.value)
            synchronized(credentialLock) {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, secret(true)); cipher.updateAAD(alias.toByteArray())
                val saved = JSONObject().put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                    .put("ciphertext", Base64.encodeToString(cipher.doFinal(args.value.toByteArray()), Base64.NO_WRAP))
                val file = file(); val stream = file.startWrite()
                try { stream.write(saved.toString().toByteArray()); file.finishWrite(stream) }
                catch (error: Exception) { file.failWrite(stream); throw error }
            }
            invoke.resolve()
        } catch (_: Exception) { invoke.reject("安全存储写入失败") }
    }
    @Command fun clearCredentials(invoke: Invoke) {
        try { synchronized(credentialLock) { file().delete(); store.deleteEntry(alias) }; invoke.resolve() }
        catch (_: Exception) { invoke.reject("安全存储删除失败") }
    }
    @Command fun beginTask(invoke: Invoke) {
        try { BackgroundService.begin(appContext, invoke.parseArgs(MobileArgs::class.java).id); invoke.resolve() }
        catch (_: Exception) { invoke.reject("无法启动后台任务") }
    }
    @Command fun endTask(invoke: Invoke) { BackgroundService.end(appContext, invoke.parseArgs(MobileArgs::class.java).id); invoke.resolve() }
    @Command fun stopTasks(invoke: Invoke) { BackgroundService.stopAll(appContext, "user-stop"); invoke.resolve() }
    @Command fun takePendingImports(invoke: Invoke) {
        val items = JSArray()
        MainActivity.takePendingImports().forEach { items.put(it) }
        invoke.resolve(JSObject().put("items", items))
    }
    @Command fun taskState(invoke: Invoke) { invoke.resolve(JSObject().put("stoppedReason", BackgroundService.stoppedReason)) }
    @Command fun background(invoke: Invoke) {
        val active = currentActivity()
        active.runOnUiThread { active.moveTaskToBack(true); invoke.resolve() }
    }
    @Command fun openUrl(invoke: Invoke) {
        try {
            val uri = Uri.parse(invoke.parseArgs(MobileArgs::class.java).url)
            require(uri.scheme in listOf("https", "http", "mailto", "tel"))
            currentActivity().startActivity(Intent(Intent.ACTION_VIEW, uri)); invoke.resolve()
        } catch (_: Exception) { invoke.reject("无法打开链接") }
    }
    @Command fun openHtmlArtifact(invoke: Invoke) {
        val args = invoke.parseArgs(MobileArgs::class.java)
        val maxHtmlBytes = 16 * 1024 * 1024
        if (args.html.length > maxHtmlBytes) {
            invoke.reject("HTML 内容过大")
            return
        }
        ioExecutor.execute {
            try {
                val htmlBytes = args.html.toByteArray(Charsets.UTF_8)
                if (htmlBytes.size > maxHtmlBytes) {
                    invoke.reject("HTML 内容过大")
                    return@execute
                }
                val artifactsDir = File(appContext.cacheDir, "artifacts")
                if (!artifactsDir.exists()) artifactsDir.mkdirs()
                val cutoff = System.currentTimeMillis() - 3600_000L
                artifactsDir.listFiles()?.forEach { candidate ->
                    if (candidate.isFile && candidate.lastModified() < cutoff) {
                        candidate.delete()
                    }
                }
                val rawName = args.fileName.trim()
                    .substringAfterLast('/')
                    .substringAfterLast('\\')
                    .replace(Regex("[^A-Za-z0-9._-]"), "_")
                    .trim('.')
                val baseName = if (rawName.isBlank()) "artifacts-preview.html"
                else if (rawName.endsWith(".html", ignoreCase = true) || rawName.endsWith(".htm", ignoreCase = true)) rawName
                else "$rawName.html"
                val outFile = File(artifactsDir, "${UUID.randomUUID()}-$baseName")
                outFile.writeBytes(htmlBytes)
                val uri = FileProvider.getUriForFile(appContext, "${appContext.packageName}.fileprovider", outFile)
                val intent = Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "text/html")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                val active = currentActivity()
                active.runOnUiThread {
                    try {
                        active.startActivity(intent)
                        invoke.resolve(JSObject().put("opened", true))
                    } catch (_: ActivityNotFoundException) {
                        invoke.reject("未找到可打开 HTML 的外部应用")
                    } catch (_: Exception) {
                        invoke.reject("无法打开 HTML 文件")
                    }
                }
            } catch (_: Exception) {
                invoke.reject("无法打开 HTML 文件")
            }
        }
    }
    @Command fun setSystemBars(invoke: Invoke) {
        val args = invoke.parseArgs(MobileArgs::class.java)
        val active = currentActivity()
        active.runOnUiThread {
            try {
                val window = active.window
                val controller = WindowInsetsControllerCompat(window, window.decorView)
                val lightIcons = !args.dark
                controller.isAppearanceLightStatusBars = lightIcons
                controller.isAppearanceLightNavigationBars = lightIcons
                if (args.backgroundColor.isNotBlank()) {
                    val color = Color.parseColor(args.backgroundColor)
                    window.decorView.setBackgroundColor(color)
                    (MainActivity.web.get()?.parent as? View)?.setBackgroundColor(color)
                    @Suppress("DEPRECATION")
                    if (Build.VERSION.SDK_INT < 35) {
                        window.statusBarColor = color
                        window.navigationBarColor = color
                    }
                }
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject("无法更新系统栏样式")
            }
        }
    }
    @Command fun saveFile(invoke: Invoke) {
        val args = invoke.parseArgs(MobileArgs::class.java)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, args.name)
        startActivityForResult(invoke, intent, "savedFile")
    }
    @ActivityCallback fun savedFile(invoke: Invoke, result: ActivityResult) {
        val uri = try { result.data?.data } catch (_: Exception) { null }
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.resolve(JSObject().put("uri", ""))
            return
        }
        val sourcePath = try {
            invoke.parseArgs(MobileArgs::class.java).path
        } catch (_: Exception) {
            invoke.reject("文件导出失败")
            return
        }
        ioExecutor.execute {
            try {
                val source = File(sourcePath)
                require(source.canonicalPath.startsWith(appContext.filesDir.parentFile!!.canonicalPath + "/"))
                appContext.contentResolver.openOutputStream(uri, "wt")!!.use { output ->
                    source.inputStream().use { it.copyTo(output) }
                }
                invoke.resolve(JSObject().put("uri", uri.toString()))
            } catch (_: Exception) {
                invoke.reject("文件导出失败")
            }
        }
    }
}
