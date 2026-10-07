export type LightLevel = 'low' | 'medium' | 'bright';
export type WaterNeed = 'low' | 'moderate' | 'high';
export type Difficulty = 'easy' | 'moderate' | 'fussy';

export interface Product {
  id: string;
  /** Common name shown on the card and in the cart. */
  name: string;
  botanicalName: string;
  description: string;
  /** Integer cents; never use floats for money. */
  priceCents: number;
  potSize: string;
  /** Light levels this plant actually tolerates. Filters match against this, not a single bucket. */
  lights: LightLevel[];
  water: WaterNeed;
  /** True only when ASPCA lists the plant as non-toxic to cats and dogs. */
  petSafe: boolean;
  difficulty: Difficulty;
  matureSize: string;
  funFact: string;
  /** Optional corner label. Not every card has one. */
  badge?: string;
  statement: boolean;
  image: string;
  /** Lower numbers lead the catalog. */
  sort: number;
}

export interface OrderLine {
  productId: string;
  name: string;
  unitPriceCents: number;
  qty: number;
  lineTotalCents: number;
}

export interface Customer {
  name: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
}

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'FULFILLED' | 'CANCELLED';

export interface Order {
  id: string;
  status: OrderStatus;
  lines: OrderLine[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  customer: Customer;
  createdAt: string;
}
