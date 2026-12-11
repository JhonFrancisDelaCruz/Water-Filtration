import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const outputDirectory = resolve(scriptDirectory, '../.secrets');
const privateKeyPath = resolve(outputDirectory, 'aquasense-admin-cert-private.pem');
const publicKeyPath = resolve(outputDirectory, 'aquasense-admin-cert-public-key.hex');

if (existsSync(privateKeyPath) || existsSync(publicKeyPath)) {
  throw new Error(
    'A key file already exists. Back it up and remove both generated files only if you intentionally want to rotate the signing key.',
  );
}

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'der' },
});

const uncompressedPoint = publicKey.subarray(-65);
if (uncompressedPoint.length !== 65 || uncompressedPoint[0] !== 0x04) {
  throw new Error('Node returned an unexpected P-256 public key encoding.');
}

const publicKeyHex = uncompressedPoint.subarray(1).toString('hex');
if (!/^[0-9a-f]{128}$/.test(publicKeyHex)) {
  throw new Error('Generated public key has an invalid length.');
}

mkdirSync(outputDirectory, { recursive: true });
writeFileSync(privateKeyPath, privateKey, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
writeFileSync(publicKeyPath, `${publicKeyHex}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });

console.log('Created a new P-256 Admin certificate key pair.');
console.log(`Private key (keep server-only): ${privateKeyPath}`);
console.log(`Public key (128 hex characters): ${publicKeyPath}`);
console.log('Copy the private PEM into AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY in Supabase Edge Function secrets.');
console.log('Copy the public hex into AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX in Supabase Edge Function secrets and your local Aquasense_ESP32/secrets.h.');
console.log('Never commit the .secrets directory or the private PEM.');
