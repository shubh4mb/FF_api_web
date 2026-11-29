import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DOWNLOAD_URLS, resolveDownloadUrl } from './downloadRedirect.js';

describe('resolveDownloadUrl', () => {
  it('routes iPhone User-Agent to the App Store', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
    assert.equal(resolveDownloadUrl(ua), DOWNLOAD_URLS.ios);
  });

  it('routes iPad User-Agent to the App Store', () => {
    const ua = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
    assert.equal(resolveDownloadUrl(ua), DOWNLOAD_URLS.ios);
  });

  it('routes Android User-Agent to the Play Store', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36';
    assert.equal(resolveDownloadUrl(ua), DOWNLOAD_URLS.android);
  });

  it('routes desktop User-Agent to the fallback website', () => {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
    assert.equal(resolveDownloadUrl(ua), DOWNLOAD_URLS.fallback);
  });

  it('routes missing or empty User-Agent to the fallback website', () => {
    assert.equal(resolveDownloadUrl(''), DOWNLOAD_URLS.fallback);
    assert.equal(resolveDownloadUrl(undefined), DOWNLOAD_URLS.fallback);
  });
});
