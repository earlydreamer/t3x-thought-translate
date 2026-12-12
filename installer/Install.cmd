@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if exist "%SCRIPT_DIR%\installer\manage.cjs" (
  set "BUNDLE_ROOT=%SCRIPT_DIR%"
) else (
  for %%I in ("%SCRIPT_DIR%\..") do set "BUNDLE_ROOT=%%~fI"
)

set "MANAGE_JS=%BUNDLE_ROOT%\installer\manage.cjs"
if not exist "%MANAGE_JS%" (
  echo [ERROR] Could not locate installer\manage.cjs under "%BUNDLE_ROOT%".
  exit /b 1
)

set "MODE_ARGS="
set "INTERACTIVE=1"
for %%A in (%*) do (
  if /I "%%~A"=="--shared" set "INTERACTIVE=0"
  if /I "%%~A"=="--isolated" set "INTERACTIVE=0"
  if /I "%%~A"=="--dry-run" set "INTERACTIVE=0"
  if /I "%%~A"=="--yes" set "INTERACTIVE=0"
  if /I "%%~A"=="-y" set "INTERACTIVE=0"
  if /I "%%~A"=="--help" set "INTERACTIVE=0"
  if /I "%%~A"=="-h" set "INTERACTIVE=0"
)

if "%INTERACTIVE%"=="1" (
  echo.
  echo ============================================================
  echo   T3 Code Extensions - Thought Translate Installer
  echo ============================================================
  echo   [1] Standard install - keep existing T3 Code data [Default]
  echo   [2] Isolated install - separate profile and port 3775
  echo.
  set "CHOICE="
  set /p "CHOICE=Select install mode [1/2, Enter=1]: "
  if "%CHOICE%"=="2" (
    set "MODE_ARGS=--isolated"
  ) else (
    set "MODE_ARGS=--shared"
  )
)

call :resolve_runtime
if errorlevel 1 (
  echo [ERROR] Node.js 22+ or official T3 Code ^(Beta^) executable was not found.
  echo Please install official T3 Code ^(Beta^) or Node.js 22+ first.
  if "%INTERACTIVE%"=="1" pause
  exit /b 1
)

if "%USE_ELECTRON%"=="1" (
  set "ELECTRON_RUN_AS_NODE=1"
  set "ELECTRON_NO_ASAR=1"
  start "" /wait /b "%RUNTIME_BIN%" "%MANAGE_JS%" install %MODE_ARGS% %*
) else (
  "%RUNTIME_BIN%" "%MANAGE_JS%" install %MODE_ARGS% %*
)
set "ERR=%ERRORLEVEL%"

if "%INTERACTIVE%"=="1" (
  echo.
  pause
)
exit /b %ERR%

:resolve_runtime
set "USE_ELECTRON=0"
set "RUNTIME_BIN="
for /f "delims=" %%N in ('where node 2^>nul') do (
  if not defined RUNTIME_BIN (
    "%%N" -e "process.exit(parseInt(process.versions.node,10)>=22?0:1)" >nul 2>&1
    if not errorlevel 1 set "RUNTIME_BIN=%%N"
  )
)
if defined RUNTIME_BIN exit /b 0

set "OFFICIAL_EXE=%LOCALAPPDATA%\Programs\t3code\T3 Code (Beta).exe"
if exist "%OFFICIAL_EXE%" (
  set "RUNTIME_BIN=%OFFICIAL_EXE%"
  set "USE_ELECTRON=1"
  exit /b 0
)
exit /b 1
