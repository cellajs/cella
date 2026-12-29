// review:unreviewed

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The loader reads its source from env at import time: set it before the dynamic import.
const dir = mkdtempSync(join(tmpdir(), 'geoip-ip2location-'));
process.env.GEOIP_COUNTRY_DB_PATH = join(dir, 'country.mmdb');
process.env.GEOIP_ASN_DB_PATH = join(dir, 'asn.mmdb');
process.env.GEOIP_SOURCE_URL = 'ip2location';

vi.mock('maxmind', () => ({ open: vi.fn(async () => ({ get: () => null })) }));

const { refreshGeoipDatabases } = await import('#/lib/geoip');

/** A ZIP archive shaped like an IP2Location LITE MMDB download: license, readme and one deflated .mmdb entry. */
const zipOf = (entries: [string, string][]) => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDirectory, end]);
};

const liteZip = (kind: 'db1' | 'asn', content: string) =>
  zipOf([
    ['LICENSE-CC-BY-SA-4.0.TXT', 'license'],
    ['README_LITE.TXT', 'readme'],
    [`IP2LOCATION-LITE-${kind.toUpperCase()}.MMDB`, content],
  ]);

const respond = (status: number, body?: Buffer, etag?: string) =>
  new Response(status === 200 && body ? new Uint8Array(body) : null, { status, headers: etag ? { etag } : {} });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('refreshGeoipDatabases with GEOIP_SOURCE_URL=ip2location', () => {
  it('downloads the IP2Location LITE DB1 and ASN LITE ZIP files and installs the .mmdb entries', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      respond(200, url.includes('/db1/') ? liteZip('db1', 'db1-v1') : liteZip('asn', 'asn-v1'), `"${url.includes('/db1/') ? 'c' : 'a'}"`),
    );
    vi.stubGlobal('fetch', fetchMock);

    expect(await refreshGeoipDatabases()).toEqual({ country: 'updated', asn: 'updated' });
    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual([
      'https://download.ip2location.com/lite/ip2location/asn/IP2LOCATION-LITE-ASN.MMDB.ZIP',
      'https://download.ip2location.com/lite/ip2location/db1/IP2LOCATION-LITE-DB1.MMDB.ZIP',
    ]);
    expect(readFileSync(join(dir, 'country.mmdb'), 'utf8')).toBe('db1-v1');
    expect(readFileSync(join(dir, 'asn.mmdb'), 'utf8')).toBe('asn-v1');
    expect(readFileSync(join(dir, 'country.mmdb.etag'), 'utf8')).toBe('"c"');
  });

  it('keeps the previous database when the ZIP has no .mmdb file or is not a ZIP', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => respond(200, url.includes('/db1/') ? zipOf([['README_LITE.TXT', 'readme']]) : Buffer.from('not a zip'))),
    );

    expect(await refreshGeoipDatabases()).toEqual({ country: 'failed', asn: 'failed' });
    expect(readFileSync(join(dir, 'country.mmdb'), 'utf8')).toBe('db1-v1');
    expect(readFileSync(join(dir, 'asn.mmdb'), 'utf8')).toBe('asn-v1');
  });
});
