import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Mirrors the cart store logic from site/assets/js/store.js so it can be
// tested without a browser. Keep these implementations in sync with that file.
const MAX_PER_PLANT = 20;

type CartItem = { id: string; name: string; priceCents: number; qty: number };

function makeCart() {
  return {
    items: [] as CartItem[],
    lastAdded: null as { id: string; name: string; at: number } | null,
    limitHit: null as { id: string; name: string; at: number } | null,
    add(id: string, name: string, priceCents: number) {
      const found = this.items.find(i => i.id === id);
      if (found) {
        if (found.qty >= MAX_PER_PLANT) {
          this.limitHit = { id, name, at: Date.now() };
          return;
        }
        found.qty++;
      } else {
        this.items.push({ id, name, priceCents, qty: 1 });
      }
      this.lastAdded = { id, name, at: Date.now() };
    },
    setQty(id: string, qty: number) {
      const item = this.items.find(i => i.id === id);
      if (!item) return;
      if (qty <= 0) { this.items = this.items.filter(i => i.id !== id); return; }
      item.qty = Math.min(qty, MAX_PER_PLANT);
    },
    count() { return this.items.reduce((n, i) => n + i.qty, 0); },
    subtotalCents() { return this.items.reduce((n, i) => n + i.qty * i.priceCents, 0); },
  };
}

describe('cart add-to-cart quantity limit', () => {
  it('adds the first item with qty 1 and signals lastAdded', () => {
    const cart = makeCart();
    cart.add('monstera', 'Monstera', 4200);
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].qty, 1);
    assert.ok(cart.lastAdded, 'lastAdded should be set');
    assert.equal(cart.lastAdded!.id, 'monstera');
    assert.equal(cart.limitHit, null);
  });

  it('allows adding to reach exactly 19 (one below limit)', () => {
    const cart = makeCart();
    for (let i = 0; i < 19; i++) cart.add('monstera', 'Monstera', 4200);
    assert.equal(cart.items[0].qty, 19);
    assert.ok(cart.lastAdded, 'lastAdded should be set after 19th add');
    assert.equal(cart.limitHit, null, 'limitHit must not fire before the limit');
  });

  it('allows the 20th add and reaches the limit', () => {
    const cart = makeCart();
    for (let i = 0; i < 20; i++) cart.add('monstera', 'Monstera', 4200);
    assert.equal(cart.items[0].qty, 20);
    assert.ok(cart.lastAdded, 'lastAdded should be set after 20th add');
    assert.equal(cart.limitHit, null, 'limitHit must not fire at the limit, only beyond');
  });

  it('blocks the 21st add, keeps qty at 20, and signals limitHit', () => {
    const cart = makeCart();
    for (let i = 0; i < 20; i++) cart.add('monstera', 'Monstera', 4200);
    const lastAddedSnapshot = cart.lastAdded;
    cart.add('monstera', 'Monstera', 4200);
    assert.equal(cart.items[0].qty, 20, 'qty must stay at 20');
    assert.equal(cart.lastAdded, lastAddedSnapshot, 'lastAdded must not update when blocked');
    assert.ok(cart.limitHit, 'limitHit must be set when add is blocked');
    assert.equal(cart.limitHit!.id, 'monstera');
  });

  it('signals limitHit on each repeated attempt beyond 20', () => {
    const cart = makeCart();
    for (let i = 0; i < 20; i++) cart.add('monstera', 'Monstera', 4200);
    cart.add('monstera', 'Monstera', 4200);
    const hit1 = cart.limitHit!.at;
    cart.add('monstera', 'Monstera', 4200);
    assert.ok(cart.limitHit!.at >= hit1, 'limitHit.at should advance on each blocked attempt');
    assert.equal(cart.items[0].qty, 20, 'qty must remain 20 after multiple blocked adds');
  });

  it('adding a different plant at the limit does not set limitHit', () => {
    const cart = makeCart();
    for (let i = 0; i < 20; i++) cart.add('monstera', 'Monstera', 4200);
    cart.add('snake-plant', 'Snake Plant', 2500);
    assert.equal(cart.items.length, 2);
    assert.equal(cart.items.find(i => i.id === 'monstera')!.qty, 20);
    assert.equal(cart.items.find(i => i.id === 'snake-plant')!.qty, 1);
    assert.equal(cart.limitHit, null, 'limitHit must not fire when a different plant is added');
  });

  it('setQty caps at 20 and correctly removes items at zero', () => {
    const cart = makeCart();
    cart.add('monstera', 'Monstera', 4200);
    cart.setQty('monstera', 25);
    assert.equal(cart.items[0].qty, 20, 'setQty must cap at 20');
    cart.setQty('monstera', 0);
    assert.equal(cart.items.length, 0, 'setQty with 0 removes the item');
  });

  it('cart totals remain correct when add is blocked at the limit', () => {
    const cart = makeCart();
    for (let i = 0; i < 20; i++) cart.add('monstera', 'Monstera', 4200);
    const subtotalBefore = cart.subtotalCents();
    cart.add('monstera', 'Monstera', 4200);
    assert.equal(cart.subtotalCents(), subtotalBefore, 'subtotal must not change when add is blocked');
    assert.equal(cart.count(), 20, 'count must stay at 20 when add is blocked');
  });
});
