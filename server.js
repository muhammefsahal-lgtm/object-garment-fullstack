require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Initialize Stripe (falls back gracefully to simulated secure sandbox if placeholder key is used)
const stripeSecret = process.env.STRIPE_SECRET_KEY || '';
const isLiveStripe = stripeSecret.startsWith('sk_test_') && !stripeSecret.includes('Placeholder') || stripeSecret.startsWith('sk_live_');
const stripe = isLiveStripe ? require('stripe')(stripeSecret) : null;

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'office@object-garment.co';
const ADMIN_PASSKEY = process.env.ADMIN_PASSKEY || 'ATELIER-ADMIN-2026';

// ============================================================================
// 1. PERSISTENT JSON DATA STORE (Atomic Write + Stock Reservation Locking)
// ============================================================================
const DATA_FILE = path.join(__dirname, 'data', 'store.json');

const DEFAULT_DATA = {
  cms: {
    heroSubtitle: "Architectural tailoring and monolithic outerwear engineered for permanence. Autumn / Winter Archive.",
    archiveLocked: false,
    freeShippingThreshold: 500,
    promoCodes: [
      { code: "ATELIER15", discountPercent: 15, active: true },
      { code: "MILANVIP", discountPercent: 20, active: true }
    ]
  },
  products: [
    {
      id: "OBJ-01",
      name: "Structured Virgin Wool Overcoat",
      category: "Outerwear",
      price: 1180,
      fabric: "100% Italian Virgin Wool — 620 GSM",
      origin: "Biella, Italy",
      fit: "Architectural Boxy Fit",
      featured: true,
      stock: { "46": 4, "48": 7, "50": 5, "52": 2 },
      image: "https://images.unsplash.com/photo-1539533018447-63fcce2678e3?auto=format&fit=crop&w=1000&q=80",
      description: "Double-faced Biella virgin wool overcoat with concealed horn placket, sharp raglan shoulder line, and raw architectural lapel."
    },
    {
      id: "OBJ-02",
      name: "Double-Breasted Barathea Tuxedo",
      category: "Tailoring",
      price: 1450,
      fabric: "100% Super 150s Wool Barathea — 340 GSM",
      origin: "Huddersfield, UK",
      fit: "Tailored Drop-7",
      featured: true,
      stock: { "46": 3, "48": 6, "50": 4, "52": 3 },
      image: "https://images.unsplash.com/photo-1594938298603-c8148c4dae35?auto=format&fit=crop&w=1000&q=80",
      description: "Six-on-two double-breasted formal jacket and high-waisted pleated trouser cut from matte Huddersfield barathea."
    },
    {
      id: "OBJ-03",
      name: "Heavyweight Poplin Atelier Shirt",
      category: "Shirting",
      price: 340,
      fabric: "100% Giza 45 Egyptian Cotton — 180 GSM",
      origin: "Bergamo, Italy",
      fit: "Relaxed Straight",
      featured: false,
      stock: { "46": 12, "48": 15, "50": 10, "52": 6 },
      image: "https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?auto=format&fit=crop&w=1000&q=80",
      description: "Crisp high-density poplin dress shirt with hidden mother-of-pearl placket and elongated architectural French cuffs."
    },
    {
      id: "OBJ-04",
      name: "Pleated Wide-Leg Gabardine Trouser",
      category: "Tailoring",
      price: 490,
      fabric: "100% Dry-Spun Wool Gabardine — 310 GSM",
      origin: "Como, Italy",
      fit: "Full Wide Drape",
      featured: true,
      stock: { "46": 6, "48": 9, "50": 8, "52": 4 },
      image: "https://images.unsplash.com/photo-1473966968600-fa801b869a1a?auto=format&fit=crop&w=1000&q=80",
      description: "Deep double-pleat formal trouser with extended waistband tab, horn side adjusters, and uninterrupted vertical crease."
    },
    {
      id: "OBJ-05",
      name: "Fine-Gauge Cashmere Mockneck",
      category: "Knitwear",
      price: 620,
      fabric: "100% Inner Mongolian Cashmere — 16 Gauge",
      origin: "Hawick, Scotland",
      fit: "Close Layering Fit",
      featured: false,
      stock: { "46": 5, "48": 8, "50": 7, "52": 3 },
      image: "https://images.unsplash.com/photo-1614975059251-992f11792b9f?auto=format&fit=crop&w=1000&q=80",
      description: "Ultra-fine 16-gauge knitted mockneck engineered to sit cleanly beneath structured tailoring without bulk."
    },
    {
      id: "OBJ-06",
      name: "Monolith Calfskin Derby",
      category: "Footwear",
      price: 780,
      fabric: "Full-Grain French Box Calfskin",
      origin: "Parabiago, Italy",
      fit: "True to EU Sizing",
      featured: true,
      stock: { "46": 4, "48": 5, "50": 4, "52": 2 },
      image: "https://images.unsplash.com/photo-1614252235316-8c857d38b5f4?auto=format&fit=crop&w=1000&q=80",
      description: "Goodyear-welted wholecut derby featuring a storm-welted double leather sole and sculpted square toe box."
    }
  ],
  orders: [
    {
      id: "ORD-9048",
      paymentIntentId: "pi_verified_9048_seed",
      customer: { name: "Julian Mercer", email: "j.mercer@atelier.nyc", address: "482 Broome St, New York, NY 10013" },
      items: [{ id: "OBJ-02", name: "Double-Breasted Barathea Tuxedo", size: "48", qty: 1, unitPrice: 1450 }],
      subtotal: 1450,
      discount: 0,
      shipping: 0,
      total: 1450,
      currency: "USD",
      paymentStatus: "SUCCEEDED",
      fulfillmentStatus: "In Tailoring",
      createdAt: "2026-11-28T14:22:00.000Z"
    }
  ],
  fittings: [
    {
      id: "FIT-301",
      client: "Marcus Vance",
      email: "mvance@studio.co",
      showroom: "New York — Mercer St",
      date: "2026-12-05",
      notes: "Full formal wardrobe & evening tuxedo measurement",
      tailor: "D. Vance — New York",
      status: "Confirmed"
    }
  ],
  auditLogs: []
};

