# MEDNOVA Milestone 29 — Docker Deployment Foundation

## Implemented
- Dockerfile for API: Node 22 Alpine, workspace dependency installation, TypeScript compilation, runtime stage.
- Dockerfile for web: Vite production build and Nginx static serving.
- Docker Compose services: PostgreSQL 16, API, and web; persistent PostgreSQL volume.
- Health checks and startup dependency ordering (database -> API -> web).
- Nginx routes `/api/`, `/auth/`, and `/health` to API, plus SPA fallback and `/health-web`.
- `.dockerignore`, `.env.example`, and `scripts/docker-check.sh`.
- Fixed two malformed `try` tokens in API routes encountered while preparing the container build.

## Start locally
1. Copy `.env.example` to `.env`.
2. Replace `POSTGRES_PASSWORD` and `JWT_SECRET` with strong random values.
3. Run `docker compose up --build -d`.
4. Visit `http://localhost:8080`.
5. Check `http://localhost:8080/health` and `http://localhost:8080/health-web`.
6. Logs: `docker compose logs -f api`.
7. Stop: `docker compose down`; preserve data. To delete data too, use `docker compose down -v` (destructive).

## Validation limits
Docker Compose configuration/build/runtime was not executed in this environment because Docker CLI is unavailable. The infrastructure files are added, but this is not evidence that containers successfully build or run. API and web build also remain unverified here.
