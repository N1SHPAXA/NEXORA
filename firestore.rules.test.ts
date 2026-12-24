/**
 * Phase 0 Payload-First Security TDD specification for NEXORA Firestore Rules.
 * Verifies the "Dirty Dozen" adversarial payloads against the Eight Pillars.
 */
export const DIRTY_DOZEN_CASES = [
  { name: 'Shadow Field Injection on Wallet', path: 'wallets/u1', payload: { ownerUid: 'u1', isVerifiedAdmin: true }, expected: 'PERMISSION_DENIED' },
  { name: 'Identity Spoofing on Wallet Create', path: 'wallets/u2', payload: { ownerUid: 'u2' }, expected: 'PERMISSION_DENIED' },
  { name: 'Unverified Email Write', path: 'wallets/u1', auth: { uid: 'u1', email_verified: false }, expected: 'PERMISSION_DENIED' },
  { name: 'Path ID Poisoning', path: 'external_platforms/' + 'a'.repeat(160), expected: 'PERMISSION_DENIED' },
  { name: 'Negative Token Balance', path: 'wallets/u1', payload: { balanceNx: -10 }, expected: 'PERMISSION_DENIED' },
  { name: 'Terminal State Replay', path: 'token_bridges/b1', existingStatus: 'redeemed', nextStatus: 'active', expected: 'PERMISSION_DENIED' },
  { name: 'Timestamp Forgery', path: 'external_platforms/p1', payload: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { name: 'Immutable Field Tampering', path: 'external_platforms/p1', mutatedKeys: ['ownerUid', 'createdAt'], expected: 'PERMISSION_DENIED' },
  { name: 'Orphaned Token Event', path: 'wallets/u1/token_events/e1', parentExists: false, expected: 'PERMISSION_DENIED' },
  { name: 'PII Blanket Read', path: 'users/other/private/profile', authUid: 'u1', expected: 'PERMISSION_DENIED' },
  { name: 'Unscoped List Query', path: 'token_bridges', queryFilter: null, expected: 'PERMISSION_DENIED' },
  { name: 'Oversized String Payload', path: 'external_platforms/p1', payload: { platformName: 'x'.repeat(500) }, expected: 'PERMISSION_DENIED' },
  { name: 'Unpublished Game Public Read', path: 'published_games/g1', existingIsPublished: false, authUid: null, expected: 'PERMISSION_DENIED' },
  { name: 'Published Game Blueprint Obstacles Overflow', path: 'published_games/g1', payload: { blueprintObstaclesCount: 30 }, expected: 'PERMISSION_DENIED' },
] as const;
