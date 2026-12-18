'use strict';

module.exports = {
  XSS_PAYLOADS: [
    "<script>alert('hacked')</script>",
    "<script>window.__xss=(window.__xss||0)+1</script>",
    '"><img src=x onerror="window.__xss=(window.__xss||0)+1">',
    '<svg onload="window.__xss=1">',
    '<iframe srcdoc="<script>parent.window.__xss=1</script>"></iframe>',
    'javascript:window.__xss=1',
    '${window.__xss=1}',
    '<math><mtext><table><mglyph><style><!--</style><img src=x onerror=window.__xss=1>',
    "'\"`><img/src=x onerror=window.__xss=1>"
  ],
  SQL_NOSQL_PAYLOADS: [
    { $ne: '' },
    { $gt: '' },
    { $where: '1==1' },
    "' OR '1'='1",
    '"; DROP TABLE users; --',
    "1' UNION SELECT null, null--"
  ],
  PATH_TRAVERSAL_PAYLOADS: [
    '/.env',
    '/.env.local',
    '/.env.production',
    '/.git/config',
    '/.git/HEAD',
    '/%2e%2e/server.js',
    '/..%2fserver.js',
    '/.%2e/.env',
    '/public/../.env',
    '//.env',
    '/.ENV',
    '/.env%00.png',
    '/index.html/../.env',
    '/..\\.env',
    '/..%5cserver.js',
    '/%252e%252e%252fserver.js',
    '/data/db.json',
    '/server.js',
    '/src/database.js',
    '/firestore.rules',
    '/package.json',
    '/package-lock.json',
    '/app/google-services.json',
    '/CLAUDE.md',
    '/AGENTS.md'
  ],
  PROTOTYPE_POLLUTION_BODIES: [
    '{"__proto__":{"isAdmin":true}}',
    '{"constructor":{"prototype":{"pollutedTest":true}}}',
    '{"prototype":{"pollutedTest":true}}'
  ],
  UNICODE_CONTROL_PAYLOADS: [
    'user\u202Eadmin',      // Bidi RLO override
    'user\u200Bname',       // Zero-width space
    'user\r\n[FAKE LOG] OK',// CRLF log injection
    'user\u0000null',       // Null byte
    'a'.repeat(5000)
  ],
  NUMBER_EDGE_CASES: [
    -1,
    0,
    1.5,
    1e309,
    NaN,
    Infinity,
    -Infinity,
    Number.MAX_SAFE_INTEGER + 100,
    '100',
    '1e5'
  ],
  TYPE_CONFUSION_VALUES: [
    null,
    ['array', 'instead', 'of', 'string'],
    { nested: 'object' },
    true,
    12345
  ]
};
