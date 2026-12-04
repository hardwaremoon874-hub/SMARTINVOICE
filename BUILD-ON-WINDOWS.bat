@echo off
title Build InvoiceGuard Setup
echo.
echo  This builds "InvoiceGuard Setup.exe" on THIS computer.
echo  You need: Windows 10 or 11, internet, and Node.js 18 (https://nodejs.org).
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed. Install the "LTS" version from https://nodejs.org then run this file again.
  pause
  exit /b 1
)
call npm install
if errorlevel 1 goto fail
call npm run prepare-ocr
if errorlevel 1 goto fail
call npm test
if errorlevel 1 goto fail
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npm run dist
if errorlevel 1 goto fail
echo.
echo  DONE. Your installer is in the "dist" folder: InvoiceGuard Setup.exe
explorer dist
pause
exit /b 0
:fail
echo.
echo  Something went wrong. Take a photo of this window and send it to me.
pause
exit /b 1
