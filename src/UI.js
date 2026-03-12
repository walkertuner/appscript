// Railsback.UI
Railsback.UI = {};

Railsback.UI.appEntry = function(e) {
  const state = Railsback.State.hydrate(e, true);
  console.log(JSON.stringify(state));
  return Railsback.UI.buildCard(Railsback.detectHost(e), { ...e, formInput: state });
};

// Railsback.UI – shared card builder
Railsback.UI.buildCard = function(host, e) {
  const builder = CardService.newCardBuilder();

  const ctx = {
    host, e,
    db: Railsback.Database(),
    builder,
    formInput: e.formInput || {},
    selection: {},         // section-to-section state
    now: new Date(),
    handlers: host === 'calendar' ? {
      save: 'Railsback.Events.saveEvent',
      editServices: 'Railsback.Events.editServices',
      toggleCompletion: 'Railsback.Events.toggleCompletion'
    } : host === 'sheets' ? {
      save: 'Railsback.Sheets.generateInvoice',
      editServices: 'Railsback.Events.editServices',
      toggleInvoice: 'Railsback.Events.toggleInvoice',
      toggleCompletion: 'Railsback.Sheets.toggleCompletion'
    } : {
      save: 'Railsback.Threads.scheduleEvent',
      editServices: 'Railsback.Events.editServices',
      attachInvoice: 'Railsback.Threads.attachInvoice',
      toggleInvoice: 'Railsback.Events.toggleInvoice',
      toggleCompletion: 'Railsback.Events.toggleCompletion'
    },
    labels: host === 'calendar'
      ? { primary: '📅 Save', editServices: '✏️ Edit Services' }
      : host === 'sheets' ?
        { primary: '🧾 Generate', editServices: '✏️ Edit Services', toggleInvoice:'➕ Add to Invoice' }
      : { primary: '📅 Schedule Event', editServices: '✏️ Edit Services', toggleInvoice:'➕ Add to Invoice'}
  };

  // Choose your pipeline
  const PIPELINES = {
    gmail: [
      // 👇 your old getFormBuilder becomes getContactSection
      (ctx) => Railsback.UI.getContactSection(ctx, Railsback.Threads.contactProvider),
      Railsback.UI.getInvoicesSection,
      (ctx) => Railsback.UI.getEventServicesSection(ctx, Railsback.Threads.eventProvider),
      Railsback.UI.getSchedulingSection
    ],
    calendar: [
      (ctx) => Railsback.UI.getContactSection(ctx, Railsback.Events.contactProvider),
      (ctx) => Railsback.UI.getThreadsSection(ctx, Railsback.Events.threadProvider),
      Railsback.UI.getServicesSection,
      Railsback.UI.getCalendarFooterSection
    ],
    sheets: [
      Railsback.UI.getInvoicesSection,
      (ctx) => Railsback.UI.getEventServicesSection(ctx, Railsback.Sheets.eventProvider),
      (ctx) => Railsback.UI.getThreadsSection(ctx, Railsback.Sheets.threadProvider),
      Railsback.UI.getSheetsFooterSection
    ]
  };

  for (const sectionFn of PIPELINES[host]) {
    const out = sectionFn(ctx) || {};

    if (out.updates) Object.assign(ctx.selection, out.updates);
    if (out.section) builder.addSection(out.section);
    if (out.footer)  builder.setFixedFooter(out.footer);
  }

  return builder.build();
};

// Entry point
Railsback.UI.onHomepage = function(e) {
  const builder = CardService.newCardBuilder();

  const events_sections = Railsback.UI.getEventSections();

  if (events_sections.scheduled) builder.addSection(events_sections.scheduled);
  if (events_sections.pending) builder.addSection(events_sections.pending);

  builder.addCardAction(CardService.newCardAction()
        .setText("📅 Sync Calendar")
        .setOnClickAction(CardService.newAction()
          .setFunctionName("Railsback.UI.onCardAction")
          .setParameters({handler: "Events.syncFromCalendar"})
        ));
          
  builder.addCardAction(CardService.newCardAction()
          .setText("📞 Sync Voice")
          .setOnClickAction(CardService.newAction()
            .setFunctionName("Railsback.UI.onCardAction")
            .setParameters({handler: "Contacts.syncToVoice"})
          ));

  builder.addCardAction(CardService.newCardAction()
        .setText("♻️ Refresh Database")
        .setOnClickAction(CardService.newAction()
          .setFunctionName("Railsback.UI.onCardAction")
          .setParameters({handler: "Database.Refresh"})
          ));

  return builder.build();
}

