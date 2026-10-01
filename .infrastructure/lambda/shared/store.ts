import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  type BatchGetCommandOutput,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { CATALOG_SEED } from './catalog-seed';
import type { Order, Product } from './types';

/**
 * Single-table layout:
 *   pk=CATALOG       sk=PRODUCT#<id>   -> Product
 *   pk=ORDER#<id>    sk=META           -> Order
 */
export interface CommerceStore {
  listProducts(): Promise<Product[]>;
  getProducts(ids: string[]): Promise<Map<string, Product>>;
  createOrder(order: Order): Promise<void>;
  getOrder(id: string): Promise<Order | undefined>;
}

export const catalogKey = (id: string) => ({ pk: 'CATALOG', sk: `PRODUCT#${id}` });
export const orderKey = (id: string) => ({ pk: `ORDER#${id}`, sk: 'META' });

export class DynamoCommerceStore implements CommerceStore {
  private readonly doc: DynamoDBDocumentClient;

  constructor(private readonly tableName: string, client = new DynamoDBClient({})) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async listProducts(): Promise<Product[]> {
    const products: Product[] = [];
    let cursor: Record<string, unknown> | undefined;
    do {
      const page = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
          ExpressionAttributeValues: { ':pk': 'CATALOG', ':prefix': 'PRODUCT#' },
          ExclusiveStartKey: cursor,
        }),
      );
      products.push(...((page.Items ?? []) as Product[]).map(stripKeys));
      cursor = page.LastEvaluatedKey;
    } while (cursor);
    return products;
  }

  async getProducts(ids: string[]): Promise<Map<string, Product>> {
    const result = new Map<string, Product>();
    const unique = [...new Set(ids)];
    // BatchGetItem accepts at most 100 keys per call.
    for (let i = 0; i < unique.length; i += 100) {
      let keys: Record<string, unknown>[] | undefined = unique.slice(i, i + 100).map(catalogKey);
      while (keys && keys.length > 0) {
        const res: BatchGetCommandOutput = await this.doc.send(
          new BatchGetCommand({ RequestItems: { [this.tableName]: { Keys: keys } } }),
        );
        for (const item of (res.Responses?.[this.tableName] ?? []) as Product[]) {
          result.set(item.id, stripKeys(item));
        }
        keys = res.UnprocessedKeys?.[this.tableName]?.Keys;
      }
    }
    return result;
  }

  async createOrder(order: Order): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: { ...orderKey(order.id), ...order },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
  }

  async getOrder(id: string): Promise<Order | undefined> {
    const res = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: orderKey(id) }),
    );
    return res.Item ? stripKeys(res.Item as Order) : undefined;
  }
}

export class MemoryCommerceStore implements CommerceStore {
  private readonly products = new Map(CATALOG_SEED.map((p) => [p.id, { ...p }]));
  private readonly orders = new Map<string, Order>();

  async listProducts() {
    return [...this.products.values()];
  }

  async getProducts(ids: string[]) {
    const result = new Map<string, Product>();
    for (const id of ids) {
      const p = this.products.get(id);
      if (p) result.set(id, p);
    }
    return result;
  }

  async createOrder(order: Order) {
    if (this.orders.has(order.id)) throw new Error(`Order ${order.id} already exists`);
    this.orders.set(order.id, structuredClone(order));
  }

  async getOrder(id: string) {
    const o = this.orders.get(id);
    return o ? structuredClone(o) : undefined;
  }
}

function stripKeys<T extends object>(item: T): T {
  const { pk: _pk, sk: _sk, ...rest } = item as T & { pk?: unknown; sk?: unknown };
  return rest as T;
}

let defaultStore: CommerceStore | undefined;

/** DynamoDB when TABLE_NAME is set (Lambda), in-memory otherwise (local dev server). */
export function getStore(): CommerceStore {
  defaultStore ??= process.env.TABLE_NAME
    ? new DynamoCommerceStore(process.env.TABLE_NAME)
    : new MemoryCommerceStore();
  return defaultStore;
}
