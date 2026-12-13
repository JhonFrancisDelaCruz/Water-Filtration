package expo.modules.aquasenseadmincrypto

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AquasenseAdminCryptoModule : Module() {
  @Volatile private var activeWifiCallback: ConnectivityManager.NetworkCallback? = null
  @Volatile private var activeWifiManager: ConnectivityManager? = null
  @Volatile private var activeWifiConnected = false
  @Volatile private var activeWifiNetwork: Network? = null

  override fun definition() = ModuleDefinition {
    Name("AquasenseWifiBridge")

    AsyncFunction("connectToWifi") { ssid: String, passphrase: String, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("AQUASENSE_WIFI_UNSUPPORTED", "Direct AquaSense Wi-Fi requires Android 10 or later.", Exception("Android 10+ required"))
        return@AsyncFunction
      }
      if (ssid.isBlank() || passphrase.length < 8 || passphrase.length > 63) {
        promise.reject("AQUASENSE_WIFI_CONFIG", "The AquaSense Wi-Fi name or password is invalid.", Exception("Invalid Wi-Fi credentials"))
        return@AsyncFunction
      }
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("AQUASENSE_WIFI_CONTEXT", "Android network services are unavailable.", Exception("Missing React context"))
        return@AsyncFunction
      }
      val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      try {
        activeWifiCallback?.let { old ->
          try { manager.unregisterNetworkCallback(old) } catch (_: Exception) {}
        }
        manager.bindProcessToNetwork(null)
        activeWifiConnected = false
        val specifier = WifiNetworkSpecifier.Builder()
          .setSsid(ssid)
          .setWpa2Passphrase(passphrase)
          .build()
        val request = NetworkRequest.Builder()
          .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
          .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
          .setNetworkSpecifier(specifier)
          .build()
        val settled = java.util.concurrent.atomic.AtomicBoolean(false)
        val callback = object : ConnectivityManager.NetworkCallback() {
          override fun onAvailable(network: Network) {
            if (settled.get()) return
            if (manager.bindProcessToNetwork(network)) {
              settled.set(true)
              activeWifiManager = manager
              activeWifiNetwork = network
              activeWifiConnected = true
              promise.resolve(mapOf("connected" to true, "ssid" to ssid, "localOnly" to true))
            } else if (settled.compareAndSet(false, true)) {
              manager.unregisterNetworkCallback(this)
              promise.reject("AQUASENSE_WIFI_BIND_FAILED", "Android connected to Wi-Fi but could not route AquaSense traffic through it.", Exception("Network bind failed"))
            }
          }

          override fun onUnavailable() {
            if (settled.compareAndSet(false, true)) {
              activeWifiCallback = null
              activeWifiConnected = false
              promise.reject("AQUASENSE_WIFI_UNAVAILABLE", "AquaSense Wi-Fi was not connected. Keep the ESP32 powered on and approve the Android Wi-Fi prompt.", Exception("Wi-Fi unavailable"))
            }
          }

          override fun onLost(network: Network) {
            if (activeWifiManager === manager) {
              manager.bindProcessToNetwork(null)
              activeWifiConnected = false
              activeWifiNetwork = null
              activeWifiCallback = null
              try { manager.unregisterNetworkCallback(this) } catch (_: Exception) {}
            }
          }
        }
        activeWifiCallback = callback
        activeWifiManager = manager
        manager.requestNetwork(request, callback, 30000)
      } catch (error: Exception) {
        activeWifiCallback = null
        activeWifiConnected = false
        promise.reject("AQUASENSE_WIFI_CONNECT_FAILED", error.message ?: "Could not connect to AquaSense Wi-Fi.", error)
      }
    }

    AsyncFunction("disconnectWifi") {
      val manager = activeWifiManager
      val callback = activeWifiCallback
      activeWifiCallback = null
      activeWifiConnected = false
      activeWifiNetwork = null
      if (manager != null) {
        manager.bindProcessToNetwork(null)
        if (callback != null) {
          try { manager.unregisterNetworkCallback(callback) } catch (_: Exception) {}
        }
      }
      true
    }

    AsyncFunction("isWifiConnected") {
      activeWifiConnected
    }
  }
}
