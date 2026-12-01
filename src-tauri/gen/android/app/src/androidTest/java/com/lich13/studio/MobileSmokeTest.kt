package com.lich13.studio

import android.content.Intent
import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.accessibilityservice.AccessibilityServiceInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import org.json.JSONTokener
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** A separate instrumentation APK. No test routes or JS bridges enter the app. */
@RunWith(AndroidJUnit4::class)
class MobileSmokeTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context get() = instrumentation.targetContext
    private fun waitFor(label: String, condition: () -> Boolean) {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(45)
        while (System.nanoTime() < until) {
            if (condition()) return
            Thread.sleep(100)
        }
        // Report only readiness flags and fixture comparisons, never saved values.
        val state = js("""
            (() => {
              let provider;
              try {
                const state = JSON.parse(localStorage.getItem('persist:cherry-studio'));
                provider = JSON.parse(state.llm).providers.find(p => p.name === 'Android CI provider');
              } catch {}
              const input = document.querySelector('input[name=apiHost]');
              const expected = 'http://127.0.0.1:18765/v1';
              return JSON.stringify({
                ready: document.readyState,
                rootChildren: document.getElementById('root')?.childElementCount,
                startupLogo: !!document.querySelector('#root img[alt=lich13studio]'),
                startupError: !!document.querySelector('#root > main > button'),
                onboarding: !!document.querySelector('button.ant-btn-text'),
                home: !!document.querySelector('#home-page'),
                focused: document.activeElement?.tagName,
                providerSaved: !!provider,
                addressSaved: provider?.apiHost === expected,
                addressInput: !!input,
                addressNormalized: input?.value === expected,
                addressMatchesSaved: !!provider && input?.value === provider.apiHost
              });
            })()
        """.trimIndent())
        fail("Timed out: $label; renderer=$state")
    }
    private fun js(source: String): Any? {
        val latch = CountDownLatch(1)
        var result: String? = null
        instrumentation.runOnMainSync {
            val web = MainActivity.web.get()
            if (web != null && web.isAttachedToWindow) {
                web.evaluateJavascript(source) { result = it; latch.countDown() }
            } else {
                latch.countDown()
            }
        }
        assertTrue("WebView did not respond", latch.await(10, TimeUnit.SECONDS))
        return result?.let { JSONTokener(it).nextValue() }
    }
    private fun activity(): MainActivity {
        var current: MainActivity? = null
        instrumentation.runOnMainSync {
            current = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).filterIsInstance<MainActivity>().singleOrNull()
        }
        return checkNotNull(current) { "No resumed main activity" }
    }
    private fun pressBack() {
        val current = activity()
        instrumentation.runOnMainSync { current.onBackPressedDispatcher.onBackPressed() }
    }
    private fun allowNotification(node: AccessibilityNodeInfo?): Boolean {
        if (node == null) return false
        if (node.viewIdResourceName?.endsWith(":id/permission_allow_button") == true) {
            return node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        }
        for (index in 0 until node.childCount) if (allowNotification(node.getChild(index))) return true
        return false
    }
    private fun verifyNotificationPermission() {
        val automation = instrumentation.uiAutomation
        automation.serviceInfo = automation.serviceInfo.apply { flags = flags or AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS }
        val needsPrompt = Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        val request = "window.__notificationOutcome='pending';void window.__TAURI_INTERNALS__.invoke('mobile_command',{command:'notificationPermission',args:{request:true}}).then(r=>window.__notificationOutcome=r.granted?'granted':'denied',()=>window.__notificationOutcome='error')"
        js(request)
        if (needsPrompt) waitFor("notification permission dialog") { allowNotification(automation.rootInActiveWindow) }
        waitFor("notification permission callback") { js("window.__notificationOutcome") == "granted" }
        // Repeating an already-granted request must also resolve.
        js(request)
        waitFor("already-granted notification callback") { js("window.__notificationOutcome") == "granted" }
    }
    private fun fillInput(name: String, value: String) {
        val selector = org.json.JSONObject.quote("input[name='$name']")
        val literal = org.json.JSONObject.quote(value)
        assertEquals(true, js("""
            (() => {
              const input = document.querySelector($selector);
              if (!input) return false;
              input.focus();
              input.addEventListener('focusout', () => input.dataset.blurred = 'true', { once: true });
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, $literal);
              input.dispatchEvent(new Event('input', { bubbles: true }));
              // The value property changes before React commits the controlled input.
              // Mark a later frame so blur cannot use the previous render's handler.
              requestAnimationFrame(() => requestAnimationFrame(() => input.dataset.committed = 'true'));
              return true;
            })()
        """.trimIndent()))
        waitFor("input value committed") { js("document.querySelector($selector)?.value === $literal && document.querySelector($selector)?.dataset.committed === 'true'") == true }
        // Instrumentation can evaluate JS while the WebView lacks window focus.
        // Deliver React's bubbling blur event explicitly if native blur did not fire.
        js("""
            (() => {
              const input = document.querySelector($selector);
              input.blur();
              if (input.dataset.blurred !== 'true') input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            })()
        """.trimIndent())
        waitFor("input blur delivered") { js("document.querySelector($selector)?.dataset.blurred === 'true'") == true }
    }

    private fun dispatchWebSwipe(startXRatio: Float, endXRatio: Float, yRatio: Float = 0.45f) {
        var startX = 0f
        var endX = 0f
        var y = 0f
        instrumentation.runOnMainSync {
            val web = checkNotNull(MainActivity.web.get()) { "WebView not attached" }
            startX = web.width * startXRatio
            endX = web.width * endXRatio
            y = web.height * yRatio
        }
        val downTime = SystemClock.uptimeMillis()
        instrumentation.runOnMainSync {
            val web = checkNotNull(MainActivity.web.get()) { "WebView not attached" }
            val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, startX, y, 0)
            down.source = InputDevice.SOURCE_TOUCHSCREEN
            web.dispatchTouchEvent(down)
            down.recycle()
        }
        val steps = 8
        for (i in 1..steps) {
            Thread.sleep(16)
            val fraction = i.toFloat() / steps
            val x = startX + (endX - startX) * fraction
            val eventTime = SystemClock.uptimeMillis()
            instrumentation.runOnMainSync {
                val web = checkNotNull(MainActivity.web.get()) { "WebView not attached" }
                val move = MotionEvent.obtain(downTime, eventTime, MotionEvent.ACTION_MOVE, x, y, 0)
                move.source = InputDevice.SOURCE_TOUCHSCREEN
                web.dispatchTouchEvent(move)
                move.recycle()
            }
        }
        Thread.sleep(16)
        val upTime = SystemClock.uptimeMillis()
        instrumentation.runOnMainSync {
            val web = checkNotNull(MainActivity.web.get()) { "WebView not attached" }
            val up = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, endX, y, 0)
            up.source = InputDevice.SOURCE_TOUCHSCREEN
            web.dispatchTouchEvent(up)
            up.recycle()
        }
    }

    @Test fun providerSettingsKeepCredentialsPrivate() {
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("renderer ready") { js("!!document.querySelector('button.ant-btn-text') || !!document.querySelector('#home-page')") == true }
        if (js("localStorage.getItem('onboarding-completed') === 'true'") != true) {
            js("document.querySelector('button.ant-btn-text').click()")
        }
        waitFor("home after onboarding") { js("!!document.querySelector('#home-page')") == true }
        waitFor("3-tab bottom navigation") { js("document.querySelectorAll('nav.mobile-navigation button').length") == 3 }
        js("document.querySelector('nav.mobile-navigation button:last-child').click()")
        waitFor("settings index") { js("!!document.querySelector('[data-settings-entry=\"provider\"]')") == true }
        js("document.querySelector('[data-settings-entry=\"provider\"]').click()")
        waitFor("provider settings") { js("location.hash.endsWith('/settings/provider')") == true }
        waitFor("add provider button") {
            js("Array.from(document.querySelectorAll('#content-container button')).some(button => button.querySelector('svg.lucide-plus'))") == true
        }
        js("Array.from(document.querySelectorAll('#content-container button')).find(button => button.querySelector('svg.lucide-plus')).click()")
        waitFor("provider name dialog") { js("!!document.querySelector('input[name=providerName]')") == true }
        fillInput("providerName", "Android CI provider")
        js("document.querySelector('.ant-modal-footer .ant-btn-primary').click()")
        waitFor("provider settings form") { js("!!document.querySelector('input[name=apiHost]') && !document.querySelector('input[name=providerName]')") == true }
        fillInput("apiHost", "http://127.0.0.1:18765//v1/v1")
        val providers = "JSON.parse(JSON.parse(localStorage.getItem('persist:cherry-studio')).llm).providers"
        waitFor("normalized address persisted") {
            js("$providers.some(p=>p.name==='Android CI provider' && p.apiHost==='http://127.0.0.1:18765/v1')") == true
        }
        fillInput("apiKey", "ci-only-model-key")
        waitFor("protected persistence") {
            js("$providers.some(p=>p.name==='Android CI provider' && p.apiKey.startsWith('lich13-secret:'))") == true
        }
        assertEquals(false, js("document.body.innerText.includes('ci-only-model-key')"))
        assertEquals(false, js("JSON.stringify(localStorage).includes('ci-only-model-key')"))
        val vault = File(context.noBackupFilesDir, "credentials-v1.json")
        assertTrue(vault.isFile)
        assertFalse(vault.readText().contains("ci-only-model-key"))
        assertEquals(true, js("document.documentElement.dataset.runtime === 'android'"))
        assertEquals(true, js("document.documentElement.scrollWidth <= innerWidth + 1"))
        // Unwind provider detail -> provider list -> settings index -> History tab -> Chat tab
        pressBack()
        waitFor("provider list after detail back") { js("!document.querySelector('input[name=apiHost]')") == true }
        pressBack()
        waitFor("settings index after back") { js("!!document.querySelector('[data-settings-entry=\"provider\"]')") == true }
        js("document.querySelector('nav.mobile-navigation button:nth-child(2)').click()")
        waitFor("history tab") { js("location.hash.endsWith('/history')") == true }
        assertEquals(true, js("document.documentElement.scrollWidth <= innerWidth + 1"))
        js("document.querySelector('nav.mobile-navigation button:first-child').click()")
        waitFor("return to home") { js("!!document.querySelector('#home-page')") == true }
        verifyNotificationPermission()
    }

    @Test fun nativeModelAndProviderSelectorsRemainStable() {
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("home after selector test start") { js("!!document.querySelector('#home-page')") == true }
        waitFor("mobile model picker trigger") {
            js("!!document.querySelector('[data-testid=\"mobile-model-trigger\"]')") == true
        }
        js("document.querySelector('[data-testid=\"mobile-model-trigger\"]').click()")
        waitFor("mobile model picker sheet") {
            js("!!document.querySelector('[data-testid=\"mobile-model-picker-sheet\"]')") == true
        }

        // Select an OpenAI model via bottom sheet, then bind Android CI provider
        assertEquals(true, js("""
            (() => {
              const btn = Array.from(document.querySelectorAll('[data-testid="mobile-model-options"] button[data-model-key]'))
                .find(el => !el.disabled && JSON.parse(el.dataset.modelKey)[0] === 'openai');
              if (!btn) return false;
              window.__expectedModel = JSON.parse(btn.dataset.modelKey)[1];
              btn.click();
              return true;
            })()
        """.trimIndent()))
        waitFor("provider chip available for selected model") {
            js("Array.from(document.querySelectorAll('[data-testid=\"mobile-provider-options\"] button')).some(el => !el.disabled && el.textContent.includes('Android CI provider'))") == true
        }
        assertEquals(true, js("""
            (() => {
              const chip = Array.from(document.querySelectorAll('[data-testid="mobile-provider-options"] button'))
                .find(el => !el.disabled && el.textContent.includes('Android CI provider'));
              if (!chip) return false;
              chip.click();
              return true;
            })()
        """.trimIndent()))
        waitFor("provider selection persisted without issue") {
            js("!document.querySelector('[data-testid=\"mobile-model-picker-issue\"]') && document.querySelector('[data-testid=\"mobile-provider-options\"] button[aria-pressed=\"true\"]')?.textContent?.includes('Android CI provider')") == true
        }
        pressBack()
        waitFor("model picker sheet dismissed by back") {
            js("!document.querySelector('[data-testid=\"mobile-model-picker-sheet\"]')") == true
        }
        assertEquals(true, js("document.documentElement.scrollWidth <= innerWidth + 1"))
        js("delete window.__expectedModel")

        // Real mid-screen right swipe opens the left Topics & Assistants drawer without conflicting with edge back
        dispatchWebSwipe(0.25f, 0.80f, 0.45f)
        waitFor("mobile drawer opened by touch swipe") {
            js("!!document.querySelector('[data-testid=\"assistants-mobile-drawer\"]')") == true
        }
        assertEquals(true, js("document.documentElement.scrollWidth <= innerWidth + 1"))
        pressBack()
        waitFor("mobile drawer dismissed by back") {
            js("!document.querySelector('[data-testid=\"assistants-mobile-drawer\"]')") == true
        }
    }

    /** Run in a second instrumentation process after force-stopping the first. */
    @Test fun credentialsSurviveProcessRestart() {
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("cold restarted renderer") { js("!!document.querySelector('#home-page')") == true }
        assertEquals(false, js("JSON.stringify(localStorage).includes('ci-only-model-key')"))
        val providers = "JSON.parse(JSON.parse(localStorage.getItem('persist:cherry-studio')).llm).providers"
        assertEquals(1, (js("$providers.filter(p=>p.name==='Android CI provider').length") as Number).toInt())
        assertEquals(true, js("$providers.find(p=>p.name==='Android CI provider').apiKey.startsWith('lich13-secret:')"))
        val vault = File(context.noBackupFilesDir, "credentials-v1.json")
        assertTrue(vault.isFile)
        assertFalse(vault.readText().contains("ci-only-model-key"))
        val launched = activity()
        assertNull(launched.intent.data)
        instrumentation.runOnMainSync { launched.finish() }
        waitFor("activity destroyed cleanly") {
            var destroyed = false
            instrumentation.runOnMainSync {
                destroyed = launched.isDestroyed && MainActivity.web.get() == null
            }
            destroyed
        }
        instrumentation.waitForIdleSync()
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("cached process relaunched activity") {
            var relaunched = false
            instrumentation.runOnMainSync {
                val resumed = ActivityLifecycleMonitorRegistry.getInstance()
                    .getActivitiesInStage(Stage.RESUMED)
                    .filterIsInstance<MainActivity>()
                    .singleOrNull()
                relaunched = resumed != null && resumed !== launched
            }
            relaunched
        }
        waitFor("cached process relaunched renderer") { js("!!document.querySelector('#home-page')") == true }
        assertEquals(false, js("JSON.stringify(localStorage).includes('ci-only-model-key')"))
        assertEquals(true, js("$providers.find(p=>p.name==='Android CI provider').apiKey.startsWith('lich13-secret:')"))
        js("window.__vaultCheck='pending';void window.__TAURI_INTERNALS__.invoke('mobile_command',{command:'readCredentials'}).then(r=>{const parsed=JSON.parse(r.value);window.__vaultCheck=Object.keys(parsed).length>0?'ok':'empty'},()=>window.__vaultCheck='error')")
        waitFor("credentials readable after cached relaunch") { js("window.__vaultCheck") == "ok" }
        js("delete window.__vaultCheck")

        // Verify ccswitch://v1/import deep-link takeover, intent scrubbing, system Back cancel without deadlock, and Keystore import.
        val cancelLink = Uri.Builder().scheme("ccswitch").authority("v1").appendPath("import")
            .appendQueryParameter("resource", "provider")
            .appendQueryParameter("app", "codex")
            .appendQueryParameter("name", "CCS Cancel Test")
            .appendQueryParameter("endpoint", "http://127.0.0.1:18765/v1")
            .appendQueryParameter("apiKey", "ci-only-model-key")
            .build().toString()
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(cancelLink), context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("ccswitch cancel confirmation modal") { js("!!document.querySelector('input[name=importProviderName]')") == true }
        val current = activity()
        assertNull(current.intent.data)
        assertEquals(false, js("document.body.innerText.includes('ci-only-model-key')"))
        instrumentation.runOnMainSync { current.onBackPressedDispatcher.onBackPressed() }
        waitFor("ccswitch modal dismissed by back button") { js("!document.querySelector('input[name=importProviderName]')") == true }

        val confirmLink = Uri.Builder().scheme("ccswitch").authority("v1").appendPath("import")
            .appendQueryParameter("resource", "provider")
            .appendQueryParameter("app", "claude")
            .appendQueryParameter("apiFormat", "openai_responses")
            .appendQueryParameter("name", "CCS Imported Provider")
            .appendQueryParameter("endpoint", "http://127.0.0.1:18765/primary,http://127.0.0.1:18765/backup")
            .appendQueryParameter("apiKey", "ci-only-model-key")
            .appendQueryParameter("model", "gpt-6-astra")
            .build().toString()
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(confirmLink), context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("ccswitch confirm modal after back") { js("!!document.querySelector('input[name=importProviderName]')") == true }
        assertNull(activity().intent.data)
        js("document.querySelector('.ant-modal-footer .ant-btn-primary').click()")
        waitFor("ccswitch provider persisted with redacted key") {
            js("$providers.some(p=>p.name==='CCS Imported Provider' && p.apiHost==='http://127.0.0.1:18765/primary/v1' && p.apiKey.startsWith('lich13-secret:'))") == true
        }
        assertEquals(false, js("JSON.stringify(localStorage).includes('ci-only-model-key')"))
        assertFalse(vault.readText().contains("ci-only-model-key"))
    }
}
