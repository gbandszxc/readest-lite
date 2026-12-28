import { NextRequest, NextResponse } from 'next/server';

export function middleware(request: NextRequest) {
  // Cross-origin isolation enables SharedArrayBuffer, which the Turso WASM
  // thread pool requires (initThreadPool hangs without it). Set on every
  // document response — `crossOriginIsolated` is a property of the top-level
  // browsing context, determined by the document's headers.
  const response = NextResponse.next();
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  // Under COEP: require-corp the browser blocks an <img> from another site that
  // sends no Cross-Origin-Resource-Policy header: a picture linked in a Markdown
  // book (#9305). `credentialless` loads them without cookies and keeps the
  // page cross-origin isolated. A browser that doesn't know the value, such as
  // Safari, would lose the isolation, so it keeps require-corp.
  const chromium = /Chrome\/(\d+)/.exec(request.headers.get('user-agent') ?? '');
  const isCredentialless = Number(chromium?.[1]) >= 96;
  const coep = isCredentialless ? 'credentialless' : 'require-corp';
  response.headers.set('Cross-Origin-Embedder-Policy', coep);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.json).*)'],
};
