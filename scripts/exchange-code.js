// scripts/exchange-code.js
require('dotenv').config();
const { google } = require('googleapis');

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_ADS_CLIENT_ID,
  process.env.GOOGLE_ADS_CLIENT_SECRET,
  'urn:ietf:wg:oauth:2.0:oob'
);

async function main() {
  const code = '4/1Aci98E9C9BAhECeqyHTC_jlVoBGDIY--a4NV24WNuRA8H0s_TlCA7hoaTaQ';
  try {
    const { tokens } = await oauth2Client.getToken(code);
    console.log('REFRESH_TOKEN:', tokens.refresh_token);
  } catch (e) {
    console.error('ERROR:', e.message);
  }
}
main();
