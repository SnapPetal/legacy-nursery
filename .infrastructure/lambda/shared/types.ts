export type Category = 'low-light' | 'statement';

export interface Product {
  id: string;
  name: string;
  description: string;
  /** Integer cents; never use floats for money. */
  priceCents: number;
  category: Category;
  image: string;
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