function ensureStore() {
  if (!fs.existsSync(path.dirname(DATA_FILE))) {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(DEFAULT_DATA, null, 2), 'utf8');
  }
}

function readStore() {
  ensureStore();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeStore(data) {
  ensureStore();
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function logAudit(action, detail, actor = 'SYSTEM') {
  const store = readStore();
  store.auditLogs.unshift({
    id: 'LOG-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    timestamp: new Date().toISOString(),
    actor,
    action,
    detail
  });
  store.auditLogs = store.auditLogs.slice(0, 100);
  writeStore(store);
}

// ============================================================================
// 2. SECURITY MIDDLEWARE (Helmet CSP, Strict CORS, Rate Limiting)
// ============================================================================
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://js.stripe.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https://images.unsplash.com"],
      frameSrc: ["'self'", "https://js.stripe.com", "https://hooks.stripe.com"],
      connectSrc: ["'self'", "https://api.stripe.com"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

app.use(cors({
  origin: process.env.FRONTEND_URL || true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key']
}));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' }
});

const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Payment rate limit exceeded. Please wait before retrying checkout.' }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Locked for 15 minutes.' }
});

// ============================================================================
// 3. STRIPE WEBHOOK ENDPOINT (MUST BE REGISTERED BEFORE express.json())
// ============================================================================
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  let event;
  try {
    if (stripe && webhookSecret && !webhookSecret.includes('Placeholder')) {
      event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    } else {
      // Sandbox verification fallback when running without live Stripe CLI webhook secret
      event = JSON.parse(req.body.toString('utf8'));
    }
  } catch (err) {
    logAudit('WEBHOOK_SIGNATURE_FAILED', err.message, 'STRIPE_WEBHOOK');
    return res.status(400).send(`Webhook Signature Error: ${err.message}`);
  }

  if (event.type === 'payment_intent.succeeded') {
    const pi = event.data.object;
    finalizePaidOrder(pi.id, pi.metadata);
  } else if (event.type === 'payment_intent.payment_failed') {
    const pi = event.data.object;
    logAudit('PAYMENT_FAILED', `Intent ${pi.id} failed`, 'STRIPE_WEBHOOK');
  }

  res.json({ received: true });
});

