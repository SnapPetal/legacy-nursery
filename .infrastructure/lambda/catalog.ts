import { escapeHtml, formatUsd, header, html, json, type Handler } from './shared/http';
import { getStore } from './shared/store';
import type { Difficulty, LightLevel, Product, WaterNeed } from './shared/types';

const CATEGORIES = ['all', 'low-light', 'pet-friendly', 'easy-care', 'statement'] as const;
type CategoryFilter = (typeof CATEGORIES)[number];
const LIGHTS = new Set<LightLevel>(['low', 'medium', 'bright']);
const CARES = new Set(['forgetful', 'weekly']);
export const PAGE_SIZE = 8;

type CatalogQuery = {
  category: CategoryFilter;
  page: number;
  light?: LightLevel;
  pets?: 'safe';
  care?: 'forgetful' | 'weekly';
};

/**
 * GET /api/products?category=&page=&light=&pets=&care=
 * GET /api/products/{id}
 * HTML fragment when HX-Request is true, JSON otherwise.
 */
export const handler: Handler = async (event) => {
  const id = event.pathParameters?.id;
  if (id) return productDetail(event, id);
  return productList(event);
};

async function productList(event: Parameters<Handler>[0]) {
  const parsed = parseQuery(event.queryStringParameters ?? {});
  if ('error' in parsed) return json(400, { message: parsed.error });

  const matches = (await getStore().listProducts())
    .filter((p) => matchesProduct(p, parsed))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const page = Math.min(parsed.page, pages);
  const start = (page - 1) * PAGE_SIZE;
  const slice = matches.slice(start, start + PAGE_SIZE);
  const query = { ...parsed, page };

  const cacheHeaders = { 'cache-control': 'public, max-age=60', vary: 'HX-Request' };
  if (header(event, 'hx-request') === 'true') {
    return html(200, renderProductGrid(slice, matches.length, query, pages), cacheHeaders);
  }
  return json(200, { products: slice, total: matches.length, page, pageSize: PAGE_SIZE }, cacheHeaders);
}

async function productDetail(event: Parameters<Handler>[0], id: string) {
  if (!/^[a-z0-9-]+$/i.test(id)) return json(404, { message: 'Plant not found' });
  const found = (await getStore().getProducts([id])).get(id);
  if (!found) {
    if (header(event, 'hx-request') === 'true') {
      return html(404, '<p class="care-missing">We could not find that plant.</p>');
    }
    return json(404, { message: 'Plant not found' });
  }
  const cacheHeaders = { 'cache-control': 'public, max-age=60', vary: 'HX-Request' };
  if (header(event, 'hx-request') === 'true') return html(200, renderCareCard(found), cacheHeaders);
  return json(200, { product: found }, cacheHeaders);
}

function parseQuery(q: Record<string, string | undefined>): CatalogQuery | { error: string } {
  const category = q.category ?? 'all';
  if (!CATEGORIES.includes(category as CategoryFilter)) {
    return { error: `Unknown category "${category}"` };
  }
  let page = 1;
  if (q.page !== undefined && q.page !== '') {
    page = Number(q.page);
    if (!Number.isInteger(page) || page < 1) return { error: 'Page must be a positive integer' };
  }
  let light: LightLevel | undefined;
  if (q.light) {
    if (!LIGHTS.has(q.light as LightLevel)) return { error: `Unknown light "${q.light}"` };
    light = q.light as LightLevel;
  }
  let pets: 'safe' | undefined;
  if (q.pets) {
    if (q.pets !== 'safe') return { error: `Unknown pets filter "${q.pets}"` };
    pets = 'safe';
  }
  let care: 'forgetful' | 'weekly' | undefined;
  if (q.care && q.care !== 'any') {
    if (!CARES.has(q.care)) return { error: `Unknown care filter "${q.care}"` };
    care = q.care as 'forgetful' | 'weekly';
  }
  return { category: category as CategoryFilter, page, light, pets, care };
}

export function matchesProduct(p: Product, q: CatalogQuery): boolean {
  if (q.category === 'low-light' && !p.lights.includes('low')) return false;
  if (q.category === 'pet-friendly' && !p.petSafe) return false;
  if (q.category === 'easy-care' && p.difficulty !== 'easy') return false;
  if (q.category === 'statement' && !p.statement) return false;
  if (q.light && !p.lights.includes(q.light)) return false;
  if (q.pets === 'safe' && !p.petSafe) return false;
  if (q.care === 'forgetful' && !(p.water === 'low' && p.difficulty === 'easy')) return false;
  if (q.care === 'weekly' && p.water === 'high') return false;
  return true;
}

function search(q: CatalogQuery, page = q.page): string {
  const params = new URLSearchParams();
  params.set('category', q.category);
  params.set('page', String(page));
  if (q.light) params.set('light', q.light);
  if (q.pets) params.set('pets', q.pets);
  if (q.care) params.set('care', q.care);
  return params.toString();
}

