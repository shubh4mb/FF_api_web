export const DOWNLOAD_URLS = Object.freeze({
  ios: 'https://apps.apple.com/in/app/flashfits/id6811646115',
  android: 'https://play.google.com/store/apps/details?id=com.flashfits.app',
  fallback: 'https://www.theflashfits.com/',
});

/**
 * Resolve the target store or website URL for a given User-Agent header.
 * @param {string} [userAgent]
 * @returns {string}
 */
export function resolveDownloadUrl(userAgent = '') {
  const ua = typeof userAgent === 'string' ? userAgent : '';

  if (/iPhone|iPad|iPod/i.test(ua)) {
    return DOWNLOAD_URLS.ios;
  }

  if (/Android/i.test(ua)) {
    return DOWNLOAD_URLS.android;
  }

  return DOWNLOAD_URLS.fallback;
}