Railsback.UI.getEventSections = function(events) {
  // fallback to all events
  events = events || Railsback.Database().events.values();

  // Convert values to array and sort by event.start descending
  const sortedEvents = Array.from(events)
    .sort((a, b) => new Date(b.start) - new Date(a.start));

  const now = new Date();
  const events_sections = {};
  for (const event of sortedEvents) {
    if ( event.complete == 'true' ) continue;

    // create button for event
    const label = formatEventLabel(event);
    const openLink = CardService.newOpenLink().setUrl(getEventUrl(event.id));
    const eventWidget = CardService.newTextButton()
      .setText(label)
      .setOpenLink(openLink)
      .setTextButtonStyle(CardService.TextButtonStyle.TEXT);

    // place event in a section
    if (new Date(event.start) > now) {
      events_sections.scheduled = events_sections.scheduled || CardService.newCardSection().setHeader("Scheduled Events");
      events_sections.scheduled.addWidget(eventWidget);
    } else {
      events_sections.pending = events_sections.pending || CardService.newCardSection().setHeader("Pending Events");
      events_sections.pending.addWidget(eventWidget);
    }
  }
  return events_sections;
}

Railsback.UI.onCardAction = function(e) {
  const func = getFunctionFromPath(e.parameters.handler, Railsback);
  if (typeof func === "function") {
    func();
  } else {
    throw new Error("Unknown handler: " + func);
  }
  return CardService.newActionResponseBuilder()
    .setNavigation(CardService.newNavigation().updateCard(Railsback.UI.onHomepage(e)))
    .build();
}

// Railsback.UI.getContactSection(ctx, contactProvider)
// - ctx: { host, e, db, formInput, ... }
// - contactProvider: (ctx) => { candidates: Contact[], preselect?: string }
Railsback.UI.getContactSection = function(ctx, contactProvider) {
  const section = CardService.newCardSection().setHeader('Contact');

  // Pull candidates via provider (merge with ctx.e.contacts if your flow sets them)
  const { candidates, preselect } = contactProvider(ctx);
  if (!candidates.length) return null;

  // Contact dropdown
  const contactSelect = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.DROPDOWN)
    //.setTitle('Contact')
    .setFieldName('contact')
    .setOnChangeAction(CardService.newAction()
      .setFunctionName('Railsback.UI.onFormChange')
    );

  const selectedContactId = ctx.formInput?.contact || preselect.id;

  let selected = null;
  for (const c of candidates) {
    const label = `${c.name || 'Unknown'} (${c.email || c.phone || '—'})`;
    contactSelect.addItem(label, c.id, c.id == selectedContactId);
    if (c.id == selectedContactId) selected = c;
  }
  section.addWidget(contactSelect);

  // If we have a selected contact, render details + Add/Edit
  if (selected) {
    const isTempId = !(selected.id);

    section.addWidget(CardService.newTextParagraph()
      .setText(`<b>${selected.name || 'Unknown'}</b>`));
    if (selected.email) {
      section.addWidget(CardService.newDecoratedText().setTopLabel('Email').setText(selected.email));
    }
    if (selected.phone) {
      section.addWidget(CardService.newDecoratedText().setTopLabel('Phone').setText(selected.phone));
    }

    // Location selection
    let selectedLocationId = ctx.formInput?.location || selected.location || ctx.parameters?.location || null;

    if (selected.organization) {
      const org = ctx.db.organizations.get(selected.organization);
      if (org) {
        section.addWidget(CardService.newDecoratedText().setTopLabel('Organization').setText(org.name));
      }

      const locs = (ctx.db.locations || []).filter(l => l.organization == selected.organization);
      if (locs.length) {
        const locationSelect = CardService.newSelectionInput()
          .setType(CardService.SelectionInputType.DROPDOWN)
          .setFieldName('location')
          .setTitle('Location')
          .setOnChangeAction(CardService.newAction()
            .setFunctionName('Railsback.UI.onFormChange')
          );

        // default to last available if none selected yet
        selectedLocationId = selectedLocationId || locs.at(-1)?.id;

        for (const loc of locs) {
          locationSelect.addItem(
            loc.name || loc.address,
            loc.id,
            loc.id === selectedLocationId
          );
        }
        section.addWidget(locationSelect);
      }
    } else if (selectedLocationId) {
      const loc = ctx.db.locations.get(selectedLocationId);
      if (loc) {
        section.addWidget(
          CardService.newDecoratedText()
            .setTopLabel('Location')
            .setText(loc.name || loc.address)
        );
      }
    }
    // make sure to render the address if the location has a name
    if (selectedLocationId) {
      const loc = ctx.db.locations.get(selectedLocationId);
      if (loc?.name) section.addWidget(CardService.newDecoratedText().setText(loc.address));
    }

    section.addWidget(
      CardService.newButtonSet().addButton(
        CardService.newTextButton()
          .setText(isTempId ? 'Add' : 'Edit')
          .setOnClickOpenLinkAction(
            CardService.newAction()
              .setFunctionName('Railsback.Contacts.upsert')
              .setParameters({ contact: JSON.stringify(selected) })
          )
      )
    );

    return {
      section,
      updates: {
        contact: selectedContactId || null,
        location: selectedLocationId || null
      }
    };
  }

  // No selected contact yet: still return the dropdown state
  return {
    section,
    updates: { contact: selectedContactId || null }
  };
};

