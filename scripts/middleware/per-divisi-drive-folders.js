// /scripts/middleware/per-divisi-drive-folders.js
// Create per-division folder structure in Google Drive during onboarding
// Structure: /Client Name/ → /SEO, /Google Ads, /Meta Ads, /Analytics, /BI

const { GoogleDriveClient } = require('./skill-bridge');

/**
 * Create per-division folder structure for client
 * @param {string} clientFolderId - Main client folder ID in Drive
 * @param {string} clientName - Client name (for folder naming)
 * @returns {object} - { success: bool, folders: {}, errors: [] }
 */
async function createPerDivisiFolderStructure(clientFolderId, clientName) {
  try {
    const drive = new GoogleDriveClient();
    const errors = [];
    const createdFolders = {};

    // Define division folders
    const divisions = [
      { name: 'SEO', subfolders: ['articles', 'keywords', 'backlinks', 'indexing', 'reports'] },
      { name: 'Google Ads', subfolders: ['campaigns', 'reports', 'creatives', 'performance', 'keywords'] },
      { name: 'Meta Ads', subfolders: ['campaigns', 'audiences', 'creatives', 'performance', 'reports'] },
      { name: 'Analytics', subfolders: ['dashboards', 'reports', 'goals', 'funnels', 'cohorts'] },
      { name: 'BI', subfolders: ['revenue', 'cohorts', 'forecasts', 'dashboards', 'reports'] }
    ];

    // Create main division folders
    for (const division of divisions) {
      try {
        console.log(`[per-divisi-folders] Creating folder: ${division.name}`);
        
        const folderRes = await drive.createFolder(
          division.name,
          clientFolderId
        );

        createdFolders[division.name] = {
          folderId: folderRes.id,
          subfolders: {}
        };

        // Create subfolders
        for (const subfolder of division.subfolders) {
          try {
            const subRes = await drive.createFolder(
              subfolder,
              folderRes.id
            );
            createdFolders[division.name].subfolders[subfolder] = subRes.id;
          } catch (e) {
            errors.push(`Failed to create subfolder ${subfolder} in ${division.name}: ${e.message}`);
          }
        }

        console.log(`✓ ${division.name} folder created with ${division.subfolders.length} subfolders`);

      } catch (error) {
        errors.push(`Failed to create ${division.name} folder: ${error.message}`);
      }
    }

    return {
      success: errors.length === 0,
      clientFolderId,
      clientName,
      createdFolders,
      errors,
      summary: {
        divisionsCreated: Object.keys(createdFolders).length,
        totalSubfolders: Object.values(createdFolders).reduce(
          (sum, div) => sum + Object.keys(div.subfolders).length,
          0
        ),
        createdAt: new Date().toISOString()
      }
    };

  } catch (error) {
    console.error('[per-divisi-folders] Fatal error:', error.message);
    return {
      success: false,
      error: error.message,
      createdFolders: {}
    };
  }
}

module.exports = { createPerDivisiFolderStructure };
