/**
 * setup-clean-drive-structure.js
 * Creates clean folder and sheet structure for all clients
 *
 * Usage: node setup-clean-drive-structure.js
 */

require('dotenv').config();
const { GoogleDriveClient } = require('./middleware/skill-bridge.js');
const { createSheet } = require('./middleware/drive-manager.js');
const Database = require('better-sqlite3');

const DB_PATH = './agency.db';
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

const drive = new GoogleDriveClient();

// Client definitions
const CLIENTS = [
  {
    id: 'client_1774638038094',
    nama: 'Best Property Listing',
    domain: 'bestproperty.biz',
    services: ['google-ads', 'analytics']
  },
  {
    id: 'client_1774674254550',
    nama: 'ForYourTrip Pariwisata',
    domain: 'foryourtrip.id',
    services: ['google-ads', 'seo', 'analytics', 'gsc']
  },
  {
    id: 'client_1775882428042',
    nama: 'For You Tour',
    domain: 'foryoutour.co.id',
    services: ['google-ads', 'analytics', 'gsc']
  },
  {
    id: 'client_1776762113649',
    nama: 'PT Lisaboy Gaya Cantika',
    domain: 'lisaboygayacantika.com',
    services: ['google-ads', 'seo', 'analytics', 'gsc', 'meta-ads', 'backlink']
  }
];

async function createFolder(name, parentId = null) {
  try {
    const result = await drive.createFolder(name, parentId);
    console.log(`  ✅ Created folder: ${name} (${result.id})`);
    return result;
  } catch (e) {
    if (e.message.includes('File not found') && parentId) {
      console.log(`  ⚠️  Parent folder not found, creating without parent`);
      return await drive.createFolder(name, null);
    }
    throw e;
  }
}

async function makeSheet(title, folderId) {
  try {
    const result = await createSheet(title, folderId);
    if (result.success) {
      console.log(`  ✅ Created sheet: ${title} (${result.id})`);
      return result.id;
    } else {
      console.log(`  ❌ Failed to create sheet ${title}: ${result.error}`);
      return null;
    }
  } catch (e) {
    console.log(`  ❌ Failed to create sheet ${title}: ${e.message}`);
    return null;
  }
}

async function updateClientFolder(clientId, field, value) {
  db.prepare(`UPDATE clients SET ${field} = ? WHERE client_id = ?`).run(value, clientId);
  console.log(`  📝 Updated clients.${field} = ${value}`);
}

async function updateServiceSheet(clientId, service, folderId, sheetId) {
  const existing = db.prepare(`SELECT * FROM service_sheets WHERE client_id = ? AND service = ?`).get(clientId, service);
  if (existing) {
    db.prepare(`UPDATE service_sheets SET folder_id = ?, sheet_id = ? WHERE client_id = ? AND service = ?`).run(folderId, sheetId, clientId, service);
    console.log(`  📝 Updated service_sheets: ${service} -> ${sheetId}`);
  } else {
    db.prepare(`INSERT INTO service_sheets (client_id, service, folder_id, sheet_id) VALUES (?, ?, ?, ?)`).run(clientId, service, folderId, sheetId);
    console.log(`  📝 Inserted service_sheets: ${service} -> ${sheetId}`);
  }
}

async function main() {
  console.log('\n🗂️  CLEAN DRIVE STRUCTURE SETUP');
  console.log('═'.repeat(60));
  console.log('');

  // Create parent folder
  console.log('1️⃣  Creating parent folder: Agency OS Reports');
  let parentFolder;
  try {
    parentFolder = await createFolder('Agency OS Reports');
  } catch (e) {
    // Folder might already exist - try to find it
    console.log('  ⚠️  Folder might exist, continuing...');
    parentFolder = { id: null };
  }

  for (const client of CLIENTS) {
    console.log(`\n2️⃣  Processing: ${client.nama}`);
    console.log('─'.repeat(50));

    // Create client folder
    console.log(`  📁 Creating client folder...`);
    const clientFolder = await createFolder(client.nama, parentFolder.id);

    // Update main drive_folder_id
    await updateClientFolder(client.id, 'drive_folder_id', clientFolder.id);

    // Create sub-folders and sheets for each service
    for (const service of client.services) {
      console.log(`\n  📊 Service: ${service}`);

      // Create service folder
      const serviceFolder = await createFolder(service, clientFolder.id);

      // Create sheet
      const sheetId = await makeSheet(`${client.nama} - ${service}`, serviceFolder.id);

      if (sheetId) {
        // Update service_sheets table
        await updateServiceSheet(client.id, service, serviceFolder.id, sheetId);

        // Also update the specific drive_*_id field in clients table
        const fieldMap = {
          'google-ads': 'drive_ads_id',
          'seo': 'drive_seo_id',
          'analytics': 'drive_analytics_id',
          'meta-ads': 'drive_meta_id',
          'gsc': 'drive_seo_id', // GSC uses SEO folder
          'backlink': 'drive_seo_id' // Backlink uses SEO folder
        };
        const field = fieldMap[service];
        if (field) {
          await updateClientFolder(client.id, field, serviceFolder.id);
        }

        // Update sheet_id in clients table
        await updateClientFolder(client.id, 'sheet_id', sheet.spreadsheetId);
      }
    }
  }

  console.log('\n\n✅ SETUP COMPLETE!');
  console.log('═'.repeat(60));

  // Summary
  console.log('\n📋 SUMMARY - New Folder & Sheet IDs:\n');
  const updated = db.prepare(`SELECT client_id, nama, drive_folder_id, sheet_id FROM clients WHERE status = 'active'`).all();
  updated.forEach(c => {
    console.log(`${c.nama}:`);
    console.log(`  Drive Folder: ${c.drive_folder_id}`);
    console.log(`  Sheet ID: ${c.sheet_id}`);
    console.log('');
  });

  db.close();
}

main().catch(e => {
  console.error('\n❌ FATAL:', e.message);
  process.exit(1);
});