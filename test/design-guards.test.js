'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

const TAILWIND_HEXES = new Set([
  '#000000', '#ffffff',
  '#f8fafc','#f1f5f9','#e2e8f0','#cbd5e1','#94a3b8','#64748b','#475569','#334155','#1e293b','#0f172a','#020617',
  '#f9fafb','#f3f4f6','#e5e7eb','#d1d5db','#9ca3af','#6b7280','#4b5563','#374151','#1f2937','#111827','#030712',
  '#fafafa','#f4f4f5','#e4e4e7','#d4d4d8','#a1a1aa','#71717a','#52525b','#3f3f46','#27272a','#18181b','#09090b',
  '#f5f5f5','#e5e5e5','#d4d4d4','#a3a3a3','#737373','#525252','#404040','#262626','#171717','#0a0a0a',
  '#fafaf9','#f5f5f4','#e7e5e4','#d6d3d1','#a8a29e','#78716c','#57534e','#44403c','#292524','#1c1917','#0c0a09',
  '#fef2f2','#fee2e2','#fecaca','#fca5a5','#f87171','#ef4444','#dc2626','#b91c1c','#991b1b','#7f1d1d','#450a0a',
  '#fff7ed','#ffedd5','#fed7aa','#fdba74','#fb923c','#f97316','#ea580c','#c2410c','#9a3412','#7c2d12','#431407',
  '#fffbeb','#fef3c7','#fde68a','#fcd34d','#fbbf24','#f59e0b','#d97706','#b45309','#92400e','#78350f','#451a03',
  '#fefce8','#fef9c3','#fef08a','#fde047','#facc15','#eab308','#ca8a04','#a16207','#854d0e','#713f12','#422006',
  '#f7fee7','#ecfccb','#d9f99d','#bef264','#a3e635','#84cc16','#65a30d','#4d7c0f','#3f6212','#365314','#1a2e05',
  '#f0fdf4','#dcfce7','#bbf7d0','#86efac','#4ade80','#22c55e','#16a34a','#15803d','#166534','#14532d','#052e16',
  '#ecfdf5','#d1fae5','#a7f3d0','#6ee7b7','#34d399','#10b981','#059669','#047857','#065f46','#064e3b','#022c22',
  '#f0fdfa','#ccfbf1','#99f6e4','#5eead4','#2dd4bf','#14b8a6','#0d9488','#0f766e','#115e59','#134e4a','#042f2e',
  '#ecfeff','#cffafe','#a5f3fc','#67e8f9','#22d3ee','#06b6d4','#0891b2','#0e7490','#155e75','#164e63','#083344',
  '#f0f9ff','#e0f2fe','#bae6fd','#7dd3fc','#38bdf8','#0ea5e9','#0284c7','#0369a1','#075985','#0c4a6e','#082f49',
  '#eff6ff','#dbeafe','#bfdbfe','#93c5fd','#60a5fa','#3b82f6','#2563eb','#1d4ed8','#1e40af','#1e3a8a','#172554',
  '#eef2ff','#e0e7ff','#c7d2fe','#a5b4fc','#818cf8','#6366f1','#4f46e5','#4338ca','#3730a3','#312e81','#1e1b4b',
  '#f5f3ff','#ede9fe','#ddd6fe','#c4b5fd','#a78bfa','#8b5cf6','#7c3aed','#6d28d9','#5b21b6','#4c1d95','#2e1065',
  '#faf5ff','#f3e8ff','#e9d5ff','#d8b4fe','#c084fc','#a855f7','#9333ea','#7e22ce','#6b21a8','#581c87','#3b0764',
  '#fdf4ff','#fae8ff','#f5d0fe','#f0abfc','#e879f9','#d946ef','#c026d3','#a21caf','#86198f','#701a75','#4a044e',
  '#fdf2f8','#fce7f3','#fbcfe8','#f9a8d4','#f472b6','#ec4899','#db2777','#be185d','#9d174d','#831843','#500724',
  '#fff1f2','#ffe4e6','#fecdd3','#fda4af','#fb7185','#f43f5e','#e11d48','#be123c','#9f1239','#881337','#4c0519',
]);

