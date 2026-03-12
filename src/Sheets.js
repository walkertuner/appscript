Railsback.Sheets = {};

Railsback.Sheets.eventProvider = function(ctx) {
  // fallback to all events
  const service_events = new Set(ctx.db.services.values().map(e => e.event));

  let candidates = ctx.db.events.filter(e => service_events.has(e.id) && e.complete == 'false' && !e.invoice);

  if(ctx.selection.contact) candidates = candidates.filter(e => e.contact == ctx.selection.contact);

  return { candidates, preselect: candidates[0] };
}

Railsback.Sheets.threadProvider = function(ctx) {
  let candidates = [];
  let invoice = null;
  if (ctx.selection?.invoice) invoice = ctx.db.invoices.get(ctx.selection.invoice);
  console.log(invoice);
  if (invoice) candidates = Railsback.Database().events.filter(e => e.invoice == invoice.id).map(e => e.thread);
  return { candidates, preselect: candidates[0] || null };
}

Railsback.Sheets.generateInvoice = function(e) {
  const db = Railsback.Database();
  const invoiceId = e.parameters.invoice;
  const invoice = db.invoices.get(invoiceId);
  if (!invoice) throw new Error('Invoice not found: ' + invoiceId);

  const billing = Railsback.Contacts.getBillingContact(invoice.contact);
  const location = billing.location ? db.locations.get(billing.location) : null;
  const address = location?.address?.split(', ') || [];

  // Gather events on this invoice
  const events = db.events.filter(ev => ev.invoice === invoiceId);

  // Group services by instrument across all events
  const groups = [];
  for (const event of events) {
    const services = db.services.filter(s => s.event === event.id);
    for (const svc of services) {
      const instrumentId = svc.instrument || 'none';
      let group = groups.find(g => g.instrumentId === instrumentId);
      if (!group) {
        const inst = instrumentId !== 'none' ? db.instruments.get(instrumentId) : null;
        group = { instrumentId, instrument: inst, services: [] };
        groups.push(group);
      }
      group.services.push(svc);
    }
  }

  // Fill the template sheet
  const sheetId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  const ss = SpreadsheetApp.openById(sheetId);
  const sheet = ss.getSheetByName('template');

  // Date (F2)
  sheet.getRange('F2').setValue(new Date(invoice.date));

  // Bill To (A12:A14)
  sheet.getRange('A12').setValue(billing.name || '');
  sheet.getRange('A13').setValue(address[0] || '');
  sheet.getRange('A14').setValue(address.length > 2 ? address.slice(1, -1).join(', ') : (address[1] || ''));

  // Clear old line items (rows 19 through 33, columns A-F but skip F35/F40 formulas)
  sheet.getRange('A19:F33').clearContent();

  // Write instrument groups starting at row 19
  let row = 19;
  for (const group of groups) {
    // Instrument header
    if (group.instrument) {
      const inst = group.instrument;
      const label = `${inst.make} ${inst.model || inst.type}` +
        (inst.serial ? ` (${inst.serial})` : '');
      sheet.getRange(row, 1).setValue(label);
      row++;
    }
    // Service lines
    for (const svc of group.services) {
      const rate = svc.service ? db.rates.get(svc.service) : null;
      const name = rate?.name || 'Service';
      const qty = Number(svc.quantity) || 1;
      const cost = Number(svc.cost) || 0;
      sheet.getRange(row, 1).setValue(name);
      if (svc.notes) sheet.getRange(row, 2).setValue(svc.notes);
      sheet.getRange(row, 5).setValue(qty);
      sheet.getRange(row, 6).setValue(cost);
      row++;
    }
    // Blank separator
    row++;
  }

  // Stay on the current card — just refresh the UI
  return Railsback.UI.onFormChange(e);
}

// Handles invoice completion toggle from Sheets
Railsback.Sheets.toggleCompletion = function(e) {
  const invoiceId = e.parameters.invoice;
  const invoice = Railsback.Database().invoices.get(invoiceId);
  if (!invoice) return Railsback.UI.onFormChange(e);

  const newComplete = invoice.complete == 'true' ? false : true;

  // Patch invoice in Convex
  const url = Railsback.convexUrl + '/api/addon/invoices/patch';
  UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      id: invoice._convexId || invoiceId,
      complete: newComplete,
    }),
    muteHttpExceptions: true,
  });

  // Update local cache
  invoice.complete = String(newComplete);

  return Railsback.UI.onFormChange(e);
}

