Railsback.buildCalendarCard = function(e) {
  const calendar = CalendarApp.getCalendarById(e.calendar.calendarId);
  const event = calendar.getEventById(e.calendar.id);

  e.metadata = Railsback.getEventMetadata(event);

  let contact = null;
  if (e.metadata.contact) {
    contact = Railsback.Database().contacts.find(row => row.id == e.metadata.contact);
  } else {
    contact = Railsback.guessEventContact(event);
  }
  e.contacts = contact ? [contact] : [];
  
  const builder = Railsback.getFormBuilder(e);

  const selected_thread_id = e.formInput?.thread || e.metadata.thread;
  let threads = [];
  if (contact?.email) {
    threads = GmailApp.search(`from:${contact.email}`);
  } else if (selected_thread_id) {
    threads = [GmailApp.getThreadById(selected_thread_id)];
  }

  if (threads.length) {
    // create thread selector
    const threadSelect = CardService.newSelectionInput()
      .setType(CardService.SelectionInputType.DROPDOWN)
      .setTitle("Threads")
      .setFieldName("thread")
      .setOnChangeAction(CardService.newAction()
        .setFunctionName("Railsback.onFormChange")
      );
    for (const thread of threads) {
      const date = thread.getLastMessageDate();
      const threadId = thread.getId();
      const text = formatThreadDate(date)+" ("+thread.getFirstMessageSubject()+")";
      threadSelect.addItem(text, threadId, threadId==selected_thread_id);
    }

    const threads_section = CardService.newCardSection();
    threads_section.addWidget(threadSelect);

    if (selected_thread_id) {
      const selected_thread = GmailApp.getThreadById(selected_thread_id);
      const openLink = CardService.newOpenLink().setUrl(getThreadURL(selected_thread.getId()));
      threads_section.addWidget(
          CardService.newTextButton()
            .setText("Open Thread")
            .setOpenLink(openLink)
            .setTextButtonStyle(CardService.TextButtonStyle.TEXT))
    }

    builder.addSection(threads_section);
  }
  
  return builder.build();
}

Railsback.getEventMetadata = function(event) {
  let metadata = {thread:undefined,contact:undefined,location:undefined,instruments:undefined};
  const description = event.getDescription() || "";
  const parts = description.split(Railsback.getMetadataTag());
  if (parts.length > 1) {
    // Clean up any <br> or HTML artifacts
    let jsonString = parts.at(-1)
      .replace(/<br\s*\/?>/gi, '')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .trim();

    metadata = JSON.parse(jsonString);
  }
  return metadata;
}

Railsback.guessEventContact = function(event) {
  // find location name by event title
  let location = Railsback.Database().locations.find(row => row.name == event.getTitle());
  // find location by address
  if (!location && event.getLocation()) {
    const eventGeo = completeAddress(event.getLocation());
    location = Railsback.Database().locations.find(row => row.address == eventGeo);
  }

  // find contact name by event title
  let contact = Railsback.Database().contacts.find(row => row.name == event.getTitle());
  // find contact from past threads
  if (!contact) {
    const threads = GmailApp.search(gmailContactQuery(event));
    if (threads.length) {
      const messages = threads.at(-1).getMessages();
      for (const message of messages) {
        let [name, email] = message.getFrom().split("<").map(str => str.replace(">", "").trim());
        if (!email) [name, email] = [null, name];
        if (email !== Session.getEffectiveUser().getEmail()) {
          contact = { id: Railsback.getAppName(),
                      name: event.getTitle(),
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
  if (!contact) contact = { id: Railsback.getAppName(),
                            name: event.getTitle(),
                            email: "",
                            phone: "",
                            location: location?.id,
                            organization: location?.organization
                          };
  return contact;
}

Railsback.onSaveEvent = function(e) {
  const calendar = CalendarApp.getCalendarById(e.calendar.calendarId);
  const event = calendar.getEventById(e.calendar.id);

  const resource = Railsback.getEventResource(e);

  event.setTitle(resource.summary);
  event.setLocation(resource.location);
  event.setDescription(resource.description);
}

Railsback.onCompleteEvent = function(e) {
  const calendar = CalendarApp.getCalendarById(e.calendar.calendarId);
  const event = calendar.getEventById(e.calendar.id);

  const metadata = Railsback.getEventMetadata(event);

  const contact = Railsback.Database().contacts.find(row => row.id == metadata.contact);
  const location = Railsback.Database().locations.find(row => row.id == metadata.location);

  const organization = Railsback.Database().organizations.find(row => row.id == location.organization)?.name;
}