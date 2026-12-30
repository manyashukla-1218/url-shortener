# Contributing

Thanks for helping out! This project is a small, readable backend, so it is a good place to make a first contribution.

## Setup
```bash
git clone https://github.com/manyashukla-1218/url-shortener.git
cd url-shortener
docker compose up --build     # app on http://localhost:3000
```

## Workflow
1. Pick an issue (look for `good first issue`) and comment that you are working on it.
2. Create a branch: `git checkout -b feat/short-description`.
3. Keep changes small and focused. Run `npm run build` before pushing.
4. Open a pull request describing what changed and why.

## Ideas
- Sliding window / token bucket rate limiter
- Custom aliases and link expiry
- Click analytics (Redis counters flushed to Postgres)
- Tests for `base62` and the API routes
- Frontend polish and accessibility

## Be kind
Be respectful in issues and reviews.
