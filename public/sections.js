/* Le sezioni: poche cose all'ingresso, il resto nelle schede interne. */
(function () {
  'use strict';
  const A = window.App, P = A.P;
  const w = (id, title, type, metric, by, o = {}) => ({ id, title, span: o.span || 6, info: o.info, spec: { title, type, metric, by: by || null, by2: o.by2 || null, limit: o.limit, filters: o.filters, height: o.height, period: o.period } });
  const I = {
    oggi: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>', limiti: '<path d="M5 17a8 8 0 1 1 14 0"/><path d="M12 13l4-4"/>', attivita: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>', progetti: '<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
    modelli: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>', spesa: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 15h3"/>', dashboard: '<rect x="4" y="4" width="7" height="9" rx="1.5"/><rect x="13" y="4" width="7" height="5" rx="1.5"/><rect x="13" y="11" width="7" height="9" rx="1.5"/><rect x="4" y="15" width="7" height="5" rx="1.5"/>', impostazioni: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'
  };
  A.SECTIONS = {
    oggi: { title: 'Oggi', icon: I.oggi, tabs: {
      adesso: { title: 'Adesso', panels: () => [P.limits, P.advice, P.today, P.live] },
      giornata: { title: 'Giornata', panels: () => [P.windowsToday, w('dayHours', 'Ora per ora', 'bars', 'cost', 'hourStart', { span: 8, by2: 'src', period: 'oggi' }), w('dayProj', 'Progetti', 'hbars', 'cost', 'project', { span: 4, period: 'oggi' }), P.ticker, w('dayModels', 'Modelli', 'hbars', 'cost', 'model', { period: 'oggi' })] }
    } },
    limiti: { title: 'Limiti', icon: I.limiti, tabs: {
      settimana: { title: 'Settimana', panels: () => [P.weekBurn, P.weekStats, w('weekDays', 'Giorno per giorno', 'bars', 'cost', 'day', { by2: 'area', period: 'sett', filters: { src: ['claude'] } }), w('weekWho', 'Chi l\'ha consumata', 'hbars', 'cost', 'project', { period: 'sett', filters: { src: ['claude'] }, limit: 8 })] },
      finestre: { title: 'Finestre 5h', panels: () => [P.windowsToday, P.fiveHist, P.fiveDist, P.xFive] },
      storico: { title: 'Storico', panels: () => [P.weeksUse, P.accuracy, P.xWeeks, P.official, P.xSeries] },
      pianifica: { title: 'Pianifica', panels: () => [w('best', 'Quando lavori di più', 'matrix', 'cost', 'dow', { by2: 'hour', span: 12, period: '60g' }), P.resets, P.tips, P.routines] }
    } },
    attivita: { title: 'Attività', icon: I.attivita, tabs: {
      calendario: { title: 'Calendario', filters: true, panels: () => [P.calendarYear, P.kpiRow(['cost', 'tok', 'n', 'prompts', 'sessions', 'days']), w('trend', 'Andamento', 'bars', 'cost', 'time', { span: 12, by2: 'src' })] },
      ritmi: { title: 'Ritmi', filters: true, panels: () => [w('rMap', 'Giorno e ora', 'matrix', 'cost', 'dow', { by2: 'hour', span: 12 }), w('rHour', 'Ora del giorno', 'bars', 'cost', 'hour', { by2: 'src' }), w('rDow', 'Giorno della settimana', 'bars', 'cost', 'dow', { by2: 'src' }), w('rPrompts', 'Messaggi scritti', 'bars', 'prompts', 'time'), w('rSess', 'Sessioni', 'bars', 'sessions', 'time')] },
      confronti: { title: 'Confronti', filters: true, panels: () => [P.deltas, w('cMonth', 'Mese per mese', 'bars', 'cost', 'month', { by2: 'src' }), w('cWeek', 'Settimana per settimana', 'bars', 'cost', 'isoweek', { by2: 'src' })] },
      strumenti: { title: 'Strumenti', filters: true, panels: () => [P.tools, P.toolErr, w('sSkill', 'Skill', 'hbars', 'cost', 'skill'), w('sEffort', 'Sforzo', 'hbars', 'cost', 'effort', { span: 3 }), w('sSub', 'Subagenti', 'hbars', 'cost', 'sub', { span: 3 })] },
      richieste: { title: 'Richieste', filters: true, panels: () => [P.events()] }
    } },
    progetti: { title: 'Progetti', icon: I.progetti, tabs: {
      aree: { title: 'Aree', filters: true, panels: () => [w('aTrend', 'Aree nel tempo', 'bars', 'cost', 'time', { span: 8, by2: 'area' }), w('aShare', 'Quota', 'donut', 'cost', 'area', { span: 4 }), w('aModel', 'Aree e modelli', 'matrix', 'cost', 'area', { by2: 'model' }), w('aTree', 'Progetti per area', 'treemap', 'cost', 'project')] },
      elenco: { title: 'Elenco', filters: true, panels: () => [P.projects] },
      sessioni: { title: 'Sessioni', filters: true, panels: () => [P.sessions(), w('sScatter', 'Contesto e valore', 'scatter', 'cost', 'session', { span: 7, info: 'Ogni punto è una sessione. Scale logaritmiche.' }), P.sessDist] }
    } },
    modelli: { title: 'Modelli', icon: I.modelli, tabs: {
      quote: { title: 'Quote', filters: true, panels: () => [w('mTrend', 'Modelli nel tempo', 'bars', 'tok', 'time', { span: 8, by2: 'model' }), w('mShare', 'Quota del valore', 'donut', 'cost', 'model', { span: 4 }), P.models] },
      costo: { title: 'Costo', filters: true, panels: () => [P.byType(), P.typeSplit, w('mPer', 'Valore per risposta', 'line', 'costPerN', 'time'), w('mArea', 'Modelli e aree', 'matrix', 'cost', 'model', { by2: 'area' })] },
      efficienza: { title: 'Efficienza', filters: true, panels: () => [w('eCache', 'Cache', 'line', 'cacheHit', 'time', { span: 4 }), w('eCtx', 'Contesto medio', 'line', 'ctxAvg', 'time', { span: 4 }), w('eTh', 'Ragionamento', 'line', 'thShare', 'time', { span: 4 }), w('eBucket', 'Valore per dimensione del contesto', 'bars', 'cost', 'ctx', { span: 4 }), w('eHour', 'Cache per ora', 'bars', 'cacheHit', 'hour', { span: 4 }), w('eEff', 'Sforzo e modelli', 'matrix', 'cost', 'effort', { span: 4, by2: 'model' })] },
      simula: { title: 'Simula', filters: true, panels: () => [P.simulator, P.guide] }
    } },
    spesa: { title: 'Spesa', icon: I.spesa, tabs: {
      valore: { title: 'Valore', filters: true, panels: () => [P.spend, P.cumul, w('spCh', 'Per canale', 'bars', 'cost', 'time', { by2: 'surface' }), w('spTop', 'Giorni più cari', 'hbars', 'cost', 'day', { limit: 8 })] },
      periodi: { title: 'Periodi', panels: () => [P.billing, w('spPc', 'Periodi Claude', 'bars', 'cost', 'period', { period: 'tutto', filters: { src: ['claude'] } }), w('spPx', 'Periodi ChatGPT', 'bars', 'cost', 'period', { period: 'tutto', filters: { src: ['chatgpt'] } })] }
    } },
    dashboard: { title: 'Le mie dashboard', icon: I.dashboard, custom: 'dashboards' },
    impostazioni: { title: 'Impostazioni', icon: I.impostazioni, custom: 'settings', tabs: { aspetto: { title: 'Aspetto' }, fonti: { title: 'Fonti' }, abbonamenti: { title: 'Abbonamenti' }, aree: { title: 'Aree' }, routine: { title: 'Routine' }, prezzi: { title: 'Prezzi' }, avvisi: { title: 'Avvisi' }, dati: { title: 'Dati' } } }
  };
  A.tabKey = () => { const s = A.SECTIONS[A.R.parts[0]]; if (!s || !s.tabs) return null; return Object.hasOwn(s.tabs, A.R.parts[1] || '') ? A.R.parts[1] : Object.keys(s.tabs)[0]; };
  A.tabDef = () => { const s = A.SECTIONS[A.R.parts[0]]; return (s && s.tabs && s.tabs[A.tabKey()]) || {}; };
  A.w = w;
})();
