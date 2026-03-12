Railsback.Contacts = {};

Railsback.Contacts.upsert = function(e) {
  let contact = JSON.parse(e.parameters.contact)

  Railsback.Database().contacts.save(contact);

  const contact_url = `${Railsback.siteUrl}/contacts#${contact.id}`;

  return Railsback.getUrlActionResponse(e, contact_url);
}

Railsback.Contacts.getBillingContact = function(c) {
  const db = Railsback.Database();

  const contact = db.contacts.get(c);
  let billing = contact;

  if ( contact.location ) {
    const location = db.locations.get(contact.location);

    if(location.name) {
      billing.name = location.name;
    }else if(location.organization) {
      billing.name = db.organizations.get(location.organization).name;
    }
  } else if ( contact.organization ) {
    billing.name = db.organizations.get(contact.organization).name;

    const organization_locs = db.locations.filter(e => e.organization == contact.organization);
    if ( organization_locs ) {
      billing.location = organization_locs[0].id;
    } else {
      throw(`Contact ${contact.id}: no locations found`);
    }
  }

  return billing;
}

Railsback.Contacts.syncToVoice = function() {
  syncContactToVoice();
}

function syncContactToVoice(contactIndex) {
  const webAppUrl = `https://script.google.com/macros/s/${Railsback.voiceAppId}/exec`; // Walker's deployed web app URL
  Logger.log("POST: " + webAppUrl);
  
  const payload = {
    row: contactIndex
  };

  try {
    const response = UrlFetchApp.fetch(webAppUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload)
    });

    Logger.log("Sync triggered: " + response.getContentText());
  } catch (e) {
    Logger.log("Failed to notify Walker: " + e.message);
  }
}
