// review:unreviewed

import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { type AsnResponse, type CountryResponse, type Response as MmdbResponse, open, type Reader } from 'maxmind';
import { appConfig } from 'shared';
import { env } from '#/env';
import { baseLog } from '#/lib/pino';
import { isPublicPeer } from '#/utils/ip-subnet';
import { log } from '#/utils/logger';

type GeoipKind = 'country' | 'asn';

interface GeoipDatabase<T extends MmdbResponse> {
  kind: GeoipKind;
  /** Local MMDB path; `${path}.etag` remembers the object version last downloaded. */
  path: string;
  /** Object name under the source prefix. */
  object: string;
  /** IP2Location LITE MMDB ZIP downloaded when `GEOIP_SOURCE_URL=ip2location`. */
  ip2locationUrl: string;
  reader: Reader<T> | null;
  warned: boolean;
}

const refreshIntervalMs = 24 * 60 * 60 * 1000;

/** Covers the whole download, body included. */
const downloadTimeoutMs = 60_000;

const country: GeoipDatabase<CountryResponse> = {
  kind: 'country',
  path: env.GEOIP_COUNTRY_DB_PATH,
  object: 'dbip-country-lite.mmdb.gz',
  ip2locationUrl: 'https://download.ip2location.com/lite/ip2location/db1/IP2LOCATION-LITE-DB1.MMDB.ZIP',
  reader: null,
  warned: false,
};
const asn: GeoipDatabase<AsnResponse> = {
  kind: 'asn',
  path: env.GEOIP_ASN_DB_PATH,
  object: 'dbip-asn-lite.mmdb.gz',
  ip2locationUrl: 'https://download.ip2location.com/lite/ip2location/asn/IP2LOCATION-LITE-ASN.MMDB.ZIP',
  reader: null,
  warned: false,
};

/**
 * Where the DB-IP Lite databases are fetched from, or null when `GEOIP_SOURCE_URL=off`.
 * CC BY 4.0, attribution: IP geolocation by DB-IP, https://db-ip.com
 */
const geoipSourceUrl = (): string | null => {
  const configured = env.GEOIP_SOURCE_URL;
  if (configured === 'off') return null;
  return (configured || `${appConfig.s3.publicCDNUrl}/geoip`).replace(/\/$/, '');
};

/**
 * `GEOIP_SOURCE_URL=ip2location` downloads the IP2Location LITE DB1 and ASN LITE MMDB files instead of DB-IP Lite.
 * CC BY-SA 4.0, attribution: [Your app name] uses the IP2Location LITE database for IP geolocation, https://www.ip2location.com
 */
const usesIp2LocationLite = () => env.GEOIP_SOURCE_URL === 'ip2location';

const zipEndOfCentralDirectory = 0x06054b50;
const zipCentralHeader = 0x02014b50;
const zipLocalHeader = 0x04034b50;

/** The first `.mmdb` entry of a ZIP archive, such as an IP2Location LITE MMDB download. */
const extractMmdbFromZip = (zip: Buffer): Buffer => {
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === zipEndOfCentralDirectory) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a ZIP archive');
  const entries = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  for (let n = 0; n < entries; n++) {
    if (zip.readUInt32LE(offset) !== zipCentralHeader) throw new Error('invalid ZIP central directory');
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const localOffset = zip.readUInt32LE(offset + 42);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (!name.toLowerCase().endsWith('.mmdb')) continue;
    if (zip.readUInt32LE(localOffset) !== zipLocalHeader) throw new Error('invalid ZIP local header');
    const start = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
    const data = zip.subarray(start, start + compressedSize);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data);
    throw new Error(`unsupported ZIP compression method ${method}`);
  }
  throw new Error('ZIP archive contains no .mmdb file');
};

const loadReader = async <T extends MmdbResponse>(db: GeoipDatabase<T>): Promise<Reader<T> | null> => {
  if (db.reader) return db.reader;
  if (!existsSync(db.path)) {
    if (!db.warned) {
      baseLog.warn(`GeoIP ${db.kind} database not found: ${db.kind} lookups disabled until the next refresh`, { path: db.path });
      db.warned = true;
    }
    return null;
  }
  db.reader = await open<T>(db.path);
  return db.reader;
};

/**
 * The address to geolocate: development swaps loopback and private ranges, which no database can place, for a sample.
 * The raw address, whose hashes the session stores, stays untouched.
 */
