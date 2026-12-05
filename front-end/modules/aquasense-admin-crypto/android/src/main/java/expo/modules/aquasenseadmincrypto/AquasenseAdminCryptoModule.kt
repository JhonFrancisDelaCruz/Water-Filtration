package expo.modules.aquasenseadmincrypto

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECFieldFp
import java.security.KeyFactory

class AquasenseAdminCryptoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AquasenseAdminCrypto")

    AsyncFunction("getOrCreatePublicKey") { alias: String ->
      publicKeyHex(resolveAlias(alias))
    }

    AsyncFunction("signMessage") { alias: String, message: String ->
      sign(resolveAlias(alias), message)
    }

    AsyncFunction("sha256Hex") { value: String ->
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    AsyncFunction("deleteKeyPair") { alias: String ->
      val store = keyStore()
      store.deleteEntry(resolveAlias(alias))
    }
  }

  private fun resolveAlias(alias: String): String {
    require(alias.matches(Regex("^[a-zA-Z0-9._-]{1,128}$"))) { "Invalid key alias" }
    return "com.aquasense.admin.$alias"
  }

  private fun keyStore(): KeyStore =
    KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun loadOrCreate(alias: String): java.security.KeyStore.PrivateKeyEntry {
    val store = keyStore()
    val entry = store.getEntry(alias, null) as? java.security.KeyStore.PrivateKeyEntry
    if (entry != null) {
      require(isHardwareBacked(entry.privateKey)) { "Admin key is not hardware-backed" }
      return entry
    }

    val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
    generator.initialize(
      KeyGenParameterSpec.Builder(
        alias,
        KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,
      )
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .setUserAuthenticationRequired(false)
        .build(),
    )
    generator.generateKeyPair()
    val created = keyStore().getEntry(alias, null) as? java.security.KeyStore.PrivateKeyEntry
      ?: error("Android Keystore did not retain the Admin key")
    require(isHardwareBacked(created.privateKey)) {
      keyStore().deleteEntry(alias)
      "This device has no hardware-backed Keystore for Admin authorization"
    }
    return created
  }

  private fun isHardwareBacked(privateKey: java.security.PrivateKey): Boolean {
    val factory = KeyFactory.getInstance(privateKey.algorithm, "AndroidKeyStore")
    val info = factory.getKeySpec(privateKey, KeyInfo::class.java)
    return info.isInsideSecureHardware
  }

  private fun publicKeyHex(alias: String): String {
    val publicKey = loadOrCreate(alias).certificate.publicKey as? ECPublicKey
      ?: error("Admin key is not an EC key")
    val parameters = publicKey.params
    val prime = (parameters.curve.field as? ECFieldFp)?.p ?: error("Unsupported EC field")
    val coordinateSize = (prime.bitLength() + 7) / 8
    return fixedHex(publicKey.w.affineX, coordinateSize) + fixedHex(publicKey.w.affineY, coordinateSize)
  }

  private fun sign(alias: String, message: String): String {
    val entry = loadOrCreate(alias)
    val signer = Signature.getInstance("SHA256withECDSA")
    signer.initSign(entry.privateKey)
    signer.update(message.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(signer.sign(), Base64.NO_WRAP)
  }

  private fun fixedHex(value: java.math.BigInteger, size: Int): String {
    val bytes = value.toByteArray().takeLast(size)
    return bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }
      .padStart(size * 2, '0')
  }
}
