# AI Usage Monitor

Una dashboard **locale e in tempo reale** per capire quanto usi Claude e ChatGPT: token, limiti settimanali e da 5 ore, reset, rinnovi, macroaree e modelli. Ti aiuta a decidere **quando** conviene fare le richieste pesanti e **dove** stai sprecando capacità.

Niente account, niente cloud, zero dipendenze: un server Node.js di poche centinaia di righe che legge i log già presenti sul tuo computer e una pagina web che si aggiorna da sola.

> Progetto personale, non affiliato ad Anthropic né a OpenAI.

## Cosa mostra

**Panoramica**: le cose fondamentali a colpo d'occhio
- Quattro indicatori live: Claude settimana, Claude sessione 5h, ChatGPT settimana, ChatGPT sessione 5h, con conto alla rovescia al reset e proiezione a fine settimana
- "Cosa fare adesso": consigli calcolati su limite rimasto, ore al reset, reset regalati e finestre da 5 ore
- Calendario a quadretti stile GitHub da quando hai iniziato, con serie di giorni consecutivi
- Settimane "usato contro inutilizzato" (quanto limite hai lasciato sul tavolo, anche in valore)
- Ripartizione per macroarea e per modello, ultime richieste in diretta

**Pianifica**
- Curva della settimana: consumo cumulato contro ritmo costante, settimana scorsa e proiezione
- Margine fino al reset: % rimasta, valore rimasto, quanto puoi usare al giorno
- Timeline delle finestre da 5 ore di oggi, comprese quelle aperte dalle routine automatiche
- Mappa giorno × ora delle tue abitudini, sessioni da 5 ore recenti
- Fatturazione (giorni al rinnovo, valore consumato nel periodo), reset regalati con scadenza e consiglio su quando usarli, elenco routine
- Consigli di ottimizzazione (contesti troppo lunghi, uso dei modelli, cache)

**Claude**, **ChatGPT**, **Aree**, **Modelli**: approfondimenti con grafici giornalieri, settimanali, per progetto, per sessione, per tipo di token, per modello, efficienza della cache e dimensione del contesto.

**Personalizzabile**: dal menu a ingranaggio puoi riordinare, ridimensionare e nascondere i pannelli (tasto `E`), passare al tema chiaro (`T`) e attivare o disattivare i suoni. Le spiegazioni stanno dietro le icone ⓘ, così l'interfaccia resta pulita.

**App per Mac**: si installa in Applicazioni con la sua icona, si apre in una finestra propria (niente browser) e la dashboard resta sempre aggiornata in background, anche dopo un riavvio.

## Installazione

### Su Mac (consigliata): un solo comando

