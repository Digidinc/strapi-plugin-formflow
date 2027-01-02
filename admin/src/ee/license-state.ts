/* SPDX-License-Identifier: LicenseRef-FormFlow-EE — Commercial. See LICENSE-EE. Not covered by MIT. */

import { FEATURE_TIER, type EntitlementLimit, type FeatureKey, type LimitKey } from './feature-map';

export type LicenseResolution = 'checking' | 'resolved' | 'unavailable';
export type FeatureAccess = 'checking' | 'entitled' | 'unentitled' | 'unavailable';
export type LicenseNoticeIdentity = 'unavailable' | `grace:${string}` | null;

export interface AccessPresentation {
  disabled: boolean;
  showUpgrade: boolean;
  showRetry: boolean;
  reason: 'checking' | 'unentitled' | 'unavailable' | null;
}

export interface PremiumMutationPolicy {
  canEdit: boolean;
  canRemove: boolean;
}

export interface LicenseSnapshot {
  tier: 'free' | 'pro' | 'business';
  state: 'active' | 'grace' | 'expired' | 'free';
  resolution: LicenseResolution;
  graceUntil: string | null;
  features: Partial<Record<FeatureKey, boolean>>;
  limits: Record<LimitKey, EntitlementLimit>;
}

const TIERS = new Set<LicenseSnapshot['tier']>(['free', 'pro', 'business']);
const STATES = new Set<LicenseSnapshot['state']>(['active', 'grace', 'expired', 'free']);
const RESOLUTIONS = new Set<LicenseResolution>(['checking', 'resolved', 'unavailable']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseLicenseSnapshot(value: unknown): LicenseSnapshot {
  if (!isObject(value)) {
    throw new Error('Invalid license snapshot');
  }

  const { tier, state, resolution, graceUntil, features, limits } = value;
  if (
    typeof tier !== 'string' ||
    !TIERS.has(tier as LicenseSnapshot['tier']) ||
    typeof state !== 'string' ||
    !STATES.has(state as LicenseSnapshot['state']) ||
    typeof resolution !== 'string' ||
    !RESOLUTIONS.has(resolution as LicenseResolution) ||
    (typeof graceUntil !== 'string' && graceUntil !== null) ||
    !isObject(features) ||
    Object.values(features).some((enabled) => typeof enabled !== 'boolean') ||
    !isObject(limits) ||
    (limits.telegramConnections !== 'unlimited' &&
      (typeof limits.telegramConnections !== 'number' ||
        !Number.isFinite(limits.telegramConnections) ||
        !Number.isInteger(limits.telegramConnections) ||
        limits.telegramConnections < 0))
  ) {
    throw new Error('Invalid license snapshot');
  }

  return {
    tier: tier as LicenseSnapshot['tier'],
    state: state as LicenseSnapshot['state'],
    resolution: resolution as LicenseResolution,
    graceUntil: graceUntil as string | null,
    features: { ...features } as Partial<Record<FeatureKey, boolean>>,
    limits: { telegramConnections: limits.telegramConnections as EntitlementLimit },
  };
}

export function featureAccess(
  snapshot: LicenseSnapshot | null,
  feature: FeatureKey
): FeatureAccess {
  if (FEATURE_TIER[feature] === 'free') return 'entitled';
  if (!snapshot || snapshot.resolution === 'checking') return 'checking';
  if (snapshot.resolution === 'unavailable') return 'unavailable';
  return snapshot.features[feature] === true ? 'entitled' : 'unentitled';
}

export function resolveFeatureAccess(
  contextAccess: FeatureAccess,
  access?: FeatureAccess,
  can?: boolean
): FeatureAccess {
  if (access !== undefined) return access;
  if (can === undefined) return contextAccess;
  if (contextAccess === 'checking' || contextAccess === 'unavailable') return contextAccess;
  return can ? 'entitled' : 'unentitled';
}

export function licenseNoticeIdentity(
  resolution: LicenseResolution,
  state: LicenseSnapshot['state'],
  graceUntil: string | null
): LicenseNoticeIdentity {
  // `checking` is deliberately silent. It reports a background request the
  // administrator never initiated, blocks nothing, and settles on its own, so
  // surfacing it only produces a flash on every FormFlow navigation. Degraded
  // (`unavailable`) and time-limited (`grace`) access still need to be told.
  if (resolution === 'checking') return null;
  if (resolution === 'unavailable') return 'unavailable';
  if (state === 'grace') return `grace:${graceUntil ?? 'missing'}`;
  return null;
}

export function reconcileDismissedNotice(
  dismissedIdentity: LicenseNoticeIdentity,
  currentIdentity: LicenseNoticeIdentity
): LicenseNoticeIdentity {
  return dismissedIdentity === currentIdentity ? dismissedIdentity : null;
}

export function accessPresentation(access: FeatureAccess): AccessPresentation {
  return {
    disabled: access !== 'entitled',
    showUpgrade: access === 'unentitled',
    showRetry: access === 'unavailable',
    reason: access === 'entitled' ? null : access,
  };
}

/**
 * Premium authoring fails closed while access is unresolved. A confirmed
 * entitlement lapse still permits monotonic cleanup so administrators are not
 * forced to retain configuration they can no longer edit.
 */
export function premiumMutationPolicy(access: FeatureAccess): PremiumMutationPolicy {
  return {
    canEdit: access === 'entitled',
    canRemove: access === 'entitled' || access === 'unentitled',
  };
}

/**
 * Keep any settled access stable while a replacement snapshot is being fetched.
 *
 * `unavailable` is preserved as well as `resolved`: a check in flight renders
 * nothing, so flipping to `checking` would unmount the warning together with the
 * Retry button the administrator just pressed, leaving the click with no visible
 * effect. `isRefreshing` carries the in-flight signal instead.
 */
export function refreshStartResolution(current: LicenseResolution): LicenseResolution {
  return current === 'checking' ? 'checking' : current;
}

/** Retain last-known confirmed access when only its replacement request fails. */
export function refreshFailureResolution(current: LicenseResolution): LicenseResolution {
  return current === 'resolved' ? 'resolved' : 'unavailable';
}

export function retryDelay(attempt: number): number {
  return Math.min(250 * 2 ** Math.max(0, attempt), 1000);
}

export type SupportChannel = 'priority' | 'bestEffort';

export interface SupportLicenseView {
  resolution: LicenseResolution;
  tier: LicenseSnapshot['tier'];
  state: LicenseSnapshot['state'];
  graceUntil: string | null;
  isRefreshing: boolean;
  error: Error | null;
}

/**
 * Support options to show for the current plan (Terms section 9). Agency maps
 * to the `business` tier, so both get priority email.
 *
 * The plan is trusted only when it is verified: resolved, not being
 * re-checked, and the last check did not fail. The provider keeps a resolved
 * snapshot during a refresh and after a failed one, so `resolution` alone is
 * not enough. Otherwise both options are shown, so a paying customer never
 * sees only the free one and a lapsed one is not promised priority.
 *
 * The exception is a grace period that has not ended: the server could not
 * reach the license API but still honours the cached plan until `graceUntil`,
 * and premium features stay on, so support follows that same plan.
 */
export function supportChannels(license: SupportLicenseView, now = Date.now()): SupportChannel[] {
  const verified =
    license.resolution === 'resolved' && !license.isRefreshing && license.error === null;
  const graceUntil = license.graceUntil === null ? NaN : Date.parse(license.graceUntil);
  const inGrace = license.state === 'grace' && graceUntil > now;
  if (!verified && !inGrace) return ['priority', 'bestEffort'];
  return [license.tier === 'business' ? 'priority' : 'bestEffort'];
}
