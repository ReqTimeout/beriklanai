// scripts/middleware/auth.js
const { google } = require('googleapis');
require('dotenv').config();

// Gunakan fromJSON untuk loading yang lebih aman
const auth = new google.auth.GoogleAuth({
    keyFile: './config/service_account.json',
    scopes: [
        'https://www.googleapis.com/auth/drive',
        'https://www.googleapis.com/auth/spreadsheets',
        'https://www.googleapis.com/auth/adwords'
    ]
});

console.log("Auth initialized via GoogleAuth.");

module.exports = {
    drive: google.drive({ version: 'v3', auth }),
    sheets: google.sheets({ version: 'v4', auth }),
    auth: auth
};
