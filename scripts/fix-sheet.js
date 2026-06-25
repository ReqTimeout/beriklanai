const { GoogleDriveClient } = require('./middleware/skill-bridge');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

const drive = new GoogleDriveClient();

async function fixSheet() {
    // 1. Create real sheet
    const sheet = await drive.createSheet('GoogleAds_BestProperty', '1FWwZ0S__B8AVthyWqwUefTm76ae84Zhd');
    console.log("New Sheet ID:", sheet.id);

    // 2. Update DB
    db.run("UPDATE service_sheets SET sheet_id = ? WHERE client_id = 'client_1774622841058' AND service = 'google-ads'", [sheet.id], (err) => {
        if (err) console.error(err);
        else console.log("Database updated.");
        db.close();
    });
}

fixSheet();
