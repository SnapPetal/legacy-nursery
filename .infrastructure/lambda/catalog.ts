import { escapeHtml, formatUsd, header, html, json, type Handler } from './shared/http';
import { getStore } from './shared/store';
import type { Product } from './shared/types';

const CATEGORIES = new Set(['all', 'low-light', 'statement']);

/**
 * GET /api/products?category=<all|low-light|statement>
 * Returns an HTML fragment for HTMX requests (HX-Request header) and JSON otherwise.
 */
export const handler: Handler = async (event) => {
  const category = event.queryStringParameters?.category ?? 'all';
  if (!CATEGORIES.has(category)) {
    return json(400, { message: `Unknown category "${category}"` });
  }

  const products = (await getStore().listProducts())
    .filter((p) => category === 'all' || p.category === category)
    .sort((a, b) => a.name.localeCompare(b.name));

  const cacheHeaders = { 'cache-control': 'public, max-age=60', vary: 'HX-Request' };
  if (header(event, 'hx-request') === 'true') {
    return html(200, renderProductGrid(products), cacheHeaders);
  }
  return json(200, { products }, cacheHeaders);
};

export function renderProductGrid(products: Product[]): string {
  if (products.length === 0) {
    return '<p class="text-body-secondary text-center py-5">No plants in this category yet.</p>';
  }
  return `<div class="row g-4">${products.map(renderCard).join('')}</div>`;
}

function renderCard(p: Product): string {
  const id = escapeHtml(p.id);
  const name = escapeHtml(p.name);
  return `
  <div class="col-sm-6 col-lg-4">
    <div class="card product-card h-100">
      <img src="${escapeHtml(p.image)}" class="card-img-top p-3" alt="${name}" loading="lazy">
      <div class="card-body d-flex flex-column">
        <h5 class="card-title">${name}</h5>
        <p class="card-text text-body-secondary flex-grow-1">${escapeHtml(p.description)}</p>
        <div class="d-flex justify-content-between align-items-center">
          <span class="fw-bold fs-5">${formatUsd(p.priceCents)}</span>
          <button class="btn btn-primary" type="button"
                  data-id="${id}" data-name="${name}" data-price-cents="${p.priceCents}"
                  x-data x-on:click="$store.cart.add($el.dataset.id, $el.dataset.name, Number($el.dataset.priceCents))">
            Add to cart
          </button>
        </div>
      </div>
    </div>
  </div>`;
}