Railsback.UI.getInvoicesSection = function(ctx) {
  // Only meaningful in Sheets, but it won’t explode elsewhere.
  const section = CardService.newCardSection().setHeader('Invoices');
  
  let invoices = Array.from(ctx.db.invoices.values());
  if(ctx.selection.contact && ctx.host == 'gmail') {
    invoices = ctx.db.invoices.filter(e => e.contact == ctx.selection.contact);
  }

  const selectedInvoiceId = ctx.formInput?.invoice || ctx.selection?.invoice || "new";

  // Invoice dropdown
  const invoiceSelection = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.DROPDOWN)
    .setFieldName('invoice')
    .setOnChangeAction(CardService.newAction()
      .setFunctionName('Railsback.UI.onFormChange')
    );

  invoiceSelection.addItem("New invoice…", "new", selectedInvoiceId == "new")  // placeholder, preselected

  for(const invoice of invoices) {
    const c = Railsback.Contacts.getBillingContact(invoice.contact);
    const date = new Date(invoice.date);
    const label = `${c.name} (${formatEventDate(date)})`;
    invoiceSelection.addItem(label, invoice.id, invoice.id == selectedInvoiceId);
  }
  section.addWidget(invoiceSelection);
  console.log(JSON.stringify(ctx));
  let contact = null;
  // 4) "Attach Invoice" button
  if (selectedInvoiceId != "new") {
    if(ctx.host == 'gmail') {
      section.addWidget(
        CardService.newTextButton()
          .setTextButtonStyle(CardService.TextButtonStyle.TEXT)
          .setText('Attach Invoice')
          .setOnClickAction(
            CardService.newAction()
              .setFunctionName(ctx.handlers.attachInvoice)
              .setParameters({thread:ctx.formInput.thread || "", invoice:selectedInvoiceId})
          )
      );
    } else {
      contact = ctx.db.invoices.get(selectedInvoiceId).contact;
    }
  }

  const events = ctx.db.events.filter(e => e.invoice === selectedInvoiceId);

  if(events) {
    for(event of events) {
      section.addWidget(
        CardService.newDecoratedText().setText(formatEventDate(new Date(event.start)))
      );

      // add the services widgets to this section
      const tmp = {
        ...ctx,
        formInput: { ...ctx.formInput, event: event.id, invoice: selectedInvoiceId },
        labels: { ...ctx.labels, toggleInvoice: '➖ Remove' }
      };
      const widgets = Railsback.UI.getServicesWidgets(tmp);
      (widgets || []).forEach(w => section.addWidget(w));
    }
  }

  return {
    section,
    updates: selectedInvoiceId != "new" ? { invoice: selectedInvoiceId, contact } : {}
  };
}