Servono [Node.js](https://nodejs.org) 18 o successivo (`brew install node`) e gli strumenti da riga di comando di Apple (`xcode-select --install`, se non li hai già).

```bash
git clone https://github.com/fenicola/ai-usage-monitor.git
cd ai-usage-monitor
./scripts/install-macos.sh
```

Lo script:
1. crea accanto al codice la cartella `dati-personali/` (configurazione, cache, import: resta solo sul tuo Mac);
2. installa un servizio che avvia la dashboard **a ogni accensione** e la tiene aggiornata in background (consumo minimo: quando la finestra è chiusa si limita ad archiviare i log);
3. compila e installa **AI Usage Monitor.app** in Applicazioni: la trovi nel Launchpad e in Spotlight e puoi trascinarla nel Dock.

### Su Windows, Linux o senza app

```bash
npm start            # apre http://localhost:4317 nel browser
```

## Passarla a un'altra persona

Ognuno vede solo i propri dati: la dashboard legge i log di Claude Code e Codex del computer su cui gira, quindi non c'è niente da condividere oltre al codice.

1. Mandale il link del repository: https://github.com/fenicola/ai-usage-monitor (oppure *Code → Download ZIP* da GitHub).
2. Sul suo Mac esegue i tre comandi della sezione *Installazione*. Se ha scaricato lo ZIP, entra nella cartella e lancia `./scripts/install-macos.sh`.
3. Al primo avvio la dashboard legge da sola lo storico. Dalla pagina **Impostazioni** sistema costo e giorno di rinnovo degli abbonamenti, le sue macroaree con le parole chiave e, se vuole, importa gli export di ChatGPT e Claude.ai.
4. Facoltativo: se usa le routine programmate di Claude, le descrive in `dati-personali/routines.json` (vedi `examples/routines.example.json`).

Funziona al meglio per chi usa **Claude Code** e/o **Codex**: senza questi strumenti restano disponibili solo gli import degli export web.

**Aggiornare**: `git pull` e poi `./scripts/build-macos-app.sh` (il servizio si riavvia con `launchctl kickstart -k gui/$(id -u)/local.ai-usage-monitor`).
**Disinstallare**: `./scripts/autostart-macos.sh uninstall` e trascina l'app nel Cestino.

## Da dove arrivano i dati

| Fonte | Cosa contiene | Dove |
|---|---|---|
| Log di Claude Code | ogni risposta con token di input, output, cache, modello, progetto | `~/.claude/projects/**/*.jsonl` |
| Statistiche di Claude Code | storico giornaliero (anche dopo che i log vecchi vengono cancellati) | `~/.claude/stats-cache.json` |
| Cache dei limiti di Claude Code | percentuali ufficiali di sessione e settimana, orari di reset | `~/.claude.json` |
| App Claude desktop (macOS) | storico delle percentuali ufficiali | `~/Library/Application Support/Claude/plan-usage-history.json` |
| Log di Codex | token e limiti ufficiali di ChatGPT (5 ore e settimana) | `~/.codex/sessions/**/*.jsonl` |
| Export di ChatGPT / Claude.ai (facoltativo) | volume delle chat web, importato dalla pagina Impostazioni | file che carichi tu |

Il server rilegge solo i byte nuovi dei log (lettura incrementale) e spinge gli aggiornamenti al browser in tempo reale (Server-Sent Events). Archivia le risposte in una cache locale, quindi lo storico resta anche quando Claude Code cancella le trascrizioni dopo 30 giorni.

### Come sono calcolate le stime

- **Valore API**: i token di ogni risposta moltiplicati per i prezzi ufficiali (`pricing.json`). Non è quanto paghi con un abbonamento, ma è un ottimo metro di quanto lavoro hai fatto.
- **Percentuali live**: ogni rilevazione ufficiale (es. "settimana 17%") viene confrontata con il valore consumato nella stessa finestra. La mediana dà il "prezzo" di 1% del limite; tra una rilevazione e l'altra la dashboard aggiunge il consumo dai log. Per lo storico usa il peso dei modelli sui limiti che Claude Code tiene in locale.
- **Giorni ricostruiti**: per i giorni le cui trascrizioni sono state cancellate usa `stats-cache.json`, corretto con un fattore misurato sui giorni in cui ci sono entrambe le fonti. Nei grafici sono segnati come ricostruiti.
- **Chat web**: dagli export, circa 4 caratteri per token, contando che ogni risposta rilegge tutta la conversazione.

## Privacy

- Il server ascolta solo su `127.0.0.1` e rifiuta richieste con altri host; le operazioni di scrittura richiedono un header anti-CSRF.
- Nessun dato lascia il computer. L'unica eccezione è facoltativa e spenta di default: la "lettura diretta" dei limiti chiede le percentuali ad `api.anthropic.com` usando il token che Claude Code ha già nel Portachiavi.
- Gli export caricati vengono letti e cancellati subito: resta solo un riepilogo aggregato.
- Configurazione, cache e import stanno in una cartella separata dal codice: `../dati-personali/` se esiste accanto al repository, altrimenti `./data/` (ignorata da git). Puoi anche scegliere un percorso con `AIUD_DATA=/percorso node server.js`.

```
AI Usage Monitor/
├── ai-usage-monitor/     ← questo repository
└── dati-personali/       ← config, cache, routine, import (mai su git)
```

## Configurazione

Quasi tutto si imposta dalla pagina **Impostazioni**: costo e giorno di rinnovo degli abbonamenti, reset regalati con scadenza, macroaree con parole chiave per classificare i progetti, import degli export, lettura diretta dei limiti.

Le **routine** (messaggi programmati che aprono le finestre da 5 ore a orari fissi) si descrivono in `dati-personali/routines.json`: vedi `examples/routines.example.json`.

## Struttura

```
server.js            server HTTP + lettura incrementale dei log + aggregazioni + SSE
pricing.json         prezzi API per modello (modificabile)
public/index.html    pagina
public/app.js        pagine, pannelli, personalizzazione, tempo reale
public/charts.js     grafici SVG senza dipendenze (barre, linee, calendario, matrice, ciambella, indicatori)
public/styles.css    tema chiaro e scuro
public/sounds.js     effetti sonori sintetizzati con Web Audio
macos/               app nativa (Swift + WebKit) e generatore dell'icona
scripts/             installazione, avvio automatico, compilazione dell'app
```

## Crediti

Idea ispirata a progetti open source come [ccusage](https://github.com/ryoppippi/ccusage) e [Claude Code Usage Monitor](https://github.com/Maciek-roboblog/Claude-Code-Usage-Monitor); il codice è scritto da zero. Gli effetti sonori e il logo sono stati generati con ChatGPT (Codex).

## Licenza

[MIT](LICENSE) © 2026 Nicola ([fenicola](https://github.com/fenicola)). Puoi usarlo, modificarlo e ridistribuirlo, purché mantieni la nota di copyright con il nome dell'autore.