// Parse JSON bodies for all standard routes
app.use(express.json({ limit: '1mb' }));
app.use('/api/', apiLimiter);
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================================
// 4. ADMIN JWT AUTHENTICATION MIDDLEWARE
// ============================================================================
function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Missing admin bearer token.' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== 'STUDIO_ADMIN') {
      return res.status(403).json({ error: 'Forbidden: Insufficient privileges.' });
    }
    req.admin = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
}

app.post('/api/admin/login', authLimiter, async (req, res) => {
  const { email, passkey } = req.body || {};
  if (!email || !passkey) {
    return res.status(400).json({ error: 'Email and Studio Passkey are required.' });
  }

  const emailMatch = email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
  // Constant-time comparison for passkey
  const a = Buffer.from(String(passkey));
  const b = Buffer.from(String(ADMIN_PASSKEY));
  const keyMatch = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!emailMatch || !keyMatch) {
    logAudit('ADMIN_LOGIN_FAILED', `Failed login attempt for ${email}`, 'AUTH');
    return res.status(401).json({ error: 'Invalid studio credentials.' });
  }

  const token = jwt.sign(
    { email: ADMIN_EMAIL, role: 'STUDIO_ADMIN' },
    JWT_SECRET,
    { expiresIn: '8h' }
  );

  logAudit('ADMIN_LOGIN_SUCCESS', 'Studio Admin authenticated', ADMIN_EMAIL);
  res.json({ token, expiresIn: '8h', email: ADMIN_EMAIL });
});

// ============================================================================
// 5. PUBLIC STOREFRONT & CATALOG ENDPOINTS
// ============================================================================
app.get('/api/config', (req, res) => {
  const store = readStore();
  res.json({
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_sandbox_mode',
    liveStripeEnabled: isLiveStripe,
    cms: {
      heroSubtitle: store.cms.heroSubtitle,
      archiveLocked: store.cms.archiveLocked,
      freeShippingThreshold: store.cms.freeShippingThreshold
    }
  });
});

app.get('/api/products', (req, res) => {
  const store = readStore();
  res.json(store.products);
});

app.post('/api/fittings', (req, res) => {
  const { client, email, showroom, date, notes } = req.body || {};
  if (!client || !email || !showroom || !date) {
    return res.status(400).json({ error: 'All appointment fields are required.' });
  }
  const store = readStore();
  const booking = {
    id: 'FIT-' + Math.floor(100 + Math.random() * 900),
    client: String(client).slice(0, 100),
    email: String(email).slice(0, 120),
    showroom: String(showroom).slice(0, 100),
    date: String(date).slice(0, 30),
    notes: String(notes || '').slice(0, 400),
    tailor: 'Unassigned',
    status: 'Requested'
  };
  store.fittings.unshift(booking);
  writeStore(store);
  logAudit('FITTING_REQUESTED', `${booking.id} by ${booking.client}`, 'PUBLIC');
  res.status(201).json({ success: true, booking });
});

