// Legacy Nursery — Alpine.js stores.
// Cart lives in localStorage for a fast UI; the orders API reprices every
// order from the catalog, so client-side prices are display-only.

const CART_KEY = 'legacy-cart-v2';
const THEME_KEY = 'legacy-theme';
const FREE_SHIPPING_THRESHOLD_CENTS = 5000;
const FLAT_SHIPPING_CENTS = 899;
const MAX_PLANT_QTY = 20;

window.formatUsd = (cents) => `$${(cents / 100).toFixed(2)}`;

document.addEventListener('alpine:init', () => {
  Alpine.store('cart', {
    items: JSON.parse(localStorage.getItem(CART_KEY) || '[]'),
    maxQty: MAX_PLANT_QTY,
    lastAdded: null,
    init() {
      let changed = false;
      this.items.forEach(item => {
        if (item.qty > MAX_PLANT_QTY) {
          item.qty = MAX_PLANT_QTY;
          changed = true;
        }
      });
      if (changed) this.save();
    },
    save() {
      localStorage.setItem(CART_KEY, JSON.stringify(this.items));
    },
    add(id, name, priceCents) {
      const found = this.items.find(i => i.id === id);
      if (found && found.qty >= MAX_PLANT_QTY) {
        this.lastAdded = { id, name, added: false, at: Date.now() };
        return;
      }
      if (found) found.qty++;
      else this.items.push({ id, name, priceCents, qty: 1 });
      this.lastAdded = { id, name, added: true, at: Date.now() };
      this.save();
    },
    remove(id) {
      this.items = this.items.filter(i => i.id !== id);
      this.save();
    },
    setQty(id, qty) {
      const item = this.items.find(i => i.id === id);
      if (!item) return;
      if (qty <= 0) return this.remove(id);
      item.qty = Math.min(qty, MAX_PLANT_QTY);
      this.save();
    },
    clear() {
      this.items = [];
      this.save();
    },
    count() {
      return this.items.reduce((n, i) => n + i.qty, 0);
    },
    subtotalCents() {
      return this.items.reduce((n, i) => n + i.qty * i.priceCents, 0);
    },
    shippingCents() {
      const subtotal = this.subtotalCents();
      return subtotal === 0 || subtotal >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS;
    },
    totalCents() {
      return this.subtotalCents() + this.shippingCents();
    }
  });

  Alpine.store('ui', {
    theme: localStorage.getItem(THEME_KEY) || 'sage',
    themes: {
      sage: { label: 'Sage', dot: '#1F5A2C' },
      dusk: { label: 'Dusk', dot: '#9DC486' },
      clay: { label: 'Clay', dot: '#C46A42' }
    },
    init() {
      document.documentElement.dataset.theme = this.theme;
    },
    setTheme(key) {
      this.theme = key;
      localStorage.setItem(THEME_KEY, key);
      document.documentElement.dataset.theme = key;
    }
  });

  Alpine.data('checkout', () => ({
    customer: { name: '', email: '', address: '', city: '', state: '', zip: '' },
    submitting: false,
    error: '',
    order: null,
    async placeOrder() {
      const cart = Alpine.store('cart');
      this.submitting = true;
      this.error = '';
      try {
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            items: cart.items.map(i => ({ id: i.id, qty: i.qty })),
            customer: this.customer
          })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || `Order failed (${res.status})`);
        this.order = body;
        cart.clear();
      } catch (err) {
        this.error = err.message || 'Something went wrong. Please try again.';
      } finally {
        this.submitting = false;
      }
    }
  }));
});

// Apply the saved theme before first paint to avoid a flash.
document.documentElement.dataset.theme = localStorage.getItem(THEME_KEY) || 'sage';

// HTMX swaps in cards and care cards after Alpine's first pass.
document.addEventListener('htmx:afterSwap', (event) => {
  if (window.Alpine) Alpine.initTree(event.detail.target);
  const dialog = document.getElementById('plant-dialog');
  if (dialog && event.detail.target && event.detail.target.id === 'plant-detail' && !dialog.open) {
    dialog.showModal();
  }
});
