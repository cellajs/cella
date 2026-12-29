// review:unreviewed

import { type PeerCertificate, checkServerIdentity as tlsCheckServerIdentity } from 'node:tls';

/**
 * Decodes the database CA from its single-line base64 runtime secret to PEM.
 * @returns undefined without a CA when none is required.
 * @throws Error when the CA is required and absent.
 */
export function resolvePostgresSslCa(ca: string | undefined, required: boolean): string | undefined {
  if (!ca) {
    if (!required) return undefined;
    throw new Error(
      'FATAL: DATABASE_SSL_CA is required in a deployed mode for verified TLS to PostgreSQL. ' +
        'It is provisioned automatically by `pulumi up` (Scaleway RDB CA). Run ' +
        '`pnpm cella infra apply`, or check the database-ssl-ca runtime secret.',
    );
  }
  return Buffer.from(ca, 'base64').toString('utf-8');
}

/** The `connectionString` and `ssl` options of one connection: with a CA, the string loses its ssl params. */
export const verifiedPostgresConnection = (url: string, ca: string | undefined) => ({
  connectionString: ca ? stripPostgresSslParams(url) : url,
  ssl: verifiedPostgresSsl(url, ca),
});

/** node-postgres may let a URL's libpq ssl params, which Scaleway's carry, override the verified `ssl` object. */
function stripPostgresSslParams(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('sslmode');
    parsed.searchParams.delete('uselibpqcompat');
    return parsed.toString();
  } catch {
    return url;
  }
}

interface VerifiedPostgresSslOptions {
  ca: string;
  rejectUnauthorized: true;
  checkServerIdentity?: (host: string, cert: PeerCertificate) => Error | undefined;
}

/** node-postgres omits the host from TLS identity checks, causing Node to verify against `localhost`. */
function verifiedPostgresSsl(connectionString: string, ca: string | undefined): VerifiedPostgresSslOptions | undefined {
  if (!ca) return undefined;
  const host = postgresHost(connectionString);
  return { ca, rejectUnauthorized: true, checkServerIdentity: host ? (_passedHost, cert) => tlsCheckServerIdentity(host, cert) : undefined };
}

function postgresHost(connectionString: string): string | undefined {
  try {
    return new URL(connectionString).hostname || undefined;
  } catch {
    return undefined;
  }
}
