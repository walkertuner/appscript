Railsback.Threads = {};

Railsback.Threads.contactProvider = function(ctx) {
  const thread = GmailApp.getMessageById(ctx.e.gmail.messageId).getThread();
  const messages = thread.getMessages();
  let candidates = {};

  for (const message of messages) {
    const [name, email] = message.getFrom().split("<").map(str => str.replace(">", "").trim());
    let contact = {name, email};
    if (email == Railsback.voiceEmail) {
      let subject = message.getSubject();

      // Try to match something like (555) 123-4567
      let match = subject.match(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
      contact.phone = match[0] || null;
      contact.email = null;
      Object.assign(contact, Railsback.Database().contacts.find(c => c.phone == contact.phone));
      candidates[`${contact.email}${contact.phone}`] = contact;
    }
    else if (contact.email != Session.getActiveUser().getEmail()) {
      Object.assign(contact, Railsback.Database().contacts.find(c => c.email == contact.email));
      candidates[`${contact.email}${contact.phone}`] = contact;
    }
  }

  candidates = Object.values(candidates);

  return { candidates, preselect: candidates[0] };
}

Railsback.Threads.eventProvider = function(ctx) {
  const thread = GmailApp.getMessageById(ctx.e.gmail.messageId).getThread();
  const threadId = thread.getId();
  
  // create event selector
  const candidates = ctx.db.events.filter(event => event.thread === threadId && !event.invoice);
  return { candidates, preselect: candidates[0] };
}

Railsback.Threads.scheduleEvent = function(e) {
  const resource = Railsback.Events.createEventResource(e);

  // Create the event
  const event = Calendar.Events.insert(resource, Railsback.calendarId);

  const events_row = {
    id: event.id,
    contact: event.extendedProperties.shared.contact,
    thread: event.extendedProperties.shared.thread,
    location: event.extendedProperties.shared.location,
    start: event.start.dateTime,
    summary: event.summary,
    complete: 'false'
  };

  Railsback.Database().events.save(events_row);

  // Label the thread
  const label = Railsback.Threads.Labels.scheduled;
  label.addToThread(GmailApp.getThreadById(event.extendedProperties.shared.thread));

  // Open the event
  return Railsback.getUrlActionResponse(e, getEventUrl(event.id));
}

Railsback.Threads.Labels = (function() {
  const labels = {};
  for( const label of ["scheduled","pending"] ) {
    const label_name = `${Railsback.appName}/${label}`;
    labels[label] = GmailApp.getUserLabelByName(label_name) || GmailApp.createLabel(label_name);
  }
  return labels;
})();


Railsback.Threads.updateLabels = function() {
  const now = Date();
  for (const event of Railsback.Database().events.values()) {
    // update scheduled -> pending events
    if ( new Date(event.start) < now ) {
      const thread = GmailApp.getThreadById(event.thread);
      if( thread.getLabels().some(l => Railsback.Threads.Labels.scheduled.getName() === l.getName()) ) {
        Railsback.Threads.Labels.scheduled.removeFromThread(thread);
        Railsback.Threads.Labels.pending.addToThread(thread);
      }
    }
  }
}

Railsback.Threads.attachInvoice = function(e) {

}

Railsback.Threads.buildMimeReply = function(contact, messageId, blob) {
  const boundary = "railsback_boundary";

  let mime =
    `Content-Type: multipart/mixed; boundary="${boundary}"\r\n` +
    `MIME-Version: 1.0\r\n` +
    `to: ${contact.email}\r\n` +
    `In-Reply-To: <${messageId}>\r\n` +
    `References: <${messageId}>\r\n\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: text/plain; charset=UTF-8\r\n\r\n` + 
    `Hi ${contact.name},\n\nHere is your invoice!\r\n`+
    `--${boundary}\r\n` +
    `Content-Type: ${blob.getContentType()}; name="${blob.getName()}"\r\n` +
    `Content-Disposition: attachment; filename="${blob.getName()}"\r\n` +
    "Content-Transfer-Encoding: base64\r\n\r\n" +
    Utilities.base64Encode(blob.getBytes()) + "\r\n\r\n" +

    `--${boundary}--`;

  // Return Base64URL encoded MIME for Gmail API
  return Utilities.base64EncodeWebSafe(mime);
}
