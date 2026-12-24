-- Runs once, when the Compose PostgreSQL volume is first created: the
-- disposable database used by `pnpm test`, `pnpm test:sql` and db:test:migrate.
CREATE DATABASE doodallery_test OWNER doodallery;