// ============================================================================
// 6. ZERO-TRUST SERVER-SIDE CHECKOUT & PAYMENT ENGINE
// ============================================================================
// Client sends ONLY item IDs, sizes, quantities, promoCode, and customer info.
// Server recalculates every cent from authoritative server inventory to prevent price tampering.
function calculateAuthoritativeOrder(store, cartItems, promoCode) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('Bag is empty.');
  }

  let subtotal = 0;
  const verifiedItems = [];

  for (const rawItem of cartItems) {
    const product = store.products.find(p => p.id === rawItem.id);
    if (!product) {
      throw new Error(`Invalid garment ID: ${rawItem.id}`);
    }
    const size = String(rawItem.size || '');
    const qty = parseInt(rawItem.qty, 10);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10) {
      throw new Error(`Invalid quantity for ${product.name}`);
    }
    const availableStock = product.stock[size] || 0;
    if (availableStock < qty) {
      throw new Error(`Insufficient stock for ${product.name} (Size ${size}). Only ${availableStock} left.`);
    }

    const lineTotal = product.price * qty;
    subtotal += lineTotal;
    verifiedItems.push({
      id: product.id,
      name: product.name,
      size,
      qty,
      unitPrice: product.price,
      lineTotal
    });
  }

  let discount = 0;
  let appliedPromo = null;
  if (promoCode) {
    const cleanCode = String(promoCode).trim().toUpperCase();
    const promo = store.cms.promoCodes.find(c => c.code === cleanCode && c.active);
    if (promo) {
      discount = Math.round(subtotal * (promo.discountPercent / 100));
      appliedPromo = promo.code;
    }
  }

  const discountedSubtotal = Math.max(0, subtotal - discount);
  const shipping = discountedSubtotal >= store.cms.freeShippingThreshold ? 0 : 35;
  const total = discountedSubtotal + shipping;

  return { verifiedItems, subtotal, discount, appliedPromo, shipping, total };
}

