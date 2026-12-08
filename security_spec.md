# NEXUS Firebase & Cross-Platform Token Bridge Security Specification

## 1. Data Invariants
1. **Identity Isolation**: Every document in `/wallets/{walletId}`, `/wallets/{walletId}/token_events/{eventId}`, `/external_platforms/{platformId}`, `/token_bridges/{bridgeId}`, and `/users/{userId}/private/{docId}` must belong to `request.auth.uid` with `request.auth.token.email_verified == true`.
2. **Wallet Master Gate**: Subcollection `/wallets/{walletId}/token_events/{eventId}` requires the parent `/wallets/{walletId}` document to exist (or be created atomically in the same batch via `existsAfter`) and belong to `request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `ownerUid`, `nexusUserId`, and `createdAt` cannot be modified after creation. `createdAt == request.time` on create and `updatedAt == request.time` on update.
4. **Terminal State Locking**: Once a `TokenBridgeVoucher` reaches `status == 'redeemed'` or `status == 'cancelled'`, no further updates are permitted (except admin correction).
5. **PII Isolation**: User email addresses are stored exclusively under `/users/{userId}/private/{docId}`, readable and writable only by the owning user.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Wallet**: `{ ownerUid: uid, ..., isVerifiedAdmin: true }` -> `PERMISSION_DENIED` (blocked by `keys().hasOnly(...)`).
2. **Identity Spoofing on Wallet Create**: `{ ownerUid: "other_uid", ... }` -> `PERMISSION_DENIED` (`data.ownerUid == request.auth.uid`).
3. **Unverified Email Write**: Valid payload with `email_verified: false` -> `PERMISSION_DENIED`.
4. **Path ID Poisoning**: Creating `/external_platforms/` with 200-char ID or invalid characters `../admin` -> `PERMISSION_DENIED` (`isValidId`).
5. **Negative / NaN Token Balance**: `{ balanceNx: -500 }` or `{ amountNx: 0 }` on voucher -> `PERMISSION_DENIED`.
6. **Terminal State Replay**: Updating a `token_bridges/{id}` doc whose `existing().status == 'redeemed'` -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Providing a client `Date` for `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immutable Field Tampering**: Updating `ownerUid` or `createdAt` on an existing `external_platforms/{id}` doc -> `PERMISSION_DENIED`.
9. **Orphaned Token Event**: Creating `/wallets/{uid}/token_events/{evId}` when `/wallets/{uid}` does not exist -> `PERMISSION_DENIED` (`exists` / `existsAfter` Master Gate).
10. **PII Blanket Read**: Non-owner reading `/users/{otherUid}/private/info` -> `PERMISSION_DENIED`.
11. **Unscoped List Query**: Running `list` on `/external_platforms` or `/token_bridges` without `where('ownerUid', '==', uid)` -> `PERMISSION_DENIED` (`resource.data.ownerUid == request.auth.uid`).
12. **Resource Exhaustion String**: Passing a 2,000-character `platformName` or `allowedOrigin` -> `PERMISSION_DENIED` (`.size()` checks).
