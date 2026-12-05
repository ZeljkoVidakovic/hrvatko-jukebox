import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generate, type CertificateExtension } from 'selfsigned';

export interface CertificateMaterial {
  key: string;
  cert: string;
}

export function certificateHosts(addresses: string[]): string[] {
  return [...new Set(['localhost', '127.0.0.1', ...addresses.filter((item) => item && item !== '127.0.0.1')])].sort();
}

function altName(host: string): { type: 2; value: string } | { type: 7; ip: string } {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { type: 7, ip: host };
  return { type: 2, value: host };
}

export async function generateCertificate(hosts: string[]): Promise<CertificateMaterial> {
  const names = certificateHosts(hosts);
  const extensions: CertificateExtension[] = [
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: names.map((host) => altName(host)) },
  ];
  const notAfter = new Date(Date.now() + 825 * 24 * 60 * 60 * 1000);
  const pems = await generate([{ name: 'commonName', value: 'Hrvatko Jukebox' }], {
    algorithm: 'sha256',
    keySize: 2048,
    notAfterDate: notAfter,
    extensions,
  });
  return { key: pems.private, cert: pems.cert };
}

export function certificateCovers(certPem: string, hosts: string[], now = Date.now()): boolean {
  try {
    const cert = new X509Certificate(certPem);
    if (new Date(cert.validTo).getTime() < now + 7 * 24 * 60 * 60 * 1000) return false;
    const san = cert.subjectAltName ?? '';
    const entries = san.split(',').map((item) => item.trim());
    return certificateHosts(hosts).every((host) => {
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return entries.includes(`IP Address:${host}`);
      return entries.includes(`DNS:${host}`);
    });
  } catch {
    return false;
  }
}

export async function ensureCertificate(certDir: string, hosts: string[]): Promise<CertificateMaterial> {
  fs.mkdirSync(certDir, { recursive: true });
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  const sansPath = path.join(certDir, 'sans.json');
  const wanted = certificateHosts(hosts);
  if (fs.existsSync(keyPath) && fs.existsSync(certPath) && fs.existsSync(sansPath)) {
    const key = fs.readFileSync(keyPath, 'utf8');
    const cert = fs.readFileSync(certPath, 'utf8');
    try {
      const saved = JSON.parse(fs.readFileSync(sansPath, 'utf8')) as string[];
      if (
        saved.length === wanted.length &&
        [...saved].sort().every((host, index) => host === wanted[index]) &&
        certificateCovers(cert, wanted)
      ) {
        return { key, cert };
      }
    } catch {
      /* write a new certificate */
    }
  }
  const created = await generateCertificate(wanted);
  fs.writeFileSync(keyPath, created.key, { mode: 0o600 });
  fs.writeFileSync(certPath, created.cert, { mode: 0o644 });
  fs.writeFileSync(sansPath, JSON.stringify(wanted));
  return created;
}
