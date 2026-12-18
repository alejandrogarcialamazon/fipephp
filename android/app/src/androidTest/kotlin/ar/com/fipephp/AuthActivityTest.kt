package ar.com.fipephp

import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import ar.com.fipephp.ui.MainActivity
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

/** Solo formulario sin sesión/red. Ejecutar en dispositivo/emulador de pruebas. */
class AuthActivityTest {
    @Before fun clearLocalSession() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as FipeApplication
        app.container.sessions.beginLogout()
    }
    private fun waitForForm(scenario: ActivityScenario<MainActivity>) {
        val deadline = SystemClock.uptimeMillis() + 5000
        while (SystemClock.uptimeMillis() < deadline) {
            var ready = false
            scenario.onActivity { ready = it.findViewById<View>(R.id.authPanel).visibility == View.VISIBLE }
            if (ready) return
            SystemClock.sleep(25)
        }
        fail("El formulario no apareció sin sesión local")
    }
    @Test fun registrationValidatesFieldsAndSwitchingErasesPasswords() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitForForm(scenario)
            scenario.onActivity { activity ->
                activity.findViewById<Button>(R.id.switchAuth).performClick()
            }
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity { activity ->
                assertEquals(View.VISIBLE, activity.findViewById<View>(R.id.name).visibility)
                activity.findViewById<EditText>(R.id.email).setText("invalid")
                activity.findViewById<EditText>(R.id.password).setText("short")
                activity.findViewById<EditText>(R.id.confirmation).setText("other")
                activity.findViewById<Button>(R.id.submitAuth).performClick()
            }
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            scenario.onActivity { activity ->
                assertNotNull(activity.findViewById<EditText>(R.id.name).error)
                assertNotNull(activity.findViewById<EditText>(R.id.email).error)
                assertNotNull(activity.findViewById<EditText>(R.id.password).error)
                assertNotNull(activity.findViewById<EditText>(R.id.confirmation).error)
                activity.findViewById<Button>(R.id.switchAuth).performClick()
                assertEquals("", activity.findViewById<EditText>(R.id.password).text.toString())
                assertEquals("", activity.findViewById<EditText>(R.id.confirmation).text.toString())
            }
        }
    }
    @Test fun recreationDoesNotRestorePasswordOrSaveItInViewState() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitForForm(scenario)
            scenario.onActivity { activity ->
                val password = activity.findViewById<EditText>(R.id.password)
                password.setText("private password")
                assertFalse(password.isSaveEnabled)
                assertTrue(activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
            }
            scenario.recreate(); waitForForm(scenario)
            scenario.onActivity { activity -> assertEquals("", activity.findViewById<EditText>(R.id.password).text.toString()) }
        }
    }
    @Test fun backgroundingClearsPasswordBeforeReturningToForm() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitForForm(scenario)
            scenario.onActivity { it.findViewById<EditText>(R.id.password).setText("private password") }
            scenario.moveToState(Lifecycle.State.CREATED)
            scenario.moveToState(Lifecycle.State.RESUMED)
            scenario.onActivity { assertEquals("", it.findViewById<EditText>(R.id.password).text.toString()) }
        }
    }
}
