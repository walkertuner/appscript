Map.prototype.filter = function(predicate) {
  return Array.from(this.values()).filter(predicate);
};
Map.prototype.find = function(predicate) {
  for (const value of this.values()) {
    if (predicate(value)) return value;
  }
  return undefined;
};

function completeAddress(partialAddress) {
  const base = 'https://maps.googleapis.com/maps/api/geocode/json';
  const url = `${base}?address=${encodeURIComponent(partialAddress)}&key=${Railsback.geocodingAPIKey}`;

  const response = UrlFetchApp.fetch(url);
  const json = JSON.parse(response.getContentText());

  if (json.status === 'OK' && json.results.length > 0) {
    const result = json.results[0];
    return result.formatted_address;
  } else {
    throw new Error(`Geocoding failed: ${json.status}`);
  }
}

function deleteTrigger(e) {
  const thisTriggerId = e?.triggerUid;
  if (thisTriggerId) {
    const triggers = ScriptApp.getProjectTriggers();
    for (const t of triggers) {
      if (t.getUniqueId?.() === thisTriggerId) {
        ScriptApp.deleteTrigger(t);
        break;
      }
    }
  }
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatEventLabel(event) {
  const start = new Date(event.start);
  return event.summary + " ("+formatEventDate(start)+")";
};

function formatEventDate(date) {
  return date.toLocaleString('en-US', {
    weekday: 'short',    // Thu
    month: 'short',      // Oct
    day: 'numeric',      // 7
    hour: 'numeric',     // 2
    minute: '2-digit',   // 2:00
    hour12: true         // pm
  }).replace(':00', ''); // Optional: remove :00 if you prefer just "2pm"
}

function formatThreadLabel(thread) {
  const date = thread.getLastMessageDate();
  const subject = thread.getFirstMessageSubject();
  return formatThreadDate(date) + ' (' + (subject || 'No subject') + ')';
};

function formatThreadDate(date) {
  return date.toLocaleDateString('en-US', {
    weekday: 'short', // "Thu"
    month: 'short',   // "Oct"
    day: 'numeric'    // "7"
  });
}

function generateShortHexId() {
  const rand = Math.floor(Math.random() * 0xFFFFFFFF);  // 32-bit max
  return rand.toString(16).padStart(8, '0').toLowerCase();
}

function getFunctionFromPath(path, root = this) {
  return path.split('.').reduce((obj, prop) => obj?.[prop], root);
}

function getEventUrl(eventId) {
  // Combine and base64-encode
  const raw = `${eventId} ${Railsback.calendarId}`;
  let encoded = Utilities.base64EncodeWebSafe(raw).replace(/=+$/, ''); // strip padding
  const user = Session.getEffectiveUser().getEmail();
  const htmlLink = `https://calendar.google.com/calendar/u/${user}/event?eid=${encoded}`;
  return htmlLink;
}

function getThreadURL(threadId) {
  const user = Session.getEffectiveUser().getEmail();
  return `https://mail.google.com/mail/u/${user}/#all/${threadId}`;
}

function gmailContactQuery(event) {
  const title = event.summary.trim(); // e.g. "Jane Doe" or "Doe, Jane"
  const nameParts = title.split(/\s+/);

  if (nameParts.length !== 2) {
    return `from:"${title}`;
  }

  const [first, last] = nameParts;

  const normal = `${first} ${last}`;
  const reversed = `${last}, ${first}`;

  // Build Gmail search query for both name formats
  const query = `from:"${normal}" OR from:"${reversed}"`;

  return query;
}

function getScriptProperties() {
  return PropertiesService.getScriptProperties().getProperties();
}

function listSheets() {
  const sheetId = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  if (!sheetId) return { error: "No SHEET_ID property" };
  const ss = SpreadsheetApp.openById(sheetId);
  return ss.getSheets().map(s => ({
    name: s.getName(),
    rows: s.getLastRow(),
    cols: s.getLastColumn(),
  }));
}

function readSheet(name) {
  const sheetId = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  const ss = SpreadsheetApp.openById(sheetId);
  const sheet = ss.getSheetByName(name);
  if (!sheet) return { error: "Sheet not found: " + name };
  return sheet.getDataRange().getValues().map(row =>
    row.map(cell => cell instanceof Date ? cell.toISOString() : cell)
  );
}

function setScriptProperties(props) {
  PropertiesService.getScriptProperties().setProperties(props);
  return PropertiesService.getScriptProperties().getProperties();
}