Railsback.UI.getThreadsSection = function(ctx, threadProvider) {
  // Only meaningful in Calendar, but it won’t explode elsewhere.
  const section = CardService.newCardSection().setHeader('Threads');

  // 1) Gather candidate threads
  const {candidates, preselect} = threadProvider(ctx);
  if (!candidates.length) return null;
  
  const selectedThreadId = ctx.formInput?.thread || preselect;
  
  // if the event is not marked complete
  // then we can edit the thread selection
  if ( ctx.formInput.complete != "true" ) {
    // 3) Build the dropdown
    const threadSelect = CardService.newSelectionInput()
      .setType(CardService.SelectionInputType.DROPDOWN)
      //.setTitle('Threads')
      .setFieldName('thread')
      .setOnChangeAction(CardService.newAction()
        .setFunctionName('Railsback.UI.onFormChange')
      );

    for (const threadId of candidates) {
      const thread = GmailApp.getThreadById(threadId);
      const label = formatThreadLabel(thread);
      threadSelect.addItem(label, threadId, threadId == selectedThreadId);
    }
    section.addWidget(threadSelect);
  } else if(selectedThreadId) {
    const thread = GmailApp.getThreadById(selectedThreadId);
    const label = formatThreadLabel(thread);
    section.addWidget(
      CardService.newDecoratedText().setText(label)
    );
  }

  // 4) "Open in Gmail" button
  if (selectedThreadId) {
    const openLink = CardService.newOpenLink().setUrl(getThreadURL(selectedThreadId));
    section.addWidget(
      CardService.newTextButton()
        .setText('Open in Gmail')
        .setOpenLink(openLink)
        .setTextButtonStyle(CardService.TextButtonStyle.TEXT)
    );
  }

  // 5) Emit updates for downstream sections/footer
  return {
    section,
    updates: { thread: selectedThreadId }
  };
};

Railsback.UI.getEventServicesSection = function(ctx, eventProvider) {
  const { candidates, preselect } = eventProvider(ctx);

  if (!candidates.length) return null;

  const selectedEventId = ctx.formInput?.event || ctx.selection.event || preselect.id || null;

  const sel = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.DROPDOWN)
    //.setTitle('Events')
    .setFieldName('event')
    .setOnChangeAction(CardService.newAction()
      .setFunctionName('Railsback.UI.onFormChange')
    );

  candidates.forEach(event => {
    const label = formatEventLabel(event); // write your pretty label function
    sel.addItem(label, event.id, event.id == selectedEventId);
  });

  const section = CardService.newCardSection()
    .setHeader("Events")
    .addWidget(sel);

  // add open in calendar button
  if (selectedEventId) {
    section.addWidget(
      CardService.newTextButton()
        .setText('Open in Calendar')
        .setOpenLink(CardService.newOpenLink().setUrl(getEventUrl(selectedEventId)))
        .setTextButtonStyle(CardService.TextButtonStyle.TEXT)
    );
  }

  // add the services widgets to this section
  ctx.selection.event = selectedEventId;
  const widgets = Railsback.UI.getServicesWidgets(ctx);
  (widgets || []).forEach(w => section.addWidget(w));

  return {
    section,
    updates: { event: selectedEventId || "" }
  };
};

Railsback.UI.getServicesWidgets = function(ctx) {
  const eventId = ctx.formInput?.event || ctx.selection.event || null;
  if (!eventId) return [];

  const servicesByInstrument = ctx.db.services
    .filter(row => row.event === eventId)
    .reduce((acc, row) => {
      const inst = row.instrument || 'Unknown';
      (acc[inst] || (acc[inst] = [])).push(row);
      return acc;
    }, {});

  const instrumentIds = Object.keys(servicesByInstrument);

  const widgets = [];

  // list the services for each instrument
  if (instrumentIds.length) {
    for (const instrumentId of instrumentIds) {
      const instrument = ctx.db.instruments.get(instrumentId);
      if(instrument) {
        const services = servicesByInstrument[instrumentId].map(item => ctx.db.rates.get(item.service).name);
        const title = `${instrument.make} ${instrument.model || instrument.type}`;
        widgets.push(CardService.newDecoratedText().setTopLabel(services.join(', ')).setText(title));
      }
    }
  }

  // if the event isn't marked complete
  // then we can edit the services
  if ( ctx.db.events.get(eventId).complete == "false") {
    widgets.push(
      CardService.newTextButton()
        .setText(ctx.labels.editServices)
        .setTextButtonStyle(CardService.TextButtonStyle.TEXT)
        .setOnClickOpenLinkAction(
          CardService.newAction()
            .setFunctionName(ctx.handlers.editServices)
            .setParameters({event:eventId})
        )
    );

    // do we some services?
    // then we can add/remove them to/from an invoice
    if (instrumentIds.length && ctx.host != 'calendar') {
      const parameters = {event:eventId};
      const selectedInvoiceId = ctx.formInput?.invoice || ctx.selection?.invoice || null;
      if (selectedInvoiceId) parameters.invoice = selectedInvoiceId;
      widgets.push(
        CardService.newTextButton()
          .setText(ctx.labels.toggleInvoice)
          .setTextButtonStyle(CardService.TextButtonStyle.TEXT)
          .setOnClickAction(
            CardService.newAction()
              .setFunctionName(ctx.handlers.toggleInvoice)
              .setParameters(parameters)
          )
      );
    }
  }

  return widgets;
};

