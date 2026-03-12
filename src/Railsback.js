Railsback = (function() {
  let app = {};

  // Fetch from script properties
  app.appName = "Railsback";
  app.iconUrl = PropertiesService.getScriptProperties().getProperty("ICON_URL");
  app.calendarId = PropertiesService.getScriptProperties().getProperty("CALENDAR_ID");
  app.geocodingAPIKey = PropertiesService.getScriptProperties().getProperty("GEOCODING_API_KEY");
  app.voiceEmail = PropertiesService.getScriptProperties().getProperty("VOICE_EMAIL");
  app.voiceAppId = PropertiesService.getScriptProperties().getProperty("VOICE_APP_ID");
  app.convexUrl = PropertiesService.getScriptProperties().getProperty("CONVEX_SITE_URL");
  app.siteUrl = PropertiesService.getScriptProperties().getProperty("SITE_URL");

  return app;
})();


/**
 * Railsback.Database — Convex-backed replacement for the old Sheets DB.
 *
 * Returns the same Map-based interface:
 *   db.contacts.get(appsheetId)
 *   db.events.filter(predicate)
 *   db.events.save(row)
 *   db.invoices.add(row)
 *   db.invoices.delete(key)
 *   etc.
 *
 * Records are keyed by appsheetId (the old Sheets hex ID / Calendar event ID).
 * Foreign key fields use appsheetId values (e.g. row.contact = "bdcf74e8").
 * Write operations translate back to Convex _id references via the HTTP API.
 */
