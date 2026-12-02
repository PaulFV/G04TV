/* ============================================================
   G04TV — Zustand und Speicherung

   Anders als GoFit kennt G04TV keine Benutzer und keine
   Einwilligungsstufen: die Playlisten sind der Zweck der App und
   werden deshalb immer gespeichert - auf dem Geraet, nirgends
   sonst. Es gibt kein Konto, keinen Server, keine Anmeldung.

   Was wohin kommt:
     localStorage  Kopfdaten der Playlisten, Einzelsender,
                   Favoriten, Verlauf, Einstellungen
     IndexedDB     die Senderlisten selbst (siehe db.js)

   Geloescht wird alles ueber Einstellungen - Daten verwalten.
   ============================================================ */
(function (G) {
  'use strict';

  var KEY = 'g04tv.v1';

  /**
   * Unter diesem Schluessel lag alles, bevor die App umbenannt wurde. Er
   * wird beim ersten Start einmal uebernommen und dann entfernt; die
   * Stelle darf verschwinden, sobald die App auf allen Geraeten einmal
   * gelaufen ist.
   */
  var KEY_ALT = 'gotv.v1';

  var listeners = [];
  var storageOk = true;

  /** Wie viele Sender der Verlauf behaelt. */
  var MAX_RECENT = 24;

  /* ---------- Ausgangszustand ---------- */
  function blank() {
    return {
      version: G.VERSION,
      createdAt: new Date().toISOString(),
      onboarded: false,

      /**
       * Die gemerkten Playlisten. Ein Eintrag:
       *   id        eigene Kennung
       *   name      Anzeigename
       *   kind      'url' | 'file' | 'text' | 'xtream'
       *   source    Adresse (url/xtream) oder Dateiname (file/text)
       *   note      freier Hinweis
       *   count     Anzahl Sender beim letzten Laden
       *   updatedAt wann zuletzt geladen
       *   error     letzte Fehlermeldung, falls das Laden misslang
       */
      playlists: [],

      /** Kennung der gerade geoeffneten Playlist. */
      activeId: null,

      /** Einzeln eingetragene Sender - ohne Umweg ueber eine Playlist. */
      channels: [],

      /** Die mit dem Stern markierten Sender. */
      favorites: [],

      /** Zuletzt gesehen - neueste zuerst. */
      recent: [],

      /** Der zuletzt gespielte Sender, fuer "weitersehen". */
      last: null,

      settings: {
        language: 'de',
        theme: 'dark',           // 'dark' | 'light'
        volume: 80,
        muted: false,
        autoplay: true,          // beim Antippen sofort abspielen
        resume: false,           // beim Start den letzten Sender laden
        reduceMotion: false,
        bufferMin: 1,            // Vorrat, den der Abspieler höchstens vorhält (1-12 Minuten)
        showTabbar: true,        // untere Leiste auf dem Handy
        confirmExternal: true,   // vor dem Oeffnen in einer anderen App fragen
        keepAwake: true,         // Bildschirm anlassen, solange ein Sender läuft
        epgOn: true,             // Programmführer anzeigen
        epgUrls: '',             // eigene Programm-Adressen (XMLTV), eine pro Zeile
        sportOn: false,          // Sport-Hinweise (Fußball, Boxen, Formel 1)
        sportFootball: true, sportBoxing: true, sportF1: true,
        sportUcl: true, sportUel: true, sportUecl: true, sportDfb: true, sportNat: true,
        sportTour: true,         // EM, WM und andere Turniere
        sportBl: false, sportLl: false, sportPl: false, sportSa: false,   // Ligen: nur Topspiele
        sportF1Q: true, sportF1S: true, sportF1R: true,                   // Qualifying, Sprint, Rennen
        sportBoxTitle: true, sportBoxAll: false,                          // Titelkämpfe / alle Boxabende
        sportOwn: '',            // eigene Stichworte (Vereine), zählen als Topspiel
        sportMorningOn: true, sportMorning: '08:00',   // Überblick am Morgen
        sportLead: 30,           // Erinnerung vor Beginn in Minuten, 0 = aus
        hiddenGroups: {},        // ausgeblendete Kategorien: { playlistId: [Name, …] }
        proxyOn: false,
        proxy: '',               // eigener Vermittler, z. B. https://…/?url={url}
        proxyStreams: false,     // auch die Streams über den Vermittler holen
        autoRefreshDays: 0       // 0 = nie von selbst neu laden
      }
    };
  }

  var state = blank();

  /* ---------- Persistenz ---------- */
  function readRaw(key) {
    try { return localStorage.getItem(key); }
    catch (e) { storageOk = false; return null; }
  }
  function writeRaw(key, val) {
    try { localStorage.setItem(key, val); return true; }
    catch (e) { storageOk = false; return false; }
  }
  function removeRaw(key) {
    try { localStorage.removeItem(key); } catch (e) { /* egal */ }
  }

  function save() {
    writeRaw(KEY, JSON.stringify({
      version: state.version,
      createdAt: state.createdAt,
      onboarded: state.onboarded,
      playlists: state.playlists,
      activeId: state.activeId,
      channels: state.channels,
      favorites: state.favorites,
      recent: state.recent,
      last: state.last,
      settings: state.settings
    }));
  }

  function load() {
    var raw = readRaw(KEY);

    // Was noch unter dem alten Namen liegt, wird einmal uebernommen - sonst
    // waeren Playlisten und Favoriten nach der Umbenennung scheinbar weg.
    // Beide Namen wohnen im selben Ursprung, deshalb genuegt das Umhaengen.
    if (!raw) {
      raw = readRaw(KEY_ALT);
      if (raw) {
        writeRaw(KEY, raw);
        removeRaw(KEY_ALT);
      }
    }

    if (!raw) return state;

    try {
      var d = JSON.parse(raw);
      state.createdAt = d.createdAt || state.createdAt;
      state.onboarded = !!d.onboarded;
      state.playlists = Array.isArray(d.playlists) ? d.playlists : [];
      state.activeId = d.activeId || null;
      state.channels = Array.isArray(d.channels) ? d.channels : [];
      state.favorites = Array.isArray(d.favorites) ? d.favorites : [];
      state.recent = Array.isArray(d.recent) ? d.recent : [];
      state.last = d.last || null;
      if (d.settings) Object.assign(state.settings, d.settings);
    } catch (e) {
      G.u.toast('Gespeicherte Daten unlesbar', 'G04TV startet mit einer leeren Ablage.', 'warn');
    }
    return state;
  }

  /* ---------- Aenderungen melden ---------- */
  function emit(reason) {
    listeners.forEach(function (fn) {
      try { fn(state, reason); } catch (e) { console.error(e); }
    });
  }

  function commit(reason) {
    save();
    emit(reason || 'change');
  }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  /* ---------- Playlisten ---------- */
  function playlist(id) {
    return state.playlists.filter(function (p) { return p.id === id; })[0] || null;
  }

  function activePlaylist() {
    return playlist(state.activeId);
  }

  /** Steht diese Quelle schon in der Liste? */
  function knownSource(source) {
    return state.playlists.filter(function (p) { return G.m3u.sameSource(p.source, source); })[0] || null;
  }

  /**
   * Traegt eine Playlist ein. Die Sender kommen getrennt ueber
   * setChannels dazu - erst danach ist der Eintrag vollstaendig.
   */
  function addPlaylist(entry) {
    var item = {
      id: G.u.uid('pl'),
      name: entry.name || G.m3u.nameFromSource(entry.source),
      kind: entry.kind || 'url',
      source: entry.source || '',
      note: entry.note || '',
      count: 0,
      addedAt: new Date().toISOString(),
      updatedAt: null,
      error: ''
    };
    state.playlists.push(item);
    if (!state.activeId) state.activeId = item.id;
    commit('playlists');
    return item;
  }

  /** Legt die Sender einer Playlist ab und schreibt die Kopfdaten fort. */
  async function setChannels(id, channels) {
    var p = playlist(id);
    if (!p) return false;

    var stored = await G.db.put(id, channels);

    p.count = channels.length;
    p.updatedAt = new Date().toISOString();
    p.error = '';
    p.volatile = !stored;   // nur im Arbeitsspeicher gelandet
    commit('playlists');
    return stored;
  }

  function getChannels(id) {
    return G.db.get(id);
  }

  function setPlaylistError(id, message) {
    var p = playlist(id);
    if (!p) return;
    p.error = String(message || '');
    commit('playlists');
  }

  function renamePlaylist(id, name) {
    var p = playlist(id);
    if (!p) return;
    p.name = String(name || '').trim() || p.name;
    commit('playlists');
  }

  /**
   * Löscht eine Playlist - samt ihrer Favoriten und Verlaufseinträge,
   * damit keine toten Sender zurückbleiben. Gibt zurück, wie viele
   * Favoriten dabei entfernt wurden.
   */
  async function removePlaylist(id) {
    // Sender der Liste merken, bevor sie weg ist: so werden auch Favoriten
    // ohne (oder mit veralteter) Listen-Zuordnung erkannt.
    var urls = {};
    try {
      var list = G.library ? await G.library.channelsOf(id) : [];
      (list || []).forEach(function (c) { var k = favKey(c.url); if (k) urls[k] = true; });
    } catch (e) { /* ohne Senderliste nur nach Zuordnung */ }

    state.playlists = state.playlists.filter(function (p) { return p.id !== id; });
    if (state.activeId === id) state.activeId = state.playlists.length ? state.playlists[0].id : null;

    var ids = state.playlists.map(function (p) { return p.id; });
    function gone(c) {
      if (!c) return false;
      if (c.pl === id) return true;
      var known = c.pl && ids.indexOf(c.pl) >= 0;
      return !known && !!urls[favKey(c.url)];
    }
    var before = state.favorites.length;
    state.favorites = state.favorites.filter(function (f) { return !gone(f); });
    var removed = before - state.favorites.length;
    state.recent = state.recent.filter(function (r) { return !gone(r); });
    if (gone(state.last)) state.last = null;

    await G.db.del(id);
    commit('playlists');
    if (removed) commit('favorites');
    commit('recent');
    return removed;
  }

  function favKey(url) { return String(url || '').trim().toLowerCase(); }

  /** Wie viele Favoriten stammen aus dieser Playlist (nur nach Zuordnung). */
  function favoritesOf(id) {
    return state.favorites.filter(function (f) { return f.pl === id; }).length;
  }

  function setActive(id) {
    if (state.activeId === id) return;
    state.activeId = id;
    commit('active');
  }

  /* ---------- Favoriten ---------- */
  function isFavorite(url) {
    return state.favorites.some(function (f) { return G.m3u.sameSource(f.url, url); });
  }

  /**
   * Setzt oder loescht den Stern. Gibt zurueck, ob der Sender danach
   * markiert ist.
   */
  function toggleFavorite(channel) {
    if (!channel || !channel.url) return false;

    if (isFavorite(channel.url)) {
      state.favorites = state.favorites.filter(function (f) { return !G.m3u.sameSource(f.url, channel.url); });
      commit('favorites');
      return false;
    }

    state.favorites.push({
      name: channel.name || G.m3u.nameFromSource(channel.url),
      url: channel.url,
      group: channel.group || '',
      logo: channel.logo || '',
      pl: channel.pl || '',
      tvgId: channel.tvgId || '',
      addedAt: new Date().toISOString()
    });
    commit('favorites');
    return true;
  }

  /** Mehrere Favoriten auf einmal eintragen (Import). Gibt zurück, wie viele neu waren. */
  function addFavorites(list) {
    var added = 0;
    list.forEach(function (c) {
      if (!c || !c.url || isFavorite(c.url)) return;
      state.favorites.push({
        name: c.name || G.m3u.nameFromSource(c.url),
        url: c.url,
        group: c.group || '',
        logo: c.logo || '',
        pl: '',
        addedAt: new Date().toISOString()
      });
      added++;
    });
    if (added) commit('favorites');
    return added;
  }

  /** Verschiebt einen Favoriten in der eigenen Reihenfolge. */
  function moveFavorite(url, delta) {
    var i = state.favorites.findIndex(function (f) { return G.m3u.sameSource(f.url, url); });
    if (i < 0) return;
    var j = G.u.clamp(i + delta, 0, state.favorites.length - 1);
    if (i === j) return;
    var item = state.favorites.splice(i, 1)[0];
    state.favorites.splice(j, 0, item);
    commit('favorites');
  }

  /* ---------- Verlauf ---------- */
  function pushRecent(channel) {
    if (!channel || !channel.url) return;

    var item = {
      name: channel.name || '',
      url: channel.url,
      group: channel.group || '',
      logo: channel.logo || '',
      pl: channel.pl || '',
      tvgId: channel.tvgId || '',
      at: new Date().toISOString()
    };

    state.recent = [item].concat(
      state.recent.filter(function (r) { return !G.m3u.sameSource(r.url, item.url); })
    ).slice(0, MAX_RECENT);

    state.last = item;
    commit('recent');
  }

  /** Entfernt mehrere Favoriten auf einmal (Liste von Adressen). */
  function removeFavorites(urls) {
    if (!urls || !urls.length) return 0;
    var before = state.favorites.length;
    state.favorites = state.favorites.filter(function (f) {
      return !urls.some(function (u) { return G.m3u.sameSource(f.url, u); });
    });
    if (state.favorites.length !== before) commit('favorites');
    return before - state.favorites.length;
  }

  function clearRecent() {
    state.recent = [];
    state.last = null;
    commit('recent');
  }

  /* ---------- Einstellungen ---------- */
  function setSetting(key, value) {
    if (!(key in state.settings)) return;
    state.settings[key] = value;
    commit('settings');
  }

  /* ---------- Ausgeblendete Kategorien (je Playlist) ---------- */
  function hiddenGroups(plId) {
    var m = state.settings.hiddenGroups;
    return (m && plId && Array.isArray(m[plId])) ? m[plId] : [];
  }
  function groupHidden(plId, group) {
    return hiddenGroups(plId).indexOf(group || '') >= 0;
  }
  function setGroupHidden(plId, group, hide) {
    if (!plId) return;
    var m = state.settings.hiddenGroups = Object.assign({}, state.settings.hiddenGroups || {});
    var list = (m[plId] || []).filter(function (g) { return g !== (group || ''); });
    if (hide) list.push(group || '');
    if (list.length) m[plId] = list; else delete m[plId];
    commit('settings');
  }
  function showAllGroups(plId) {
    var m = state.settings.hiddenGroups = Object.assign({}, state.settings.hiddenGroups || {});
    delete m[plId];
    commit('settings');
  }

  /** Der Vermittler, wenn einer eingeschaltet ist - sonst leer. */
  function proxy() {
    return state.settings.proxyOn ? String(state.settings.proxy || '').trim() : '';
  }

  /**
   * Baut die Adresse, unter der eine Quelle ueber den Vermittler laeuft.
   * Der Platzhalter <c>{url}</c> wird ersetzt; fehlt er, wird die Adresse
   * hinten angehaengt. Ohne Vermittler kommt die Adresse unveraendert zurueck.
   */
  function viaProxy(url) {
    var p = proxy();
    var text = String(url || '').trim();
    if (!p || !text) return text;

    return p.indexOf('{url}') >= 0
      ? p.replace('{url}', encodeURIComponent(text))
      : p + encodeURIComponent(text);
  }

  /**
   * Dasselbe fuer einen Stream - aber nur, wenn das ausdruecklich
   * eingeschaltet ist. Die Playlist einmal zu holen ist harmlos; jeden
   * Sender ueber den Vermittler zu spielen, schickt die gesamte Bandbreite
   * ueber ihn.
   */
  function streamViaProxy(url) {
    return state.settings.proxyStreams ? viaProxy(url) : String(url || '').trim();
  }

  /* ---------- Sicherung ---------- */
  function exportAll(withSecrets) {
    var lists = state.playlists.map(function (p) {
      var copy = Object.assign({}, p);
      // Ein Xtream-Zugang traegt das Kennwort in der Adresse. Wer die
      // Sicherung weitergibt, gibt sonst seinen Zugang mit.
      if (!withSecrets && G.xtream.hasSecret(copy.source)) copy.source = G.xtream.masked(copy.source);
      return copy;
    });

    return JSON.stringify({
      app: 'G04TV',
      version: state.version,
      exportedAt: new Date().toISOString(),
      containsSecrets: !!withSecrets,
      playlists: lists,
      channels: state.channels,
      favorites: state.favorites,
      recent: state.recent,
      settings: state.settings
    }, null, 2);
  }

  /**
   * Liest eine Sicherung ein. Die Senderlisten selbst stehen nicht darin -
   * sie werden beim naechsten Aktualisieren wieder geholt.
   */
  function importAll(json) {
    var d = JSON.parse(json);
    if (!d || d.app !== 'G04TV') throw new Error('Keine G04TV-Sicherung.');

    if (Array.isArray(d.playlists)) {
      d.playlists.forEach(function (p) {
        if (!p || !p.source) return;
        if (String(p.source).indexOf('••••') >= 0) return;      // Kennwort war entfernt
        if (knownSource(p.source)) return;
        state.playlists.push({
          id: G.u.uid('pl'),
          name: p.name || G.m3u.nameFromSource(p.source),
          kind: p.kind || 'url',
          source: p.source,
          note: p.note || '',
          count: 0,
          addedAt: new Date().toISOString(),
          updatedAt: null,
          error: ''
        });
      });
    }

    if (Array.isArray(d.channels)) {
      d.channels.forEach(function (c) { if (c && c.url) addChannelQuiet(c); });
    }
    if (Array.isArray(d.favorites)) {
      d.favorites.forEach(function (f) {
        if (f && /^https?:\/\//i.test(String(f.url || '')) && !isFavorite(f.url)) state.favorites.push(f);
      });
    }
    if (d.settings) {
      Object.assign(state.settings, d.settings);
      if (G.i18n) G.i18n.useState(state.settings);
    }

    if (!state.activeId && state.playlists.length) state.activeId = state.playlists[0].id;
    state.onboarded = true;
    commit('import');
  }

  function addChannelQuiet(c) {
    if (state.channels.some(function (x) { return G.m3u.sameSource(x.url, c.url); })) return;
    state.channels.push({
      name: c.name || G.m3u.nameFromSource(c.url),
      url: c.url,
      group: c.group || 'Eigene Sender',
      logo: c.logo || '',
      addedAt: c.addedAt || new Date().toISOString()
    });
  }

  async function wipe() {
    removeRaw(KEY);
    await G.db.clear();
    state = blank();
    emit('wipe');
  }

  /** Nimmt Senderlisten heraus, zu denen es keine Playlist mehr gibt. */
  async function tidy() {
    var known = state.playlists.map(function (p) { return p.id; });
    var stored = await G.db.keys();
    await Promise.all(stored
      .filter(function (id) { return known.indexOf(id) < 0 && String(id).indexOf('__') !== 0; })
      .map(function (id) { return G.db.del(id); }));
  }

  G.store = {
    get state() { return state; },
    blank: blank,
    load: load,
    save: save,
    commit: commit,
    subscribe: subscribe,

    playlist: playlist,
    activePlaylist: activePlaylist,
    knownSource: knownSource,
    addPlaylist: addPlaylist,
    setChannels: setChannels,
    getChannels: getChannels,
    setPlaylistError: setPlaylistError,
    renamePlaylist: renamePlaylist,
    removePlaylist: removePlaylist,
    setActive: setActive,

    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    moveFavorite: moveFavorite,
    addFavorites: addFavorites,

    pushRecent: pushRecent,
    clearRecent: clearRecent,
    removeFavorites: removeFavorites,
    favoritesOf: favoritesOf,

    setSetting: setSetting,
    hiddenGroups: hiddenGroups, groupHidden: groupHidden, setGroupHidden: setGroupHidden, showAllGroups: showAllGroups,
    proxy: proxy,
    viaProxy: viaProxy,
    streamViaProxy: streamViaProxy,

    exportAll: exportAll,
    importAll: importAll,
    wipe: wipe,
    tidy: tidy,

    get storageOk() { return storageOk; }
  };
})(G04TV);
