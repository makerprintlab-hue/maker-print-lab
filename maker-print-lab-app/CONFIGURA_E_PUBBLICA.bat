@echo off
chcp 65001 >nul
cd /d "%~dp0"
title MAKER PRINT LAB - Installazione

echo ==================================================
echo       MAKER PRINT LAB - INSTALLAZIONE
echo ==================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
 echo ERRORE: installa Node.js LTS da https://nodejs.org e riapri questo file.
 pause
 exit /b 1
)
if not exist node_modules (
 echo Installazione strumenti Cloudflare...
 call npm install
 if errorlevel 1 goto errore
)
echo.
echo PASSO 1 - Collegamento al tuo account Cloudflare
echo Si aprira' il browser: autorizza il collegamento.
call npx wrangler login
if errorlevel 1 goto errore
echo.
echo PASSO 2 - Crea il database condiviso
call npx wrangler d1 create maker-print-lab-db
if errorlevel 1 goto errore
echo.
echo IMPORTANTE: copia il database_id mostrato sopra e incollalo in wrangler.toml al posto di INSERITO_DAL_SETUP.
echo Salva wrangler.toml e premi un tasto per continuare.
pause >nul
findstr /C:"INSERITO_DAL_SETUP" wrangler.toml >nul
if not errorlevel 1 (
 echo ERRORE: wrangler.toml contiene ancora INSERITO_DAL_SETUP. Inserisci il database_id e rilancia questo file.
 pause
 exit /b 1
)
echo.
echo PASSO 3 - Crea lo spazio per le immagini e i file
call npx wrangler r2 bucket create maker-print-lab-files
if errorlevel 1 (
 echo ERRORE: bucket R2 non creato. Interrompo qui: non verra' pubblicata un'app senza archivio file.
 goto errore
)
echo.
echo PASSO 4 - Crea le tabelle e le categorie iniziali
call npx wrangler d1 execute maker-print-lab-db --remote --file=./schema.sql
if errorlevel 1 goto errore
echo Importazione catalogo iniziale ROLY...
call npx wrangler d1 execute maker-print-lab-db --remote --file=./catalogo_roly_seed.sql
if errorlevel 1 goto errore
echo.
echo PASSO 5 - Chiave segreta iniziale amministratore
echo Crea una chiave lunga, personale e non condividerla.
echo Quando richiesto da Cloudflare, incolla la chiave e confermala.
set /p SETUPKEY=Premi INVIO quando sei pronto: 
if "%SETUPKEY%"=="" goto errore
call npx wrangler secret put ADMIN_SETUP_KEY
if errorlevel 1 goto errore
echo.
echo PASSO 6 - Pubblicazione dell'applicazione completa
call npx wrangler deploy
if errorlevel 1 goto errore
echo.
echo INSTALLAZIONE COMPLETATA.
echo Apri l'indirizzo workers.dev mostrato qui sopra.
echo Al primo accesso crea l'amministratore usando la chiave appena impostata.
echo Conserva la chiave: serve solo per la prima configurazione.
pause
exit /b 0
:errore
echo.
echo INSTALLAZIONE INTERROTTA. Leggi il messaggio qui sopra; non sono stati effettuati acquisti.
pause
exit /b 1
