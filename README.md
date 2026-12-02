# Guilded Frontend [![OpenRepos](https://img.shields.io/endpoint?url=https://openrepos.org/status/your-project.openrepos.org.json&style=flat-square)](https://your-project.openrepos.org/)

The web client for **Guilded**, a community and communication platform by Guilded Studios.

## Stack
- React 18 + TypeScript
- Vite
- Socket.IO client for realtime messaging
- Lucide icons
- Responsive custom CSS

## Getting started
Requirements: Node.js 22+ and pnpm 9+.

```bash
pnpm install
cp .env.example .env
pnpm dev
```

## Environment
`VITE_API_URL` is the public Guilded Backend API base URL (defaults to `http://localhost:4000/api/v1`). Never put database credentials, signing secrets, or other server-only secrets in frontend environment variables.

## Implemented
- Registration, login, session restoration, and logout using the backend HTTP-only session cookie
- Server listing, creation, invite-code joining, server overview, and channel creation
- Channel message history, sending messages, and live message create/edit/delete events through Socket.IO
- Profile display-name updates
- Responsive dark/light theme with persistent preference

## Not implemented yet
Direct messages, discovery/search, uploads, voice/video, notifications, presence, server member listing, and role management require additional backend endpoints. These are not presented as live features.

## Manual GitHub Pages deployment

GitHub Pages is intentionally **not deployed on pushes**. Pushes still run frontend CI, but the live website changes only when an authorized maintainer manually starts **Actions → Manual Guilded Pages Deployment → Run workflow** on `main`.

Each successful deployment:
- Generates a version file and a changelog from every commit since the previous successful Pages deployment.
- Publishes the updated build and changelog.
- Records a deployment tag so the next changelog starts at the correct point.

Open Guilded tabs check for a newer deployment every 30 seconds and perform a cache-busted refresh when one is available. The changelog is then shown once for that deployment on the refreshed site.
