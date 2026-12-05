import ExpoModulesCore
import CryptoKit
import Security

public final class AquasenseAdminCryptoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AquasenseAdminCrypto")

    AsyncFunction("getOrCreatePublicKey") { (alias: String) throws -> String in
      let key = try self.loadOrCreatePrivateKey(alias: alias)
      guard let publicKey = SecKeyCopyPublicKey(key),
            let external = SecKeyCopyExternalRepresentation(publicKey, nil) as Data?,
            external.count == 65,
            external.first == 0x04 else {
        throw AdminCryptoError.invalidPublicKey
      }
      return external.dropFirst().map { String(format: "%02x", $0) }.joined()
    }

    AsyncFunction("signMessage") { (alias: String, message: String) throws -> String in
      let key = try self.loadOrCreatePrivateKey(alias: alias)
      let data = Data(message.utf8)
      let algorithm = SecKeyAlgorithm.ecdsaSignatureMessageX962SHA256
      guard SecKeyIsAlgorithmSupported(key, .sign, algorithm),
            let signature = SecKeyCreateSignature(key, algorithm, data as CFData, nil) as Data? else {
        throw AdminCryptoError.signatureFailed
      }
      return signature.base64EncodedString()
    }

    AsyncFunction("sha256Hex") { (value: String) -> String in
      SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    AsyncFunction("deleteKeyPair") { (alias: String) throws in
      let tag = try self.keyTag(alias)
      let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrApplicationTag as String: tag,
        kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
      ]
      let status = SecItemDelete(query as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else {
        throw AdminCryptoError.keychain(status)
      }
    }
  }

  private func keyTag(_ alias: String) throws -> Data {
    guard alias.range(of: "^[a-zA-Z0-9._-]{1,128}$", options: .regularExpression) != nil else {
      throw AdminCryptoError.invalidAlias
    }
    return Data("com.aquasense.admin.\(alias)".utf8)
  }

  private func loadOrCreatePrivateKey(alias: String) throws -> SecKey {
    let tag = try keyTag(alias)
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrApplicationTag as String: tag,
      kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
      kSecReturnRef as String: true,
    ]
    var existing: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &existing)
    if status == errSecSuccess, let key = existing as? SecKey {
      return key
    }
    guard status == errSecItemNotFound else {
      throw AdminCryptoError.keychain(status)
    }

    var accessError: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
      kCFAllocatorDefault,
      kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      .privateKeyUsage,
      &accessError
    ) else {
      throw AdminCryptoError.keyGenerationFailed(accessError?.takeRetainedValue())
    }
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: tag,
        kSecAttrAccessControl as String: access,
      ],
    ]
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &accessError) else {
      throw AdminCryptoError.keyGenerationFailed(accessError?.takeRetainedValue())
    }
    return key
  }
}

private enum AdminCryptoError: Error {
  case invalidAlias
  case invalidPublicKey
  case signatureFailed
  case keychain(OSStatus)
  case keyGenerationFailed(CFError?)
}
