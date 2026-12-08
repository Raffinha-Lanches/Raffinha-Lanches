# Security Specification — Rafinha Lanches

## Phase 0: Data Invariants
1. **Identity & Privilege Invariant**: A new user creating `/users/{uid}` MUST NOT assign themselves `role: "admin"` or `role: "motoboy"` (except the bootstrapped owner `loginshiam@gmail.com` with `email_verified == true`), and MUST NOT mutate their own `role` field on update unless they are already an admin.
2. **PII Isolation Invariant**: `/users/{uid}/private/info` (containing `cpf`, `email`, `phone`, `address`, `fullName`) is readable ONLY by the document owner (`request.auth.uid == uid`) or an `admin`. Other customers or motoboys cannot read `/users/{uid}/private/info`.
3. **Order Ownership & State Integrity**: Only authenticated, email-verified users can create an order with `customerId == request.auth.uid`, initial `status == 'pendente'`, `stockDeducted == false`, `sodaStockDeducted == false`, and `sodaConfirmedByMotoboy == false`. Customers cannot alter `status` to `confirmado` or `entregue`, nor tamper with `total`.
4. **Motoboy Delivery & Soda Stock Invariant**: Only a verified `motoboy` or `admin` can update an order from `pronto` to `saiu_para_entrega` or `entregue`, and only a `motoboy` or `admin` can decrement soda inventory (`isSoda == true`) when confirming pickup.
5. **Inventory & Menu Integrity**: Only `admin` can create/delete menu items or adjust ingredient costs/prices. Inventory quantities cannot go negative via unauthorized client writes; `createdAt` and `updatedAt` timestamps must match `request.time`.
6. **Path Hardening & Size Bounds**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string has explicit `.size()` bounds, and every array (`recipe`, `extras`, `items`, `fixedExpenses`) has a `.size()` upper bound.

## The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Self-Elevation on Sign-Up**: Unprivileged user attempts to create `/users/attacker` with `role: "admin"`.
2. **Self-Role Mutation**: Existing `cliente` updates `/users/attacker` changing `role` from `"cliente"` to `"motoboy"`.
3. **PII Snooping**: Authenticated customer A attempts `get` on `/users/customerB/private/info`.
4. **Unverified Email Spoof**: User with `email: "loginshiam@gmail.com"` and `email_verified: false` attempts admin write on `/menuItems/item1`.
5. **Shadow Field Injection**: Customer creates order with extra ghost field `isFree: true` or `adminOverride: true`.
6. **Order Identity Spoofing**: Customer A creates order with `customerId: "customerB"`.
7. **Order State Shortcutting**: Customer creates order with `status: "entregue"` or updates their `pendente` order directly to `confirmado`.
8. **Path Poisoning**: User attempts to write document at `/orders/` with 500-char invalid ID containing spaces/slashes.
9. **Client Timestamp Forgery**: User creates `/messages/msg1` with `createdAt` set to a past client date instead of `serverTimestamp()`.
10. **Menu Price Tampering**: Customer updates `/menuItems/xburger` to `price: 0.01`.
11. **Message Impersonation**: Customer sends chat message in `admin_motoboy` channel or with `senderId: "otherUser"`.
12. **Terminal Order Modification**: Motoboy attempts to modify an order whose `status` is already `"entregue"`.
