/**
 * Catalog repository (T007) — the only place the catalog tables are queried
 * (constitution IV/I). Knex instance injection matches the users module's
 * repository style. Methods are added per user story (US1–US4).
 */
import type { Knex } from 'knex';

export class CatalogRepository {
  constructor(private readonly db: Knex) {}
}
