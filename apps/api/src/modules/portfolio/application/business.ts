import { sql, first, type Database, type Tx } from "@doodallery/db";
import {
  draftSchema,
  entitle,
  moneyMetrics,
  numberTiers,
  plans,
  publicMetrics,
  restrictDraft,
  showcaseRound,
  type BusinessModule,
  type BusinessPreview,
  type Draft,
  type PlanId,
  type PublicBusiness,
  type PublicFigure,
  type PublicMetric,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { publicBusinessCache } from "../../../platform/public-cache.ts";
import { owned } from "../../tenancy/index.ts";
import { entitlement, planSql } from "../../entitlements/index.ts";
import { lockedFor } from "../../access/index.ts";
import { publicEventFigures, publicModules, publicPast, publicUpcoming } from "../../planner/index.ts";
import { publicItemCount, publicStock } from "../../inventory/index.ts";
import { publicLedgerFigures } from "../../ledger/index.ts";
import { readDraft } from "../infrastructure/draft-repository.ts";

/* Live data behind the public business sections (docs/BUSINESS-TOOLS-PLAN.md
   §7). The active publication says which sections exist and which numbers
   they show; the data is read now, so a sale or a new fair never needs a
   republish. Every read checks, in order: a published site whose owner is
   not restricted, the module's public switch, each record's own visibility,
   and a section in the snapshot that asks for it. Numbers are rounded for
   the showcase here, so exact figures never leave the API. */

type Reader = Database | Tx;
type Needs = { upcoming: boolean; past: boolean; metrics: Set<PublicMetric>; products: string[] };

/** What the sections of a filtered snapshot ask for. */
export function businessNeeds(d: Draft): Needs {
  const blocks = d.pages.flatMap((p) => p.blocks);
  return {
    upcoming: blocks.some((b) => b.type === "upcomingEvents"),
    past: blocks.some((b) => b.type === "pastEvents"),
    metrics: new Set(blocks.flatMap((b) => (b.type === "businessNumbers" ? (b.metrics ?? []).map((m) => m.key) : []))),
    products: d.pages.filter((p) => p.creative?.kind === "product").map((p) => p.id),
  };
}

const eventMetrics: PublicMetric[] = ["fairs", "cities", "since", "upcoming"];
const ledgerMetrics: PublicMetric[] = ["pieces", "sales", "revenue", "ticket", "since"];

async function compute(
  db: Reader,
  site: { id: string; timeZone: string },
  needs: Needs,
  modules: Record<BusinessModule, boolean>,
  plan: PlanId,
): Promise<PublicBusiness> {
  const money = numberTiers[plans[plan].features.publicNumbers].money;
  const want = (m: PublicMetric) => needs.metrics.has(m) && (money || !moneyMetrics.has(m));
  let figures: PublicBusiness["figures"] = null;
  if (modules.metrics && publicMetrics.some(want)) {
    const ev = eventMetrics.some(want) ? await publicEventFigures(db, site.id, site.timeZone) : null;
    const lg = ledgerMetrics.some(want) ? await publicLedgerFigures(db, site.id) : null;
    const raw: Partial<Record<PublicMetric, number | null>> = {
      fairs: ev?.fairs,
      cities: ev?.cities,
      upcoming: ev?.upcoming,
      pieces: lg?.pieces,
      sales: lg?.sales,
      revenue: lg?.revenue,
      ticket: lg?.ticket,
      products: want("products") ? await publicItemCount(db, site.id) : null,
    };
    figures = {};
    for (const m of publicMetrics) {
      if (!want(m)) continue;
      if (m === "since") {
        const years = [ev?.firstYear, lg?.firstYear].filter((y): y is number => typeof y === "number");
        if (years.length) figures.since = { value: Math.min(...years), approx: false };
        continue;
      }
      const n = raw[m];
      // A zero is left out: "0 pieces sold" is not a showcase.
      if (typeof n === "number" && n > 0) figures[m] = showcaseRound(n, moneyMetrics.has(m)) satisfies PublicFigure;
    }
  }
  return {
    upcoming: modules.events && needs.upcoming ? await publicUpcoming(db, site.id, site.timeZone) : null,
    past: modules.past_events && needs.past ? await publicPast(db, site.id) : null,
    figures,
    stock: modules.stock ? await publicStock(db, site.id, needs.products) : {},
    currency: "BRL",
  };
}

type Cached = { revision: string; data: PublicBusiness };

export function businessService(db: Database, env: Config) {
  return {
    /** Live data for the active publication of `handle`. Without access
        grants the answer is the same for every visitor and is cached for a
        short time; with grants (a protected page opened) it never is. */
    async readPublic(handle: string, grants: string[] = []) {
      const site = await first<{ id: string; revision: string; timeZone: string; plan: PlanId }>(
        db,
        sql`select s.id,s.published_id as revision,s.time_zone as "timeZone",${planSql(sql`s.owner_id`)} as plan
          from sites s join users u on u.id=s.owner_id
          where s.handle=${handle} and s.published_id is not null and u.restricted_at is null`,
      );
      assert(site, 404, "site_missing");
      const anonymous = grants.length === 0;
      if (anonymous) {
        const hit = publicBusinessCache.get(site.id) as Cached | undefined;
        if (hit?.revision === site.revision) return { data: hit.data, cacheable: true };
      }
      const row = await first<{ snapshot: unknown }>(
        db,
        sql`select snapshot from revisions where site_id=${site.id} and id=${site.revision}`,
      );
      assert(row, 404, "site_missing");
      const stored = draftSchema.parse(row.snapshot);
      // Sections on a page the visitor cannot open ask for nothing.
      const { draft } = restrictDraft(stored, await lockedFor(db, env, site.id, stored.home, grants));
      // The current plan applies on every read, as in readPublic.
      const snapshot = entitle(draft, plans[site.plan].features);
      const data = await compute(db, site, businessNeeds(snapshot), await publicModules(db, site.id), site.plan);
      if (anonymous) publicBusinessCache.set(site.id, { revision: site.revision, data } satisfies Cached);
      return { data, cacheable: anonymous };
    },

    /** What the editor shows: everything that could be public right now,
        for the sections of the draft, plus which modules are switched on. */
    async preview(user: string, siteId: string): Promise<BusinessPreview> {
      return db.transaction(async (tx) => {
        const s = await owned(tx, siteId, user);
        const { plan } = await entitlement(tx, env, user);
        const modules = await publicModules(tx, s.id);
        const draft = await readDraft(tx, s);
        const needs: Needs = {
          upcoming: true,
          past: true,
          metrics: new Set(publicMetrics),
          products: draft.pages.filter((p) => p.creative?.kind === "product").map((p) => p.id),
        };
        return { ...(await compute(tx, { id: s.id, timeZone: s.time_zone }, needs, modules, plan)), modules };
      });
    },
  };
}
