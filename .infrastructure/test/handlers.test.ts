import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler as catalog } from '../lambda/catalog';
import { CATALOG_SEED } from '../lambda/shared/catalog-seed';
import { handler as orders, validateOrderRequest } from '../lambda/orders';

delete process.env.TABLE_NAME;

const customer = {
  name: 'Ada Gardener',
  email: 'ada@example.com',
  address: '1 Fern St',
  city: 'Austin',
  state: 'TX',
  zip: '78701',
};

function event(partial: {
  method?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  params?: Record<string, string>;
  body?: unknown;
}): APIGatewayProxyEventV2 {
  return {
    headers: partial.headers ?? {},
    queryStringParameters: partial.query,
    pathParameters: partial.params,
    body: partial.body === undefined ? undefined : JSON.stringify(partial.body),
    isBase64Encoded: false,
    requestContext: { http: { method: partial.method ?? 'GET' } },
  } as unknown as APIGatewayProxyEventV2;
}

const priceOf = (id: string) => CATALOG_SEED.find((p) => p.id === id)!.priceCents;

describe('catalog', () => {
  it('returns JSON filtered to statement plants', async () => {
    const res = await catalog(event({ query: { category: 'statement' } }));
    assert.equal(res.statusCode, 200);
    const { products, total } = JSON.parse(res.body!);
    assert.ok(products.length > 0);
    assert.equal(total, CATALOG_SEED.filter((p) => p.statement).length);
    assert.ok(products.every((p: { statement: boolean }) => p.statement === true));
  });

  it('filters pet-friendly plants from the pet-safety attribute', async () => {
    const res = await catalog(event({ query: { category: 'pet-friendly' } }));
    const { products, total } = JSON.parse(res.body!);
    const safe = CATALOG_SEED.filter((p) => p.petSafe);
    assert.equal(total, safe.length);
    assert.ok(products.every((p: { petSafe: boolean }) => p.petSafe));
    assert.ok(safe.some((p) => p.id === 'parlor-palm'));
    assert.ok(!products.some((p: { id: string }) => ['monstera', 'peace-lily', 'aloe-vera'].includes(p.id)));
  });

  it('filters low light and easy care from plant attributes', async () => {
    const low = JSON.parse((await catalog(event({ query: { category: 'low-light' } }))).body!);
    assert.ok(low.products.every((p: { lights: string[] }) => p.lights.includes('low')));
    assert.ok(low.products.some((p: { id: string }) => p.id === 'snake-plant'));
    assert.ok(!low.products.some((p: { id: string }) => p.id === 'fiddle-leaf-fig'));

    const easy = JSON.parse((await catalog(event({ query: { category: 'easy-care' } }))).body!);
    assert.ok(easy.products.every((p: { difficulty: string }) => p.difficulty === 'easy'));
    assert.ok(!easy.products.some((p: { id: string }) => p.id === 'calathea-orbifolia'));
  });

  it('pages the catalog without repeating a plant', async () => {
    const page1 = JSON.parse((await catalog(event({ query: { category: 'all', page: '1' } }))).body!);
    const page2 = JSON.parse((await catalog(event({ query: { category: 'all', page: '2' } }))).body!);
    assert.equal(page1.products.length, 8);
    assert.equal(page1.total, CATALOG_SEED.length);
    assert.ok(page2.products.length > 0);
    const ids1 = new Set(page1.products.map((p: { id: string }) => p.id));
    assert.ok(page2.products.every((p: { id: string }) => !ids1.has(p.id)));
  });

  it('applies the quiz filters for light, pets, and forgetful watering', async () => {
    const res = await catalog(event({ query: { light: 'low', pets: 'safe', care: 'forgetful' } }));
    const { products } = JSON.parse(res.body!);
    assert.ok(products.some((p: { id: string }) => p.id === 'cast-iron'));
    assert.ok(products.every((p: { lights: string[]; petSafe: boolean; water: string; difficulty: string }) =>
      p.lights.includes('low') && p.petSafe && p.water === 'low' && p.difficulty === 'easy'));
  });

  it('returns an HTML fragment for HTMX requests', async () => {
    const res = await catalog(event({ headers: { 'HX-Request': 'true' } }));
    assert.match(String(res.headers!['content-type']), /text\/html/);
    assert.match(res.body!, /Monstera/);
    assert.match(res.body!, /Monstera deliciosa/);
    assert.match(res.body!, /\$42\.00/);
    assert.match(res.body!, /Details/);
    assert.match(res.body!, /Add to cart/);
    assert.match(res.body!, /pager-dot/);
  });

  it('returns a care card for one plant', async () => {
    const fragment = await catalog(event({ params: { id: 'peace-lily' }, headers: { 'HX-Request': 'true' } }));
    assert.equal(fragment.statusCode, 200);
    assert.match(fragment.body!, /Spathiphyllum wallisii/);
    assert.match(fragment.body!, /Toxic to cats and dogs/);
    assert.match(fragment.body!, /ASPCA/);

    const body = JSON.parse((await catalog(event({ params: { id: 'parlor-palm' } }))).body!);
    assert.equal(body.product.petSafe, true);
    assert.equal(body.product.botanicalName, 'Chamaedorea elegans');
  });

  it('rejects unknown categories and missing plants', async () => {
    assert.equal((await catalog(event({ query: { category: '<script>' } }))).statusCode, 400);
    assert.equal((await catalog(event({ params: { id: 'not-a-plant' } }))).statusCode, 404);
  });
});

