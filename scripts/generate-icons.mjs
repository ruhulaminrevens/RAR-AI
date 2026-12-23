#!/usr/bin/env node
// App icons (T145, docs/03_UI_Spec.md): the RAR-AI robot's head on the violet to indigo brand gradient.
// The head is the drawing in web/src/components/Mascot.tsx with a small smile, so it reads at 16px.
//
//   node scripts/generate-icons.mjs     # writes web/public/icons (E2E_CHROMIUM_PATH as in playwright.config.ts)
//
// Installed apps pick up a new icon only when its URL changes: rename the files when the drawing changes.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const out = fileURLToPath(new URL('../web/public/icons/', import.meta.url));

const head = `
  <path d="M17 27 21 7q4-2 5 1l1 21zM83 27 79 7q-4-2-5 1l-1 21z" fill="#2fd0d8"/>
  <rect x="5" y="27" width="18" height="24" rx="9" fill="#b9c2e4"/>
  <rect x="77" y="27" width="18" height="24" rx="9" fill="#b9c2e4"/>
  <rect x="41" y="4" width="18" height="12" rx="5" fill="#eef1fb"/>
  <rect x="13" y="9" width="74" height="60" rx="29" fill="url(#body)"/>
  <rect x="21" y="19" width="58" height="40" rx="19" fill="url(#visor)" stroke="#5ce1f0" stroke-width="2"/>
  <path d="M52 22h9q13 1 15 13-14 1-24-13z" fill="#fff" opacity=".16"/>
  <path d="M32 40q5-8 10 0M58 40q5-8 10 0" fill="none" stroke="#e9fdff" stroke-width="5" stroke-linecap="round"/>
  <path d="M45 49q5 4 10 0" fill="none" stroke="#5ce1f0" stroke-width="2.6" stroke-linecap="round"/>`;

/** `scale`: size of the head; `radius`: corner of the tile, 0 where the system cuts its own shape. */
const icon = (scale, radius) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#8651ed"/><stop offset=".75" stop-color="#4146d8"/><stop offset="1" stop-color="#3338b8"/>
    </linearGradient>
    <radialGradient id="glow" cx=".5" cy=".42" r=".5">
      <stop stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="body" x1="0" y1="0" x2=".6" y2="1">
      <stop stop-color="#fff"/><stop offset="1" stop-color="#cdd5ee"/>
    </linearGradient>
    <linearGradient id="visor" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#16268c"/><stop offset="1" stop-color="#3560f5"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${radius}" fill="url(#tile)"/>
  <rect width="512" height="512" rx="${radius}" fill="url(#glow)"/>
  <ellipse cx="256" cy="${256 + 36 * scale}" rx="${30 * scale}" ry="${3.4 * scale}" fill="#1b1e6e" opacity=".35"/>
  <g transform="translate(256 ${256 - 1.5 * scale}) scale(${scale}) translate(-50 -37)">${head}</g>
</svg>`;

const ICONS = [
  { name: 'robot-192.png', size: 192, scale: 4.5, radius: 116 },
  { name: 'robot-512.png', size: 512, scale: 4.5, radius: 116 },
  // Android cuts a circle or squircle: the whole head stays inside the central 80%.
  { name: 'robot-maskable-512.png', size: 512, scale: 3.7, radius: 0 },
  // iPhone rounds the corners itself and shows transparency as black.
  { name: 'robot-apple-180.png', size: 180, scale: 4.1, radius: 0 },
];

mkdirSync(out, { recursive: true });
const executablePath = process.env.E2E_CHROMIUM_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
for (const { name, size, scale, radius } of ICONS) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${icon(scale, radius)}`);
  await page.screenshot({ path: `${out}${name}`, omitBackground: true });
  await page.close();
}
await browser.close();
