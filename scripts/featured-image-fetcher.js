// scripts/featured-image-fetcher.js
// Fetch featured images dari Google Drive folder untuk article

const { GoogleDriveClient } = require('./middleware/skill-bridge');

const drive = new GoogleDriveClient();

/**
 * Extract folder ID dari Google Drive URL
 * Formats: 
 * - https://drive.google.com/drive/folders/{FOLDER_ID}
 * - https://drive.google.com/drive/folders/{FOLDER_ID}?usp=sharing
 */
function extractFolderId(url) {
    const match = url.match(/\/folders\/([a-zA-Z0-9-_]+)/);
    if (!match) {
        throw new Error('Invalid Google Drive folder URL');
    }
    return match[1];
}

/**
 * List images di folder dengan filter
 */
async function listImagesInFolder(folderUrl, mimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
    try {
        const folderId = extractFolderId(folderUrl);
        console.log(`📂 Listing images dalam folder: ${folderId}`);
        
        // Query untuk file images dalam folder
        const mimeQuery = mimeTypes.map(type => `mimeType='${type}'`).join(' or ');
        const query = `'${folderId}' in parents and (${mimeQuery}) and trashed=false`;
        
        // Use Googleapis client atau fetch via GoogleDriveClient
        const files = await drive.listFiles(query);
        
        console.log(`✓ Found ${files.length} images in folder`);
        
        return files.map(file => ({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            webViewLink: file.webViewLink,
            // Generate direct download link
            downloadUrl: `https://drive.google.com/uc?export=view&id=${file.id}`
        }));
    } catch (err) {
        throw new Error(`Failed to list images: ${err.message}`);
    }
}

/**
 * Get random image dari list
 */
function getRandomImage(images) {
    if (!images || images.length === 0) {
        return null;
    }
    return images[Math.floor(Math.random() * images.length)];
}

/**
 * Get sequential image (for consistent ordering)
 */
function getSequentialImage(images, index) {
    if (!images || images.length === 0) {
        return null;
    }
    return images[index % images.length];
}

/**
 * Get multiple images untuk article (shuffle)
 */
function getMultipleImages(images, count = 3) {
    if (!images || images.length === 0) {
        return [];
    }
    
    const shuffled = [...images].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(count, images.length));
}

/**
 * Main function: Fetch featured image(s) dari Drive folder
 */
async function getFeaturedImage(folderUrl, count = 1, sequential = false) {
    try {
        console.log(`\n🎨 Fetching featured image(s) dari Google Drive`);
        console.log(`   Folder: ${folderUrl}`);
        console.log(`   Count: ${count}\n`);
        
        // List available images
        const images = await listImagesInFolder(folderUrl);
        
        if (images.length === 0) {
            return {
                success: false,
                error: 'No images found in folder'
            };
        }
        
        // Get images berdasarkan strategy
        let selectedImages = [];
        if (count === 1) {
            const img = sequential ? getSequentialImage(images, 0) : getRandomImage(images);
            selectedImages = [img];
        } else {
            selectedImages = getMultipleImages(images, count);
        }
        
        console.log(`✅ Selected ${selectedImages.length} image(s):`);
        selectedImages.forEach((img, i) => {
            console.log(`   ${i + 1}. ${img.name} (${img.mimeType})`);
        });
        
        return {
            success: true,
            images: selectedImages,
            count: selectedImages.length
        };
    } catch (err) {
        console.error(`❌ Error fetching featured images: ${err.message}`);
        return {
            success: false,
            error: err.message
        };
    }
}

/**
 * Format image untuk artikel HTML
 */
function formatImageForArticle(image, keywordAlt = null) {
    const alt = keywordAlt ? `${keywordAlt} - Featured Image` : image.name;
    
    return {
        url: image.downloadUrl,
        alt: alt,
        title: image.name,
        caption: `Image: ${image.name}`
    };
}

/**
 * CLI test interface
 */
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length === 0) {
        console.log('Usage: node featured-image-fetcher.js <folder_url> [count] [sequential]');
        console.log('Example: node featured-image-fetcher.js "https://drive.google.com/drive/folders/1ABC123" 3 false');
        process.exit(1);
    }
    
    getFeaturedImage(args[0], parseInt(args[1]) || 1, args[2] === 'true')
        .then(result => {
            if (result.success) {
                console.log('\nResult:', JSON.stringify(result, null, 2));
            } else {
                console.log('\n❌ Error:', result.error);
            }
            process.exit(result.success ? 0 : 1);
        })
        .catch(err => {
            console.error('Fatal error:', err);
            process.exit(1);
        });
}

module.exports = {
    getFeaturedImage,
    listImagesInFolder,
    getRandomImage,
    getSequentialImage,
    getMultipleImages,
    formatImageForArticle,
    extractFolderId
};
