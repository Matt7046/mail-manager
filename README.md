# Mail Manager (v2)

Vault personale multi-casella: **Gmail, Outlook, IMAP e PEC** (lettura + invio), inbox unificata, ricevute certificate, PWA con web push.

URL: https://mail.colorsdev.tech

Stack: **Expo (React Native / Web PWA)** · **FastAPI** · **MongoDB** · sync IMAP in background.

Sibling di [Password Manager](https://github.com/Matt7046/password-manager) e [Activity Manager](https://github.com/Matt7046/activity-manager).

## Funzionalità

- Auth vault con **master password**
- **App nativa**. Lo sblocco biometrico facoltativo protegge una credenziale revocabile tramite il sistema operativo.
- **Web e PWA**. Accedi con la password master. Il browser può offrire il suo gestore password. Mail Manager non registra passkey web.
- Account: **OAuth Google / Microsoft** (IMAP/SMTP XOAUTH2), IMAP password, **PEC** (preset Aruba, Legalmail, Intesi, …)
- Inbox unificata con cartelle **Ricevute / Inviate / Cestino**
- Filtri combinabili: account, non lette, PEC; ricerca
- Dettaglio messaggio (HTML + immagini CID), allegati, flag letto
- Compose da qualsiasi account (anche PEC) + tracking ricevute
- Sync IMAP periodico (INBOX + Sent, inclusa Posta inviata Gmail) e pull-to-refresh
- Web Push facoltativo per la sola sessione corrente. Usa **Attiva notifiche** dopo ogni accesso. PWA installabile.
- Export messaggio (ZIP), regole semplici

Dettagli OAuth: [`backend/OAUTH.md`](backend/OAUTH.md).

## Struttura

```
mail-manager/
  backend/              FastAPI + Mongo + mail_provider (IMAP/SMTP)
  backend/bat/deploy/   Script deploy VPS
  frontend/             Expo Router PWA
  BRIEF.md              brief prodotto
```

## Avvio locale

### Backend

```bash
cd backend
cp .env.EMPTY .env
# Compila MONGO_URL, DB_NAME, SERVER_SECRET (e opz. Google/Microsoft OAuth)
pip install -r requirements.txt
uvicorn server:app --reload --port 8000
```

Health: `GET http://localhost:8000/api/health`

### Frontend

```bash
cd frontend
cp .env.EMPTY .env
# EXPO_PUBLIC_BACKEND_URL=http://localhost:8000
yarn install
npx expo start --web
```

## Deploy → https://mail.colorsdev.tech

DNS **GoDaddy** → VPS → nginx **colorsdev-site** (`/root/nginx-apps/mail.colorsdev.tech.conf`) + API Docker sulla rete `backend_app-network`. Niente Cloudflare Tunnel.

```bat
cd backend\bat\deploy
SETUP-SERVER.BAT          rem una tantum: conf nginx-apps + compose + cert
DEPLOY-ALL.BAT            rem API Hub + web static
```

| Script | Cosa fa |
|--------|---------|
| `SETUP-SERVER.BAT` | Setup VPS / nginx-apps |
| `DEPLOY-API.BAT` | Build/push image + recreate `mail-manager` |
| `DEPLOY-WEB.BAT` | Export Expo → `/root/mail-manager/web` + reload nginx |
| `DEPLOY-ALL.BAT` | API + WEB |

Web root: `/root/mail-manager/web` (edge: `/var/www/root/mail-manager/web`).  
Guida: [`backend/bat/deploy/README.md`](backend/bat/deploy/README.md).

## Sicurezza

- Password IMAP e token OAuth cifrati (chiave da email vault + `SERVER_SECRET`)
- Body messaggi cifrati a riposo dove previsto
- Il logout revoca la sessione e scollega gli avvisi di quel browser. Se sei offline, torna online e verifica la conferma prima di lasciare una postazione condivisa.

### Sblocco nativo e revoca

Al primo avvio della versione aggiornata l'app nativa rimuove le vecchie
credenziali locali. Accedi con la master e riattiva la biometria solo su un
telefono personale protetto. L'abilitazione richiede la biometria forte del
dispositivo e sostituisce la credenziale nativa precedente per questo account.
L'app affida a SecureStore un valore casuale protetto dalla biometria. Il server
ne conserva l'impronta per un massimo di 30 giorni. Al termine accedi di nuovo
con la password e riabilita lo sblocco.

Esci chiude la sessione corrente. Per revocare anche l'accesso rapido, disabilita
la biometria nell'app oppure apri **Dati** sul web, conferma la master e scegli
**Chiudi le altre sessioni e revoca lo sblocco nativo**. Cambiare la master
revoca lo sblocco nativo e le altre sessioni. Le passkey web eventualmente
registrate in Password Manager si gestiscono separatamente.

Per aggiornare, installa prima l'API e poi i client. I vecchi client nativi
potrebbero ancora usare la modalità precedente fino al loro aggiornamento.
