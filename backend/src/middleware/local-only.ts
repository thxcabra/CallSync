import type { RequestHandler } from 'express';
import cors from 'cors';
import { env } from '../lib/env.js';
import { HttpError } from '../lib/errors.js';

// The API has no login, so being out of reach is what protects it: it listens on this machine only (HOST)
// and answers browsers only when the page comes from the app itself (CORS_ORIGINS).
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const origins = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);

export const corsFromApp = cors({ origin: origins });

export const localOnly: RequestHandler = (req, res, next) => {
  // CORS hides the answer but still runs the request: refuse other sites before any route does.
  if (req.headers.origin && !origins.includes(req.headers.origin)) {
    return next(new HttpError(403, 'Origem não permitida.'));
  }
  // A site whose domain points at 127.0.0.1 (DNS rebinding) shows up with its own name as the host.
  if (LOOPBACK.has(env.HOST) && !LOOPBACK.has(req.hostname)) {
    return next(new HttpError(403, 'Host não permitido.'));
  }
  next();
};
