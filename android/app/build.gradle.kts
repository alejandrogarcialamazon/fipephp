import java.net.URI

plugins { id("com.android.application"); kotlin("android") }
val debugEndpoint = providers.gradleProperty("fipephp.debugApiBaseUrl").getOrElse("http://10.0.2.2:8080/api/v1/")
val releaseEndpoint = providers.gradleProperty("fipephp.apiBaseUrl").getOrElse("")
fun literal(value: String): String = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "\\r") + "\""
android {
    namespace = "ar.com.fipephp"
    compileSdk = 36
    defaultConfig {
        applicationId = "ar.com.fipephp"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs.getByName("debug") { storeFile = file("../.local/debug.keystore") }
    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            buildConfigField("String", "API_BASE_URL", literal(debugEndpoint))
        }
        release {
            isMinifyEnabled = false
            buildConfigField("String", "API_BASE_URL", literal(releaseEndpoint))
        }
    }
    buildFeatures { buildConfig = true; viewBinding = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}
kotlin { jvmToolchain(17) }
val validateReleaseEndpoint by tasks.registering {
    doLast {
        val uri = runCatching { URI(releaseEndpoint) }.getOrNull()
        require(uri != null && uri.scheme == "https" && !uri.host.isNullOrBlank() && (uri.port == -1 || uri.port in 1..65535) && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null && uri.rawPath == "/api/v1/") {
            "Release requiere -Pfipephp.apiBaseUrl=https://HOST/api/v1/ (sin credenciales, query ni fragment)."
        }
    }
}
val validateDebugEndpoint by tasks.registering {
    doLast {
        val uri = runCatching { URI(debugEndpoint) }.getOrNull()
        require(uri != null && (uri.scheme == "https" || (uri.scheme == "http" && uri.host in setOf("10.0.2.2", "127.0.0.1", "localhost"))) && !uri.host.isNullOrBlank() && (uri.port == -1 || uri.port in 1..65535) && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null && uri.rawPath == "/api/v1/") {
            "Debug requiere HTTPS o HTTP local/emulador, con ruta /api/v1/ y sin credenciales."
        }
    }
}
tasks.matching { it.name == "preDebugBuild" }.configureEach { dependsOn(validateDebugEndpoint) }
tasks.matching { it.name == "preReleaseBuild" }.configureEach { dependsOn(validateReleaseEndpoint) }
dependencies {
    implementation(project(":core"))
    implementation("androidx.activity:activity-ktx:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.9.4")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.4")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}