Railsback.Database = (function() {
  let _db = null;

  // ── Convex HTTP helpers ─────────────────────────────────────────────────

  function convexGet(path) {
    const url = Railsback.convexUrl + path;
    const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    return JSON.parse(response.getContentText());
  }

  function convexPost(path, payload) {
    const url = Railsback.convexUrl + path;
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    return JSON.parse(response.getContentText());
  }

  // ── ID translation ──────────────────────────────────────────────────────
  // Convex uses _id for foreign keys; the addon uses appsheetId.
  // We build bidirectional maps: convexId ↔ appsheetId

  let _convexToAppsheet = {};  // { tableName: { convexId: appsheetId } }
  let _appsheetToConvex = {};  // { tableName: { appsheetId: convexId } }

  function registerIds(tableName, records) {
    _convexToAppsheet[tableName] = {};
    _appsheetToConvex[tableName] = {};
    for (const rec of records) {
      const key = rec.appsheetId || rec._id; // fall back to _id if no appsheetId
      _convexToAppsheet[tableName][rec._id] = key;
      _appsheetToConvex[tableName][key] = rec._id;
    }
  }

  function toAppsheet(tableName, convexId) {
    if (!convexId) return '';
    return (_convexToAppsheet[tableName] || {})[convexId] || '';
  }

  function toConvex(tableName, appsheetId) {
    if (!appsheetId) return undefined;
    return (_appsheetToConvex[tableName] || {})[appsheetId] || undefined;
  }

  // ── Field mapping: Convex record → addon row ────────────────────────────
  // Translates Convex ID references to appsheetId values and renames fields

  const FK_FIELDS = {
    contactId:      'contacts',
    locationId:     'locations',
    organizationId: 'organizations',
    invoiceId:      'invoices',
    instrumentId:   'instruments',
    rateId:         'rates',
    eventId:        'events',
  };

  // Convex field name → addon field name (when different from just stripping "Id")
  const FK_ALIASES = {
    rateId: 'service',
  };

  function convexToRow(record) {
    const row = {};
    for (const [key, value] of Object.entries(record)) {
      if (key === '_id' || key === '_creationTime') continue;
      if (key === 'appsheetId') {
        row.id = value || record._id;
        continue;
      }
      if (FK_FIELDS[key]) {
        const fieldName = FK_ALIASES[key] || key.replace(/Id$/, '');
        row[fieldName] = toAppsheet(FK_FIELDS[key], value);
        continue;
      }
      // Boolean → string for backward compat (old Sheets stored "true"/"false")
      if (typeof value === 'boolean') {
        row[key] = String(value);
      } else {
        row[key] = value != null ? String(value) : '';
      }
    }
    // If no appsheetId field existed, use Convex _id as the row id
    if (!row.id) row.id = record._id;
    // Store Convex _id for write-back
    row._convexId = record._id;
    return row;
  }

  // ── Build a Map with addon-compatible methods ───────────────────────────

  function createTableMap(tableName, records) {
    registerIds(tableName, records);

    const map = new Map();
    for (const rec of records) {
      const row = convexToRow(rec);
      if (row.id) map.set(row.id, row);
    }

    // ── add(row) → insert into Convex, return row with id ──
    map.add = (row) => {
      if (tableName === 'invoices') {
        const result = convexPost('/api/addon/invoices/create', {
          date: row.date instanceof Date ? row.date.toISOString() : String(row.date || ''),
          contactId: toConvex('contacts', row.contact),
          complete: row.complete === true || row.complete === 'true',
        });
        row.id = result.id; // Convex _id becomes the key
        row._convexId = result.id;
        // Register in ID maps so FK lookups work
        _convexToAppsheet['invoices'] = _convexToAppsheet['invoices'] || {};
        _appsheetToConvex['invoices'] = _appsheetToConvex['invoices'] || {};
        _convexToAppsheet['invoices'][result.id] = result.id;
        _appsheetToConvex['invoices'][result.id] = result.id;
        map.set(row.id, row);
      }
      return row;
    };

    // ── save(row) → upsert into Convex ──
    map.save = (row) => {
      const key = row.id || row[tableName === 'events' ? 'id' : 'id'];

      if (tableName === 'contacts') {
        const result = convexPost('/api/addon/contacts/upsert', {
          id: row._convexId || undefined,
          name: row.name || '',
          email: row.email || undefined,
          phone: row.phone || undefined,
          organizationId: toConvex('organizations', row.organization),
          locationId: toConvex('locations', row.location),
        });
        if (!row.id) row.id = key || result.id;
        row._convexId = result.id;
      } else if (tableName === 'events') {
        const result = convexPost('/api/addon/events/upsert', {
          appsheetId: key || '',
          thread: row.thread || undefined,
          contactId: toConvex('contacts', row.contact),
          locationId: toConvex('locations', row.location),
          start: row.start || '',
          summary: row.summary || '',
          complete: row.complete === true || row.complete === 'true',
          invoiceId: toConvex('invoices', row.invoice) || row.invoice || undefined,
        });
        if (!row.id) row.id = key || result.id;
        row._convexId = result.id;
      }

      if (row.id) map.set(row.id, row);
    };

    // ── update(row) → same as save ──
    map.update = (row) => map.save(row);

    // ── delete(key) → remove from Convex ──
    map.delete = (key) => {
      const row = map.get(key);
      if (!row) return false;

      if (tableName === 'invoices') {
        const convexId = row._convexId || toConvex('invoices', key);
        if (convexId) {
          convexPost('/api/addon/invoices/delete', { id: convexId });
        }
      }

      Map.prototype.delete.call(map, key);
      return true;
    };

    return map;
  }

  // ── Load all tables from Convex ─────────────────────────────────────────

  function init() {
    const tables = convexGet('/api/addon/tables');
    const db = {};

    // Order matters: register parent tables first for FK translation
    const tableOrder = ['organizations', 'locations', 'contacts', 'instruments', 'rates', 'invoices', 'events', 'services'];

    for (const name of tableOrder) {
      if (tables[name]) {
        db[name] = createTableMap(name, tables[name]);
      }
    }

    Logger.log('Loaded DB from Convex');
    return db;
  }

  // ── Accessor (cached in memory for duration of script execution) ────────

  function accessor() {
    if (_db) return _db;

    // Try Apps Script CacheService for cross-invocation caching
    const cache = CacheService.getScriptCache();
    const cached = cache.get(Railsback.appName + ':convex_db');

    if (cached) {
      try {
        const tables = JSON.parse(cached);
        _db = {};
        const tableOrder = ['organizations', 'locations', 'contacts', 'instruments', 'rates', 'invoices', 'events', 'services'];
        for (const name of tableOrder) {
          if (tables[name]) {
            // Re-register IDs and build Maps from cached data
            registerIds(name, tables[name]);
            _db[name] = createTableMap(name, tables[name]);
          }
        }
        Logger.log('Loaded DB from Cache');
        return _db;
      } catch (e) {
        Logger.log('Cache parse error, falling back to Convex: ' + e.message);
      }
    }

    _db = init();

    // Cache the raw Convex response for 6 hours
    try {
      const raw = convexGet('/api/addon/tables');
      cache.put(Railsback.appName + ':convex_db', JSON.stringify(raw), 21600);
    } catch (e) {
      Logger.log('Failed to cache DB: ' + e.message);
    }

    return _db;
  }

  accessor.Refresh = function() {
    _db = null;
    CacheService.getScriptCache().remove(Railsback.appName + ':convex_db');
    _db = init();
    try {
      const raw = convexGet('/api/addon/tables');
      CacheService.getScriptCache().put(Railsback.appName + ':convex_db', JSON.stringify(raw), 21600);
    } catch (e) {
      Logger.log('Failed to cache DB: ' + e.message);
    }
  };

  return accessor;
})();

