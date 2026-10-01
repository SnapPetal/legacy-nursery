import type { Product } from './types';

export const CATALOG_SEED: readonly Product[] = [
  {
    id: 'monstera',
    name: 'Monstera Deliciosa',
    description: 'The iconic split-leaf. Thrives in low light with weekly watering.',
    priceCents: 3400,
    category: 'low-light',
    image: '/assets/img/plant-monstera.svg',
  },
  {
    id: 'snake-plant',
    name: 'Snake Plant',
    description: 'Nearly indestructible. Perfect for dim corners and forgetful waterers.',
    priceCents: 2200,
    category: 'low-light',
    image: '/assets/img/plant-snake.svg',
  },
  {
    id: 'fiddle-leaf-fig',
    name: 'Fiddle Leaf Fig',
    description: 'A sculptural statement tree that fills any room with presence.',
    priceCents: 6800,
    category: 'statement',
    image: '/assets/img/plant-fiddle.svg',
  },
  {
    id: 'golden-pothos',
    name: 'Golden Pothos',
    description: 'Trailing vines that forgive low light and missed waterings.',
    priceCents: 1800,
    category: 'low-light',
    image: '/assets/img/plant-pothos.svg',
  },
  {
    id: 'bird-of-paradise',
    name: 'Bird of Paradise',
    description: 'Big, bold leaves with a tropical flair. A real showstopper.',
    priceCents: 8900,
    category: 'statement',
    image: '/assets/img/plant-bird-of-paradise.svg',
  },
  {
    id: 'rubber-tree',
    name: 'Rubber Tree',
    description: 'Glossy leaves, fast growth, and drama to spare. Easy care.',
    priceCents: 4500,
    category: 'statement',
    image: '/assets/img/plant-rubber.svg',
  },
];
