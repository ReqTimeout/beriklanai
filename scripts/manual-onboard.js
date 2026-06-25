const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

const clientId = 'client_' + Date.now();
const nama = 'BestProperty';
const domain = 'bestproperty.biz';
const services = 'google-ads';
const driveFolderId = '1FWwZ0S__B8AVthyWqwUefTm76ae84Zhd';

db.serialize(() => {
    // 1. Insert Client
    const stmt1 = db.prepare("INSERT INTO clients (client_id, nama, domain, layanan, drive_folder_id, google_ads_customer_id) VALUES (?, ?, ?, ?, ?, ?)");
    stmt1.run(clientId, nama, domain, services, driveFolderId, '123-456-7890');
    stmt1.finalize();

    // 2. Insert Service Sheet Mapping
    const stmt2 = db.prepare("INSERT INTO service_sheets (client_id, service, sheet_id) VALUES (?, ?, ?)");
    stmt2.run(clientId, 'google-ads', 'DUMMY_SHEET_ID');
    stmt2.finalize();
    
    console.log(`Onboarding manual berhasil. Client ID: ${clientId}`);
});

db.close();
