# OBJECT / GARMENT — Full-Stack Menswear Storefront, Admin OS & Secure Payment Backend

A complete, production-ready Node.js + Express full-stack e-commerce system modeled on the Swiss-editorial gallery architecture of `dmcg.co`.

## Security Architecture
1. **Zero-Trust Server-Side Pricing & Inventory Verification**: The client sends only garment IDs, sizes, and quantities. The server recalculates every subtotal, discount, and shipping fee from authoritative server inventory before issuing a `PaymentIntent`.
2. **HMAC-SHA256 Order Payload Signing**: Every `PaymentIntent` draft is cryptographically signed with `HMAC-SHA256` on the server and verified via constant-time comparison (`crypto.timingSafeEqual`) before capturing an order—preventing client-side price or item tampering.
3. **Stripe PaymentIntents + Raw Webhook Signature Verification**: Includes `/api/webhooks/stripe` with `stripe.webhooks.constructEvent()` signature verification and an automatic cryptographic sandbox vault mode when no live Stripe API keys are configured yet.
4. **JWT Studio Admin Authentication**: Admin endpoints (`/api/admin/*`) require a signed 8-hour `Bearer` JWT token issued via `/api/admin/login` with rate limiting (`express-rate-limit`) and `Helmet` Content-Security-Policy headers.

## Run Locally
```bash
npm install
cp .env.example .env
npm start
```
- **Public Storefront**: `http://localhost:3000/`
- **Studio Admin OS**: `http://localhost:3000/admin.html` (Default login: `office@object-garment.co` / `ATELIER-ADMIN-2026`)

## Deploy Free Online (Render / Railway / Koyeb)
1. Push this folder to a GitHub repository.
2. Create a new **Web Service** on [Render.com](https://render.com) (Free Tier) or [Railway.app](https://railway.app).
3. Render automatically detects `render.yaml`, runs `npm install` and `npm start`, and generates a free public HTTPS URL (`https://object-garment-store.onrender.com`).
4. Add your `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, and `STRIPE_WEBHOOK_SECRET` in the host's Environment Variables panel whenever you are ready to accept live card payments.
