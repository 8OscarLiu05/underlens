@echo off
chcp 65001 >nul
title UnderLens
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\start.ps1"
pause
