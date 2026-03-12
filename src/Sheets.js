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
  const invoice = Railsback.Database().invoices.get(e.parameters.invoice);
  const convexId = invoice?._convexId || e.parameters.invoice;
  const url = `${Railsback.siteUrl}/invoices/${convexId}`;
  return Railsback.getUrlActionResponse(e, url);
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

