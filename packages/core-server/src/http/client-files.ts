import path from 'node:path';
import express, { type Request, type RequestHandler } from 'express';

/** File names with the build's content hash (`main-AB12CD34.js`): they never change. */
const HASHED = /-[A-Za-z0-9_]{8,}\.(js|css|woff2?)$/;

const isApi = (request: Request) => request.path === '/api' || request.path.startsWith('/api/');

/**
 * Serves the built client (spec 3): its files, and `index.html` for every other page address
 * (`/waiter/tables`), so a reload or a bookmark works. Files with a content hash are cached for a
 * year; everything else (index.html, ngsw.json, the web manifest, language files) is checked on every
 * load, so a new build arrives at once. `/api` is never answered here.
 */
export function clientFiles(dir: string): RequestHandler[] {
  const root = path.resolve(dir);
  const files = express.static(root, {
    index: false,
    setHeaders: (response, file) => {
      response.setHeader(
        'Cache-Control',
        HASHED.test(path.basename(file)) ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });

  const staticFiles: RequestHandler = (request, response, next) =>
    isApi(request) ? next() : files(request, response, next);

  const page: RequestHandler = (request, response, next) => {
    const wanted =
      (request.method === 'GET' || request.method === 'HEAD') &&
      !isApi(request) &&
      path.extname(request.path) === '' &&
      request.accepts('html') === 'html';
    if (!wanted) return next();
    response.setHeader('Cache-Control', 'no-cache');
    response.sendFile('index.html', { root }, (error) => {
      if (error) next(error);
    });
  };

  return [staticFiles, page];
}
