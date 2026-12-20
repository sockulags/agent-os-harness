@echo off
setlocal
"%~dp0Faltprov\python.exe" -B "%~dp0Faltprov\prov.py" %*
exit /b %errorlevel%
