import { defineConfig, devices } from '@playwright/test';

// Playwright e2e (dev-rigour). Runs against the built site on `vite preview` (http://localhost:4173).
// Every Supabase request is intercepted in the test and answered from fixtures, so nothing reaches the real DB.
// Hostnames are mapped to the local server with Chromium's --host-resolver-rules, so the page really runs on
// e.g. http://quiz.evawin.uk:4173 (window.location.hostname = quiz.evawin.uk).
const PORT = 4173;

export default defineConfig({
  testDir: './e2e-pw',
  timeout: 60_000,
  fullyParallel: false,
  reporter: [['list']],
  expect: { timeout: 10_000 },
  use: {
    actionTimeout: 10_000,
    ...devices['Pixel 7'],
    launchOptions: {
      args: [
        `--host-resolver-rules=MAP quiz.evawin.uk 127.0.0.1, MAP preview.quiz.test 127.0.0.1`,
      ],
    },
  },
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
