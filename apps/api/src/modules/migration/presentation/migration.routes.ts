import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import { IMPORT_MAX_FILES, importEntrySchema } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import type { Storage } from "../../media/index.ts";
import { importService } from "../application/imports.ts";
import { contentExport } from "../application/export.ts";

export function migrationRoutes(app: FastifyInstance, db: Database, env: Config, store: Storage) {
  const imports = importService(db, env);
  const params = z.object({ site: z.uuid(), id: z.uuid() });
  const title = z.string().trim().min(1).max(120);

  app.post("/sites/:site/imports", async (req) => {
    const u = await account(db, req, env);
    const b = z
      .object({
        kind: z.enum(["gallery", "project"]),
        title,
        // Every entry is listed (rejected ones too) so the studio can report them.
        entries: z.array(importEntrySchema).min(1).max(IMPORT_MAX_FILES * 5),
      })
      .parse(req.body);
    return imports.start(u.id, siteId(req), b);
  });
  app.post("/sites/:site/imports/:id/items", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = params.parse(req.params);
    const b = z.object({ artId: z.uuid(), position: z.int().min(0).max(IMPORT_MAX_FILES) }).parse(req.body);
    return imports.record(u.id, site, id, b.artId, b.position);
  });
  app.post("/sites/:site/imports/:id/commit", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = params.parse(req.params);
    const b = z
      .object({
        title,
        description: z.string().max(2000).default(""),
        cover: z.uuid().nullable().default(null),
        items: z
          .array(z.object({ artId: z.uuid(), title, description: z.string().max(2000).default("") }))
          .min(1)
          .max(IMPORT_MAX_FILES),
      })
      .parse(req.body);
    return imports.commit(u.id, site, id, b);
  });
  app.delete("/sites/:site/imports/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = params.parse(req.params);
    return imports.abort(u.id, site, id);
  });

  app.get(
    "/sites/:site/content-export",
    { config: { rateLimit: { max: 6, timeWindow: "1 hour" } } },
    async (req, reply) => {
      const u = await account(db, req, env);
      const { handle, stream } = await contentExport(db, store, u.id, siteId(req));
      return reply
        .header("Content-Disposition", `attachment; filename="${handle}-content.zip"`)
        .type("application/zip")
        .send(stream);
    },
  );
}
