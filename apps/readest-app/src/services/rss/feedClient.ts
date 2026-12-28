import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import { parseFeed } from './feedParser';
import { discoverFeedUrls } from './feedDiscovery';
import type { ParsedFeed } from '@/types/rss';

// The place of an open book can wait for this answer.
const TIMEOUT_MS = 30_000;

export async function fetchFeedText(url: string): Promise<string> {
  const doFetch = isTauriAppPlatform() ? tauriFetch : window.fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await doFetch(url, {
      method: 'GET',
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Failed to fetch feed: ${res.status} ${res.statusText}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

const looksLikeHtml = (body: string): boolean => {
  const t = body.replace(/^﻿/, '').trimStart().toLowerCase();
  return t.startsWith('<!doctype html') || t.startsWith('<html');
};

export async function fetchAndParseFeed(url: string): Promise<ParsedFeed> {
  const body = await fetchFeedText(url);
  try {
    return parseFeed(body, url);
  } catch (err) {
    if (looksLikeHtml(body)) {
      const [discovered] = discoverFeedUrls(body, url);
      if (discovered) return parseFeed(await fetchFeedText(discovered), discovered);
    }
    throw err;
  }
}
