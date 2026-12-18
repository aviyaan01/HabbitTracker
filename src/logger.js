// ===================================================================
// STRUCTURED JSON LOGGER WITH ASYNC REQUEST TRACING
// Lightweight, zero-dependency JSON lines logger for Render/production
// ===================================================================

const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');

const requestContext = new AsyncLocalStorage();

// List of sensitive key substrings that must NEVER appear in logs
const SENSITIVE_KEY_PATTERNS = [
  'password',
  'passwd',
  'token',
  'secret',
  'auth',
  'cookie',
  'credential',
  'privatekey',
  'session',
  'email',
  'phone',
  'apikey',
  'signature',
  'mnemonic'
];

/**
 * Recursively redacts sensitive values from log metadata objects.
 */
function sanitizeMeta(val, depth = 0) {
  if (depth > 6) return '[DEPTH_LIMIT]';
  if (val === null || val === undefined) return val;

  if (typeof val === 'string') {
    // Strip ANSI escape sequences and C0/C1 control characters (prevent CRLF log forging / terminal injection)
    // and redact Bearer tokens, bcrypt hashes, inline emails, and API/session key prefixes
    return val
      .replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g, '')
      .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')
      .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{4,})?\b/g, '[REDACTED_JWT]')
      .replace(/\$2[aby]\$\d+\$[./A-Za-z0-9]{53}/g, '[REDACTED_HASH]')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
      .replace(/\b(?:AIza[0-9A-Za-z_-]{10,}|GOCSPX-[0-9A-Za-z_-]{8,}|ht_[0-9A-Za-z_-]{8,}|sk_(?:live|test)_[0-9A-Za-z]{8,})/g, '[REDACTED_KEY]');
  }

  if (typeof val !== 'object') return val;

  if (val instanceof Error) {
    return {
      name: val.name,
      message: sanitizeMeta(val.message, depth + 1),
      stack: sanitizeMeta(val.stack, depth + 1)
    };
  }

  if (Array.isArray(val)) {
    return val.map(item => sanitizeMeta(item, depth + 1));
  }

  const clean = {};
  for (const [key, value] of Object.entries(val)) {
    const lower = key.toLowerCase().replace(/[-_]/g, '');
    const isSensitive = SENSITIVE_KEY_PATTERNS.some(pattern => lower.includes(pattern));

    if (isSensitive) {
      clean[key] = '[REDACTED]';
    } else {
      clean[key] = sanitizeMeta(value, depth + 1);
    }
  }
  return clean;
}

/**
 * Formats a log entry into a single JSON line.
 */
function formatLog(level, message, meta = {}) {
  const store = requestContext.getStore() || {};

  let msg = typeof message === 'string' ? message : (message?.message || String(message));
  msg = sanitizeMeta(msg);

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: msg
  };

  const reqId = meta?.requestId || store.requestId;
  if (reqId) {
    entry.requestId = reqId;
  }

  const user = meta?.username || store.username;
  if (user) {
    entry.username = user;
  }

  if (meta && typeof meta === 'object') {
    const clean = sanitizeMeta(meta);
    for (const [k, v] of Object.entries(clean)) {
      if (!['level', 'message', 'timestamp', 'requestId', 'username'].includes(k)) {
        entry[k] = v;
      }
    }
  }

  return JSON.stringify(entry);
}

const logger = {
  info(message, meta) {
    console.log(formatLog('info', message, meta));
  },

  warn(message, meta) {
    console.warn(formatLog('warn', message, meta));
  },

  error(message, meta) {
    console.error(formatLog('error', message, meta));
  },

  debug(message, meta) {
    if (process.env.NODE_ENV !== 'production' || process.env.DEBUG === 'true') {
      console.log(formatLog('debug', message, meta));
    }
  },

  /**
   * Sets the authenticated username in the current asynchronous request context.
   */
  setUser(username) {
    const store = requestContext.getStore();
    if (store && username) {
      store.username = String(username).toLowerCase().trim();
    }
  },

  /**
   * Returns the current request context store.
   */
  getContext() {
    return requestContext.getStore();
  }
};

/**
 * Express middleware to assign a unique request ID and run downstream
 * handlers inside an AsyncLocalStorage context.
 */
function requestIdMiddleware(req, res, next) {
  const incomingId = req.headers['x-request-id'];
  const sanitizedIncoming = (typeof incomingId === 'string')
    ? incomingId.replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 64)
    : '';
  const requestId = sanitizedIncoming || crypto.randomUUID();

  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);

  const store = {
    requestId,
    username: null
  };

  const startTime = Date.now();
  res.on('finish', () => {
    const url = req.originalUrl || req.url || '';
    if (url.startsWith('/api/')) {
      const durationMs = Date.now() - startTime;
      logger.info('HTTP request completed', {
        requestId,
        username: store.username || req.user || null,
        method: req.method,
        path: url,
        statusCode: res.statusCode,
        durationMs
      });
    }
  });

  requestContext.run(store, () => next());
}

module.exports = {
  logger,
  requestContext,
  requestIdMiddleware,
  sanitizeMeta,
  formatLog
};

