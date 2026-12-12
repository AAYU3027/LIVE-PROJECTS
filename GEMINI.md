---
description: Standing workflow and integrity rules for updating the ANiSHARE (aayu-screen) website on GitHub and Vercel.
---

# ANiSHARE (`aayu-screen`) Website Workflow

- **Single Source of Truth**: Make website updates in `main` of `AAYU3027/LIVE-PROJECTS` (`C:\Users\bruhg\.gemini\antigravity\scratch\LIVE-PROJECTS`). Keep `anishare-player` untouched unless specifically working on mobile player code.
- **Always Sync GitHub & Vercel**: After editing and verifying website files, **always** commit and push to `origin main` on GitHub and confirm the resulting Vercel production deployment (`aayu-screen` -> `https://aayu-screen.vercel.app`) reaches `READY`.
- **CSP Compliance**: `vercel.json` enforces `script-src 'self'; style-src 'self'`. Never add inline `<script>`, inline `<style>`, `style=""` attributes, or external CDN URLs; place all scripts/styles under local paths (e.g., `assets/`).
- **Integrity Checksums**: Whenever site files change, recompute `SHA256SUMS.txt` before committing (excluding `.git/`, `.vercel/`, `.vercelignore`, `.gitignore`, `.env.local`, `GEMINI.md`, and `node_modules/`).
- **Excluded Local Files**: Never commit or deploy `.env.local`, `.vercel/`, or `node_modules/`.
- **Windows CLI**: Use `vercel.cmd` and `npm.cmd` (not `vercel` or `npm`) in PowerShell.
