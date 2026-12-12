// review:flipvanhaaren status:reviewed (2026-12-12, 08f30534)

import type { DeepPartial } from '../src/config-builder/types.ts';
import { config } from './config.default.ts';

const origin = `http://localhost:${config.services.frontend.port}`;

export const development = {
  name: `${config.name} DEVELOPMENT`,
  slug: `${config.slug}-development`,

  has: { selfRegistration: true, waitlist: true, chatSupport: false, ltiPlatform: true },

  enabledAuthMethods: [...config.enabledAuthMethods, 'lti'],
  ltiFrameAncestors: [origin],

  domain: '',

  origin,

  services: { oauth: { enabled: true }, mcp: { enabled: true } },
  defaultRestrictions: { allowUnregisteredClients: true },

  s3: { region: 'nl-ams', host: 's3.nl-ams.scw.cloud', publicBucketName: 'cella-shared-public', privateBucketName: 'cella-shared-private' },

  // Project 2 of a Tracy on this machine, whose seed makes it with this public key
  monitoring: { dsn: 'http://pk_00000000000000000000000000000002@localhost:3003/ingest/2' },
} satisfies DeepPartial<typeof config>;
