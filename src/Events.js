Railsback.Events = {};

Railsback.Events.contactProvider = function(ctx) {
  const eventId = ctx.e.calendar.id.replace(/@google\.com$/, '');
  const ev = Calendar.Events.get(ctx.e.calendar.calendarId, eventId);

  let candidates = [];
  const sharedId = ev.extendedProperties?.shared?.contact;
  if (sharedId) {
    const c = ctx.db.contacts.get(sharedId);
    if (c) candidates.push(c);
  } else {
    const guessed = Railsback.Calendar.guessEventContact(ev);
    if (guessed) candidates.push(guessed);
  }
  return { candidates, preselect: candidates[0] };
}

Railsback.Events.threadProvider = function(ctx) {
  let selectedThreadId = ctx.formInput?.thread || ctx.selection?.thread || null;
  
  try {
    const eventId = String(ctx.e.calendar.id).replace(/@google\.com$/, '');
    const ev = Calendar.Events.get(ctx.e.calendar.calendarId, eventId);
    selectedThreadId = ev.extendedProperties?.shared?.thread || null;
  } catch (_) { /* ignore */ }
  
  let candidates = [];
  // Prefer to search by the chosen contact's email if available
  let contact = null;
  if (ctx.selection?.contact) {
    // Try DB first (id -> contact)
    contact = ctx.db.contacts.get(ctx.selection.contact);
  }
  
  if (contact) {
    candidates = GmailApp.search(`from:(${contact.email} OR "${contact.name}") OR subject:${contact.phone}`).map(t => t.getId());
  } else if (selectedThreadId) {
    candidates = [selectedThreadId];
  }

  return { candidates, preselect: candidates[0] };
}


Railsback.Events.guessEventContact = function(event) {
  // find location name by event title
  let location = Railsback.Database().locations.find(row => row.name == event.summary);
  // find location by address
  if (!location && event.location) {
    const eventGeo = completeAddress(event.location);
    location = Railsback.Database().locations.find(row => row.address == eventGeo);
  }

  // find contact name by event title
  let contact = Railsback.Database().contacts.find(row => row.name == event.summary);
  // find contact from past threads
  if (!contact) {
    const threads = GmailApp.search(gmailContactQuery(event));
    if (threads.length) {
      const messages = threads.at(-1).getMessages();
      for (const message of messages) {
        let [name, email] = message.getFrom().split("<").map(str => str.replace(">", "").trim());
        if (!email) [name, email] = [null, name];
        if (email !== Session.getEffectiveUser().getEmail()) {
          contact = { name: event.summary,
                      email: email,
                      phone: "",
                      location: location?.id,
                      organization: location?.organization
                    };
          break;
        }
      }
    }
  }
  // construct unknown contact
  if (!contact) contact = { name: event.summary,
                            email: "",
                            phone: "",
                            location: location?.id,
                            organization: location?.organization
                          };
  return contact;
}

Railsback.Events.createEventResource = function(e) {
  const contact = Railsback.Database().contacts.get(e.formInput.contact);
  const location = Railsback.Database().locations.get(e.parameters.location);
  
  let instruments = e.formInputs?.instruments;
  if (!Array.isArray(instruments)) {
    instruments = instruments ? [instruments] : [];
  }
 
  let threadId = undefined;
  try {
    threadId = GmailApp.getMessageById(e.gmail.messageId).getThread().getId();
  } catch(err) {
    threadId = e.parameters?.thread;
  }

  const contactLink = `${Railsback.siteUrl}/contacts#${contact.id}`;
  const threadLink = threadId ? `<a href="${getThreadURL(threadId)}">Open Thread</a>` : undefined;
  const organization = Railsback.Database().organizations.get(location.organization)?.name;
  const summary = location.name || organization || contact.name;
  const description = [
    `Contact: <a href="${contactLink}">${contact.name}</a>`,
    threadLink
  ].join("\n\n");

  const eventResource = {
    summary,
    description,
    location: location.address,
    extendedProperties: {
      shared: {
        contact: contact.id,
        location: location.id,
        thread: threadId,
        complete: e.parameters?.complete || false
      }
    }
  };

  if(eventResource.extendedProperties.shared.complete == "true") {
    eventResource.colorId = CalendarApp.EventColor.GRAY;
  } else {
    eventResource.colorId = null;
  }

  const msUtc = e.formInput?.date?.msSinceEpoch;
  const time = e.formInput?.time; // "HH:mm"
  
  if (!msUtc || !time) return eventResource;

  const tz = Session.getScriptTimeZone();

  const date = Utilities.formatDate(new Date(msUtc), "UTC", "yyyy-MM-dd"); // get date in UTC
  const dateTimeString = `${date}T${time}:00`;

  const startStr = Utilities.formatDate(new Date(dateTimeString), tz, "yyyy-MM-dd'T'HH:mm:ss");
  const start = new Date(startStr);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const endStr = Utilities.formatDate(end, tz, "yyyy-MM-dd'T'HH:mm:ssZ");

  eventResource.start = {
    dateTime: startStr,
    timeZone: tz
  };

  eventResource.end = {
    dateTime: endStr,
    timeZone: tz
  };

  return eventResource;
}

