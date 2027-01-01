// OzTeen: emails each Door Tool quote PDF to the address in TO.
// Only a signed-in crew member can use it: the quote must be readable with their own login.
const SB = 'https://etcuvioimmttsjnwvayq.supabase.co';
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV0Y3V2aW9pbW10dHNqbnd2YXlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE2MTg3OTAsImV4cCI6MjEwNzE5NDc5MH0.Iw21UhfbG_gjgzNkyfksmlYPYoxfhZJdhftGP6Xi7eI';   // public key, the same one the crew site uses

const TO = '';   // who gets the quote PDFs: set in the Apps Script editor, not saved in this repo

function doPost(e) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const q = JSON.parse(e.postData.contents);
    if (!/^[0-9a-f-]{36}$/i.test(q.id) || !q.token || !q.pdf || q.pdf.length > 15000000) return reply(false);
    const r = UrlFetchApp.fetch(SB + '/rest/v1/door_quotes?select=name,address&id=eq.' + q.id,
      { headers: { apikey: KEY, Authorization: 'Bearer ' + q.token }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return reply(false);
    const row = JSON.parse(r.getContentText())[0];
    if (!row) return reply(false);
    const done = PropertiesService.getScriptProperties();
    if (done.getProperty(q.id)) return reply(true);   // already emailed
    const clean = String(row.address).replace(/[^\p{L}\p{N} ]+/gu, ' ').trim();
    MailApp.sendEmail(TO, 'OzTeen quote - ' + clean,
      'New quote request from ' + row.name + ', ' + row.address + '. The PDF is attached.',
      { name: 'OzTeen Door Tool', attachments: [Utilities.newBlob(Utilities.base64Decode(q.pdf), 'application/pdf', 'OzTeen quote ' + clean + '.pdf')] });
    done.setProperty(q.id, new Date().toISOString());
    return reply(true);
  } catch (err) { console.error(err); return reply(false); }
  finally { lock.releaseLock(); }
}
const reply = ok => ContentService.createTextOutput(JSON.stringify({ ok: ok })).setMimeType(ContentService.MimeType.JSON);

// Run this once by hand to give the script permission to send the email.
function allow() {
  UrlFetchApp.fetch(SB + '/auth/v1/health', { muteHttpExceptions: true });
  Logger.log('Ready. Emails left today: ' + MailApp.getRemainingDailyQuota() + ', sending to ' + Session.getEffectiveUser().getEmail());
}
