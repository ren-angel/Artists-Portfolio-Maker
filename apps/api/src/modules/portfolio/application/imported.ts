import { sql, first, type Tx } from "@doodallery/db";
import { draftSchema, newCreative, type Draft } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import type { Site } from "../../tenancy/index.ts";
import { entitlement } from "../../entitlements/index.ts";
import { assertPageQuota, checkCreativeChanges } from "../domain/rules.ts";
import { readDraft, writeDraft } from "../infrastructure/draft-repository.ts";
import { recordPageChanges } from "../infrastructure/creative-repository.ts";

/* Turns imported artworks into a hidden draft gallery or project page. The
   caller holds the site lock (via `owned`). Nothing is published. */

export type ImportedItem = { artId: string; title: string; description: string };

/** A URL slug from a title, unique among the draft's pages and galleries. */
export function importSlug(title: string, taken: Set<string>) {
  const base =
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "import";
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) candidate = base + "-" + n;
  return candidate;
}

export async function addImported(
  tx: Tx,
  env: Config,
  user: string,
  s: Site,
  input: { kind: "gallery" | "project"; title: string; description: string; cover: string | null; items: ImportedItem[] },
) {
  const previous = await readDraft(tx, s);
  const draft: Draft = structuredClone(previous);
  const arts = new Map(draft.artworks.map((a) => [a.id, a]));
  for (const item of input.items) {
    const art = arts.get(item.artId);
    assert(art, 404, "art_missing");
    art.title = item.title;
    art.description = item.description;
  }
  const artIds = input.items.map((i) => i.artId);
  const cover = input.cover && artIds.includes(input.cover) ? input.cover : (artIds[0] ?? null);
  const taken = new Set([...draft.pages.map((p) => p.slug), ...draft.galleries.map((g) => g.slug), "home", "galleries", "chapters"]);
  const id = crypto.randomUUID();
  const slug = importSlug(input.title, taken);
  if (input.kind === "gallery") {
    draft.galleries.push({ id, title: input.title, slug, description: input.description, visible: false, cover, artIds });
  } else {
    const { limits } = await entitlement(tx, env, user);
    const stored = await first<{ n: number }>(tx, sql`select count(*)::int n from pages where site_id=${s.id}`);
    assertPageQuota(draft.pages.length + 1, stored!.n, limits.pages);
    draft.pages.push({
      id,
      title: input.title,
      slug,
      inNav: false,
      creative: { ...newCreative("project"), visible: false, description: input.description, cover, artIds },
      blocks: [],
    });
    checkCreativeChanges(previous, draft, env.CREATIVE_TOOLS === "on", limits.pages * env.CHAPTERS_PER_PLAN_PAGE);
  }
  const next = draftSchema.parse(draft);
  await recordPageChanges(tx, s.id, s.version, previous, next);
  await writeDraft(tx, s.id, next);
  await tx.execute(sql`update sites set version=version+1 where id=${s.id}`);
  return { id, slug, version: s.version + 1 };
}
