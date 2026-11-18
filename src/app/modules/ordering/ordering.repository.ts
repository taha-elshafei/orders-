/**
 * Ordering repository (T009) — the only place the ordering tables
 * (`cart_lines` / `orders` / `order_lines`) are queried (constitution IV/I;
 * research D8). Knex instance injection matches the catalog repository style.
 * Methods are added per user story (US1 cart — T012, US3 orders — T026);
 * menu/restaurant data comes ONLY from CatalogPublicService.
 */
import type { Knex } from 'knex';

export class OrderingRepository {
  constructor(private readonly db: Knex) {}
}