Railsback.Events.saveEvent = function(e) {
  const event = Calendar.Events.get(e.calendar.calendarId, e.calendar.id);

  let resource = Object.assign({}, event, Railsback.Events.createEventResource(e));

  if ( e.calendar.calendarId == Railsback.calendarId ) {
    //throw(JSON.stringify(resource));
    Calendar.Events.update(resource, Railsback.calendarId, resource.id);
  } else {
    delete resource.id;
    delete resource.iCalUID;
    delete resource.created;
    delete resource.updated;
    delete resource.etag;
    delete resource.organizer;
    delete resource.creator;

    // Recreate the event in our calendar
    const newEvent = Calendar.Events.insert(resource, Railsback.calendarId);
    resource.id = newEvent.id;
    // Delete the original event
    Calendar.Events.remove(e.calendar.calendarId, e.calendar.id);
  }

  const events_row = {
    id: resource.id,
    contact: resource.extendedProperties.shared.contact,
    location: resource.extendedProperties.shared.location,
    thread: resource.extendedProperties.shared.thread,
    start: resource.start.dateTime,
    summary: resource.summary,
    complete: resource.extendedProperties.shared.complete
  }

  Railsback.Database().events.save(events_row);
}

Railsback.Events.editServices = function(e) {
  let eventId = e.parameters.event;
  eventId = eventId.replace(/@google\.com$/, '');

  // Look up the Convex _id for this event
  const event = Railsback.Database().events.get(eventId);
  const convexId = event?._convexId || eventId;

  const url = `${Railsback.siteUrl}/events/${convexId}`;
  return Railsback.getUrlActionResponse(e, url);
}

Railsback.Events.toggleInvoice = function(e) {
  const eventId = e.parameters.event;
  let invoiceId = e.parameters.invoice;
  const event = Railsback.Database().events.get(eventId);
  
  // remove
  if(event.invoice) {
    console.log(`event.invoice = ${event.invoice}, invoiceId = ${invoiceId}`);
    const current = Railsback.Database().events.filter(e => e.invoice == event.invoice);
    console.log(`${event.invoice} => ${current.size}: ${JSON.stringify(current)}`);
    if(current.length == 1) {
      console.log(`Railsback.Database().invoices.delete(${event.invoice})`);
      Railsback.Database().invoices.delete(event.invoice);
      invoiceId = "";
    }
    event.invoice = "";
    e.formInput.event = eventId;
    e.formInput.invoice = invoiceId;
  // add
  } else {
    if(!invoiceId) {
      const new_invoice = {date: new Date(), complete: false, contact: event.contact};
      invoiceId = Railsback.Database().invoices.add(new_invoice).id;
    }
    event.invoice = invoiceId;
    e.formInput.event = null;
    e.formInput.invoice = invoiceId;
  }

  Railsback.Database().events.save(event);
  
  return Railsback.UI.onFormChange(e);
};


// Handles dropdown changes
Railsback.Events.toggleCompletion = function(e) {
  // toggle the parameter
  e.parameters.complete = (e.parameters.complete == "true" ? "false" : "true");
  Railsback.Events.saveEvent(e);

  if ( e.parameters.thread ) {
    const thread = GmailApp.getThreadById(e.parameters.thread);
    if (e.parameters.complete == "true") {
      Railsback.Threads.Labels.pending.removeFromThread(thread);
      thread.moveToArchive();
    } else {
      Railsback.Threads.Labels.pending.addToThread(thread);
      thread.moveToInbox();
    }
  }
  return Railsback.UI.onFormChange(e);
}

Railsback.Events.syncFromCalendar = function() {
  const calendarId = Railsback.calendarId;
  const now = new Date();
  const timeMin = new Date();
  timeMin.setFullYear(timeMin.getFullYear() - 5);

  const timeMax = new Date();
  timeMax.setFullYear(timeMax.getFullYear() + 5);

  const events = [];
  let pageToken;
  
  do {
    const response = Calendar.Events.list(calendarId, {
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      maxResults: 2500,
      singleEvents: true,
      orderBy: "startTime",
      pageToken: pageToken,
    });

    if (response.items && response.items.length > 0) {
      for (const event of response.items) {
        const props = event.extendedProperties?.shared || {};

        const events_row = {
          id: event.id,
          thread: props.thread || null,
          location: props.location || null,
          contact: props.contact || null,
          start: event.start.dateTime,
          summary: event.summary,
          complete: props.complete || false
        };

        // update scheduled -> pending events
        if ( new Date(events_row.start) < now ) {
          const thread = GmailApp.getThreadById(events_row.thread);
          if( thread.getLabels().some(l => Railsback.Threads.Labels.scheduled.getName() === l.getName()) ) {
            Railsback.Threads.Labels.scheduled.removeFromThread(thread);
            Railsback.Threads.Labels.pending.addToThread(thread);
          }
        }

        Railsback.Database().events.save(events_row);
      }
    }

    pageToken = response.nextPageToken;
  } while (pageToken);

  return events;
}