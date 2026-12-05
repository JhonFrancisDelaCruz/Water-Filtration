Pod::Spec.new do |s|
  s.name           = 'AquasenseAdminCrypto'
  s.version        = '1.0.0'
  s.summary        = 'Secure hardware-backed Admin signing keys for AquaSense'
  s.description    = s.summary
  s.license        = { :type => 'UNLICENSED' }
  s.author         = 'AquaSense'
  s.homepage       = 'https://example.invalid/aquasense'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://example.invalid/aquasense/admin-crypto.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
end
