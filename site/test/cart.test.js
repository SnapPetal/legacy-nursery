const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { describe, it } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '../assets/js/store.js'), 'utf8');
const cartKey = 'legacy-cart-v2';
const plant = { id: 'fern', name: 'Fern', priceCents: 300 };

function createCart(initialItems = []) {
  const storage = { [cartKey]: JSON.stringify(initialItems) };
  const listeners = {};
  const stores = {};
  const localStorage = {
    getItem: key => storage[key] ?? null,
    setItem: (key, value) => { storage[key] = value; }
  };
  const Alpine = {
    store(name, value) {
      if (value) {
        stores[name] = value;
        if (value.init) value.init();
      }
      return stores[name];
    },
    data() {}
  };
  const document = {
    documentElement: { dataset: {} },
    addEventListener: (name, callback) => { listeners[name] = callback; }
  };
  runInNewContext(source, { window: {}, document, localStorage, Alpine });
  listeners['alpine:init']();
  return { cart: stores.cart, saved: () => JSON.parse(storage[cartKey]) };
}

describe('storefront cart quantity limit', () => {
  it('adds the twentieth plant and rejects repeated additions without changing totals or storage', () => {
    const { cart, saved } = createCart([{ ...plant, qty: 19 }]);
    cart.add(plant.id, plant.name, plant.priceCents);
    assert.equal(cart.items[0].qty, 20);
    assert.equal(cart.lastAdded.added, true);
    assert.equal(saved()[0].qty, 20);
    assert.equal(cart.count(), 20);
    assert.equal(cart.subtotalCents(), 6000);
    assert.equal(cart.totalCents(), 6000);

    for (let i = 0; i < 3; i++) {
      cart.add(plant.id, plant.name, plant.priceCents);
      assert.equal(cart.lastAdded.added, false);
      assert.equal(cart.items[0].qty, 20);
      assert.equal(saved()[0].qty, 20);
      assert.equal(cart.count(), 20);
      assert.equal(cart.subtotalCents(), 6000);
      assert.equal(cart.totalCents(), 6000);
    }

    cart.add('palm', 'Palm', 100);
    assert.equal(cart.lastAdded.added, true);
    assert.equal(cart.count(), 21);
    assert.equal(cart.totalCents(), 6100);
  });

  it('caps quantity controls, allows decreases and saves correct totals', () => {
    const { cart, saved } = createCart([{ ...plant, qty: 19 }]);
    cart.setQty(plant.id, 20);
    cart.setQty(plant.id, 21);
    assert.equal(cart.items[0].qty, 20);
    assert.equal(saved()[0].qty, 20);
    cart.setQty(plant.id, 19);
    assert.equal(saved()[0].qty, 19);
    assert.equal(cart.totalCents(), 5700);
    cart.add(plant.id, plant.name, plant.priceCents);
    assert.equal(cart.items[0].qty, 20);
    assert.equal(cart.lastAdded.added, true);
    cart.setQty(plant.id, 0);
    assert.equal(cart.count(), 0);
    assert.equal(cart.totalCents(), 0);
    assert.equal(saved().length, 0);
  });

  it('repairs previously saved quantities over the limit', () => {
    const { cart, saved } = createCart([{ ...plant, qty: 21 }, { id: 'palm', name: 'Palm', priceCents: 100, qty: 2 }]);
    assert.equal(cart.items[0].qty, 20);
    assert.equal(saved()[0].qty, 20);
    assert.equal(saved()[1].qty, 2);
    assert.equal(cart.count(), 22);
    assert.equal(cart.totalCents(), 6200);
  });
});