Railsback.detectHost = function(e) {
  return e?.calendar ? 'calendar' : e?.gmail ? 'gmail' : e?.sheets ? 'sheets' : 'addon';
};

// Save some state, open a link, and reload the add-on when the link closes.
Railsback.getUrlActionResponse = function(e, url) {
  const state = Railsback.State.mergeTransient(e);
  const key = Railsback.State.storageKey(e);
  PropertiesService.getUserProperties().setProperty(key, JSON.stringify(state));

  const openLink = CardService.newOpenLink()
    .setUrl(url)
    .setOnClose(CardService.OnClose.RELOAD);

  return CardService.newActionResponseBuilder()
    .setOpenLink(openLink)
    .build();
};

Railsback.State = {};

Railsback.State.storageKey = function(e) {
  return `railsback:lastState:${Railsback.detectHost(e)}`;
};

Railsback.State.fromHost = function(e) {
  const host = Railsback.detectHost(e);
  const out = {};
  if (host === 'calendar') {
    try {
      const calendarId = e.calendar.calendarId;
      const eventId = e.calendar.id.replace(/@google\.com$/, '');
      out.calendarId = calendarId;
      out.event = eventId;

      const event = Calendar.Events.get(calendarId, eventId);
      out.complete = event.extendedProperties?.shared?.complete === 'true' ? 'true' : 'false';
      out.thread = event.extendedProperties?.shared?.thread || null;
      out.contact = event.extendedProperties?.shared?.contact || null;
      out.start = event.start.dateTime;
    } catch (_) { /* ignore */ }
  }
  if (host === 'gmail') {
    try {
      out.thread = GmailApp.getMessageById(e.gmail.messageId).getThread().getId();
    } catch (_) { /* ignore */ }
  }

  return Object.fromEntries(Object.entries(out).filter(([, v]) => v != null));
};

Railsback.State.mergeTransient = function(e) {
  return Object.assign({}, e.parameters || {}, e.formInput || {});
};

Railsback.State.hydrate = function(e, includeSaved) {
  const transient = Railsback.State.mergeTransient(e);
  const live      = Railsback.State.fromHost(e);

  let saved = {};
  if (includeSaved) {
    const key   = Railsback.State.storageKey(e);
    const props = PropertiesService.getUserProperties();
    saved = JSON.parse(props.getProperty(key) || '{}');
    props.deleteProperty(key);
  }

  const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([,v]) => v != null));

  return {
    ...clean(saved),
    ...clean(live),
    formInput: { ...(saved.formInput || {}), ...(e.formInput || {}) },
  };
};
