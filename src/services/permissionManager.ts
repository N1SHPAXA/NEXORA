import { getBrawlSettings, updateBrawlSettings } from './brawlPreferences';
import type { BrawlPermissionState } from '../types/brawl';

export const SCREEN_PERMISSION_DISCLOSURE = {
  title: 'Screen-Reading & Board Analysis Permission',
  sees: 'Reads only visible chessboard boundaries, square colors, and piece placements locally in your browser.',
  doesNotDo: 'Never automates clicks, never transmits raw screen frames externally, and never modifies the host game.',
  overlayNotice: 'Displays transparent purple square highlights over confirmed boards using non-blocking pointer overlays.',
};

export function getPermissions(): BrawlPermissionState {
  return getBrawlSettings().permissions;
}

export function hasScreenReadingAuthorization(): boolean {
  return getBrawlSettings().permissions.screenReadingGranted;
}

export function hasOverlayAuthorization(): boolean {
  const p = getBrawlSettings().permissions;
  return p.screenReadingGranted && p.overlayDisplayGranted;
}

export function grantReadingAndOverlayPermission(opts: {
  screenReading?: boolean;
  overlayDisplay?: boolean;
}): BrawlPermissionState {
  const cur = getBrawlSettings().permissions;
  const screenReadingGranted = opts.screenReading ?? true;
  const overlayDisplayGranted = opts.overlayDisplay ?? cur.overlayDisplayGranted ?? true;
  const next = updateBrawlSettings({
    permissions: {
      screenReadingGranted,
      overlayDisplayGranted,
      grantedAt: screenReadingGranted ? Date.now() : cur.grantedAt,
    },
  });
  return next.permissions;
}

export function setScreenCapturePermissionState(granted: boolean): BrawlPermissionState {
  const next = updateBrawlSettings({
    permissions: {
      screenCaptureGranted: granted,
      grantedAt: granted ? Date.now() : getBrawlSettings().permissions.grantedAt,
    },
  });
  return next.permissions;
}

export function revokeAllScreenPermissions(): BrawlPermissionState {
  const next = updateBrawlSettings({
    permissions: {
      screenReadingGranted: false,
      screenCaptureGranted: false,
      overlayDisplayGranted: false,
      grantedAt: null,
    },
  });
  return next.permissions;
}
