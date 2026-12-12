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

set "INTERACTIVE=1"
set "FROM_TEMP=0"
for %%A in (%*) do (
  if /I "%%~A"=="--yes" set "INTERACTIVE=0"
  if /I "%%~A"=="-y" set "INTERACTIVE=0"
  if /I "%%~A"=="--dry-run" set "INTERACTIVE=0"
  if /I "%%~A"=="--help" set "INTERACTIVE=0"
  if /I "%%~A"=="-h" set "INTERACTIVE=0"
  if /I "%%~A"=="--from-temp" set "FROM_TEMP=1"
)

set "INSTALLED_APP_DIR=%LOCALAPPDATA%\Programs\T3 Code Extensions"
if "%FROM_TEMP%"=="0" (
  echo "%BUNDLE_ROOT%" | findstr /I /C:"T3 Code Extensions\uninstaller" >nul
  if not errorlevel 1 (
    call :run_from_temp %*
    exit /b
  )
)

set "MANAGE_JS=%BUNDLE_ROOT%\installer\manage.cjs"
if not exist "%MANAGE_JS%" (
  echo [ERROR] Could not locate installer\manage.cjs under "%BUNDLE_ROOT%".
  if "%INTERACTIVE%"=="1" pause
  exit /b 1
)

call :resolve_runtime
if errorlevel 1 (
  echo [ERROR] Node.js 22+ or official T3 Code ^(Beta^) executable was not found.
  if "%INTERACTIVE%"=="1" pause
  exit /b 1
)

if "%USE_ELECTRON%"=="1" (
  set "ELECTRON_RUN_AS_NODE=1"
  set "ELECTRON_NO_ASAR=1"
  start "" /wait /b "%RUNTIME_BIN%" "%MANAGE_JS%" uninstall %*
) else (
  "%RUNTIME_BIN%" "%MANAGE_JS%" uninstall %*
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

:run_from_temp
set "TMP_UNINST=%TEMP%\t3x-tt-uninst-%RANDOM%-%RANDOM%"
mkdir "%TMP_UNINST%" >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Could not create temporary uninstaller directory "%TMP_UNINST%".
  if "%INTERACTIVE%"=="1" pause
  exit /b 1
)
xcopy "%BUNDLE_ROOT%\*" "%TMP_UNINST%\" /E /I /Q /Y >nul
cd /d "%TEMP%"
call "%TMP_UNINST%\Uninstall.cmd" --from-temp %*
set "TEMP_ERR=%ERRORLEVEL%"
rd /s /q "%TMP_UNINST%" >nul 2>&1
exit /b %TEMP_ERR%
