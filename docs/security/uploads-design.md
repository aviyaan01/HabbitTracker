# File Upload & Media Security Architecture

## Current Design (Zero Server Disk Uploads)
- **No direct file upload endpoints exist** in `server.js` (`/upload`, `/uploads`, `/api/upload`, `/api/uploads` return HTTP `404`). No `multer`, `busboy`, or server-side write streams exist in runtime code.
- **Public static allowlist** serves only static web assets (`index.html`, `login.html`, `admin.html`, `privacy-policy.html`, `sw.js`, `manifest.json`, icons, `css/*.css`, `js/*.js`).
- **`X-Content-Type-Options: nosniff`** is enforced globally via Helmet.
- **Profile Photos (`SafePhotoSchema` + `src/media-guard.js`):**
  1. External photo URLs must use HTTPS and pass `isSafeExternalHttpsUrl()` (`src/net-guard.js`, blocking loopback/RFC1918/metadata/numeric-IP SSRF hosts).
  2. Inline base64 avatars allow **only** lowercase `data:image/png`, `image/jpeg`, `image/jpg`, and `image/webp` (GIF and SVG are blocked).
  3. Every decoded data URI is verified via `validateSafeAvatarDataUri()`:
     - Exact binary magic bytes and container structure must match the declared MIME type (PNG `IHDR`, JPEG `SOF*`, WebP `VP8`/`VP8L`/`VP8X`).
     - Image dimensions are bounded to `1x1` .. `2048x2048` px (prevents decompression/dimension bombs).
     - Decoded payload size is capped at `96 KB` and scanned for embedded HTML/PHP/SVG polyglot markers (`<?php`, `<script`, `<svg`, `<html`, `<iframe`, `javascript:`).
  4. On the client (`js/app.js`), canvas re-encodes uploaded profile photos locally to `image/jpeg` at `320x320`, and `img.onerror` refuses unparseable files instead of falling back to raw bytes.

## Future Design (If Chat File/Image Attachments Are Added Later — REQUIRES OWNER APPROVAL)
1. Store attachments in a private **object-storage bucket** (GCS / S3 / R2), **never** on the Express container filesystem and **never** under the app origin.
2. Re-encode images server-side (e.g. `sharp` — requires adding dependency with owner sign-off) stripping all EXIF/ICC metadata and re-serializing pixel buffers.
3. Serve downloads from a **separate cookieless sandbox domain** with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` + random UUID object keys (`crypto.randomUUID()`) + strict per-user quotas.