Railsback.UI.getServicesSection = function(ctx) {
  const widgets = Railsback.UI.getServicesWidgets(ctx);
  if (!widgets?.length) return null;
  const section = CardService.newCardSection().setHeader('Services');  
  widgets.forEach(widget => section.addWidget(widget));
  return { section };
};

Railsback.UI.getSchedulingSection = function(ctx) {
  if (ctx.host !== 'gmail') return null;
  if (!ctx.selection.contact || !ctx.selection.location) return null;

  const dateTimePicker = CardService.newDatePicker()
    .setTitle('Date')
    .setFieldName('date')
    .setValueInMsSinceEpoch(ctx.now.getTime());

  const timeInput = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.RADIO_BUTTON)
    .setTitle('Time Slot')
    .setFieldName('time');

  ['10:00', '14:00'].forEach((time, i) => timeInput.addItem(time, time, i === 0));

  const section = CardService.newCardSection()
    .setHeader('Schedule Event')
    .addWidget(dateTimePicker)
    .addWidget(timeInput)
    .addWidget(CardService.newTextButton()
        .setText(ctx.labels.primary)
        .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
        .setOnClickAction(
          CardService.newAction()
            .setFunctionName(ctx.handlers.save)
            .setParameters(ctx.selection)
        ));

  return { section };
};


Railsback.UI.getCalendarFooterSection = function(ctx) {
  if (ctx.host !== 'calendar') return null;

  const ready = ctx.selection?.contact && 
                ctx.selection?.location;
  if (!ready) return null;

  let hasStarted = false;
  let isComplete = false;

  const start = ctx.formInput.start;
  const complete = ctx.formInput.complete;

  hasStarted = new Date(start) < ctx.now;
  isComplete = (complete === "true");

  //ctx.selection.event = eventId;
  //ctx.selection.complete = complete;

  const buttons = [];

  // Only offer toggle once event has started (match your old behavior)
  if (hasStarted) {
    const label = isComplete ? '❌ Mark Incomplete' : '✅ Mark Complete';
    buttons.push(CardService.newTextButton()
        .setText(label)
        .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
        .setOnClickAction(
          CardService.newAction()
            .setFunctionName(ctx.handlers.toggleCompletion)
            .setParameters(ctx.selection)
        )
    );
  }
  // if the event isn't complete
  // then we can update/save it
  if (!isComplete) {
    buttons.push(CardService.newTextButton()
        .setText(ctx.labels.primary)
        .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
        .setOnClickAction(
          CardService.newAction()
            .setFunctionName(ctx.handlers.save)
            .setParameters(ctx.selection)
        )
    );
  }
  const [primary,secondary] = buttons;
  if(!primary) return null;
  const footer = CardService.newFixedFooter().setPrimaryButton(primary);
  if(secondary) footer.setSecondaryButton(secondary);

  return { footer };
};


Railsback.UI.getSheetsFooterSection = function(ctx) {
  if (ctx.host !== 'sheets') return null;

  if (!ctx.selection?.invoice) return null;

  const invoiceId = ctx.selection.invoice;

  const isComplete = ctx.db.invoices.get(invoiceId)?.complete == 'true';

  const buttons = [];

  // Only offer toggle once event has started (match your old behavior)
  const label = isComplete ? '❌ Mark Incomplete' : '✅ Mark Complete';
  buttons.push(CardService.newTextButton()
      .setText(label)
      .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
      .setOnClickAction(
        CardService.newAction()
          .setFunctionName(ctx.handlers.toggleCompletion)
          .setParameters({invoice:invoiceId})
      )
  );
  // if the event isn't complete
  // then we can update/save it
  if (!isComplete) {
    buttons.push(CardService.newTextButton()
        .setText(ctx.labels.primary)
        .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
        .setOnClickAction(
          CardService.newAction()
            .setFunctionName(ctx.handlers.save)
            .setParameters({invoice:invoiceId})
        )
    );
  }
  const [primary,secondary] = buttons;
  if(!primary) return null;
  const footer = CardService.newFixedFooter().setPrimaryButton(primary);
  if(secondary) footer.setSecondaryButton(secondary);

  return { footer };
};

Railsback.UI.onFormChange = function(e) {
  const state = Railsback.State.hydrate(e, false); // merge formInput + parameters only
  const card = Railsback.UI.buildCard(Railsback.detectHost(e), { ...e, formInput: state.formInput });
  return CardService.newActionResponseBuilder()
    .setNavigation(CardService.newNavigation().updateCard(card))
    .build();
};
