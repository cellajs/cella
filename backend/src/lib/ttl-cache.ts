// review:unreviewed

import { TTLCache as BaseTTLCache } from '@isaacs/ttlcache';
import { coalesce } from '#/utils/request-coalescing';

interface TTLCacheOptions {
  /** Maximum number of entries */
  maxSize: number;
  defaultTtl: number;
}

/** Numbers each cache: two caches never share a read in flight. */
let cacheCount = 0;

/** TTL cache with prefix invalidation: a timer expires entries and eviction takes the soonest-expiring entry. */
export class TTLCache<T> {
  private readonly cache: BaseTTLCache<string, T>;
  private readonly defaultTtl: number;
  private readonly flightScope = `ttl-cache:${cacheCount++}`;
  /** Counts invalidations: a read that started under an earlier count stores nothing. */
  private generation = 0;

  constructor(options: TTLCacheOptions) {
    this.defaultTtl = options.defaultTtl;
    this.cache = new BaseTTLCache<string, T>({ max: options.maxSize, ttl: options.defaultTtl });
  }

  get(key: string): T | undefined {
    return this.cache.get(key);
  }

  set(key: string, value: T, ttl?: number): void {
    this.cache.set(key, value, { ttl: ttl ?? this.defaultTtl });
  }

  /**
   * The cached value, or one shared `read`; no value read before an invalidation is cached or handed out after it.
   * @param read - Resolves undefined for a value that does not exist; undefined or a rejection stores nothing.
   * @returns The cached or read value; a rejected read rejects for every caller sharing it.
   */
  load(key: string, read: () => Promise<T>): Promise<T>;
  load(key: string, read: () => Promise<T | undefined>): Promise<T | undefined>;
  async load(key: string, read: () => Promise<T | undefined>): Promise<T | undefined> {
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;

    const generation = this.generation;
    return coalesce(`${this.flightScope}:${generation}:${key}`, async () => {
      const value = await read();
      if (value !== undefined && generation === this.generation) this.set(key, value);
      return value;
    });
  }

  delete(key: string): boolean {
    this.generation++;
    return this.cache.delete(key);
  }

  invalidateByPrefix(prefix: string): number {
    return this.invalidateWhere((_, key) => key.startsWith(prefix));
  }

  invalidateWhere(picks: (value: T, key: string) => boolean): number {
    this.generation++;
    let deleted = 0;
    for (const [key, value] of this.cache.entries()) {
      if (picks(value, key)) {
        this.cache.delete(key);
        deleted++;
      }
    }
    return deleted;
  }

  clear(): void {
    this.generation++;
    this.cache.clear();
  }
}
