@echo off
REM MEDNOVA - complete local run (no edits needed) - Windows - v2 (dashboard hooks fix)
set DATABASE_URL=postgres://mednova:bianalbe@localhost:5432/mednova
set JWT_SECRET=9a0703696399aa3fd8876229a3fc42cf5f831619ad26f8e1
set PORT=4100
set AUTO_MIGRATE=true
set ADMIN_USERNAME=admin
set ADMIN_PASSWORD=Admin@Mednova2026
cd /d %~dp0
if not exist node_modules call npm install
call npm run build
start "MEDNOVA API" cmd /k "node apps\api\dist\index.js"
timeout /t 8 >nul
node apps\api\scripts\seed-admin.mjs
echo.
echo ==================================================
echo   Web UI:   http://localhost:5173
echo   Username: admin
echo   Password: Admin@Mednova2026
echo ==================================================
echo.
call npm run preview --workspace apps/web -- --port 5173
