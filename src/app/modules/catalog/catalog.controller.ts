/**
 * Catalog module HTTP controllers (T012 + T020 + T032) — thin boundary:
 * parse/validate the request (Principle V), call the service, shape the
 * response exactly as contracts/catalog-api.md dictates. Catalog endpoints
 * are PUBLIC — no bearer token, no guard (FR-003).
 */
import type { Request, Response } from 'express';
import { parseIdParam, parsePagingQuery, parseSearchTerm } from './catalog.dto.js';
import type { CatalogService } from './catalog.service.js';

export type CatalogControllerDeps = {
  catalogService: CatalogService;
};

export class CatalogController {
  constructor(private readonly deps: CatalogControllerDeps) {}

  /** GET /api/restaurants → 200 { restaurants, page, pageSize, total } */
  listRestaurants = async (req: Request, res: Response): Promise<void> => {
    const paging = parsePagingQuery(req.query);
    const result = await this.deps.catalogService.listRestaurants(paging);
    res.status(200).json(result);
  };

  /** GET /api/restaurants/:id → 200 { restaurant } | 400 | 404 */
  getRestaurant = async (req: Request, res: Response): Promise<void> => {
    const id = parseIdParam(req.params.id, 'restaurant');
    const result = await this.deps.catalogService.getRestaurant(id);
    res.status(200).json(result);
  };

  /** GET /api/restaurants/:id/menu → 200 { restaurant, categories } | 400 | 404 */
  getRestaurantMenu = async (req: Request, res: Response): Promise<void> => {
    const id = parseIdParam(req.params.id, 'restaurant');
    const result = await this.deps.catalogService.getRestaurantMenu(id);
    res.status(200).json(result);
  };

  /** GET /api/search?q= → 200 { restaurants, page, pageSize, total } — never 404s */
  searchRestaurants = async (req: Request, res: Response): Promise<void> => {
    const paging = parsePagingQuery(req.query);
    const term = parseSearchTerm(req.query);
    const result = await this.deps.catalogService.searchRestaurants(term, paging);
    res.status(200).json(result);
  };

  /** GET /api/dishes/:id → 200 { dish, restaurant } | 400 | 404 */
  getDish = async (req: Request, res: Response): Promise<void> => {
    const id = parseIdParam(req.params.id, 'dish');
    const result = await this.deps.catalogService.getDishDetails(id);
    res.status(200).json(result);
  };
}