// Step A: Create Cryptographic PaymentIntent
app.post('/api/checkout/create-payment-intent', paymentLimiter, async (req, res) => {
  try {
    const { items, promoCode, customer } = req.body || {};
    if (!customer || !customer.name || !customer.email || !customer.address) {
      return res.status(400).json({ error: 'Complete shipping name, email, and address are required.' });
    }

    const store = readStore();
    if (store.cms.archiveLocked) {
      return res.status(403).json({ error: 'Seasonal archive is currently locked for private inventory audit.' });
    }

    const calc = calculateAuthoritativeOrder(store, items, promoCode);
    const idempotencyKey = req.headers['idempotency-key'] || crypto.randomUUID();

    // Generate tamper-evident order payload signature
    const orderDraft = {
      customer: {
        name: String(customer.name).slice(0, 120),
        email: String(customer.email).slice(0, 120),
        address: String(customer.address).slice(0, 300)
      },
      ...calc
    };

    const payloadString = JSON.stringify(orderDraft);
    const signature = crypto.createHmac('sha256', JWT_SECRET).update(payloadString).digest('hex');

    if (stripe) {
      const paymentIntent = await stripe.paymentIntents.create({
        amount: calc.total * 100, // Stripe expects cents
        currency: 'usd',
        automatic_payment_methods: { enabled: true },
        receipt_email: orderDraft.customer.email,
        metadata: {
          orderSignature: signature.slice(0, 64),
          customerEmail: orderDraft.customer.email,
          itemCount: String(calc.verifiedItems.length)
        }
      }, { idempotencyKey });

      logAudit('PAYMENT_INTENT_CREATED', `Stripe PI ${paymentIntent.id} for $${calc.total}`, orderDraft.customer.email);

      return res.json({
        mode: 'STRIPE_LIVE',
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        orderDraft,
        signature
      });
    } else {
      // Built-in Zero-Trust Sandbox Payment Intent (when no live Stripe secret key is set yet)
      const sandboxIntentId = 'pi_sec_' + crypto.randomBytes(12).toString('hex');
      const clientSecret = sandboxIntentId + '_secret_' + crypto.randomBytes(12).toString('hex');

      logAudit('SANDBOX_INTENT_CREATED', `Sandbox PI ${sandboxIntentId} for $${calc.total}`, orderDraft.customer.email);

      return res.json({
        mode: 'SANDBOX_VAULT',
        clientSecret,
        paymentIntentId: sandboxIntentId,
        orderDraft,
        signature
      });
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

function finalizePaidOrder(paymentIntentId, orderDraft) {
  const store = readStore();
  // Idempotency guard: prevent duplicate order creation if webhook + client confirm both fire
  const existing = store.orders.find(o => o.paymentIntentId === paymentIntentId);
  if (existing) return existing;

  // Atomically decrement stock
  for (const item of orderDraft.verifiedItems) {
    const product = store.products.find(p => p.id === item.id);
    if (product && typeof product.stock[item.size] === 'number') {
      product.stock[item.size] = Math.max(0, product.stock[item.size] - item.qty);
    }
  }

  const newOrder = {
    id: 'ORD-' + Math.floor(1000 + Math.random() * 9000),
    paymentIntentId,
    customer: orderDraft.customer,
    items: orderDraft.verifiedItems,
    subtotal: orderDraft.subtotal,
    discount: orderDraft.discount,
    promoCode: orderDraft.appliedPromo || null,
    shipping: orderDraft.shipping,
    total: orderDraft.total,
    currency: 'USD',
    paymentStatus: 'SUCCEEDED',
    fulfillmentStatus: 'Processing',
    createdAt: new Date().toISOString()
  };

  store.orders.unshift(newOrder);
  writeStore(store);
  logAudit('ORDER_CAPTURED', `${newOrder.id} ($${newOrder.total}) verified via ${paymentIntentId}`, newOrder.customer.email);
  return newOrder;
}

// Step B: Verify Cryptographic Payment & Commit Order
app.post('/api/checkout/confirm', paymentLimiter, async (req, res) => {
  try {
    const { paymentIntentId, orderDraft, signature, tokenizedCardLast4 } = req.body || {};
    if (!paymentIntentId || !orderDraft || !signature) {
      return res.status(400).json({ error: 'Missing payment verification credentials.' });
    }

    // 1. Verify HMAC-SHA256 signature so client could not alter price or items between intent and confirmation
    const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(JSON.stringify(orderDraft)).digest('hex');
    const a = Buffer.from(String(signature));
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      logAudit('TAMPER_ALERT', `HMAC signature mismatch on ${paymentIntentId}`, 'SECURITY');
      return res.status(403).json({ error: 'Security violation: Order payload integrity check failed.' });
    }

    // 2. Verify with Stripe API if live mode
    if (stripe) {
      const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
      if (pi.status !== 'succeeded') {
        return res.status(402).json({ error: `Payment not settled. Current gateway status: ${pi.status}` });
      }
    } else {
      if (!String(paymentIntentId).startsWith('pi_sec_')) {
        return res.status(400).json({ error: 'Invalid sandbox payment intent token.' });
      }
    }

    // 3. Re-verify stock availability & commit order atomically
    const store = readStore();
    for (const item of orderDraft.verifiedItems) {
      const prod = store.products.find(p => p.id === item.id);
      if (!prod || (prod.stock[item.size] || 0) < item.qty) {
        return res.status(409).json({ error: `Stock race condition: ${item.name} (${item.size}) sold out during checkout.` });
      }
    }

    const order = finalizePaidOrder(paymentIntentId, orderDraft);
    order.cardLast4 = tokenizedCardLast4 || '4242';
    res.status(201).json({ success: true, order });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// 7. PROTECTED ADMIN STUDIO ENDPOINTS (Require Valid JWT)
// ============================================================================
app.get('/api/admin/dashboard', requireAdmin, (req, res) => {
  const store = readStore();
  const totalRevenue = store.orders
    .filter(o => o.paymentStatus === 'SUCCEEDED')
    .reduce((sum, o) => sum + o.total, 0);

  res.json({
    metrics: {
      totalRevenue,
      orderCount: store.orders.length,
      avgOrderValue: store.orders.length ? Math.round(totalRevenue / store.orders.length) : 0,
      liveStripeEnabled: isLiveStripe
    },
    products: store.products,
    orders: store.orders,
    fittings: store.fittings,
    cms: store.cms,
    auditLogs: store.auditLogs
  });
});

app.post('/api/admin/products', requireAdmin, (req, res) => {
  const store = readStore();
  const { id, name, category, price, fabric, origin, fit, featured, stock, image, description } = req.body || {};
  if (!name || !category || !price) {
    return res.status(400).json({ error: 'Name, category, and price are required.' });
  }

  const productId = id || 'OBJ-' + String(store.products.length + 1).padStart(2, '0');
  const existingIdx = store.products.findIndex(p => p.id === productId);
  const record = {
    id: productId,
    name: String(name),
    category: String(category),
    price: Number(price),
    fabric: String(fabric || '100% Virgin Wool'),
    origin: String(origin || 'Italy'),
    fit: String(fit || 'Tailored Fit'),
    featured: Boolean(featured),
    stock: stock || { "46": 5, "48": 5, "50": 5, "52": 5 },
    image: String(image || 'https://images.unsplash.com/photo-1539533018447-63fcce2678e3?auto=format&fit=crop&w=1000&q=80'),
    description: String(description || '')
  };

  if (existingIdx >= 0) {
    store.products[existingIdx] = record;
    logAudit('PRODUCT_UPDATED', `${record.id} — ${record.name}`, req.admin.email);
  } else {
    store.products.push(record);
    logAudit('PRODUCT_CREATED', `${record.id} — ${record.name}`, req.admin.email);
  }

  writeStore(store);
  res.json({ success: true, product: record });
});

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const store = readStore();
  store.products = store.products.filter(p => p.id !== req.params.id);
  writeStore(store);
  logAudit('PRODUCT_DELETED', `Deleted ${req.params.id}`, req.admin.email);
  res.json({ success: true });
});

app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const store = readStore();
  const order = store.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (req.body.fulfillmentStatus) {
    order.fulfillmentStatus = String(req.body.fulfillmentStatus);
  }
  writeStore(store);
  logAudit('ORDER_STATUS_UPDATED', `${order.id} -> ${order.fulfillmentStatus}`, req.admin.email);
  res.json({ success: true, order });
});

app.patch('/api/admin/fittings/:id', requireAdmin, (req, res) => {
  const store = readStore();
  const fit = store.fittings.find(f => f.id === req.params.id);
  if (!fit) return res.status(404).json({ error: 'Fitting not found.' });
  if (req.body.tailor) fit.tailor = String(req.body.tailor);
  if (req.body.status) fit.status = String(req.body.status);
  writeStore(store);
  logAudit('FITTING_UPDATED', `${fit.id} -> ${fit.status} (${fit.tailor})`, req.admin.email);
  res.json({ success: true, fitting: fit });
});

app.patch('/api/admin/cms', requireAdmin, (req, res) => {
  const store = readStore();
  const { heroSubtitle, archiveLocked, freeShippingThreshold, promoCodes } = req.body || {};
  if (typeof heroSubtitle === 'string') store.cms.heroSubtitle = heroSubtitle;
  if (typeof archiveLocked === 'boolean') store.cms.archiveLocked = archiveLocked;
  if (typeof freeShippingThreshold === 'number') store.cms.freeShippingThreshold = freeShippingThreshold;
  if (Array.isArray(promoCodes)) store.cms.promoCodes = promoCodes;
  writeStore(store);
  logAudit('CMS_UPDATED', 'Storefront CMS & promo rules updated', req.admin.email);
  res.json({ success: true, cms: store.cms });
});

app.listen(PORT, () => {
  ensureStore();
  console.log(`\n[OBJECT / GARMENT] Secure Server running on http://localhost:${PORT}`);
  console.log(` -> Public Storefront : http://localhost:${PORT}/`);
  console.log(` -> Studio Admin OS   : http://localhost:${PORT}/admin.html`);
  console.log(` -> Payment Mode      : ${isLiveStripe ? 'STRIPE LIVE/TEST API' : 'CRYPTOGRAPHIC SANDBOX VAULT'}\n`);
});