function summary(q: CatalogQuery, total: number): string {
  const noun = total === 1 ? 'plant' : 'plants';
  const bits: string[] = [];
  if (q.category === 'low-light') bits.push('low light');
  if (q.category === 'pet-friendly') bits.push('pet-safe');
  if (q.category === 'easy-care') bits.push('easy care');
  if (q.category === 'statement') bits.push('statement');
  if (q.light === 'low') bits.push('a dim corner');
  if (q.light === 'medium') bits.push('medium light');
  if (q.light === 'bright') bits.push('a bright window');
  if (q.pets === 'safe') bits.push('pets in the house');
  if (q.care === 'forgetful') bits.push('forgetful watering');
  if (q.care === 'weekly') bits.push('a weekly watering habit');
  if (bits.length === 0) return `${total} ${noun}`;
  return `${total} ${noun} for ${bits.join(' · ')}`;
}

export function renderProductGrid(products: Product[], total: number, q: CatalogQuery, pages: number): string {
  const count = `<p class="catalog-count">${escapeHtml(summary(q, total))}</p>`;
  if (products.length === 0) {
    return `${count}<div class="catalog-empty"><p>No plants match that combination.</p><p>Try All, or ease up on the quiz. Ferns are thirsty and calatheas are particular.</p></div>`;
  }
  const cards = products.map(renderCard).join('');
  return `${count}<div class="row g-3 g-lg-4">${cards}</div>${renderPager(q, pages)}`;
}

function renderPager(q: CatalogQuery, pages: number): string {
  if (pages < 2) return '';
  const dots = Array.from({ length: pages }, (_, i) => {
    const n = i + 1;
    const current = n === q.page;
    return `<button type="button" class="pager-dot${current ? ' is-active' : ''}"
      hx-get="/api/products?${search(q, n)}" hx-target="#product-grid" hx-swap="innerHTML"
      aria-label="Page ${n}"${current ? ' aria-current="page"' : ''}></button>`;
  }).join('');
  return `<nav class="catalog-pager" aria-label="Plant pages">${dots}</nav>`;
}

function renderCard(p: Product): string {
  const id = escapeHtml(p.id);
  const name = escapeHtml(p.name);
  const badge = p.badge ? `<span class="plant-badge">${escapeHtml(p.badge)}</span>` : '';
  return `
  <div class="col-6 col-lg-3">
    <article class="plant-card h-100">
      <div class="plant-tile">
        <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.botanicalName)} in a terracotta pot" width="240" height="240" loading="lazy">
        ${badge}
      </div>
      <h3 class="plant-name">${name}</h3>
      <p class="plant-latin">${escapeHtml(p.botanicalName)}</p>
      <p class="plant-price">${formatUsd(p.priceCents)}</p>
      <div class="plant-actions">
        <button class="btn btn-secondary" type="button"
                hx-get="/api/products/${id}" hx-target="#plant-detail" hx-swap="innerHTML">Details</button>
        <button class="btn btn-primary" type="button"
                data-id="${id}" data-name="${name}" data-price-cents="${p.priceCents}"
                x-data x-on:click="$store.cart.add($el.dataset.id, $el.dataset.name, Number($el.dataset.priceCents))">Add to cart</button>
      </div>
    </article>
  </div>`;
}

const LIGHT_LABEL: Record<LightLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  bright: 'Bright',
};
const WATER_LABEL: Record<WaterNeed, string> = {
  low: 'Low — let the soil dry out',
  moderate: 'Moderate — water when the top inch is dry',
  high: 'High — keep the soil evenly moist',
};
const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: 'Easy',
  moderate: 'Moderate',
  fussy: 'A bit fussy',
};

export function renderCareCard(p: Product): string {
  const name = escapeHtml(p.name);
  const id = escapeHtml(p.id);
  const light = p.lights.map((level) => LIGHT_LABEL[level]).join(', ');
  const pets = p.petSafe ? 'Non-toxic to cats and dogs' : 'Toxic to cats and dogs';
  return `
  <article class="care-card">
    <button type="button" class="btn btn-tertiary care-close" onclick="this.closest('dialog').close()">Close</button>
    <img class="care-art" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.botanicalName)} in a terracotta pot" width="240" height="240">
    <div class="care-body">
      <p class="care-kicker">Care card</p>
      <h2>${name}</h2>
      <p class="plant-latin">${escapeHtml(p.botanicalName)}</p>
      <p class="plant-price">${formatUsd(p.priceCents)} <span class="care-pot">${escapeHtml(p.potSize)} pot</span></p>
      <p>${escapeHtml(p.description)}</p>
      <p class="care-fact">${escapeHtml(p.funFact)}</p>
      <dl class="care-specs">
        <div><dt>Light</dt><dd>${escapeHtml(light)}</dd></div>
        <div><dt>Water</dt><dd>${escapeHtml(WATER_LABEL[p.water])}</dd></div>
        <div><dt>Pets</dt><dd>${pets}</dd></div>
        <div><dt>Difficulty</dt><dd>${DIFFICULTY_LABEL[p.difficulty]}</dd></div>
        <div><dt>Mature size</dt><dd>${escapeHtml(p.matureSize)}</dd></div>
      </dl>
      <p class="care-source">Pet notes follow the ASPCA toxic and non-toxic plant lists.</p>
      <div class="care-actions">
        <button class="btn btn-primary" type="button"
                data-id="${id}" data-name="${name}" data-price-cents="${p.priceCents}"
                x-data x-on:click="$store.cart.add($el.dataset.id, $el.dataset.name, Number($el.dataset.priceCents)); this.closest('dialog').close()">Add to cart</button>
        <a class="btn btn-tertiary" href="cart.html">View cart</a>
      </div>
    </div>
  </article>`;
}
