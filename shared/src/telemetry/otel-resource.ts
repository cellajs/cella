// review status:unreviewed

import type { Attributes } from '@opentelemetry/api';
import {
  detectResources,
  hostDetector,
  osDetector,
  processDetector,
  type Resource,
  resourceAttributesEnvDetector,
  resourceFromAttributes,
  serviceNameEnvDetector,
} from '@opentelemetry/resources';

/** The resource every signal of a service carries; the service's own attributes win over the detected ones. */
export const serviceResource = (serviceAttributes: Attributes): Resource =>
  detectResources({ detectors: [resourceAttributesEnvDetector, serviceNameEnvDetector, hostDetector, osDetector, processDetector] }).merge(
    resourceFromAttributes(serviceAttributes),
  );