export const lookupTargetIp = (ip: string | null | undefined, { mode, sampleIp }: { mode: string; sampleIp: string }): string | null => {
  if (!ip) return null;
  if (mode === 'development' && sampleIp && !isPublicPeer(ip)) return sampleIp;
  return ip;
};

/** What {@link lookupIp} finds of an IP. */
export interface IpLookup {
  regionCode: string | null;
  asn: number | null;
  /** The organization the ASN belongs to, such as a mobile carrier or an internet provider. */
  asnName: string | null;
}

/** ISO-3166 alpha-2 country code, ASN and its name of an IP, each null when unknown or its database is missing; never throws. */
export const lookupIp = async (ip: string | null | undefined): Promise<IpLookup> => {
  const target = lookupTargetIp(ip, { mode: appConfig.mode, sampleIp: env.GEOIP_DEV_SAMPLE_IP });
  if (!target) return { regionCode: null, asn: null, asnName: null };
  try {
    const [countryReader, asnReader] = await Promise.all([loadReader(country), loadReader(asn)]);
    const regionCode = countryReader?.get(target)?.country?.iso_code ?? null;
    const asnRecord = asnReader?.get(target);
    return {
      regionCode,
      asn: asnRecord?.autonomous_system_number ?? null,
      asnName: asnRecord?.autonomous_system_organization ?? null,
    };
  } catch (err) {
    log.warn('GeoIP lookup failed', { err });
    return { regionCode: null, asn: null, asnName: null };
  }
};

/** The region's name in `language` for the ISO code GeoIP gives; the code itself when the runtime has no name. */
export const regionName = (code: string, language: string) => {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

const readEtag = async (path: string): Promise<string | null> => {
  try {
    return (await readFile(`${path}.etag`, 'utf8')).trim() || null;
  } catch {
    return null;
  }
};

/** Conditional download of one database; a 200 replaces the file atomically through a temp file and a rename. */
const refreshDatabase = async <T extends MmdbResponse>(db: GeoipDatabase<T>, source: string): Promise<'updated' | 'unchanged' | 'failed'> => {
  const ip2location = usesIp2LocationLite();
  const url = ip2location ? db.ip2locationUrl : `${source}/${db.object}`;
  const etag = existsSync(db.path) ? await readEtag(db.path) : null;
  const tmp = `${db.path}.tmp`;
  try {
    const res = await fetch(url, { headers: etag ? { 'if-none-match': etag } : {}, signal: AbortSignal.timeout(downloadTimeoutMs) });
    if (res.status === 304) return 'unchanged';
    if (!res.ok) {
      baseLog.warn(`GeoIP ${db.kind} database fetch failed`, { url, status: res.status });
      return 'failed';
    }
    // A truncated or damaged archive fails while unpacking, before the rename.
    const archive = Buffer.from(await res.arrayBuffer());
    await mkdir(dirname(db.path), { recursive: true });
    await writeFile(tmp, ip2location ? extractMmdbFromZip(archive) : gunzipSync(archive));
    await rename(tmp, db.path);
    const newEtag = res.headers.get('etag');
    if (newEtag) await writeFile(`${db.path}.etag`, newEtag);
    db.reader = null;
    db.warned = false;
    baseLog.info(`GeoIP ${db.kind} database updated`, { url });
    return 'updated';
  } catch (err) {
    await unlink(tmp).catch(() => {});
    baseLog.warn(`GeoIP ${db.kind} database refresh failed`, { url, err });
    return 'failed';
  }
};

/** Fetches both databases from the source when they changed. Never throws. */
export const refreshGeoipDatabases = async (): Promise<Record<GeoipKind, 'updated' | 'unchanged' | 'failed' | 'off'>> => {
  const source = geoipSourceUrl();
  if (!source) return { country: 'off', asn: 'off' };
  const [countryResult, asnResult] = await Promise.all([refreshDatabase(country, source), refreshDatabase(asn, source)]);
  return { country: countryResult, asn: asnResult };
};

/** Downloads the databases at boot and re-checks them daily, per process: every API replica keeps its own copy. */
export const startGeoipRefresh = (): (() => void) => {
  if (!geoipSourceUrl()) return () => {};
  void refreshGeoipDatabases();
  const timer = setInterval(() => void refreshGeoipDatabases(), refreshIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
};
