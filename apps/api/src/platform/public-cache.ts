/* A small in-process cache for public reads, keyed by site. Entries live for
   `ttl` milliseconds and the least recently used ones go first when the
   cache is full. A module that changes what a site shows publicly may drop
   the site's entry; other changes appear when the entry expires. With more
   than one API process each keeps its own copy, so the TTL is the bound. */

export class TtlCache<V> {
  private readonly entries = new Map<string, { at: number; value: V }>();
  constructor(
    private readonly max: number,
    private readonly ttl: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at >= this.ttl) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh recency: Map keeps insertion order.
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V) {
    this.entries.delete(key);
    this.entries.set(key, { at: this.now(), value });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
  }

  delete(key: string) {
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
  }
}

/** Seconds a public business read may be served from cache (API and SSR). */
export const PUBLIC_TTL_SECONDS = 30;
/** Live business data behind public portfolio sections, per site id. */
export const publicBusinessCache = new TtlCache<unknown>(500, PUBLIC_TTL_SECONDS * 1000);