describe('orders', () => {
  it('prices orders from the catalog, ignoring client prices', async () => {
    const res = await orders(
      event({
        method: 'POST',
        body: { items: [{ id: 'monstera', qty: 2, priceCents: 1 }], customer },
      }),
    );
    assert.equal(res.statusCode, 201);
    const order = JSON.parse(res.body!);
    const subtotal = priceOf('monstera') * 2;
    assert.ok(subtotal >= 5000);
    assert.equal(order.subtotalCents, subtotal);
    assert.equal(order.shippingCents, 0);
    assert.equal(order.totalCents, subtotal);
    assert.equal(order.status, 'PENDING_PAYMENT');
    assert.equal(order.customer, undefined);
  });

  it('charges flat shipping under the free-shipping threshold', async () => {
    const res = await orders(
      event({ method: 'POST', body: { items: [{ id: 'golden-pothos', qty: 1 }], customer } }),
    );
    const order = JSON.parse(res.body!);
    const subtotal = priceOf('golden-pothos');
    assert.ok(subtotal < 5000);
    assert.equal(order.totalCents, subtotal + 899);
  });

  it('round-trips an order by id without exposing customer details', async () => {
    const created = JSON.parse(
      (await orders(event({ method: 'POST', body: { items: [{ id: 'snake-plant', qty: 1 }], customer } }))).body!,
    );
    const res = await orders(event({ params: { id: created.id } }));
    assert.equal(res.statusCode, 200);
    const fetched = JSON.parse(res.body!);
    assert.equal(fetched.id, created.id);
    assert.equal(fetched.customer, undefined);
  });

  it('rejects unknown products', async () => {
    const res = await orders(event({ method: 'POST', body: { items: [{ id: 'cactus', qty: 1 }], customer } }));
    assert.equal(res.statusCode, 400);
  });

  it('returns 404 for malformed order ids', async () => {
    const res = await orders(event({ params: { id: 'not-a-uuid' } }));
    assert.equal(res.statusCode, 404);
  });

  it('validates quantities and customer details', () => {
    assert.ok('error' in validateOrderRequest({ items: [{ id: 'monstera', qty: 0 }], customer }));
    assert.ok('error' in validateOrderRequest({ items: [{ id: 'monstera', qty: 1.5 }], customer }));
    assert.ok('error' in validateOrderRequest({ items: [{ id: 'monstera', qty: 21 }], customer }));
    assert.ok('error' in validateOrderRequest({ items: [{ id: 'monstera', qty: 1 }], customer: { ...customer, email: 'nope' } }));
    const merged = validateOrderRequest({
      items: [{ id: 'monstera', qty: 1 }, { id: 'monstera', qty: 2 }],
      customer,
    });
    assert.ok(!('error' in merged));
    assert.deepEqual(merged.items, [{ id: 'monstera', qty: 3 }]);
  });

  it('accepts and trims emails with leading/trailing whitespace', () => {
    const result = validateOrderRequest({
      items: [{ id: 'monstera', qty: 1 }],
      customer: { ...customer, email: '  jane@example.com  ' },
    });
    assert.ok(!('error' in result));
    assert.equal((result as { customer: { email: string } }).customer.email, 'jane@example.com');
  });

  it('rejects emails with internal whitespace', () => {
    const result = validateOrderRequest({
      items: [{ id: 'monstera', qty: 1 }],
      customer: { ...customer, email: 'jane doe@example.com' },
    });
    assert.ok('error' in result);
    assert.equal((result as { error: string }).error, 'Enter a valid email address');
  });
});