function lum(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4]
    .map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Khata Design System Regression Guards', () => {
  test('css/app.css, css/login.css, css/admin.css contain no literal hex colors outside css/tokens.css', () => {
    for (const rel of ['css/app.css', 'css/login.css', 'css/admin.css']) {
      const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      const hexes = content.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
      assert.strictEqual(hexes.length, 0, `${rel} must not contain raw hex colors (found: ${hexes.slice(0, 5).join(', ')})`);
    }
  });

  test('css/*.css contain zero backdrop-filter, glow box-shadows, or uppercase+wide-tracking', () => {
    for (const rel of ['css/tokens.css', 'css/app.css', 'css/login.css', 'css/admin.css']) {
      const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      assert.ok(!/backdrop-filter\s*:/i.test(content), `${rel} must not use backdrop-filter`);
      assert.ok(!/box-shadow\s*:\s*var\(--glow-/i.test(content), `${rel} must not use glow box-shadows`);
      const blocks = content.match(/\{[^}]*\}/g) || [];
      for (const blk of blocks) {
        if (/text-transform\s*:\s*uppercase/i.test(blk)) {
          const m = blk.match(/letter-spacing\s*:\s*([0-9.]+)em/i);
          if (m) {
            assert.ok(parseFloat(m[1]) <= 0.04, `${rel} has uppercase with letter-spacing > 0.04em: ${m[0]}`);
          }
        }
      }
    }
  });

  test('css/tokens.css has zero Tailwind default palette collisions and meets WCAG AA contrast', () => {
    const tokensCss = fs.readFileSync(path.join(rootDir, 'css', 'tokens.css'), 'utf8');
    const hexes = tokensCss.match(/#[0-9a-fA-F]{6}\b/g) || [];
    assert.ok(hexes.length >= 20, 'css/tokens.css must define custom hex tokens');
    for (const hex of hexes) {
      assert.ok(!TAILWIND_HEXES.has(hex.toLowerCase()), `Token color ${hex} must not match Tailwind default palette`);
    }

    function extractBlock(selector) {
      const idx = tokensCss.indexOf(selector);
      assert.ok(idx !== -1, `Selector ${selector} must exist in css/tokens.css`);
      const slice = tokensCss.slice(idx, tokensCss.indexOf('}', idx) + 1);
      const map = {};
      for (const m of slice.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) {
        map[m[1]] = m[2];
      }
      return map;
    }

    for (const sel of ['[data-theme="khata"]', '[data-theme="night"]']) {
      const t = extractBlock(sel);
      assert.ok(contrastRatio(t['ink'], t['paper']) >= 4.5, `${sel} ink/paper >= 4.5`);
      assert.ok(contrastRatio(t['ink'], t['paper-elev']) >= 4.5, `${sel} ink/paper-elev >= 4.5`);
      assert.ok(contrastRatio(t['ink-muted'], t['paper']) >= 4.5, `${sel} ink-muted/paper >= 4.5`);
      assert.ok(contrastRatio(t['margin-red'], t['paper-elev']) >= 4.5, `${sel} margin-red/paper-elev >= 4.5`);
      assert.ok(contrastRatio(t['pen-blue'], t['paper-elev']) >= 4.5, `${sel} pen-blue/paper-elev >= 4.5`);
      assert.ok(contrastRatio(t['on-pen-blue'], t['pen-blue']) >= 4.5, `${sel} on-pen-blue/pen-blue >= 4.5`);
      assert.ok(contrastRatio(t['control-edge'], t['paper']) >= 3.0, `${sel} control-edge/paper >= 3.0`);
      assert.ok(contrastRatio(t['control-edge'], t['paper-elev']) >= 3.0, `${sel} control-edge/paper-elev >= 3.0`);
      assert.ok(contrastRatio(t['focus-ring'], t['paper-elev']) >= 3.0, `${sel} focus-ring/paper-elev >= 3.0`);
      assert.ok(contrastRatio(t['danger'], t['danger-bg']) >= 4.5, `${sel} danger/danger-bg >= 4.5`);
      assert.ok(contrastRatio(t['warning'], t['warning-bg']) >= 4.5, `${sel} warning/warning-bg >= 4.5`);
      assert.ok(contrastRatio(t['success'], t['success-bg']) >= 4.5, `${sel} success/success-bg >= 4.5`);
    }
  });

  test('HTML templates contain zero UI-icon emojis', () => {
    const uiEmojiRe = /[🚀🔥💎🤖⚡🏆☁️📅📊🗓️👥🔔🎨🛡️📥💾📂🧹✏️🔑🔒🚪🗑️🌱📝📜📈❓🔐]/u;
    for (const rel of ['index.html', 'login.html', 'admin.html']) {
      const html = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      assert.ok(!uiEmojiRe.test(html), `${rel} must not contain UI-icon emojis`);
    }
  });
});
