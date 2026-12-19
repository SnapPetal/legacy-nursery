import { randomUUID } from 'node:crypto';
import { json, parseJsonBody, type Handler } from './shared/http';
import { getStore } from './shared/store';
import type { Customer, Order, OrderLine } from './shared/types';

const MAX_LINES = 50;
const MAX_QTY_PER_LINE = 20;
const FREE_SHIPPING_THRESHOLD_CENTS = 5000;
const FLAT_SHIPPING_CENTS = 899;
const CUSTOMER_FIELDS = ['name', 'email', 'address', 'city', 'state', 'zip'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/orders       -> create an order (prices are always taken from the catalog, never the client)
 * GET  /api/orders/{id}  -> order summary (no customer PII)
 */
export const handler: Handler = async (event) => {
  const method = event.requestContext.http.method;
  if (method === 'POST') return createOrder(parseJsonBody(event));
  if (method === 'GET') return getOrder(event.pathParameters?.id);
  return json(405, { message: 'Method not allowed' });
};

async function createOrder(body: unknown) {
  const parsed = validateOrderRequest(body);
  if ('error' in parsed) return json(400, { message: parsed.error });

  const catalog = await getStore().getProducts(parsed.items.map((i) => i.id));
  const missing = parsed.items.filter((i) => !catalog.has(i.id)).map((i) => i.id);
  if (missing.length > 0) {
    return json(400, { message: `Unknown products: ${missing.join(', ')}` });
  }

  const lines: OrderLine[] = parsed.items.map(({ id, qty }) => {
    const product = catalog.get(id)!;
    return {
      productId: id,
      name: product.name,
      unitPriceCents: product.priceCents,
      qty,
      lineTotalCents: product.priceCents * qty,
    };
  });
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  const shippingCents = shippingFor(subtotalCents);

  const order: Order = {
    id: randomUUID(),
    status: 'PENDING_PAYMENT',
    lines,
    subtotalCents,
    shippingCents,
    totalCents: subtotalCents + shippingCents,
    customer: parsed.customer,
    createdAt: new Date().toISOString(),
  };
  await getStore().createOrder(order);

  return json(201, toSummary(order), { location: `/api/orders/${order.id}` });
}

async function getOrder(id: string | undefined) {
  if (!id || !UUID_RE.test(id)) return json(404, { message: 'Order not found' });
  const order = await getStore().getOrder(id);
  if (!order) return json(404, { message: 'Order not found' });
  return json(200, toSummary(order), { 'cache-control': 'no-store' });
}

export function shippingFor(subtotalCents: number): number {
  return subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS;
}

function toSummary(order: Order) {
  const { customer: _customer, ...summary } = order;
  return summary;
}

type OrderRequest = { items: { id: string; qty: number }[]; customer: Customer };

export function validateOrderRequest(body: unknown): OrderRequest | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Request body must be a JSON object' };
  const { items, customer } = body as Record<string, unknown>;

  if (!Array.isArray(items) || items.length === 0) return { error: 'Cart is empty' };
  if (items.length > MAX_LINES) return { error: `At most ${MAX_LINES} different products per order` };

  const merged = new Map<string, number>();
  for (const item of items) {
    const { id, qty } = (item ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || id.length === 0 || id.length > 64) {
      return { error: 'Each item needs a product id' };
    }
    if (!Number.isInteger(qty) || (qty as number) < 1) {
      return { error: `Invalid quantity for ${id}` };
    }
    merged.set(id, (merged.get(id) ?? 0) + (qty as number));
  }
  for (const [id, qty] of merged) {
    if (qty > MAX_QTY_PER_LINE) return { error: `At most ${MAX_QTY_PER_LINE} of ${id} per order` };
  }

  if (!customer || typeof customer !== 'object') return { error: 'Delivery details are required' };
  const c = customer as Record<string, unknown>;
  for (const field of CUSTOMER_FIELDS) {
    const v = c[field];
    if (typeof v !== 'string' || v.trim().length === 0 || v.length > 200) {
      return { error: `Delivery ${field} is required` };
    }
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((c.email as string).trim())) {
    return { error: 'Enter a valid email address' };
  }

  return {
    items: [...merged].map(([id, qty]) => ({ id, qty })),
    customer: Object.fromEntries(
      CUSTOMER_FIELDS.map((f) => [f, (c[f] as string).trim()]),
    ) as unknown as Customer,
  };
}
