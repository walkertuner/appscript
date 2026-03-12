Railsback.buildGmailCard = function(e) {
  const thread = GmailApp.getMessageById(e.gmail.messageId).getThread();
  
  e.contacts = Railsback.getThreadContacts(thread);

  const builder = Railsback.getFormBuilder(e);

  const events_sections = Railsback.getThreadEventsSections(thread);
  for (const section of Object.values(events_sections)) {
    builder.addSection(section);
  }

  return builder.build();
}

Railsback.getThreadEventsSections = function(threads) {
  let summary = false;
  if (!Array.isArray(threads)) {
    threads = threads ? [threads] : [];
  } else {
    summary = true;
  }
  //const hasLabel = (t, label) => t.getLabels().some(l => l.getName() === label.getName());

  const now = new Date();
  const events_sections = {};
  if (threads.length) {
    for (const thread of threads) {
      const query = {q: thread.getId()};
      const events = Calendar.Events.list(Railsback.getCalendarId(),query).items || [];
      if (events.length) {
        for (const event of events) {
          const metadata = Railsback.getEventMetadata(event);
          const openLink = CardService.newOpenLink().setUrl(getEventURL(event));
          let text = formatEventDate(new Date(event.start.dateTime));
          if (summary) text = event.summary+" ("+text+")";
          const eventWidget = CardService.newTextButton()
            .setText(text)
            .setOpenLink(openLink)
            .setTextButtonStyle(CardService.TextButtonStyle.TEXT);
          if (metadata.invoice) {
            events_sections.complete = events_sections.complete || CardService.newCardSection().setHeader("Complete Events");
            events_sections.complete.addWidget(eventWidget);
          } else if ( new Date(event.start.dateTime || event.start.date) > now ) {
            events_sections.scheduled = events_sections.scheduled || CardService.newCardSection().setHeader("Scheduled Events");
            events_sections.scheduled.addWidget(eventWidget);
          } else {
            events_sections.pending = events_sections.pending || CardService.newCardSection().setHeader("Pending Events");
            events_sections.pending.addWidget(eventWidget);
          }
        }
      }
    }
  }
  return events_sections;
}

Railsback.getThreadContacts = function(thread) {
  const messages = thread.getMessages();
  const contacts = {};

  let VOICE = new RegExp(escapeRegex("voice-noreply@google.com") + "|" + escapeRegex("txt.voice.google.com"));

  for (const message of messages) {
    let [name, email] = message.getFrom().split("<").map(str => str.replace(">", "").trim());
    if (!email) [name, email] = [null, name];
    if (email !== Session.getEffectiveUser().getEmail()) {
      contacts[email] = name;
    }
    if(VOICE.test(email)) {
      let subject = message.getSubject();

      // Try to match something like (555) 123-4567
      let match = subject.match(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
      
      if (match) contacts[email] = match[0];
    }
  }

  const emails = new Set(Object.keys(contacts));       // e.g., 'alice@example.com'
  const contactValues = new Set(Object.values(contacts)); // e.g., 'Alice', or '(555) 123-4567'

  // Step 1: Match contacts in DB by email or phone
  const db_contacts = Railsback.Database().contacts.filter(row => emails.has(row.email) || contactValues.has(row.phone) );

  // Step 2: Track which emails and phones are already in DB
  const db_emails = new Set(db_contacts.map(row => row.email));
  const db_phones = new Set(db_contacts.map(row => row.phone));

  // Step 3: Add any thread-derived contact not found in DB by email or phone
  const missing_rows = [];
  let index = 0;
  for (const [email, value] of Object.entries(contacts)) {
    const emailMissing = !db_emails.has(email);
    const phoneMissing = ![...db_phones].some(p => p == value);

    const voice = VOICE.test(email);
    if (emailMissing && phoneMissing) {
      missing_rows.push([
        Railsback.getAppName()+index++,         // ID
        !voice ? value : "",  // Name if not from Google Voice
        !voice ? email : "",  // Email if not from Google Voice
         voice ? value : "",  // Phone if from Google Voice
        "",                   // Organization
        ""                    // Location
      ]);
    }
  }

  const headers = Object.keys(Railsback.Database().contacts[0]);
  const objects = [
    ...db_contacts,
    ...missing_rows.map(row =>
      Object.fromEntries(headers.map((key, i) => [key, row[i]]))
    )
  ];

  return objects;
}

Railsback.onScheduleEvent = function(e) {
  
  let eventResource = Railsback.getEventResource(e);
  
  const ms = 1000 * 60 * 15; // 15 minutes in milliseconds
  const start = new Date(Math.round(Date.now() / ms) * ms);
  const duration_minutes = Math.max(120, instruments.length * 120);
  const end = new Date(start.getTime() + duration_minutes * 60 * 1000);

  eventResource.start = {
    dateTime: start.toISOString(),
    timeZone: Session.getScriptTimeZone()
  };
  eventResource.end = {
    dateTime: end.toISOString(),
    timeZone: Session.getScriptTimeZone()
  };

  const event = Calendar.Events.insert(eventResource, Railsback.getCalendarId());
  const openLink = CardService.newOpenLink().setUrl(event.htmlLink);

  // Get or create the label
  const label = Railsback.GmailLabels().scheduled;

  // Apply label and archive the thread
  thread.addLabel(label);
  //thread.moveToArchive();

  return CardService.newActionResponseBuilder()
    .setOpenLink(openLink)
    .build();
}


Railsback.onCompleteInteraction = function(e) {
  const thread = GmailApp.getMessageById(e.gmail.messageId).getThread();

  for (const [label, gmailLabel] of Object.entries(Railsback.GmailLabels())) {
    gmailLabel.removeFromThread(thread);
  }
  gmailLabels().complete.addToThread(thread);
  thread.moveToArchive();

  return CardService.newNavigation().popCard();
}