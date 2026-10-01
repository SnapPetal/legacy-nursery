import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler as catalog } from '../lambda/catalog';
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

describe('catalog', () => {
  it('returns JSON filtered by category', async () => {
    const res = await catalog(event({ query: { category: 'statement' } }));
    assert.equal(res.statusCode, 200);
    const { products } = JSON.parse(res.body!);
    assert.ok(products.length > 0);
    assert.ok(products.every((p: { category: string }) => p.category === 'statement'));
  });

  it('returns an HTML fragment for HTMX requests', async () => {
    const res = await catalog(event({ headers: { 'HX-Request': 'true' } }));
    assert.match(String(res.headers!['content-type']), /text\/html/);
    assert.match(res.body!, /Monstera Deliciosa/);
    assert.match(res.body!, /\$34\.00/);
  });

  it('rejects unknown categories', async () => {
    const res = await catalog(event({ query: { category: '<script>' } }));
    assert.equal(res.statusCode, 400);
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
    assert.equal(order.subtotalCents, 6800);
    assert.equal(order.shippingCents, 0);
    assert.equal(order.totalCents, 6800);
    assert.equal(order.status, 'PENDING_PAYMENT');
    assert.equal(order.customer, undefined);
  });

  it('charges flat shipping under the free-shipping threshold', async () => {
    const res = await orders(
      event({ method: 'POST', body: { items: [{ id: 'golden-pothos', qty: 1 }], customer } }),
    );
    const order = JSON.parse(res.body!);
    assert.equal(order.totalCents, 1800 + 899);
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
});
