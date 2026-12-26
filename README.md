# CuePay — Your Game. Your Time. Your Bill.

Streamlined, mobile-first snooker & pool house timing and counter billing system built for Nepal (`NPR`, `Asia/Kathmandu`).

## Key Capabilities
1. **Two-Stage Verification (2-Day Free Trial → Paid Subscription):**
   - **Email-only registration:** New managers register with a unique, valid Gmail/email address (club name is set later in **Manager's Vault**).
   - **Stage 1 — 2-Day Free Trial:** Owner approval via Gmail SMTP grants 48 hours of free access with a subtle countdown in the manager view.
   - **Stage 2 — Paid Verification:** When a trial or subscription expires, active table sessions continue uninterrupted while the manager sees a **"Subscribe to Continue — Request Paid Verification"** dialog with one-click owner links (`+1 Month`, `+3 Months`, `+1 Year`, `Lock`).
2. **Private Manager Password & 30-Day Device Memory:**
   - Once approved, managers create their own private password (hashed with salted `scrypt` — invisible even to the Platform Owner) with a 30-day signed `httpOnly` session cookie.
   - Platform Owner (`/owner`) is strictly protected by Gmail OTP sent to `hridayaadhikari700@gmail.com` and has zero access to club dashboards, rates, QRs, or vaults.
   - Locking an account immediately interrupts dashboard visibility and signs out active sessions.
3. **Manager's Vault (No PIN Lock + Multi-QR Checkout):**
   - Edit Snooker House / Club Name, active table count (1–30), and auto-synced Rate per Minute / Rate per Hour (strict pay-as-you-go, zero minimum fee).
   - Three separate payment QR upload slots (**eSewa QR**, **Khalti QR**, **Bank / Business QR**) with zero defaults — checkout displays only the uploaded QR(s) alongside **Paid via Cash**.
   - Unique downloadable PNG/PDF table QRs encoding `${NEXT_PUBLIC_BASE_URL}/play/[clubSlug]/[tableId]`.
4. **Anti-Fraud End-Game Approval:**
   - Players cannot stop the timer directly. Tapping **End Game** keeps the timer running and alerts Manager & Waiter table cards in real time (synced via Cloud Firestore & SSE) until staff clicks **Approve End Game** or **Dismiss**.

## Commands

```bash
npm run dev        # Development server (http://localhost:3000)
npm run typecheck  # Strict TypeScript check
npm run test       # Run Vitest billing & acceptance tests
npm run build      # Production build
npm run start      # Run production server
```
